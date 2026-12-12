/** 准备、财务确认、不可变历史与原号读取共用原执行器；只核科目价税，不确认理赔责任、收付款或税票。 */
import { randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { BillingCalculatedLine, BillingCalculationSchema, type BillingTotals } from "../../billing/contracts";
import { calculateBillingLine } from "../../billing/calculation";
import type { ClaimFeeBasis } from "../../exceptions/claim-contracts";
import type { ExceptionsContext } from "../../exceptions/ports";
import { claimParties, currentClaimBasis, CLAIM_FEE_LINE } from "../claim-finance/authority";
import { SettlementId, type SettlementPermission } from "../contracts";
import type { SettlementAccess, SettlementStore } from "../ports";
import { requireBalancedAmounts, requirePositiveAmount, settlementConflict } from "../ledger";
import { ClaimAccountingHistory, ClaimAccountingHistoryQuery, ClaimAccountingPreparation, ClaimAccountingRecord,
  ConfirmClaimAccounting, PrepareClaimAccounting, claimAccountingProjection, claimAccountingPublicReceipt,
  type StoredClaimAccountingReceipt } from "./contracts";
import { assertClaimAccounting, assertClaimAccountingReceipt } from "./integrity";
import type { ClaimAccountingContext, ClaimAccountingOptions, ClaimAccountingRepositories } from "./ports";

const denied = (): never => { throw new MultimodalError("denied", "当前无权读取或核定本笔理赔财务依据"); };
export class ClaimAccountingService {
  constructor(private readonly options: ClaimAccountingOptions) {}
  private async context(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string) {
    const origin = access.principal;
    if (!origin || principal.audience !== "operator" || origin.audience !== "operator" || principal.tenantId !== access.tenantId
      || principal.subjectId !== access.userId || origin.tenantId !== principal.tenantId || origin.subjectId !== principal.subjectId) return denied();
    const context = await this.options.runner.context(store, access, enterpriseId);
    await this.options.runner.authorize(context, "settlements:read");
    return { ...context, principal: origin };
  }
  private async joined(context: ClaimAccountingContext): Promise<ClaimAccountingRepositories> {
    const native = this.options.nativeIn(context), joined = await this.options.repositoriesIn(context, native);
    if (!native || joined.native !== native || joined.tenantId !== context.access.tenantId || joined.store !== context.store
      || !joined.store.billing || !joined.store.settlements || !joined.accounting) return denied();
    return joined;
  }
  private async finish(context: ClaimAccountingContext, joined: ClaimAccountingRepositories, requireConfirmation = false) {
    if (this.options.nativeIn(context) !== joined.native) return denied();
    const current = await this.context(context.principal, context.store, context.access, context.enterprise.id);
    if (requireConfirmation) {
      await this.options.runner.authorize(current, "settlements:confirm", true);
      if (current.enterprise.state !== "active") settlementConflict("企业已暂停新增业务，不能准备或确认新的理赔财务依据");
    }
  }
  private async run<T>(principal: CorePrincipal, enterpriseId: string, permission: SettlementPermission, write: boolean,
    work: (context: ClaimAccountingContext, joined: ClaimAccountingRepositories, requireConfirmationAtFinish: () => void) => Promise<T>) {
    SettlementId.parse(enterpriseId);
    return this.options.execution.run({ principal, permission, purpose: "business", write }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), joined = await this.joined(context);
      let requireConfirmation = false;
      const result = await work(context, joined, () => { requireConfirmation = true; });
      await this.finish(context, joined, requireConfirmation); return result;
    });
  }
  private async authority(context: ClaimAccountingContext, value: ClaimAccountingRecord) {
    const record = assertClaimAccounting(value);
    if (record.tenantId !== context.access.tenantId || record.enterpriseId !== context.enterprise.id) return denied();
    const basis = await currentClaimBasis(context, this.options.runner.sources, record.claimId, record.claimRevision);
    if (requestFingerprint(basis) !== requestFingerprint(record.basis)) return denied();
    return record;
  }
  private async original(context: ClaimAccountingContext, joined: ClaimAccountingRepositories, value: ClaimAccountingRecord) {
    await this.authority(context, value);
    const saved = await joined.accounting.version(value.enterpriseId, value.claimId, value.version);
    if (!saved || requestFingerprint(saved) !== requestFingerprint(value)) settlementConflict("理赔依据原收据缺少相同的不可变记录");
    if (value.version > 1) {
      const previous = await joined.accounting.version(value.enterpriseId, value.claimId, value.version - 1);
      if (!previous || assertClaimAccounting(previous).id !== value.replacesId || previous.claimId !== value.claimId
        || previous.basis.orderId !== value.basis.orderId || previous.basis.direction !== value.basis.direction)
        settlementConflict("理赔财务依据前驱版本缺失或越出原范围");
    }
  }
  private async latest(context: ClaimAccountingContext, joined: ClaimAccountingRepositories, claimId: string) {
    const latest = await joined.accounting.latest(context.enterprise.id, claimId), page = await joined.accounting.history(context.enterprise.id, claimId, 0, 1);
    if (page.total !== (latest?.version ?? 0) || page.rows.length !== (latest ? 1 : 0)
      || latest && (latest.claimId !== claimId || requestFingerprint(page.rows[0]) !== requestFingerprint(latest)))
      settlementConflict("理赔财务依据历史范围或连续版本不完整");
    if (latest) await this.original(context, joined, latest);
    return latest;
  }
  private async source(context: ClaimAccountingContext, joined: ClaimAccountingRepositories, claimId: string,
    input: ReturnType<typeof PrepareClaimAccounting.parse>) {
    const basis = await currentClaimBasis(context, this.options.runner.sources, claimId), latest = await this.latest(context, joined, claimId);
    const calculation = BillingCalculationSchema.parse(await this.options.billing.calculateIn(joined.store, context.access, context.enterprise.id,
      { direction: basis.direction === "customer_compensation" ? "sales" : "purchase", lines: [{ lineId: CLAIM_FEE_LINE, ...input }] }));
    const line = calculation.lines[0], parties = claimParties(basis);
    if (calculation.tenantId !== context.access.tenantId || calculation.enterpriseId !== context.enterprise.id || calculation.lines.length !== 1
      || calculation.direction !== (basis.direction === "customer_compensation" ? "sales" : "purchase") || !line?.snapshot
      || line.lineId !== CLAIM_FEE_LINE || line.ruleId !== input.ruleId || line.snapshot.charge.category !== "compensation"
      || line.snapshot.seller.id !== (basis.direction === "customer_compensation" ? basis.enterpriseId : parties.other.directoryPartyId)
      || line.snapshot.seller.registrationCode !== parties.seller.registrationCode)
      settlementConflict("须选择本理赔真实责任主体已发布的赔付科目与税务依据");
    if (line.status !== "ready") {
      const computed = calculateBillingLine(line.snapshot!, { lineId: line.lineId, ruleId: line.ruleId, measurements: line.measurements });
      if (line.snapshot!.tax.treatment !== "external_only" || line.snapshot!.rule.unit !== "fixed"
        || line.snapshot!.rule.pricing.kind !== "fixed" || requestFingerprint(line) !== requestFingerprint(computed))
        settlementConflict("赔付科目或计税配置尚不可使用，请核对原发布版本及计量依据");
    }
    const charge = await context.store.settlements.chargeBySource(context.enterprise.id, { kind: "claim", id: claimId, lineId: CLAIM_FEE_LINE });
    if (charge && (charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
      || charge.source.kind !== "claim" || charge.source.id !== claimId)) return denied();
    return { basis, line, latest, charge, fingerprint: requestFingerprint({ basis, line, latest: latest ? { id: latest.id, version: latest.version } : null }) };
  }
  prepare(principal: CorePrincipal, enterpriseId: string, claimId: string, input: unknown) {
    SettlementId.parse(claimId); const command = PrepareClaimAccounting.parse(input);
    return this.run(principal, enterpriseId, "settlements:read", false, async (context, joined, requireConfirmationAtFinish) => {
      await this.options.runner.authorize(context, "settlements:confirm", true);
      requireConfirmationAtFinish();
      const source = await this.source(context, joined, claimId, command);
      return ClaimAccountingPreparation.parse({ enterpriseId, claimId, basis: source.basis, calculation: source.line,
        sourceFingerprint: source.fingerprint, expectedVersion: source.latest?.version ?? 0,
        latest: source.latest ? claimAccountingProjection(source.latest) : null, existingChargeId: source.charge?.id ?? null });
    });
  }
  private checkedLine(source: Awaited<ReturnType<ClaimAccountingService["source"]>>, amounts: BillingTotals, reference: string) {
    requireBalancedAmounts(amounts); requirePositiveAmount(amounts.gross);
    if (amounts.gross !== source.basis.amount) settlementConflict("实际含税额须等于双方已确认的本笔理赔总额");
    if (source.line.status === "ready") {
      if (requestFingerprint(source.line.amounts) !== requestFingerprint(amounts)) settlementConflict("实际价税与发布赔付规则计算不一致");
      return { billing: source.line, method: "published_rule" as const };
    }
    const snapshot = source.line.snapshot!;
    if (snapshot.rule.pricing.kind !== "fixed") return settlementConflict("外部赔付依据缺少原发布固定金额");
    const billing = BillingCalculatedLine.parse({ lineId: CLAIM_FEE_LINE, ruleId: snapshot.ruleId, measurements: source.line.measurements,
      snapshot, status: "ready", unit: "fixed", quantity: "1", chargeableDays: null, minimumApplied: false,
      pricingAmount: snapshot.rule.priceBasis === "inclusive" ? amounts.gross : amounts.net, amounts,
      steps: [{ label: `核准外部价税：${reference}`, quantity: "1", unitPrice: snapshot.rule.pricing.amount }] });
    return { billing, method: "verified_external" as const };
  }
  private async receipt(context: ClaimAccountingContext, joined: ClaimAccountingRepositories, input: StoredClaimAccountingReceipt) {
    const value = assertClaimAccountingReceipt(input);
    if (value.actorId !== context.access.userId || value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
      || value.audience !== context.principal.audience) return denied();
    await this.original(context, joined, value.value); return claimAccountingPublicReceipt(value);
  }
  confirm(principal: CorePrincipal, enterpriseId: string, claimId: string, input: unknown) {
    SettlementId.parse(claimId); const command = ConfirmClaimAccounting.parse(input);
    return this.run(principal, enterpriseId, "settlements:confirm", true, async (context, joined, requireConfirmationAtFinish) => {
      const fingerprint = requestFingerprint({ actorId: context.access.userId, enterpriseId, claimId, action: "confirm_claim_accounting", command });
      const previous = await joined.accounting.operation(command.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.fingerprint !== fingerprint || previous.receipt.value.claimId !== claimId)
          throw new MultimodalError("operation_conflict", "原操作号已用于其他办理，请读取原结果");
        return this.receipt(context, joined, previous.receipt);
      }
      await this.options.runner.authorize(context, "settlements:confirm", true);
      if (context.enterprise.state !== "active") settlementConflict("企业未启用新业务，不能新增理赔财务依据");
      const source = await this.source(context, joined, claimId, PrepareClaimAccounting.parse({ ruleId: command.ruleId, measurements: command.measurements }));
      if (source.basis.claimRevision !== command.expectedClaimRevision || (source.latest?.version ?? 0) !== command.expectedVersion
        || source.fingerprint !== command.sourceFingerprint) throw new MultimodalError("revision_conflict", "原理赔或计费依据已变化，请保留输入并重新核对");
      if (source.charge) settlementConflict("本理赔已有原费用，价税更正须沿原费用调整，不能替换被引用的依据");
      const checked = this.checkedLine(source, command.amounts, command.externalReference);
      const value = assertClaimAccounting({ id: randomUUID(), tenantId: context.access.tenantId, enterpriseId, claimId,
        claimRevision: source.basis.claimRevision, version: command.expectedVersion + 1, replacesId: source.latest?.id ?? null,
        basis: source.basis, ...checked, amounts: command.amounts, sourceFingerprint: source.fingerprint,
        externalReference: command.externalReference, operationId: command.operationId, confirmedBy: context.access.userId,
        confirmedAt: this.options.runner.clock().toISOString(), evidence: command.evidence });
      await this.options.assertWriteIn(context, joined.native, command.operationId);
      // 只有本次新增依据进入结束确认权检查；已存原号继续当前读取权和原历史核对。
      requireConfirmationAtFinish();
      await joined.accounting.append(value, command.expectedVersion);
      const receipt: StoredClaimAccountingReceipt = { operationId: command.operationId, tenantId: value.tenantId, enterpriseId,
        actorId: context.access.userId, audience: "operator", fingerprint, enterprise: context.enterprise, value };
      await joined.accounting.saveReceipt(receipt); return this.receipt(context, joined, receipt);
    });
  }
  history(principal: CorePrincipal, enterpriseId: string, claimId: string, input: unknown = {}) {
    SettlementId.parse(claimId); const query = ClaimAccountingHistoryQuery.parse(input);
    return this.run(principal, enterpriseId, "settlements:read", false, async (context, joined) => {
      await currentClaimBasis(context, this.options.runner.sources, claimId);
      const latest = await this.latest(context, joined, claimId), page = await joined.accounting.history(enterpriseId, claimId, query.offset, query.limit);
      if (page.total !== (latest?.version ?? 0) || page.rows.length !== Math.min(query.limit, Math.max(0, page.total - query.offset)))
        settlementConflict("理赔财务依据历史缺少准确总数或分页");
      for (const [index, record] of page.rows.entries()) {
        if (record.claimId !== claimId || record.version !== page.total - query.offset - index) settlementConflict("理赔财务依据历史版本不连续");
        await this.original(context, joined, record);
      }
      return ClaimAccountingHistory.parse({ enterpriseId, claimId, rows: page.rows.map(claimAccountingProjection), total: page.total });
    });
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, operationId: string) {
    SettlementId.parse(operationId);
    return this.run(principal, enterpriseId, "settlements:read", false, async (context, joined) => {
      const original = await joined.accounting.operation(operationId);
      if (original.status === "absent") return { status: "absent" as const };
      if (original.status !== "recorded") throw new MultimodalError("operation_conflict", "原操作号属于其他办理");
      return { status: "recorded" as const, receipt: await this.receipt(context, joined, original.receipt) };
    });
  }
  async receiptIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, stored: StoredClaimAccountingReceipt) {
    const context = await this.context(principal, store, access, stored.enterpriseId), joined = await this.joined(context);
    const result = await this.receipt(context, joined, stored); await this.finish(context, joined); return result;
  }
  async accountingIn(input: ExceptionsContext, basis: ClaimFeeBasis) {
    const context = await this.context(input.principal, input.store as unknown as SettlementStore, input.access, basis.enterpriseId);
    const joined = await this.joined(context), value = await this.latest(context, joined, basis.claimId);
    if (!value) { await this.finish(context, joined); return; }
    if (requestFingerprint(value.basis) !== requestFingerprint(basis)) settlementConflict("理赔已确认版本变化，须核定当前财务依据");
    await this.authority(context, value); await this.finish(context, joined);
    return { billing: value.billing, amounts: value.amounts, sourceVersion: `理赔价税依据 ${value.id} v${value.version}`,
      evidence: `原依据：${value.externalReference}\n${value.evidence}` };
  }
}
