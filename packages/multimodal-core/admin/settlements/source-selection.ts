/** 普通财务选择只投影已获权的原对象；不计算余额或授权，也不把报价当实际入账。 */
import { contractFeeReductions, fixedTotalQuantityChange } from "../../src/billing/contract-line-pricing";
import { OrderDocumentSchema } from "../../src/orders/contracts";
import { ChargeDetailSchema, ChargePage, MovementDetailSchema, MovementPage, type BusinessReference, type FeeSourceReference } from "../../src/settlements/contracts";

export interface FinanceSelectionScope { tenantId: string; enterpriseId: string }
export interface ChargeSelectionScope extends FinanceSelectionScope { counterpartyId?: string; direction?: "receivable" | "payable"; business?: BusinessReference }
export function orderFeeSelection(input: unknown, scope: FinanceSelectionScope & { orderId: string; kind: "order" | "service" }) {
  const document = OrderDocumentSchema.parse(input);
  if (document.kind !== "order") throw new Error("费用来源不是原合同订单");
  const order = document.value, quote = order.acceptedQuote;
  if (order.tenantId !== scope.tenantId || order.enterpriseId !== scope.enterpriseId || order.id !== scope.orderId
    || order.kind !== (scope.kind === "order" ? "transport" : "service")) throw new Error("原合同与当前企业或业务类型不一致");
  if (order.state !== "customer_confirmed" || !order.acceptedAt || !order.acceptanceEvidence || !quote
    || quote.tenantId !== scope.tenantId || quote.enterpriseId !== scope.enterpriseId || quote.id !== order.quoteId
    || quote.version !== order.quoteVersion || quote.customerId !== order.customerId || quote.state !== "accepted")
    throw new Error("原合同尚无完整的已接受报价依据");
  const calculation = quote.calculation;
  if (!calculation || calculation.status !== "ready" || calculation.direction !== "sales"
    || calculation.tenantId !== scope.tenantId || calculation.enterpriseId !== scope.enterpriseId)
    throw new Error("原报价计费依据尚未核齐");
  const lines = quote.lines.flatMap(line => {
    const calculated = calculation.lines.find(item => item.lineId === line.lineId);
    const amounts = order.benefitReservation ? order.benefitReservation.snapshot.lines.find(item => item.lineId === line.lineId)?.discounted
      : calculated?.status === "ready" ? calculated.amounts : undefined;
    const latest = order.kind === "transport" && line.contractPricing?.kind === "fixed_total" && line.contractPricing.quantityReduction === "review_price"
      ? contractFeeReductions(order.contractAdjustments ?? [], line.demandLineIds).at(-1) : undefined;
    return calculated?.status === "ready" && amounts ? [{ source: { kind: scope.kind, id: order.id, lineId: line.lineId } satisfies FeeSourceReference,
      title: line.title, amounts, fixedTotalReview: latest ? { quantityChange: fixedTotalQuantityChange(latest), appliedAt: latest.appliedAt } : undefined }] : [];
  });
  return { order, lines };
}
export function chargeSelectionPage(input: unknown, scope: ChargeSelectionScope) {
  const page = ChargePage.parse(input);
  if (page.rows.some(row => row.tenantId !== scope.tenantId || row.enterpriseId !== scope.enterpriseId
    || scope.counterpartyId && row.counterpartyId !== scope.counterpartyId || scope.direction && row.direction !== scope.direction
    || scope.business && (row.business.kind !== scope.business.kind || row.business.id !== scope.business.id)))
    throw new Error("费用列表与当前企业或对账主体不一致");
  return { ...page, rows: page.rows.filter(row => row.state === "confirmed") };
}
export function selectedCharge(input: unknown, scope: ChargeSelectionScope & { chargeId: string }) {
  const detail = ChargeDetailSchema.parse(input), charge = detail.charge;
  if (charge.tenantId !== scope.tenantId || charge.enterpriseId !== scope.enterpriseId || charge.id !== scope.chargeId
    || charge.state !== "confirmed" || detail.balance.chargeId !== charge.id
    || scope.counterpartyId && charge.counterpartyId !== scope.counterpartyId || scope.direction && charge.direction !== scope.direction
    || scope.business && (charge.business.kind !== scope.business.kind || charge.business.id !== scope.business.id))
    throw new Error("所选费用不属于当前已确认账务范围，请重新选择");
  return detail;
}
export function movementSelectionPage(input: unknown, scope: FinanceSelectionScope) {
  const page = MovementPage.parse(input);
  if (page.rows.some(row => row.tenantId !== scope.tenantId || row.enterpriseId !== scope.enterpriseId))
    throw new Error("收付款凭证不属于当前租户和企业");
  return { ...page, rows: page.rows.filter(row => row.state !== "rejected") };
}
export function selectedMovement(input: unknown, scope: FinanceSelectionScope & { movementId: string }) {
  const detail = MovementDetailSchema.parse(input), value = detail.movement;
  if (value.tenantId !== scope.tenantId || value.enterpriseId !== scope.enterpriseId || value.id !== scope.movementId
    || value.state === "rejected" || detail.balance.movementId !== value.id)
    throw new Error("所选收付款凭证不属于当前可核对范围");
  return detail;
}
