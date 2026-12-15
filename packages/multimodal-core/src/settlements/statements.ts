/** 双方对账独立于资金核销；提交占有效归集额度，替代与释放原归集在同一事务，保留原账单。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { ConfirmStatement, DisputeStatement, SaveStatement, SettlementQuery, StatementSchema, SubmitStatement, type LegalPartySnapshot, type SettlementResult, type Statement } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import { chargeAmounts, moneyCents, positiveMoney, requirePositiveAmount, settlementConflict } from "./ledger";
export class SettlementStatementService {
  constructor(private readonly runner: SettlementContextRunner) {}
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, ({ store }) => store.settlements.statements(enterpriseId, query));
  }
  async find(context: SettlementContext, id: string) {
    Id.parse(id); const value = await context.store.settlements.statement(context.enterprise.id, id);
    if (!value) throw new MultimodalError("not_found", "对账单不存在或不可见"); return value;
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.runner.read(principal, enterpriseId, context => this.find(context, id)); }
  private async validate(context: SettlementContext, input: Pick<Statement, "counterpartyId" | "direction" | "currency" | "lines" | "replacesId">, id?: string) {
    if (new Set(input.lines.map(value => value.chargeId)).size !== input.lines.length) settlementConflict("账单费用行不能重复");
    let seller: LegalPartySnapshot | undefined, buyer: LegalPartySnapshot | undefined, total = 0n;
    const identity = (party: LegalPartySnapshot) => JSON.stringify([party.kind, party.legalName, party.registrationCode, party.enterpriseId, party.directoryPartyId]);
    for (const line of input.lines) {
      requirePositiveAmount(line.amount);
      const charge = await context.store.settlements.charge(context.enterprise.id, line.chargeId);
      if (!charge || charge.state !== "confirmed" || charge.counterpartyId !== input.counterpartyId || charge.direction !== input.direction || charge.currency !== input.currency) settlementConflict("对账单须为同一企业、对方、币种及方向的已确认费用");
      if (seller && identity(seller) !== identity(charge!.seller) || buyer && identity(buyer) !== identity(charge!.buyer)) settlementConflict("账单不能混合不同实际销购主体");
      seller = charge!.seller; buyer = charge!.buyer;
      const amounts = chargeAmounts(charge!, await context.store.settlements.adjustments(context.enterprise.id, charge!.id));
      const assigned = (await context.store.settlements.statementsForCharge(context.enterprise.id, charge!.id))
        .filter(value => value.id !== id && value.id !== input.replacesId && ["pending", "disputed", "confirmed"].includes(value.state))
        .flatMap(value => value.lines).filter(value => value.chargeId === line.chargeId).reduce((sum, value) => sum + moneyCents(value.amount), 0n);
      if (assigned + moneyCents(line.amount) > moneyCents(amounts.gross)) settlementConflict("同一费用在有效账单中的归集超过实际确认金额");
      total += moneyCents(line.amount);
    }
    if (!seller || !buyer) settlementConflict("对账单缺少实际费用");
    if (input.replacesId) {
      const previous = await this.find(context, input.replacesId);
      if (!["pending", "disputed", "confirmed"].includes(previous.state) || previous.counterpartyId !== input.counterpartyId || previous.direction !== input.direction
        || identity(previous.seller) !== identity(seller!) || identity(previous.buyer) !== identity(buyer!)) settlementConflict("替代须关联同一交易双方的原有效账单");
    }
    return { seller: seller!, buyer: buyer!, amount: positiveMoney(total) };
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveStatement.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:reconcile", "statement-save", parsed, async context => {
      const previous = parsed.id ? await this.find(context, parsed.id) : undefined; this.runner.expected(previous, parsed.expectedRevision);
      if (previous && previous.state !== "draft") settlementConflict("已提交账单不能覆盖，须创建关联替代草稿");
      if (parsed.replacesId && parsed.replacesId === previous?.id) settlementConflict("账单不能替代自身");
      const totals = await this.validate(context, parsed, previous?.id);
      const { operationId: _operationId, expectedRevision: _revision, id: _id, ...fields } = parsed;
      const value = StatementSchema.parse({ ...fields, ...this.runner.stamp(context, previous), ...totals, state: "draft",
        ownerConfirmation: null, counterpartyConfirmation: null, dispute: null });
      await context.store.settlements.saveStatement(value, parsed.expectedRevision); return { kind: "statement", value, evidence: parsed.evidence };
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = SubmitStatement.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:reconcile", `statement-submit:${id}`, parsed, async context => {
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "draft") settlementConflict("只有原草稿能提交对账");
      const totals = await this.validate(context, previous, id);
      if (totals.amount !== previous.amount) settlementConflict("账单合计已变化");
      if (previous.replacesId) {
        const original = await this.find(context, previous.replacesId);
        await context.store.settlements.saveStatement(StatementSchema.parse({ ...original, ...this.runner.stamp(context, original), state: "superseded" }), original.revision);
      }
      const value = StatementSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: "pending", evidence: parsed.evidence });
      await context.store.settlements.saveStatement(value, previous.revision); return { kind: "statement", value, evidence: parsed.evidence };
    });
  }
  confirm(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ConfirmStatement.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:reconcile", `statement-confirm:${id}`, parsed, context => this.confirmIn(context, id, parsed));
  }
  async confirmIn(context: SettlementContext, id: string, input: unknown, customer = false): Promise<Extract<SettlementResult, { kind: "statement" }>> {
      const parsed = ConfirmStatement.parse(input), enterpriseId = context.enterprise.id;
      if (customer && parsed.side !== "counterparty_evidence") settlementConflict("客户只能确认本方账单");
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "pending") settlementConflict("有异议账单须以替代记录解决后再确认");
      if (Date.parse(parsed.confirmedAt) > this.runner.clock().getTime() || Date.parse(parsed.confirmedAt) < Date.parse(previous.createdAt)) settlementConflict("对账确认时间不符");
      const field = parsed.side === "owner" ? "ownerConfirmation" : "counterpartyConfirmation";
      if (previous[field]) settlementConflict("该方已确认，不能覆盖原确认依据");
      await this.validate(context, { ...previous, replacesId: null }, previous.id);
      const confirmation = { method: customer ? "client_member" : parsed.side === "owner" ? "member" : "external_evidence", userId: customer || parsed.side === "owner" ? context.access.userId : null,
        name: parsed.confirmedName, at: parsed.confirmedAt, evidence: parsed.evidence };
      const updated = { ...previous, ...this.runner.stamp(context, previous), [field]: confirmation };
      const value = StatementSchema.parse({ ...updated, state: updated.ownerConfirmation && updated.counterpartyConfirmation ? "confirmed" : "pending" });
      await context.store.settlements.saveStatement(value, previous.revision); return { kind: "statement", value, evidence: parsed.evidence };
  }
  dispute(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = DisputeStatement.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:reconcile", `statement-dispute:${id}`, parsed, context => this.disputeIn(context, id, parsed));
  }
  async disputeIn(context: SettlementContext, id: string, input: unknown): Promise<Extract<SettlementResult, { kind: "statement" }>> {
      const parsed = DisputeStatement.parse(input), enterpriseId = context.enterprise.id;
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "pending") settlementConflict("只有待双方确认账单可以登记本次异议；已确认更正须关联替代账单");
      const value = StatementSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: "disputed", dispute: parsed.evidence });
      await context.store.settlements.saveStatement(value, previous.revision); return { kind: "statement", value, evidence: parsed.evidence };
  }
}
