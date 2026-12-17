/** 原账单逐行往返及历史原收据。答复不生成减款，收尾只核原账的实际双方确认或真实零额撤回。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { ChargeAdjustmentSchema, SettlementExportSchema, SettlementId, StatementSchema, type SettlementPermission, type Statement } from "../contracts";
import { moneyCents, positiveMoney } from "../ledger";
import type { SettlementAccess, SettlementStore } from "../ports";
import { readObservedStatementPaymentIn } from "../statement-amounts";
import { ApplyStatementResolution, DecideStatementLines, RespondStatementLines, StatementDisputeActor, StatementDisputeEvent,
  StatementDisputeHistoryQuery, StatementDisputeReceipt, StatementDisputeRecord, StatementDisputeView,
  statementDisputeProjection, statementDisputePublicReceipt, StoredStatementDisputeReceipt, StatementVersionExport, StatementVersionExportQuery,
  type StatementDisputeAction, type StatementDisputeResolutionSource } from "./contracts";
import { assertStatementDispute, assertStatementDisputeReceipt, assertStatementDisputeTransition, disputeConflict, statementResolutionLines,
  statementResolutionMatches } from "./integrity";
import { assertDisputeStatement, assertStatementDisputeWrite, disputeDenied, disputeFinancialSource, statementDisputeContext } from "./authority";
import type { StatementDisputeContext, StatementDisputeOptions, StatementDisputeRepositories } from "./ports";

type FinancialSource = Awaited<ReturnType<typeof disputeFinancialSource>>;
const confirmedFor = (statement: Statement, expected: Statement["lines"]) => statement.state === "confirmed"
  && Boolean(statement.ownerConfirmation && statement.counterpartyConfirmation) && statementResolutionMatches(statement.lines, expected);
const isOriginalReplacement = (original: Statement, replacement: Statement) => original.state === "superseded" && replacement.id !== original.id
  && replacement.replacesId === original.id && replacement.tenantId === original.tenantId && replacement.enterpriseId === original.enterpriseId
  && replacement.counterpartyId === original.counterpartyId && replacement.direction === original.direction && replacement.currency === original.currency
  && requestFingerprint(replacement.seller) === requestFingerprint(original.seller) && requestFingerprint(replacement.buyer) === requestFingerprint(original.buyer);
const currentAmounts = (value: Statement, source: FinancialSource) => value.lines.every(line => {
  const fact = source.facts.find(item => item.charge.id === line.chargeId), snapshot = value.chargeSnapshots.find(item => item.chargeId === line.chargeId);
  return fact?.charge.state === "confirmed" && snapshot?.revision === fact.charge.revision
    && requestFingerprint(snapshot.amounts) === requestFingerprint(fact.amounts);
});
function resolutionFact(kind: StatementDisputeResolutionSource["kind"], { id, revision, amount, ownerConfirmation, counterpartyConfirmation }: Statement): StatementDisputeResolutionSource {
  return { kind, statement: { id, revision, amount, ownerConfirmation, counterpartyConfirmation } };
}

export class StatementDisputeService {
  constructor(private readonly options: StatementDisputeOptions) {}
  private async joined(context: StatementDisputeContext) {
    const native = this.options.nativeIn(context);
    if (!native || typeof native !== "object" || "$transaction" in native) return disputeDenied();
    const joined = await this.options.repositoriesIn(context, native);
    if (joined.native !== native || joined.store !== context.store || joined.tenantId !== context.access.tenantId || !joined.disputes) return disputeDenied();
    return joined;
  }
  private run<T>(principal: CorePrincipal, enterpriseId: string, customerId: string | null, permission: SettlementPermission,
    write: boolean, work: (context: StatementDisputeContext, joined: StatementDisputeRepositories) => Promise<T>, original = false) {
    SettlementId.parse(enterpriseId); if (customerId !== null) SettlementId.parse(customerId);
    return this.options.execution.run({ principal, permission: principal.audience === "client" ? "settlements:self" : permission,
      purpose: original ? "original_receipt" : "business", write, startsNewBusiness: false }, async (store, access) => {
      const context = await statementDisputeContext(this.options, principal, store, access, enterpriseId, customerId), joined = await this.joined(context);
      const result = await work(context, joined);
      await statementDisputeContext(this.options, principal, store, access, enterpriseId, customerId); return result;
    });
  }
  private async statement(context: StatementDisputeContext, id: string) {
    const value = await context.store.settlements.statement(context.enterprise.id, SettlementId.parse(id));
    if (!value || value.id !== id) return disputeDenied(); return assertDisputeStatement(context, this.options, value);
  }
  private async authority(context: StatementDisputeContext, record: StatementDisputeRecord) {
    assertStatementDispute(record); await assertDisputeStatement(context, this.options, record.basis);
    for (const line of record.lines) {
      const current = await context.store.settlements.adjustments(context.enterprise.id, line.chargeId);
      for (const credit of line.credits) {
        const original = current.find(item => item.id === credit.id);
        if (!original || requestFingerprint(original) !== requestFingerprint(credit)) return disputeDenied();
      }
    }
    if (record.result) { await assertDisputeStatement(context, this.options, record.result.original);
      if (record.result.replacement) await assertDisputeStatement(context, this.options, record.result.replacement); }
  }
  private async record(context: StatementDisputeContext, joined: StatementDisputeRepositories, id: string) {
    const value = await joined.disputes.get(context.enterprise.id, id);
    if (value) { if (value.id !== id) return disputeDenied(); await this.authority(context, value); }
    return value;
  }
  private async receipt(context: StatementDisputeContext, joined: StatementDisputeRepositories, input: StoredStatementDisputeReceipt) {
    assertStatementDisputeReceipt(input);
    if (input.actorId !== context.access.userId || input.audience !== context.principal.audience || input.tenantId !== context.access.tenantId
      || input.enterpriseId !== context.enterprise.id) return disputeDenied();
    const event = await joined.disputes.event(context.enterprise.id, input.record.id, input.record.revision);
    if (!event || event.operationId !== input.operationId || event.action !== input.action
      || requestFingerprint(event.record) !== requestFingerprint(input.record)) disputeConflict("原逐行对账收据缺少一致的不可变历史");
    await this.statement(context, input.record.id); await this.authority(context, input.record);
    return statementDisputePublicReceipt({ operationId: input.operationId, tenantId: input.tenantId, enterpriseId: input.enterpriseId,
      action: input.action, record: input.record });
  }
  private async replay(context: StatementDisputeContext, joined: StatementDisputeRepositories, operationId: string, fingerprint: string) {
    const existing = await joined.disputes.operation(operationId);
    if (existing.status === "absent") return;
    if (existing.status !== "recorded" || existing.receipt.fingerprint !== fingerprint)
      throw new MultimodalError("operation_conflict", "原操作号已用于其他办理，请核原结果");
    return this.receipt(context, joined, existing.receipt);
  }
  private fingerprint(context: StatementDisputeContext, id: string, action: StatementDisputeAction, command: unknown) {
    return requestFingerprint({ actorId: context.access.userId, audience: context.principal.audience, enterpriseId: context.enterprise.id,
      customerId: context.customerId, statementId: id, action, command });
  }
  private async current(context: StatementDisputeContext, joined: StatementDisputeRepositories, id: string,
    command: { expectedRevision: number; expectedStatementRevision: number; sourceFingerprint: string }) {
    const statement = await this.statement(context, id), previous = await this.record(context, joined, id);
    if ((previous?.revision ?? 0) !== command.expectedRevision || statement.revision !== command.expectedStatementRevision)
      throw new MultimodalError("revision_conflict", "原账单或逐行答复已变化，请重新读取");
    if (previous?.state === "applied") disputeConflict("已关联原账处理结果，后续真实异议须针对当前有效账单");
    const source = await disputeFinancialSource(context, this.options, previous?.basis ?? statement);
    if (source.fingerprint !== command.sourceFingerprint) throw new MultimodalError("revision_conflict", "原费用或调整已变化，请重新核对实际依据");
    return { statement, previous, source };
  }
  private async save(context: StatementDisputeContext, joined: StatementDisputeRepositories, record: StatementDisputeRecord,
    previous: StatementDisputeRecord | undefined, action: StatementDisputeAction, evidence: string, fingerprint: string, changed: readonly Statement[] = []) {
    assertStatementDisputeTransition(previous, record, action);
    await this.options.assertWriteIn(context, joined.native, { operationId: record.lastOperationId, action });
    const event = StatementDisputeEvent.parse({ statementId: record.id, revision: record.revision, operationId: record.lastOperationId, action, evidence, record });
    await joined.disputes.save(record, previous?.revision ?? 0, event);
    const receipt: StoredStatementDisputeReceipt = { ...StatementDisputeReceipt.parse({ operationId: record.lastOperationId,
      tenantId: record.tenantId, enterpriseId: record.enterpriseId, action, record }), actorId: context.access.userId,
      audience: context.principal.audience as "operator" | "client", fingerprint, enterprise: context.enterprise };
    await joined.disputes.saveReceipt(receipt); await this.options.changedIn?.(context, record, changed);
    return this.receipt(context, joined, receipt);
  }
  private stamp(context: StatementDisputeContext, previous: StatementDisputeRecord | undefined, id: string, operationId: string) {
    return { ...this.options.runner.stamp(context, previous), id, lastOperationId: operationId };
  }
  private async resolutionSource(context: StatementDisputeContext, statement: Statement, record: StatementDisputeRecord, source: FinancialSource) {
    if (!record.counterpartyConfirmation || record.acceptedSourceFingerprint !== source.fingerprint) return null;
    const expected = statementResolutionLines(record);
    if (!expected.length) return ["pending", "disputed", "confirmed", "superseded"].includes(statement.state)
      && source.facts.every(fact => moneyCents(fact.amounts.gross) === 0n) ? resolutionFact("withdraw", statement) : null;
    if (confirmedFor(statement, expected) && currentAmounts(statement, source)) return resolutionFact("original", statement);
    if (statement.state !== "superseded") return null;
    // 每份准确替代都包含首笔非零认可费用；沿原账单明细索引寻找直接后继，不扫描全企业账单。
    const candidates = (await context.store.settlements.statementsForCharge(context.enterprise.id, expected[0].chargeId))
      .filter(row => row.replacesId === statement.id && row.state === "confirmed");
    if (candidates.length !== 1) return null;
    const replacement = candidates[0];
    if (!isOriginalReplacement(statement, replacement) || !confirmedFor(replacement, expected) || !currentAmounts(replacement, source)) return null;
    try { await assertDisputeStatement(context, this.options, replacement); }
    catch (error) { if (error instanceof MultimodalError && (error.code === "denied" || error.code === "not_found")) return null; throw error; }
    return resolutionFact("replacement", replacement);
  }
  view(principal: CorePrincipal, enterpriseId: string, id: string, customerId: string | null = null, input: unknown = {}) {
    SettlementId.parse(id); const query = StatementDisputeHistoryQuery.parse(input);
    return this.run(principal, enterpriseId, customerId, "settlements:read", false, async (context, joined) => {
      const statement = await this.statement(context, id), record = await this.record(context, joined, id);
      const source = await disputeFinancialSource(context, this.options, record?.basis ?? statement);
      const history = await joined.disputes.history(enterpriseId, id, query.offset, query.limit);
      const total = record?.revision ?? 0;
      if (history.total !== total || history.rows.length !== Math.min(query.limit, Math.max(0, total - query.offset)))
        disputeConflict("原逐行对账历史缺少完整修订或准确分页");
      for (const [index, raw] of history.rows.entries()) { const event = StatementDisputeEvent.parse(raw); await this.authority(context, event.record);
        if (!record || event.statementId !== id || event.record.id !== id || event.record.revision !== event.revision
          || event.record.lastOperationId !== event.operationId || event.revision !== total - query.offset - index
          || requestFingerprint(event.record.basis) !== requestFingerprint(record.basis))
          disputeConflict("原逐行对账历史与当前对象不一致"); }
      const payment = query.payment ? await readObservedStatementPaymentIn(context, statement, joined.disputes, source.charges) : undefined;
      const resolutionSource = principal.audience === "operator" && record?.state === "agreed"
        ? await this.resolutionSource(context, statement, record, source) : undefined;
      return StatementDisputeView.parse({ statement: { id: statement.id, tenantId: statement.tenantId, enterpriseId, counterpartyId: statement.counterpartyId,
        direction: statement.direction, currency: statement.currency, amount: statement.amount, revision: statement.revision, state: statement.state,
        lines: statement.lines, chargeSnapshots: statement.chargeSnapshots }, record: record ? statementDisputeProjection(record) : null,
        sourceFingerprint: source.fingerprint, sourceUpdatedAt: source.sourceUpdatedAt,
        ...(resolutionSource !== undefined ? { resolutionSource } : {}),
        ...(query.payment ? { payment: payment ?? null } : {}),
        history: { total: history.total, rows: history.rows.map(event => ({ revision: event.revision, operationId: event.operationId,
          action: event.action, evidence: event.evidence, record: statementDisputeProjection(event.record) })) } });
    });
  }
  exportStatement(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    SettlementId.parse(id); const { expectedRevision } = StatementVersionExportQuery.parse(input);
    return this.run(principal, enterpriseId, null, "settlements:read", false, async (context, joined) => {
      const statement = await this.statement(context, id);
      if (statement.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "账单版本已变化，请重新读取后再导出");
      const payment = await readObservedStatementPaymentIn(context, statement, joined.disputes);
      const value = StatementVersionExport.parse({ documentType: "企业原账单", cutoff: this.options.runner.clock().toISOString(), statement, payment });
      return SettlementExportSchema.parse({ fileName: `multimodal-statement-${statement.id}-v${statement.revision}.json`, mediaType: "application/json",
        content: JSON.stringify(value, null, 2) });
    });
  }
  decide(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, customerId: string | null = null) {
    SettlementId.parse(id); const command = DecideStatementLines.parse(input);
    return this.run(principal, enterpriseId, customerId, "settlements:reconcile", true, async (context, joined) => {
      const fingerprint = this.fingerprint(context, id, "decide", command), replay = await this.replay(context, joined, command.operationId, fingerprint);
      if (replay) return replay;
      await assertStatementDisputeWrite(context, this.options, "settlements:reconcile");
      const { statement, previous, source } = await this.current(context, joined, id, command);
      if (!["pending", "disputed", "confirmed"].includes(statement.state)) disputeConflict("只能针对原已提交账单登记本次认可或真实异议");
      const basis = previous?.basis ?? statement;
      if (new Set(command.lines.map(line => line.chargeId)).size !== command.lines.length || command.lines.length !== basis.lines.length
        || command.lines.some(line => !basis.lines.some(item => item.chargeId === line.chargeId))) disputeConflict("须逐行明确办理，不能重复、遗漏或加入其他费用");
      const now = this.options.runner.clock().toISOString();
      const customer = context.customerId ? await context.store.directory.party(enterpriseId, context.customerId) : undefined;
      if (context.principal.audience === "operator" && (!command.confirmedName || !command.confirmedAt)) disputeConflict("代登记对方认可或异议须有实际对方名称及发生时间");
      if (context.principal.audience === "client" && (command.confirmedName || command.confirmedAt)) disputeConflict("客户办理人及发生时间使用原当前会话，不接受代登记字段");
      const actor = StatementDisputeActor.parse({ actorId: context.access.userId, method: context.customerId ? "client_member" : "external_evidence",
        name: customer?.legalName ?? command.confirmedName, at: context.customerId ? now : command.confirmedAt, evidence: command.evidence });
      if (Date.parse(actor.at) > Date.parse(now) || Date.parse(actor.at) < Date.parse(basis.createdAt)) disputeConflict("本次认可或异议的实际时间不符");
      const lines = basis.lines.map(original => {
        const old = previous?.lines.find(line => line.chargeId === original.chargeId), decision = command.lines.find(line => line.chargeId === original.chargeId)!;
        const currentAmount = old?.currentAmount ?? original.amount;
        if (moneyCents(decision.acceptedAmount) > moneyCents(currentAmount)) disputeConflict("认可额不能超过该行当前原额减真实冲减后的金额");
        return { chargeId: original.chargeId, originalAmount: original.amount, currentAmount, acceptedAmount: decision.acceptedAmount,
          disputedAmount: positiveMoney(moneyCents(currentAmount) - moneyCents(decision.acceptedAmount)), evidence: decision.evidence,
          decisionBy: actor, response: null, credits: old?.credits ?? [] };
      });
      const agreed = lines.every(line => line.disputedAmount === "0.00"), changed: Statement[] = [];
      await this.options.assertWriteIn(context, joined.native, { operationId: command.operationId, action: "decide" });
      if (!agreed && statement.state === "pending") {
        const value = StatementSchema.parse({ ...statement, ...this.options.runner.stamp(context, statement), state: "disputed", dispute: command.evidence });
        await context.store.settlements.saveStatement(value, statement.revision); changed.push(value);
      }
      const record = StatementDisputeRecord.parse({ ...this.stamp(context, previous, id, command.operationId), basis, lines,
        state: agreed ? "agreed" : "disputed", counterpartyConfirmation: agreed ? actor : null,
        acceptedSourceFingerprint: agreed ? source.fingerprint : null, result: null });
      return this.save(context, joined, record, previous, "decide", command.evidence, fingerprint, changed);
    });
  }
  respond(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    if (principal.audience !== "operator") return disputeDenied(); SettlementId.parse(id); const command = RespondStatementLines.parse(input);
    return this.run(principal, enterpriseId, null, "settlements:reconcile", true, async (context, joined) => {
      const fingerprint = this.fingerprint(context, id, "respond", command), replay = await this.replay(context, joined, command.operationId, fingerprint);
      if (replay) return replay;
      await assertStatementDisputeWrite(context, this.options, "settlements:reconcile");
      const { statement, previous, source } = await this.current(context, joined, id, command);
      if (!previous || !["disputed", "answered"].includes(previous.state) || !["pending", "disputed", "confirmed"].includes(statement.state))
        disputeConflict("须先有原逐行异议，再由责任财务答复");
      if (new Set(command.lines.map(line => line.chargeId)).size !== command.lines.length) disputeConflict("本次答复费用行不能重复");
      const lines = previous!.lines.map(line => ({ ...line, credits: [...line.credits] }));
      for (const answer of command.lines) {
        const line = lines.find(item => item.chargeId === answer.chargeId);
        if (!line || line.disputedAmount === "0.00" || line.response) disputeConflict("只能答复仍待处理的原争议行；再次异议须由对方明确提出");
        if ((answer.decision === "uphold") !== (answer.adjustmentIds.length === 0) || new Set(answer.adjustmentIds).size !== answer.adjustmentIds.length)
          disputeConflict("维持只登记解释，冲减或撤回须关联唯一原调整");
        const fact = source.facts.find(item => item.charge.id === answer.chargeId)!;
        const snapshot = previous!.basis.chargeSnapshots.find(item => item.chargeId === answer.chargeId);
        for (const adjustmentId of answer.adjustmentIds) {
          const raw = fact.adjustments.find(item => item.id === adjustmentId), owner = await joined.disputes.adjustmentOwner(enterpriseId, adjustmentId);
          if (!raw || raw.kind !== "credit" || owner || line!.credits.some(item => item.id === adjustmentId)) disputeConflict("冲减须引用尚未归入其他答复的本行实际冲减记录");
          const credit = ChargeAdjustmentSchema.parse(raw);
          if (!snapshot || credit.tenantId !== context.access.tenantId || credit.enterpriseId !== enterpriseId || credit.chargeId !== line!.chargeId
            || credit.revision !== 1 || Date.parse(credit.createdAt) < Date.parse(snapshot!.sourceUpdatedAt)) disputeConflict("冲减缺少原费用快照及其后的真实调整依据");
          line!.credits.push(credit);
        }
        const reduction = line!.credits.reduce((sum, item) => sum + moneyCents(item.amounts.gross), 0n);
        const currentAmount = moneyCents(line!.originalAmount) - reduction;
        if (currentAmount < moneyCents(line!.acceptedAmount) || reduction > 0n && (!snapshot
          || reduction > moneyCents(snapshot!.amounts.gross) - moneyCents(fact.amounts.gross))) disputeConflict("真实冲减不能侵占已认可部分或重复使用原费用已计入的冲减");
        line!.currentAmount = positiveMoney(currentAmount); line!.disputedAmount = positiveMoney(currentAmount - moneyCents(line!.acceptedAmount));
        if (answer.decision === "withdraw" && currentAmount !== 0n) disputeConflict("撤回整行须由原账真实冲减到零，不能靠说明撤销费用");
        line!.response = { kind: answer.decision, adjustmentIds: answer.adjustmentIds,
          actor: StatementDisputeActor.parse({ actorId: context.access.userId, method: "member", name: command.handlerName,
            at: this.options.runner.clock().toISOString(), evidence: answer.evidence }) };
      }
      const answered = lines.every(line => line.disputedAmount === "0.00" || line.response);
      const record = StatementDisputeRecord.parse({ ...previous!, ...this.stamp(context, previous, id, command.operationId), lines,
        state: answered ? "answered" : "disputed", counterpartyConfirmation: null, acceptedSourceFingerprint: null });
      return this.save(context, joined, record, previous, "respond", command.evidence, fingerprint);
    });
  }
  apply(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    if (principal.audience !== "operator") return disputeDenied(); SettlementId.parse(id); const command = ApplyStatementResolution.parse(input);
    return this.run(principal, enterpriseId, null, "settlements:confirm", true, async (context, joined) => {
      const fingerprint = this.fingerprint(context, id, "apply", command), replay = await this.replay(context, joined, command.operationId, fingerprint);
      if (replay) return replay;
      await assertStatementDisputeWrite(context, this.options, "settlements:confirm");
      const { statement, previous, source } = await this.current(context, joined, id, command);
      if (!previous || previous.state !== "agreed" || !previous.counterpartyConfirmation || previous.acceptedSourceFingerprint !== source.fingerprint)
        disputeConflict("须由对方明确认可当前准确结果，费用变化后不能沿用旧认可");
      const expected = statementResolutionLines(previous!);
      let original = statement, replacement: Statement | null = null; const changed: Statement[] = [];
      if (command.replacementId) {
        replacement = await this.statement(context, command.replacementId);
        if (!expected.length || !isOriginalReplacement(statement, replacement) || !confirmedFor(replacement, expected))
          disputeConflict("须关联本双方、准确认可金额且已实际双方确认的原替代账单");
      } else if (expected.length === 0) {
        if (source.facts.some(fact => moneyCents(fact.amounts.gross) !== 0n)) disputeConflict("整单撤回须核原费用真实净额全部为零");
        if (statement.state !== "superseded") {
          if (!["pending", "disputed", "confirmed"].includes(statement.state)) disputeConflict("原账单不能直接撤回");
          await this.options.assertWriteIn(context, joined.native, { operationId: command.operationId, action: "apply" });
          original = StatementSchema.parse({ ...statement, ...this.options.runner.stamp(context, statement), state: "superseded" });
          await context.store.settlements.saveStatement(original, statement.revision); changed.push(original);
        }
      } else if (!confirmedFor(statement, expected)) disputeConflict("请先在原账单流程完成准确金额的双方确认或替代，再关联实际结果");
      const effective = replacement ?? original;
      if (expected.length && !currentAmounts(effective, source)) disputeConflict("原已确认处理账单缺少当前准确费用版本，须沿原账单再核");
      const stamp = this.stamp(context, previous, id, command.operationId);
      const record = StatementDisputeRecord.parse({ ...previous!, ...stamp, state: "applied", result: { original, replacement,
        handledBy: { actorId: context.access.userId, method: "member", name: command.confirmedName, at: stamp.updatedAt, evidence: command.evidence } } });
      return this.save(context, joined, record, previous, "apply", command.evidence, fingerprint, changed);
    });
  }
  /** 中心统一原号入口参加已持有的Native；当前复权与历史核对不重开执行器、不重算原金额。 */
  async receiptIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, input: StoredStatementDisputeReceipt) {
    const stored = StoredStatementDisputeReceipt.parse(input);
    const customerId = principal.audience === "client" ? stored.record.basis.counterpartyId : null;
    const context = await statementDisputeContext(this.options, principal, store, access, stored.enterpriseId, customerId);
    const joined = await this.joined(context), result = await this.receipt(context, joined, stored);
    await statementDisputeContext(this.options, principal, store, access, stored.enterpriseId, customerId);
    return result;
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, operationId: string, customerId: string | null = null) {
    SettlementId.parse(operationId);
    return this.run(principal, enterpriseId, customerId, "settlements:read", false, async (context, joined) => {
      const existing = await joined.disputes.operation(operationId);
      if (existing.status !== "recorded" || existing.receipt.actorId !== context.access.userId) return { status: "unavailable" } as const;
      return { status: "recorded", receipt: await this.receipt(context, joined, existing.receipt) } as const;
    }, true);
  }
}
export function createStatementDisputeService(options: StatementDisputeOptions): StatementDisputeService { return new StatementDisputeService(options); }
