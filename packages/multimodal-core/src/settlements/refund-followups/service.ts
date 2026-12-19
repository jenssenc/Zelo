/** 财务明确关联已确定失败退款的准确后继；只留不可变处置证据，不执行退款或改变原占额。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { RefundSchema, SettlementId, type Refund } from "../contracts";
import type { SettlementContext } from "../context";
import type { SettlementAccess, SettlementStore } from "../ports";
import { movementBalance, settlementConflict } from "../ledger";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import { readSettlementScopeIn } from "../list-scope/service";
import { ConfirmRefundFollowup, RefundFollowupPreparation, RefundFollowupPublicRecord, RefundFollowupReceipt, RefundFollowupView,
  type RefundFollowupRecord, type StoredRefundFollowupReceipt } from "./contracts";
import { assertDefiniteRefund, assertRefundFollowup, assertRefundFollowupPair, assertRefundFollowupReceipt,
  refundFollowupFingerprint, refundFollowupOperationFingerprint, refundIntentFingerprint } from "./integrity";
import type { RefundFollowupContext as Context, RefundFollowupOptions, RefundFollowupResolution } from "./ports";

const denied = (): never => { throw new MultimodalError("denied", "当前身份不能读取或办理本企业原退款后继"); };
const publicRecord = ({ tenantId: _tenantId, ...value }: RefundFollowupRecord) => RefundFollowupPublicRecord.parse(value);
export class RefundFollowupService {
  constructor(private readonly options: RefundFollowupOptions) {}
  private async context(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, enterpriseId: string): Promise<Context> {
    SettlementId.parse(enterpriseId); const current = access.principal;
    if (principal.audience !== "operator" || current?.audience !== "operator" || principal.tenantId !== access.tenantId
      || principal.subjectId !== access.userId || current.tenantId !== principal.tenantId || current.subjectId !== principal.subjectId) return denied();
    const context = await this.options.runner.context(store, access, enterpriseId); await this.options.runner.authorize(context, "settlements:read");
    const native = this.options.nativeIn(context), joined = await this.options.repositoriesIn(context, native);
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function"
      || joined.native !== native || joined.store !== store || joined.tenantId !== access.tenantId) return denied();
    return { ...context, principal: current, joined, readRefunds: new Map(), readLinks: new Map() };
  }
  private async writeAuthority(context: Context) {
    await this.options.runner.authorize(context, "settlements:refund", true);
    if (!["active", "suspended"].includes(context.enterprise.state)) settlementConflict("企业尚未开通原财务办理");
  }
  private async refund(context: Context, id: string) {
    SettlementId.parse(id); const raw = await context.store.settlements.refund(context.enterprise.id, id);
    if (!raw) throw new MultimodalError("not_found", "原退款不存在或不可见");
    const value = RefundSchema.parse(raw);
    if (value.id !== id || value.enterpriseId !== context.enterprise.id || value.tenantId !== context.access.tenantId) return denied();
    const movement = await context.store.settlements.movement(context.enterprise.id, value.movementId);
    if (!movement || movement.tenantId !== context.access.tenantId || movement.enterpriseId !== context.enterprise.id || movement.id !== value.movementId
      || movement.accountId !== value.accountId) return denied();
    if (!movement.business && !(await readSettlementScopeIn(context, this.options.runner.sources)).allowUnboundMoney) return denied();
    await assertSettlementReceiptAuthority(context, this.options.runner.sources, { kind: "refund", value, reversals: [] });
    context.readRefunds.set(value.id, value); return value;
  }
  private async moneyEvidence(context: Context, value: Refund) {
    assertDefiniteRefund(value);
    if (Date.parse(value.resultAt!) > this.options.runner.clock().getTime()) settlementConflict("原退款结果时间尚未发生");
    const ledger = context.store.settlements, movement = await ledger.movement(context.enterprise.id, value.movementId);
    if (!movement || movement.tenantId !== context.access.tenantId || movement.enterpriseId !== context.enterprise.id || movement.id !== value.movementId
      || movement.accountId !== value.accountId || movement.state !== "confirmed" || !movement.bankReference || !movement.verificationEvidence
      || !movement.verifiedAt || !movement.verifiedBy || Date.parse(value.resultAt!) < Date.parse(movement.occurredAt))
      settlementConflict("原退款缺准确已核实款项和账户依据");
    const refunds = await ledger.movementRefunds(context.enterprise.id, value.movementId), allocations = await ledger.allocations(context.enterprise.id, { movementId: value.movementId });
    if (refunds.filter(item => item.id === value.id).length !== 1 || requestFingerprint(refunds.find(item => item.id === value.id)) !== requestFingerprint(value))
      settlementConflict("原退款与款项退款范围不一致");
    const byResult = await ledger.refundByResult(context.enterprise.id, value.accountId, value.resultReference!);
    if (!byResult || requestFingerprint(byResult) !== requestFingerprint(value)) settlementConflict("原退款结果号缺唯一资金记录");
    // 成功后继必须具有原一次反向流水；失败不会减少已收金额或伪造回款。
    movementBalance(movement!, allocations, refunds);
  }
  private async link(context: Context, input: RefundFollowupRecord) {
    const value = assertRefundFollowup(input);
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id) return denied();
    const original = await this.refund(context, value.original.id), successor = await this.refund(context, value.successor.id);
    if (requestFingerprint(original) !== requestFingerprint(value.original) || requestFingerprint(successor) !== requestFingerprint(value.successor))
      settlementConflict("退款后继引用的确定终态与原账不一致");
    const incoming = await context.joined.followups.to(context.enterprise.id, successor.id), operation = await context.joined.followups.operation(value.operationId);
    if (requestFingerprint(incoming) !== requestFingerprint(value) || operation.status !== "recorded"
      || requestFingerprint(assertRefundFollowupReceipt(operation.receipt).value) !== requestFingerprint(value))
      settlementConflict("退款后继缺准确入向关系或独立原收据");
    context.readLinks.set(value.original.id, value); await this.moneyEvidence(context, original); await this.moneyEvidence(context, successor); return value;
  }
  private async chain(context: Context, id: string) {
    const original = await this.refund(context, id), links: RefundFollowupRecord[] = [], seen = new Set([id]); let terminal = original;
    for (;;) {
      const next = await context.joined.followups.from(context.enterprise.id, terminal.id); if (!next) break;
      const link = await this.link(context, next);
      if (link.original.id !== terminal.id || seen.has(link.successor.id)) settlementConflict("退款后继关系存在错接或循环");
      seen.add(link.successor.id); links.push(link); terminal = link.successor;
    }
    if (links.length) await this.moneyEvidence(context, terminal);
    return { original, links, terminal, fulfilled: links.length > 0 && terminal.state === "succeeded" };
  }
  private async finish(context: Context, write = false) {
    for (const value of context.readRefunds.values()) {
      if (requestFingerprint(value) !== requestFingerprint(await this.refund(context, value.id)))
        throw new MultimodalError("revision_conflict", "原退款在本次读取期间变化，请保留依据重新读取");
    }
    for (const value of context.readLinks.values()) {
      if (requestFingerprint(value) !== requestFingerprint(await context.joined.followups.from(context.enterprise.id, value.original.id)))
        settlementConflict("原退款后继关联在读取期间变化");
    }
    if (this.options.nativeIn(context) !== context.joined.native) return denied();
    const current = await this.options.runner.context(context.store, context.access, context.enterprise.id);
    await this.options.runner.authorize(current, "settlements:read");
    if (write) await this.writeAuthority({ ...context, enterprise: current.enterprise });
  }
  private async pair(context: Context, originalId: string, successorId: string) {
    const original = await this.refund(context, originalId), successor = await this.refund(context, successorId);
    assertRefundFollowupPair(original, successor); await this.moneyEvidence(context, original); await this.moneyEvidence(context, successor);
    if (await context.joined.followups.from(context.enterprise.id, originalId) || await context.joined.followups.to(context.enterprise.id, successorId))
      settlementConflict("原失败退款或该后继已有准确关联，请读取原记录");
    const chain = await this.chain(context, successorId);
    if (chain.links.some(link => link.successor.id === originalId)) settlementConflict("不能将退款后继关联回原失败记录");
    return { original, successor, sourceFingerprint: refundFollowupFingerprint(original, successor) };
  }
  get(principal: CorePrincipal, enterpriseId: string, refundId: string) {
    SettlementId.parse(refundId); return this.options.execution.run({ principal, permission: "settlements:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), chain = await this.chain(context, refundId), candidates: Refund[] = [];
      if (chain.original.state === "failed" && chain.links.length === 0) {
        const rows = await store.settlements.refundsBySource(enterpriseId, chain.original.changeSourceId), seen = new Set<string>();
        for (const raw of rows) {
          if (raw.id === refundId || raw.movementId !== chain.original.movementId || refundIntentFingerprint(raw) !== refundIntentFingerprint(chain.original)) continue;
          if (seen.has(raw.id)) settlementConflict("原退款后继候选重复"); seen.add(raw.id);
          const value = await this.refund(context, raw.id);
          if (requestFingerprint(value) !== requestFingerprint(raw)) settlementConflict("原退款后继候选与当前原账不一致");
          if (!["failed", "succeeded"].includes(value.state)) continue;
          try { assertRefundFollowupPair(chain.original, value); } catch (error) { if (error instanceof MultimodalError && error.code === "state_conflict") continue; throw error; }
          if (!await context.joined.followups.to(enterpriseId, value.id)) { await this.moneyEvidence(context, value); candidates.push(value); }
        }
      }
      const result = RefundFollowupView.parse({ enterpriseId, refundId, ...chain, links: chain.links.map(publicRecord), candidates });
      await this.finish(context); return result;
    });
  }
  prepare(principal: CorePrincipal, enterpriseId: string, refundId: string, successorId: string) {
    SettlementId.parse(refundId); SettlementId.parse(successorId);
    return this.options.execution.run({ principal, permission: "settlements:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId); await this.writeAuthority(context);
      const pair = await this.pair(context, refundId, successorId); await this.finish(context, true);
      return RefundFollowupPreparation.parse({ enterpriseId, ...pair });
    });
  }
  private async receipt(context: Context, input: StoredRefundFollowupReceipt) {
    const stored = assertRefundFollowupReceipt(input);
    if (stored.actorId !== context.access.userId || stored.tenantId !== context.access.tenantId || stored.enterpriseId !== context.enterprise.id) return denied();
    const saved = await context.joined.followups.from(context.enterprise.id, stored.value.original.id);
    if (requestFingerprint(saved) !== requestFingerprint(stored.value)) settlementConflict("原退款后继收据缺不可变关联");
    await this.link(context, stored.value); await this.finish(context);
    return RefundFollowupReceipt.parse({ operationId: stored.operationId, enterpriseId: stored.enterpriseId,
      value: publicRecord(stored.value) });
  }
  async receiptIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, input: StoredRefundFollowupReceipt) {
    const stored = assertRefundFollowupReceipt(input), context = await this.context(principal, store, access, stored.enterpriseId);
    const original = await context.joined.followups.operation(stored.operationId);
    if (original.status !== "recorded" || requestFingerprint(original.receipt) !== requestFingerprint(stored)) settlementConflict("原Native退款关联收据不一致");
    return this.receipt(context, stored);
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, refundId: string, operationId: string) {
    SettlementId.parse(refundId); SettlementId.parse(operationId);
    return this.options.execution.run({ principal, permission: "settlements:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), operation = await context.joined.followups.operation(operationId);
      if (operation.status === "absent") { await this.refund(context, refundId); await this.finish(context); return { status: "unavailable" as const }; }
      if (operation.status !== "recorded" || operation.receipt.value.original.id !== refundId) throw new MultimodalError("operation_conflict", "原操作号不属于本退款后继办理");
      return { status: "recorded" as const, receipt: await this.receipt(context, operation.receipt) };
    });
  }
  confirm(principal: CorePrincipal, enterpriseId: string, refundId: string, input: unknown) {
    SettlementId.parse(refundId); const command = ConfirmRefundFollowup.parse(input),
      fingerprint = refundFollowupOperationFingerprint(principal.subjectId, enterpriseId, refundId, command);
    return this.options.execution.run({ principal, permission: "settlements:refund", purpose: "business", write: true }, async (store, access) => {
      const context = await this.context(principal, store, access, enterpriseId), prior = await context.joined.followups.operation(command.operationId);
      if (prior.status !== "absent") {
        if (prior.status !== "recorded" || prior.receipt.fingerprint !== fingerprint || prior.receipt.value.original.id !== refundId)
          throw new MultimodalError("operation_conflict", "原退款关联操作号已有其他内容");
        return this.receipt(context, prior.receipt);
      }
      await this.writeAuthority(context); await this.options.assertWriteIn(context, context.joined.native, command.operationId);
      const pair = await this.pair(context, refundId, command.successorId);
      if (pair.original.revision !== command.originalRevision || pair.successor.revision !== command.successorRevision || pair.sourceFingerprint !== command.sourceFingerprint)
        throw new MultimodalError("revision_conflict", "原退款或后继已变化，请保留说明重新准备");
      const value = assertRefundFollowup({ id: randomUUID(), tenantId: access.tenantId, enterpriseId, operationId: command.operationId,
        ...pair, evidence: command.evidence, confirmedBy: access.userId, confirmedAt: this.options.runner.clock().toISOString() });
      const stored = assertRefundFollowupReceipt({ operationId: command.operationId, enterpriseId, value, tenantId: access.tenantId,
        actorId: access.userId, audience: "operator", fingerprint, enterprise: context.enterprise });
      await this.finish(context, true); await context.joined.followups.append(value); await context.joined.followups.saveReceipt(stored);
      await this.finish(context, true); return this.receipt(context, stored);
    });
  }
  /** 财务结单在已核同Native内读取；不借原办理人、不返回资金金额或证据正文。 */
  async resolutionIn(input: SettlementContext, refund: Refund): Promise<RefundFollowupResolution> {
    const principal = input.access.principal; if (!principal) return denied();
    const context = await this.context(principal, input.store, input.access, input.enterprise.id), chain = await this.chain(context, refund.id);
    if (requestFingerprint(chain.original) !== requestFingerprint(refund)) settlementConflict("关闭读取与原失败退款版本不一致");
    await this.finish(context);
    return { fulfilled: chain.fulfilled, terminalId: chain.terminal.id,
      sourceFingerprint: requestFingerprint({ original: chain.original, links: chain.links, terminal: chain.terminal }) };
  }
}
