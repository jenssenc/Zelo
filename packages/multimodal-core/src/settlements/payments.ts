/** 原订单事务内观察合同净收款。绑定预收按真实退款扣减，未绑定款项只取本订单正反核销；缺失或在途保持待核。 */
import { MultimodalError } from "../contracts";
import { BusinessReference } from "./contracts";
import { activeRefund, moneyCents, movementBalance, netAllocated, positiveMoney, settlementConflict } from "./ledger";
import type { SettlementAccess, SettlementSources, SettlementStore } from "./ports";
export interface SettlementPaymentOrder {
  tenantId: string; enterpriseId: string; id: string; kind: "transport" | "service"; currency: "CNY"; customerId: string;
}
export interface SettlementPaymentObservation {
  tenantId: string; enterpriseId: string; orderId: string; currency: "CNY";
  status: "known" | "unknown"; confirmedNetReceived: string | null; evidence: string[];
}
export class SettlementPaymentObservationService {
  constructor(private readonly sources: Partial<SettlementSources> = {}) {}
  async observeIn(context: { store: SettlementStore; access: SettlementAccess }, order: SettlementPaymentOrder): Promise<SettlementPaymentObservation> {
    if (context.access.tenantId !== order.tenantId) throw new MultimodalError("denied", "原收款观察越出当前订单租户");
    const business = BusinessReference.parse({ kind: order.kind, id: order.id }), repository = context.store.settlements;
    const charges = (await repository.businessCharges(order.enterpriseId, business)).filter(value => value.source.kind !== "claim"),
      movements = (await repository.businessMovements(order.enterpriseId, business)).filter(value => !value.claim);
    const chargeIds = new Set(charges.filter(value => value.direction === "receivable").map(value => value.id));
    if (charges.some(value => value.tenantId !== order.tenantId || value.enterpriseId !== order.enterpriseId || value.business.kind !== business.kind || value.business.id !== business.id
      || value.direction === "receivable" && value.counterpartyId !== order.customerId)) settlementConflict("原费用与合同收款范围不符");
    let total = 0n, verified = false, uncertain = false; const evidence: string[] = [], ids = new Set<string>();
    for (const movement of movements) {
      if (movement.tenantId !== order.tenantId || movement.enterpriseId !== order.enterpriseId || movement.currency !== order.currency || ids.has(movement.id)) settlementConflict("原收款观察存在越界或重复款项");
      ids.add(movement.id); if (movement.kind !== "receipt") continue;
      if (movement.counterpartyId !== order.customerId) settlementConflict("原收款与合同客户不符");
      const bound = movement.business !== null, sourceBound = movement.business?.kind === business.kind && movement.business.id === business.id;
      const allocations = await repository.allocations(order.enterpriseId, { movementId: movement.id }), refunds = await repository.movementRefunds(order.enterpriseId, movement.id);
      const selected = allocations.filter(value => chargeIds.has(value.chargeId)), balance = movementBalance(movement, allocations, refunds);
      if (!bound && selected.length === 0) continue;
      if (movement.state === "pending" || movement.state === "unknown") { uncertain = true; evidence.push(`款项${movement.id}尚待核实`); continue; }
      if (movement.state !== "confirmed") continue;
      if (!movement.bankReference || !movement.verificationEvidence) { uncertain = true; evidence.push(`款项${movement.id}缺少真实到账依据`); continue; }
      if (this.sources.prepaid) {
        const enterprise = await context.store.find(order.enterpriseId);
        if (!enterprise || enterprise.tenantId !== order.tenantId) throw new MultimodalError("denied", "原合同收款企业不可读");
        const purpose = await this.sources.prepaid.paymentPurpose({ ...context, enterprise }, movement.id, business);
        if (purpose.movementId !== movement.id || purpose.business.kind !== business.kind || purpose.business.id !== business.id
          || purpose.mode === "original_contract" && !sourceBound || purpose.mode === "prepaid_use" && (sourceBound || selected.length === 0))
          settlementConflict("原预收用途与本合同或后续核销范围不符");
        if (purpose.mode !== "none") {
          if (purpose.status !== "known" || purpose.confirmedNetReceived === null || purpose.refundPending) {
            uncertain = true; evidence.push(`原款项${movement.id}的本合同用途仍待核`); continue;
          }
          const received = moneyCents(purpose.confirmedNetReceived);
          total += received; verified = true;
          evidence.push(`原款项${movement.id}@${movement.revision}，${purpose.mode === "original_contract" ? "本合同实收" : "后续预收用途净核销"}${positiveMoney(received)} CNY；用途版本${purpose.sourceFingerprint}`);
          continue;
        }
      }
      if (bound && !sourceBound) settlementConflict("绑定其他业务且无本合同预收用途的原款项不能作为收款依据");
      const relevantRefunds = refunds.filter(value => bound || value.allocations.some(line => selected.some(allocation => allocation.id === line.allocationId)));
      if (relevantRefunds.some(activeRefund)) { uncertain = true; evidence.push(`款项${movement.id}的退款仍在途，须核原结果`); }
      const received = bound ? moneyCents(balance.confirmedAmount) - moneyCents(balance.refundedAmount) : netAllocated(selected);
      total += received; verified = true;
      evidence.push(`原款项${movement.id}@${movement.revision}，${bound ? "绑定本合同实收减实际退款" : "本合同净核销"}${positiveMoney(received)} CNY；${movement.verificationEvidence}`);
    }
    if (!verified) evidence.push("尚无本合同已核实的收款依据，不能据缺记录判断为零");
    const known = verified && !uncertain;
    return { tenantId: order.tenantId, enterpriseId: order.enterpriseId, orderId: order.id, currency: order.currency,
      status: known ? "known" : "unknown", confirmedNetReceived: known ? positiveMoney(total) : null, evidence };
  }
}
