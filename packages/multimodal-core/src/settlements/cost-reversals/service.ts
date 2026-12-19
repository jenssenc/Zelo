/** 核准原自营成本归零并追加原cost版本；原执行器、原操作账及审计共用，不生成退款或税票。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import { CostAllocationSchema, SettlementId, type CostAllocation } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementAccess, SettlementExecution, SettlementStore } from "../ports";
import { SettlementReceiptSchema, type SettlementReceipt } from "../receipt-contracts";
import { activeDirectCosts, requirePositiveAmount, settlementConflict } from "../ledger";
import { CostReversalPreparation, CostReversalView, ReverseCost } from "./contracts";
import { assertCostReadIn, costHistoryFingerprint, costReversalOperationFingerprint, readCostHistoryIn } from "./history";
import { isZeroCostReplacement } from "./zero";

interface Context extends SettlementContext { principal: CorePrincipal; native: MultimodalSqlTransaction; readCosts: Map<string, CostAllocation> }
export interface CostReversalOptions { execution: SettlementExecution; runner: SettlementContextRunner;
  nativeIn(context: SettlementContext): MultimodalSqlTransaction }
export class CostReversalService {
  constructor(private readonly options: CostReversalOptions) {}
  private async context(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string): Promise<Context> {
    SettlementId.parse(enterpriseId);
    const origin = access.principal;
    if (principal.audience !== "operator" || !origin || origin.audience !== "operator" || principal.tenantId !== access.tenantId
      || principal.subjectId !== access.userId || origin.tenantId !== principal.tenantId || origin.subjectId !== principal.subjectId)
      throw new MultimodalError("denied", "成本归零须使用当前原后台主体");
    const context = await this.options.runner.context(store, access, enterpriseId);
    await this.options.runner.authorize(context, "settlements:read");
    const native = this.options.nativeIn(context);
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      throw new MultimodalError("denied", "成本归零必须参加原Native");
    return { ...context, principal: origin, native, readCosts: new Map() };
  }
  private async authority(context: Context, write = false) {
    if (write) {
      await this.options.runner.authorize(context, "settlements:cost", true);
      await this.options.runner.authorize(context, "settlements:confirm", true);
      if (!["active", "suspended"].includes(context.enterprise.state)) settlementConflict("企业尚未开通原财务处置");
    } else await this.options.runner.authorize(context, "settlements:read");
  }
  private async finish(context: Context, write = false) {
    if (this.options.nativeIn(context) !== context.native) throw new MultimodalError("denied", "原成本Native已变化");
    for (const value of context.readCosts.values()) await assertCostReadIn(context, this.options.runner, value);
    const current = await this.context(context.principal, context.store, context.access, context.enterprise.id);
    if (current.native !== context.native) throw new MultimodalError("denied", "原成本读取窗口已变化");
    await this.authority(current, write);
  }
  private async history(context: Context, costId: string) {
    const history = await readCostHistoryIn(context, this.options.runner, costId);
    for (const value of history) context.readCosts.set(value.id, value);
    return history;
  }
  private async current(context: Context, costId: string) {
    const history = await this.history(context, costId), original = history[history.length - 1], seen = new Set(history.map(value => value.id));
    let current = original;
    for (;;) {
      const next = await context.store.settlements.costReplacement(context.enterprise.id, current.id);
      if (!next) return { history, original, current };
      if (next.replacesId !== current.id) settlementConflict("原成本后继索引与正文不一致");
      if (seen.has(next.id)) settlementConflict("原成本后继历史存在循环");
      seen.add(next.id); const currentHistory = await this.history(context, next.id);
      current = currentHistory[currentHistory.length - 1];
      if (requestFingerprint(current) !== requestFingerprint(next) || !currentHistory.some(value => value.id === costId))
        settlementConflict("原成本后继不属于同一原范围");
    }
  }
  get(principal: CorePrincipal, enterpriseId: string, costId: string) {
    SettlementId.parse(costId); return this.options.execution.run({ principal, permission: "settlements:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), value = await this.current(context, costId);
      const result = CostReversalView.parse({ enterpriseId, costId, original: value.original, current: value.current,
        reversible: value.current.id === value.original.id && value.original.amount !== "0.00" });
      await this.finish(context); return result;
    });
  }
  prepare(principal: CorePrincipal, enterpriseId: string, costId: string) {
    SettlementId.parse(costId); return this.options.execution.run({ principal, permission: "settlements:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId); await this.authority(context, true);
      const value = await this.current(context, costId); requirePositiveAmount(value.original.amount);
      if (value.current.id !== value.original.id) settlementConflict("原成本已有后继，请读取当前成本后办理");
      const result = CostReversalPreparation.parse({ enterpriseId, costId, original: value.original, expectedRevision: value.original.revision,
        sourceFingerprint: costHistoryFingerprint(value.history), amountAfter: "0.00" });
      await this.finish(context, true); return result;
    });
  }
  reverse(principal: CorePrincipal, enterpriseId: string, costId: string, input: unknown): Promise<SettlementReceipt> {
    SettlementId.parse(costId); const command = ReverseCost.parse(input), action = `direct-cost-reverse:${costId}`,
      fingerprint = costReversalOperationFingerprint(principal.subjectId, enterpriseId, costId, command);
    return this.options.execution.run({ principal, permission: "settlements:cost", purpose: "business", write: true }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), prior = await store.receipt(command.operationId);
      if (prior) {
        if (prior.actorId !== access.userId || prior.fingerprint !== fingerprint || prior.settlement?.kind !== "cost")
          throw new MultimodalError("operation_conflict", "原成本操作号已有不同办理人或内容");
        const history = await this.history(context, prior.settlement.value.id), zero = history[history.length - 1];
        if (zero.replacesId !== costId || zero.sourceId !== command.operationId) settlementConflict("原收据不属于本次成本归零");
        await this.options.runner.assertReceipt(store, access, prior); await this.finish(context);
        return SettlementReceiptSchema.parse({ operationId: prior.operationId, enterprise: prior.enterprise, settlement: prior.settlement });
      }
      await this.authority(context, true);
      const original = await this.current(context, costId); requirePositiveAmount(original.original.amount);
      if (original.current.id !== costId || original.original.revision !== command.expectedRevision
        || costHistoryFingerprint(original.history) !== command.sourceFingerprint)
        throw new MultimodalError("revision_conflict", "原成本或完整历史已变化，请保留核准依据重新准备");
      if (await store.settlements.costBySource(enterpriseId, command.operationId))
        settlementConflict("原归零操作号已被其他成本来源占用，请核对原记录");
      const value = CostAllocationSchema.parse({ ...original.original, ...this.options.runner.stamp(context),
        sourceId: command.operationId, replacesId: costId, amount: "0.00", evidence: command.evidence,
        allocations: original.original.allocations.map(line => ({ business: { ...line.business }, amount: "0.00" })) });
      if (!isZeroCostReplacement(original.original, value)) settlementConflict("成本归零未完整保持原业务与分摊依据");
      // Root必须先固定原历史读取及正式CHECK后注册此动作；拟议零版在写之前经过实际读算法。
      if (activeDirectCosts([...original.history, value]).length !== 1) settlementConflict("原成本读取尚未支持准确归零");
      await store.settlements.appendCost(value);
      const receipt = SettlementReceiptSchema.parse({ operationId: command.operationId, enterprise: context.enterprise,
        settlement: { kind: "cost", value } }), stored = { ...receipt, actorId: access.userId, fingerprint };
      await store.saveReceipt(stored);
      await this.options.runner.sources.changedIn?.(context, { permission: "settlements:cost", action, receipt: stored });
      context.readCosts.set(value.id, value); await this.history(context, value.id); await this.finish(context, true);
      return receipt;
    });
  }
}
