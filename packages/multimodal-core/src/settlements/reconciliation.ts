/** 对账建议在原企业事务中固化来源与确定性候选；只保存准备稿，不确认到账、占用或核销。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { ReconciliationDraftSchema, ReconciliationDraftView, SaveReconciliationDraft, SettlementQuery, type AllocateMoney, type ReconciliationDraft } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import type { SettlementChargeService } from "./charges";
import type { SettlementMoneyService } from "./money";
import { moneyCents, positiveMoney, settlementConflict } from "./ledger";
import { allocationDebtHeld, paymentDebtHeld } from "./payment-orders/rules";
import { assertSettlementReceiptAuthority } from "./receipt-authority";
import { assertChargeDetailRead, assertMovementDetailRead } from "./read-authority";
import { readSettlementScopeIn } from "./list-scope/service";
import { readStatementDisputeCoverageIn } from "./statement-disputes/exposure";
import type { StatementDisputeRepository } from "./statement-disputes/ports";
import { activeStatement, readStatementPaymentBasisIn } from "./statement-amounts";
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export class SettlementReconciliationService {
  constructor(private readonly runner: SettlementContextRunner, private readonly charges: SettlementChargeService, private readonly money: SettlementMoneyService) {}
  private async sources(context: SettlementContext, input: Pick<ReconciliationDraft, "movementId" | "chargeIds" | "statementId">) {
    const source = await this.money.detailIn(context, input.movementId), details = [];
    if (source.movement.claim) await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "movement", value: source.movement, evidence: source.movement.voucherEvidence });
    await assertMovementDetailRead(context, this.runner.sources, source);
    const ledger = context.store.settlements, repository = ledger.paymentOrders;
    const statement = input.statementId ? await ledger.statement(context.enterprise.id, input.statementId) : undefined;
    if (statement) await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "statement", value: statement, evidence: statement.evidence });
    const disputes = (context.store as typeof context.store & { statementDisputes?: StatementDisputeRepository }).statementDisputes;
    for (const id of [...input.chargeIds].sort()) {
      const detail = await this.charges.detailIn(context, id), charge = detail.charge;
      if (charge.source.kind === "claim") await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "charge", value: charge, adjustment: null, evidence: charge.evidence });
      await assertChargeDetailRead(context, this.runner.sources, detail);
      const orders = charge.direction === "receivable" ? await repository.debtOrders(context.enterprise.id, charge.business.id, charge.id) : [];
      const plans = charge.direction === "payable" ? await repository.debtPlans(context.enterprise.id, charge.id) : [];
      if (orders.some(value => value.tenantId !== context.access.tenantId) || plans.some(value => value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id))
        throw new MultimodalError("denied", "对账债务占用越出原企业范围");
      // 与正式核销使用同一占额算法；准备不占额，也不能建议侵占已确认待付或unknown的债务。
      const held = charge.direction === "receivable" ? paymentDebtHeld(orders, context.enterprise.id, charge.business.id, charge.id) : allocationDebtHeld(plans, charge.id);
      const coverage = disputes ? await readStatementDisputeCoverageIn(context, disputes, charge, input.statementId ?? undefined) : null;
      if (!disputes) {
        const statements = await context.store.settlements.statementsForCharge(context.enterprise.id, charge.id);
        if (statements.some(value => ["disputed", "superseded"].includes(value.state)))
          settlementConflict("尚未取得原逐行认可，不能为争议或替代账单准备核销建议");
      }
      const statementPayment = statement && activeStatement(statement) && statement.lines.some(value => value.chargeId === charge.id)
        ? await readStatementPaymentBasisIn(ledger, charge, statement, detail.allocations, orders, charge.direction === "payable" ? held : 0n) : null;
      details.push({ ...detail, coverage, statementPayment, debtHeld: positiveMoney(held), debtSources: [...orders, ...plans]
        .map(value => ({ id: value.id, revision: value.revision })).sort((left, right) => left.id.localeCompare(right.id)) });
    }
    const purpose = source.movement.state === "confirmed" ? await this.money.prepaidFundingIn(context, source) : null;
    const usesPrepaid = source.movement.kind === "receipt" && !source.movement.claim;
    const purposeSource = purpose && usesPrepaid ? await this.runner.sources.prepaid!.funding(context, source.movement.id) : null;
    if (purpose && usesPrepaid && (!purposeSource || purposeSource.movementId !== source.movement.id || !/^[a-f0-9]{64}$/.test(purposeSource.sourceFingerprint)
      || purposeSource.purposeHeldAmount !== purpose.purposeHeldAmount || purposeSource.availableUnallocatedAmount !== purpose.availableUnallocatedAmount
      || purposeSource.availableForRefund !== purpose.availableForRefund)) settlementConflict("预收用途来源已变化，请重新读取原款项后准备对账");
    // 银行余额保留原义；建议只使用本合同未结转余额，并绑定用途版本，不能建议侵占通用预收。
    const availableAmount = purpose?.availableUnallocatedAmount ?? source.balance.availableAmount;
    return { source, details, statement, sourceFingerprint: fingerprint({ movement: { id: source.movement.id, revision: source.movement.revision,
      state: source.movement.state, balance: source.balance, funding: source.funding }, purpose: purposeSource, statement: statement ?? null,
      charges: details.map(detail => ({ id: detail.charge.id, revision: detail.charge.revision, state: detail.charge.state, balance: detail.balance,
        debtHeld: detail.debtHeld, debtSources: detail.debtSources, coverage: detail.coverage,
        ...(detail.statementPayment ? { statementPayment: detail.statementPayment.sourceFingerprint } : {}) })) }), availableAmount };
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, async context =>
      context.store.settlements.reconciliationDrafts(enterpriseId, query, await readSettlementScopeIn(context, this.runner.sources)));
  }
  private async originalIn(context: SettlementContext, id: string) {
    const draft = await context.store.settlements.reconciliationDraft(context.enterprise.id, id);
    if (!draft) throw new MultimodalError("not_found", "原对账建议草稿不存在或不可见");
    if (draft.id !== id || draft.tenantId !== context.access.tenantId || draft.enterpriseId !== context.enterprise.id)
      throw new MultimodalError("denied", "对账建议越出当前企业范围");
    await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "reconciliation", value: draft });
    return draft;
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id); return this.runner.read(principal, enterpriseId, async context => {
      const draft = await this.originalIn(context, id);
      const current = await this.sources(context, draft);
      return ReconciliationDraftView.parse({ draft, sourceChanged: current.sourceFingerprint !== draft.sourceFingerprint,
        currentSourceFingerprint: current.sourceFingerprint, humanAction: "核对到账及费用依据后到原财务页面办理" });
    });
  }
  /** 建议转核销在原写事务中重新核对；人工可选少付或少核几行。 */
  async assertAllocationIn(context: SettlementContext, command: typeof AllocateMoney._type) {
    const reference = command.reconciliation;
    if (!reference) return null;
    await this.runner.authorize(context, "settlements:read");
    const draft = await this.originalIn(context, reference.id);
    if (draft.movementId !== command.movementId || draft.movementState !== "confirmed" || draft.sourceFingerprint !== reference.sourceFingerprint)
      settlementConflict("本次核销须关联已核实款项的准确原对账建议");
    const current = await this.sources(context, draft);
    if (current.sourceFingerprint !== reference.sourceFingerprint || draft.statementId && (!current.statement
      || !["pending", "disputed", "confirmed"].includes(current.statement.state)))
      settlementConflict("原对账建议或逐行认可范围已有变化，请重新准备核对");
    const proposed = new Map(draft.candidates.map(line => [line.chargeId, moneyCents(line.proposedAmount)]));
    if (command.lines.some(line => moneyCents(line.amount) > (proposed.get(line.chargeId) ?? 0n)))
      settlementConflict("本次核销超出原建议费用或其可核销金额");
    return draft.statementId;
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveReconciliationDraft.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:prepare", "reconciliation-draft-save", parsed, async context => {
      if (new Set(parsed.chargeIds).size !== parsed.chargeIds.length) settlementConflict("对账候选费用不能重复");
      if (parsed.replacesId) {
        const previous = await context.store.settlements.reconciliationDraft(enterpriseId, parsed.replacesId);
        if (!previous || previous.movementId !== parsed.movementId) settlementConflict("新建议须关联本企业同一原款项的准备稿");
        await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "reconciliation", value: previous! });
      }
      const { source, details, statement, sourceFingerprint, availableAmount } = await this.sources(context, parsed), movement = source.movement;
      if (movement.state === "rejected") settlementConflict("已拒绝的原凭证不能作为核销建议依据");
      const direction = movement.kind === "receipt" ? "receivable" : "payable";
      if (parsed.statementId && (!statement || statement.counterpartyId !== movement.counterpartyId || statement.direction !== direction
        || statement.currency !== movement.currency || !["pending", "disputed", "confirmed"].includes(statement.state)))
        settlementConflict("对账建议须引用同交易双方、币种和方向的原有效账单");
      let remaining = moneyCents(availableAmount); const candidates: ReconciliationDraft["candidates"] = [];
      for (const detail of details) {
        const charge = detail.charge, statementLine = statement?.lines.find(line => line.chargeId === charge.id);
        if (charge.counterpartyId !== movement.counterpartyId || charge.direction !== direction || charge.currency !== movement.currency || charge.state !== "confirmed")
          settlementConflict("候选须为同主体同币种同方向的已确认实际费用");
        if (movement.business && (charge.business.kind !== movement.business.kind || charge.business.id !== movement.business.id))
          settlementConflict("绑定原合同的款项不能为另一合同费用准备核销建议");
        if ((charge.source.kind === "claim" || movement.claim) && (!movement.claim || charge.source.kind !== "claim" || charge.source.id !== movement.claim.id))
          settlementConflict("理赔核对候选只能属于同一赔付或追偿，不能冲抵运输价款");
        if (statement && !statementLine) settlementConflict("所选候选不属于原引用账单");
        const unheld = (detail.balance.outstandingGross.startsWith("-") ? 0n : moneyCents(detail.balance.outstandingGross)) - moneyCents(detail.debtHeld);
        const outstanding = unheld > 0n ? unheld : 0n;
        const bill = detail.statementPayment;
        let ceiling = bill && bill.available < outstanding ? bill.available : outstanding;
        let acceptance = "";
        if (detail.coverage?.exposure.resolutionPending) {
          const coverage = detail.coverage, gross = moneyCents(coverage.exposure.uncontestedGross);
          if (statement && coverage.statementAcceptedGross === null) settlementConflict("原争议账单缺少准确费用认可范围");
          const accepted = coverage.statementAcceptedGross === null ? gross : moneyCents(coverage.statementAcceptedGross);
          // 同时受全费用和原账单的无争议部分限制；有明确归属的其他账单不扣本行额度。
          const feeLimit = gross - moneyCents(detail.balance.settledGross) - moneyCents(detail.debtHeld);
          const billLimit = bill ? accepted - bill.used : feeLimit;
          const limit = billLimit < feeLimit ? billLimit : feeLimit;
          const availableAccepted = limit > 0n ? limit : 0n;
          if (availableAccepted < ceiling) ceiling = availableAccepted;
          acceptance = `；争议尚未办结，仅建议剩余已认可范围${positiveMoney(availableAccepted)}元，争议部分保留`;
        }
        const proposed = ceiling < remaining ? ceiling : remaining;
        candidates.push({ chargeId: charge.id, chargeRevision: charge.revision, business: charge.business, outstandingAmount: detail.balance.outstandingGross,
          proposedAmount: positiveMoney(proposed), statementAmount: statementLine?.amount ?? null,
          reason: movement.state !== "confirmed" ? "原款项尚未确认，无可核销资金，仅保留核对候选"
            : `同主体同币种，已扣原待付或分配占用${detail.debtHeld}元${bill ? `；本账单行剩余${positiveMoney(bill.available)}元` : ""}，不超过费用未清额${acceptance}；待人工核实` });
        remaining -= proposed;
      }
      const { operationId: _operationId, ...fields } = parsed;
      const value = ReconciliationDraftSchema.parse({ ...fields, ...this.runner.stamp(context), state: "draft", currency: "CNY", counterpartyId: movement.counterpartyId,
        direction, movementRevision: movement.revision, movementState: movement.state, statementRevision: statement?.revision ?? null,
        availableAmount, unmatchedAmount: positiveMoney(remaining), candidates, sourceFingerprint });
      await context.store.settlements.appendReconciliationDraft(value); return { kind: "reconciliation", value };
    });
  }
}
