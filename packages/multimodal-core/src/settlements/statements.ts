/** 双方对账独立于资金核销；提交占有效归集额度，替代与释放原归集在同一事务，保留原账单。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { ConfirmStatement, DisputeStatement, SaveStatement, SettlementQuery, StatementSchema, SubmitStatement, type LegalPartySnapshot, type SettlementResult, type Statement } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import { assertSettlementReceiptAuthority } from "./receipt-authority";
import { readSettlementScopeIn } from "./list-scope/service";
import { chargeAmounts, moneyCents, positiveMoney, requirePositiveAmount, settlementConflict } from "./ledger";
import { statementChargeCapacity } from "./statement-amounts";
export class SettlementStatementService {
  constructor(private readonly runner: SettlementContextRunner) {}
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, async context =>
      context.store.settlements.statements(enterpriseId, query, await readSettlementScopeIn(context, this.runner.sources)));
  }
  async find(context: SettlementContext, id: string) {
    Id.parse(id); const value = await context.store.settlements.statement(context.enterprise.id, id);
    if (!value) throw new MultimodalError("not_found", "对账单不存在或不可见"); return value;
  }
  private async assertChangeAccess(context: SettlementContext, value: Statement) {
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id) throw new MultimodalError("denied", "账单越出当前企业范围");
    // 新营运动作核全部原费用及历史业务；客户共享参加者仍由原本人入口独立复权。
    await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "statement", value, evidence: value.evidence });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const value = await this.find(context, id);
      if (value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "账单越出当前企业范围");
      await assertSettlementReceiptAuthority(context, this.runner.sources, { kind: "statement", value, evidence: value.evidence }); return value;
    });
  }
  private async validate(context: SettlementContext, input: Pick<Statement, "counterpartyId" | "direction" | "currency" | "lines" | "replacesId">, id?: string) {
    if (new Set(input.lines.map(value => value.chargeId)).size !== input.lines.length) settlementConflict("账单费用行不能重复");
    let seller: LegalPartySnapshot | undefined, buyer: LegalPartySnapshot | undefined, total = 0n;
    const chargeSnapshots: Statement["chargeSnapshots"] = [];
    const identity = (party: LegalPartySnapshot) => JSON.stringify([party.kind, party.legalName, party.registrationCode, party.enterpriseId, party.directoryPartyId]);
    for (const line of input.lines) {
      requirePositiveAmount(line.amount);
      const charge = await context.store.settlements.charge(context.enterprise.id, line.chargeId);
      if (!charge || charge.id !== line.chargeId || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
        || charge.state !== "confirmed" || charge.counterpartyId !== input.counterpartyId || charge.direction !== input.direction || charge.currency !== input.currency) settlementConflict("对账单须为同一企业、对方、币种及方向的已确认费用");
      if (seller && identity(seller) !== identity(charge!.seller) || buyer && identity(buyer) !== identity(charge!.buyer)) settlementConflict("账单不能混合不同实际销购主体");
      seller = charge!.seller; buyer = charge!.buyer;
      const adjustments = await context.store.settlements.adjustments(context.enterprise.id, charge!.id), amounts = chargeAmounts(charge!, adjustments);
      const capacity = statementChargeCapacity(charge!, adjustments, await context.store.settlements.statementsForCharge(context.enterprise.id, charge!.id),
        [id, input.replacesId].filter((value): value is string => Boolean(value)));
      if (capacity.availableGross.startsWith("-") || moneyCents(line.amount) > moneyCents(capacity.availableGross)) settlementConflict("同一费用在有效账单中的归集超过实际确认金额");
      chargeSnapshots.push({ chargeId: charge!.id, revision: charge!.revision, sourceUpdatedAt: charge!.updatedAt,
        business: charge!.business, name: charge!.chargeName, amounts });
      total += moneyCents(line.amount);
    }
    if (!seller || !buyer) settlementConflict("对账单缺少实际费用");
    if (input.replacesId) {
      const previous = await this.find(context, input.replacesId);
      if (!["pending", "disputed", "confirmed"].includes(previous.state) || previous.counterpartyId !== input.counterpartyId || previous.direction !== input.direction
        || identity(previous.seller) !== identity(seller!) || identity(previous.buyer) !== identity(buyer!)) settlementConflict("替代须关联同一交易双方的原有效账单");
    }
    return { seller: seller!, buyer: buyer!, amount: positiveMoney(total), chargeSnapshots };
  }
  private unchangedSources(previous: Statement, current: Statement["chargeSnapshots"]) {
    // 未保存来源的旧账单保持缺失；新账单不得在双方确认过程中悄悄换成新费用版本。
    if (previous.chargeSnapshots.length && JSON.stringify(previous.chargeSnapshots) !== JSON.stringify(current))
      settlementConflict("原费用版本或金额已变化；草稿须重新保存核对，已提交账单须建立替代记录");
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveStatement.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:reconcile", "statement-save", parsed, async context => {
      const previous = parsed.id ? await this.find(context, parsed.id) : undefined;
      if (previous) await this.assertChangeAccess(context, previous);
      this.runner.expected(previous, parsed.expectedRevision);
      if (previous && previous.state !== "draft") settlementConflict("已提交账单不能覆盖，须创建关联替代草稿");
      if (parsed.replacesId && parsed.replacesId === previous?.id) settlementConflict("账单不能替代自身");
      if (parsed.replacesId) await this.assertChangeAccess(context, await this.find(context, parsed.replacesId));
      const totals = await this.validate(context, parsed, previous?.id);
      const { operationId: _operationId, expectedRevision: _revision, id: _id, ...fields } = parsed;
      const value = StatementSchema.parse({ ...fields, ...this.runner.stamp(context, previous), ...totals, state: "draft",
        ownerConfirmation: null, counterpartyConfirmation: null, dispute: null });
      await this.assertChangeAccess(context, value);
      await context.store.settlements.saveStatement(value, parsed.expectedRevision); return { kind: "statement", value, evidence: parsed.evidence };
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = SubmitStatement.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:reconcile", `statement-submit:${id}`, parsed, async context => {
      const previous = await this.find(context, id); await this.assertChangeAccess(context, previous); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "draft") settlementConflict("只有原草稿能提交对账");
      const totals = await this.validate(context, previous, id);
      if (totals.amount !== previous.amount) settlementConflict("账单合计已变化");
      this.unchangedSources(previous, totals.chargeSnapshots);
      if (previous.replacesId) {
        const original = await this.find(context, previous.replacesId);
        await this.assertChangeAccess(context, original);
        await context.store.settlements.saveStatement(StatementSchema.parse({ ...original, ...this.runner.stamp(context, original), state: "superseded" }), original.revision);
      }
      const value = StatementSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: "pending", evidence: parsed.evidence });
      await context.store.settlements.saveStatement(value, previous.revision); return { kind: "statement", value, evidence: parsed.evidence };
    });
  }
  confirm(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ConfirmStatement.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:reconcile", `statement-confirm:${id}`, parsed, async context => {
      await this.assertChangeAccess(context, await this.find(context, id)); return this.confirmIn(context, id, parsed);
    });
  }
  async confirmIn(context: SettlementContext, id: string, input: unknown, customer = false): Promise<Extract<SettlementResult, { kind: "statement" }>> {
      const parsed = ConfirmStatement.parse(input), enterpriseId = context.enterprise.id;
      if (customer && parsed.side !== "counterparty_evidence") settlementConflict("客户只能确认本方账单");
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "pending") settlementConflict("有异议账单须以替代记录解决后再确认");
      if (Date.parse(parsed.confirmedAt) > this.runner.clock().getTime() || Date.parse(parsed.confirmedAt) < Date.parse(previous.createdAt)) settlementConflict("对账确认时间不符");
      const field = parsed.side === "owner" ? "ownerConfirmation" : "counterpartyConfirmation";
      if (previous[field]) settlementConflict("该方已确认，不能覆盖原确认依据");
      const totals = await this.validate(context, { ...previous, replacesId: null }, previous.id);
      this.unchangedSources(previous, totals.chargeSnapshots);
      const confirmation = { method: customer ? "client_member" : parsed.side === "owner" ? "member" : "external_evidence", userId: customer || parsed.side === "owner" ? context.access.userId : null,
        name: parsed.confirmedName, at: parsed.confirmedAt, evidence: parsed.evidence };
      const updated = { ...previous, ...this.runner.stamp(context, previous), [field]: confirmation };
      const value = StatementSchema.parse({ ...updated, state: updated.ownerConfirmation && updated.counterpartyConfirmation ? "confirmed" : "pending" });
      await context.store.settlements.saveStatement(value, previous.revision); return { kind: "statement", value, evidence: parsed.evidence };
  }
  dispute(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = DisputeStatement.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:reconcile", `statement-dispute:${id}`, parsed, async context => {
      await this.assertChangeAccess(context, await this.find(context, id)); return this.disputeIn(context, id, parsed);
    });
  }
  async disputeIn(context: SettlementContext, id: string, input: unknown): Promise<Extract<SettlementResult, { kind: "statement" }>> {
      const parsed = DisputeStatement.parse(input), enterpriseId = context.enterprise.id;
      const previous = await this.find(context, id); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "pending") settlementConflict("只有待双方确认账单可以登记本次异议；已确认更正须关联替代账单");
      const value = StatementSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: "disputed", dispute: parsed.evidence });
      await context.store.settlements.saveStatement(value, previous.revision); return { kind: "statement", value, evidence: parsed.evidence };
  }
}
