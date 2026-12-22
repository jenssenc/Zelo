/** 原财务凭据确认成本归属；完整后继替代归属，旧费用、抵扣、报告和收据保持不可变。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { ChargeSchema, ChargeAdjustmentSchema, SettlementId } from "../contracts";
import type { SettlementContext } from "../context";
import type { SettlementStore, SettlementAccess } from "../ports";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import { readSettlementCostTaxBasisIn } from "../charge-history";
import { moneyCents, positiveMoney, settlementConflict } from "../ledger";
import { ConfirmCostPeriods, CostPeriodApproval, CostPeriodReceipt, CostPeriodView, StoredCostPeriodReceipt } from "./contracts";
import { assertCostPeriodApprovalScope, assertCostPeriodLines, costPeriodSourceFacts } from "./integrity";
import type { CostPeriodOptions } from "./ports";
export class CostPeriodService {
  constructor(private readonly options: CostPeriodOptions) {}
  private actor(principal: CorePrincipal, access: SettlementAccess) {
    if (principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || access.operationsRead || access.supervisionRead) throw new MultimodalError("denied", "成本期间核准须由当前本企业财务办理");
  }
  private async join(context: SettlementContext) {
    const native = this.options.nativeIn(context), joined = await this.options.repositoriesIn(context, native);
    if (!Object.is(joined.native, native) || !Object.is(joined.store, context.store) || joined.tenantId !== context.access.tenantId)
      throw new MultimodalError("denied", "成本期间来源必须参加同一原Native");
    return joined;
  }
  private run<T>(principal: CorePrincipal, enterpriseId: string, write: boolean, work: (context: SettlementContext) => Promise<T>, original = false) {
    SettlementId.parse(enterpriseId);
    if (principal.audience !== "operator") throw new MultimodalError("denied", "成本期间核准与原收据只供本企业财务办理");
    const permission = write ? "settlements:cost" : "settlements:read";
    return this.options.execution.run({ principal, permission, write, startsNewBusiness: false, purpose: original ? "original_receipt" : "business" }, async (store, access) => {
      this.actor(principal, access);
      const context = await this.options.runner.context(store, access, enterpriseId);
      await this.options.runner.authorize(context, permission, write);
      return work(context);
    });
  }
  private async charge(context: SettlementContext, chargeId: string) {
    const value = await context.store.settlements.charge(context.enterprise.id, SettlementId.parse(chargeId));
    if (!value) throw new MultimodalError("not_found", "原采购费用不存在或不可见");
    const charge = ChargeSchema.parse(value);
    if (charge.id !== chargeId || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
      || charge.direction !== "payable" || charge.state !== "confirmed" || charge.source.kind === "claim" || charge.claim)
      return settlementConflict("成本期间仅办理本企业已确认的原采购费用");
    await assertSettlementReceiptAuthority(context, this.options.runner.sources, { kind: "charge", value: charge, adjustment: null, evidence: charge.evidence });
    return charge;
  }
  private async source(context: SettlementContext, chargeId: string, joined: Awaited<ReturnType<CostPeriodService["join"]>>) {
    const charge = await this.charge(context, chargeId);
    const adjustments = ChargeAdjustmentSchema.array().parse(await context.store.settlements.adjustments(context.enterprise.id, chargeId));
    const { sources, amounts, sourceFingerprint } = costPeriodSourceFacts(charge, adjustments);
    const cutoff = this.options.runner.clock().toISOString();
    const basis = await readSettlementCostTaxBasisIn(this.options.runner, context, current => this.options.nativeIn(current), charge, adjustments, cutoff);
    const missing = basis.status === "incomplete" ? [...basis.missing] : [];
    if (adjustments.some(row => Date.parse(row.occurredAt) > Date.parse(cutoff))) missing.push("存在尚未发生的采购差额，届时须按原账重新核对");
    const taxConfirmation = basis.status === "confirmed" && !missing.length ? { operationId: basis.confirmationOperationId,
      revision: basis.confirmationRevision, deductibleTax: basis.deductibleTax, coveredAdjustments: basis.coveredAdjustments } : null;
    const latest = await joined.records.latest(charge.enterpriseId, charge.id);
    if (latest) assertCostPeriodApprovalScope(latest, charge);
    await this.options.runner.authorize(context, "settlements:read");
    const view = CostPeriodView.parse({ tenantId: charge.tenantId, enterpriseId: charge.enterpriseId, chargeId, chargeRevision: charge.revision,
      chargeName: charge.chargeName, sourceFingerprint, sources, taxConfirmation,
      cost: taxConfirmation ? positiveMoney(moneyCents(amounts.gross) - moneyCents(taxConfirmation.deductibleTax)) : null, missing, latest: latest ?? null });
    return { charge, view };
  }
  view(principal: CorePrincipal, enterpriseId: string, chargeId: string) {
    return this.run(principal, enterpriseId, false, async context => (await this.source(context, chargeId, await this.join(context))).view);
  }
  confirm(principal: CorePrincipal, enterpriseId: string, chargeId: string, input: unknown) {
    const command = ConfirmCostPeriods.parse(input);
    return this.run(principal, enterpriseId, true, async context => {
      const joined = await this.join(context), fingerprint = requestFingerprint({ actor: context.access.userId, enterpriseId, chargeId, command });
      const previousOperation = await joined.operations.operation(command.operationId);
      if (previousOperation.status === "recorded" && previousOperation.receipt.operationId === command.operationId
        && previousOperation.receipt.enterpriseId === enterpriseId && previousOperation.receipt.value.chargeId === chargeId
        && previousOperation.receipt.fingerprint === fingerprint)
        return this.receiptIn(principal, context.store, context.access, previousOperation.receipt);
      if (previousOperation.status !== "absent") throw new MultimodalError("operation_conflict", "原号已用于其他成本归属办理");
      if (!["active", "suspended"].includes(context.enterprise.state)) return settlementConflict("企业尚未开通，不能确认成本所属期间");
      await this.options.assertWriteIn(context, joined.native, command.operationId);
      const { charge, view: source } = await this.source(context, chargeId, joined);
      if (source.sourceFingerprint !== command.sourceFingerprint || (source.latest?.id ?? null) !== command.previousId)
        return settlementConflict("原费用/抵扣或归属核准已有变化，请重新核对");
      if (await joined.records.byReference(enterpriseId, command.decisionReference)) return settlementConflict("原成本归属核准单号已存在");
      assertCostPeriodLines(command.lines, source);
      await this.options.runner.authorize(context, "settlements:cost", true);
      const value = CostPeriodApproval.parse({ ...command, id: randomUUID(), revision: (source.latest?.revision ?? 0) + 1,
        tenantId: source.tenantId, enterpriseId, chargeId, chargeRevision: source.chargeRevision, business: charge.business, counterpartyId: charge.counterpartyId,
        approvedBy: context.access.userId, approvedAt: this.options.runner.clock().toISOString(), sources: source.sources, taxConfirmation: source.taxConfirmation });
      const receipt = CostPeriodReceipt.parse({ operationId: command.operationId, tenantId: value.tenantId, enterpriseId, value });
      await joined.records.append(value); await joined.operations.saveReceipt({ ...receipt, actorId: context.access.userId, fingerprint, enterprise: context.enterprise }); return receipt;
    });
  }
  async receiptIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, input: StoredCostPeriodReceipt) {
    this.actor(principal, access); const receipt = StoredCostPeriodReceipt.parse(input), value = receipt.value;
    if (receipt.tenantId !== access.tenantId || receipt.actorId !== access.userId || value.approvedBy !== access.userId
      || value.tenantId !== receipt.tenantId || value.enterpriseId !== receipt.enterpriseId || value.operationId !== receipt.operationId
      || receipt.enterprise.id !== receipt.enterpriseId || receipt.enterprise.tenantId !== receipt.tenantId)
      throw new MultimodalError("denied", "成本归属原收据不属于当前办理人");
    const context = await this.options.runner.context(store, access, receipt.enterpriseId), joined = await this.join(context);
    await this.options.runner.authorize(context, "settlements:read");
    const original = await joined.records.get(receipt.enterpriseId, value.id), operation = await joined.operations.operation(receipt.operationId);
    if (!original || requestFingerprint(original) !== requestFingerprint(value) || operation.status !== "recorded"
      || requestFingerprint(operation.receipt) !== requestFingerprint(receipt)) return settlementConflict("成本归属原收据或不可变记录不一致");
    const charge = await this.charge(context, value.chargeId);
    assertCostPeriodApprovalScope(value, charge);
    await this.options.runner.authorize(context, "settlements:read");
    return CostPeriodReceipt.parse({ operationId: receipt.operationId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId, value });
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, chargeId: string, operationId: string) {
    SettlementId.parse(operationId); return this.run(principal, enterpriseId, false, async context => {
      const original = await (await this.join(context)).operations.operation(operationId);
      if (original.status !== "recorded" || original.receipt.operationId !== operationId || original.receipt.enterpriseId !== enterpriseId || original.receipt.value.chargeId !== chargeId)
        return { status: "unavailable" } as const;
      return { status: "recorded", receipt: await this.receiptIn(principal, context.store, context.access, original.receipt) } as const;
    }, true);
  }
}
