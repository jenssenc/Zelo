/** 对账建议在原企业事务中固化来源与确定性候选；只保存准备稿，不确认到账、占用或核销。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { ReconciliationDraftSchema, ReconciliationDraftView, SaveReconciliationDraft, SettlementQuery, type ReconciliationDraft } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import type { SettlementChargeService } from "./charges";
import type { SettlementMoneyService } from "./money";
import { moneyCents, positiveMoney, settlementConflict } from "./ledger";
const fingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export class SettlementReconciliationService {
  constructor(private readonly runner: SettlementContextRunner, private readonly charges: SettlementChargeService, private readonly money: SettlementMoneyService) {}
  private async sources(context: SettlementContext, input: Pick<ReconciliationDraft, "movementId" | "chargeIds" | "statementId">) {
    const source = await this.money.detailIn(context, input.movementId), details = [];
    for (const id of [...input.chargeIds].sort()) details.push(await this.charges.detailIn(context, id));
    const statement = input.statementId ? await context.store.settlements.statement(context.enterprise.id, input.statementId) : undefined;
    return { source, details, statement, sourceFingerprint: fingerprint({ movement: { id: source.movement.id, revision: source.movement.revision,
      state: source.movement.state, balance: source.balance }, statement: statement ?? null,
      charges: details.map(detail => ({ id: detail.charge.id, revision: detail.charge.revision, state: detail.charge.state, balance: detail.balance })) }) };
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, context => context.store.settlements.reconciliationDrafts(enterpriseId, query));
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id); return this.runner.read(principal, enterpriseId, async context => {
      const draft = await context.store.settlements.reconciliationDraft(enterpriseId, id);
      if (!draft) throw new MultimodalError("not_found", "原对账建议草稿不存在或不可见");
      const current = await this.sources(context, draft);
      return ReconciliationDraftView.parse({ draft, sourceChanged: current.sourceFingerprint !== draft.sourceFingerprint,
        currentSourceFingerprint: current.sourceFingerprint, humanAction: "核对到账及费用依据后到原财务页面办理" });
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveReconciliationDraft.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:prepare", "reconciliation-draft-save", parsed, async context => {
      if (new Set(parsed.chargeIds).size !== parsed.chargeIds.length) settlementConflict("对账候选费用不能重复");
      if (parsed.replacesId) {
        const previous = await context.store.settlements.reconciliationDraft(enterpriseId, parsed.replacesId);
        if (!previous || previous.movementId !== parsed.movementId) settlementConflict("新建议须关联本企业同一原款项的准备稿");
      }
      const { source, details, statement, sourceFingerprint } = await this.sources(context, parsed), movement = source.movement;
      if (movement.state === "rejected") settlementConflict("已拒绝的原凭证不能作为核销建议依据");
      const direction = movement.kind === "receipt" ? "receivable" : "payable";
      if (parsed.statementId && (!statement || statement.counterpartyId !== movement.counterpartyId || statement.direction !== direction
        || statement.currency !== movement.currency || statement.state === "superseded")) settlementConflict("账单与原款项须属于同一交易双方、币种和方向");
      let remaining = moneyCents(source.balance.availableAmount); const candidates: ReconciliationDraft["candidates"] = [];
      for (const detail of details) {
        const charge = detail.charge, statementLine = statement?.lines.find(line => line.chargeId === charge.id);
        if (charge.counterpartyId !== movement.counterpartyId || charge.direction !== direction || charge.currency !== movement.currency || charge.state !== "confirmed")
          settlementConflict("候选须为同主体同币种同方向的已确认实际费用");
        if (statement && !statementLine) settlementConflict("所选候选不属于原引用账单");
        const outstanding = detail.balance.outstandingGross.startsWith("-") ? 0n : moneyCents(detail.balance.outstandingGross);
        const ceiling = statementLine && moneyCents(statementLine.amount) < outstanding ? moneyCents(statementLine.amount) : outstanding;
        const proposed = ceiling < remaining ? ceiling : remaining;
        candidates.push({ chargeId: charge.id, chargeRevision: charge.revision, business: charge.business, outstandingAmount: detail.balance.outstandingGross,
          proposedAmount: positiveMoney(proposed), statementAmount: statementLine?.amount ?? null,
          reason: movement.state !== "confirmed" ? "原款项尚未确认，无可核销资金，仅保留核对候选" : "同主体同币种，按稳定费用编号顺序且不超过原账单行及费用未清额；待人工核实" });
        remaining -= proposed;
      }
      const { operationId: _operationId, ...fields } = parsed;
      const value = ReconciliationDraftSchema.parse({ ...fields, ...this.runner.stamp(context), state: "draft", currency: "CNY", counterpartyId: movement.counterpartyId,
        direction, movementRevision: movement.revision, movementState: movement.state, statementRevision: statement?.revision ?? null,
        availableAmount: source.balance.availableAmount, unmatchedAmount: positiveMoney(remaining), candidates, sourceFingerprint });
      await context.store.settlements.appendReconciliationDraft(value); return { kind: "reconciliation", value };
    });
  }
}
