/** 独立服务结单只列原客户验收回执；验收完整性沿原服务来源，不把货物首接或签收字段套成服务事实。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { compare, decimal, exact, subtract } from "../../billing/decimal";
import { MultimodalError } from "../../contracts";
import { effectiveOrderAllocations } from "../../orders/contract-obligations";
import { ServiceDelivery, type Order } from "../../orders/contracts";
import { quantity, sumQuantity } from "../../transport-plans/rules";
import type { CloseoutDetails } from "../contracts";
import { settlementConflict } from "../ledger";
import { createServiceContractFulfillmentSource } from "../service-fulfillment";
import type { CloseoutDetailsContext, CloseoutDetailsOptions } from "./ports";
import { byId } from "./transport";

export async function serviceDetailsIn<Native extends object>(context: CloseoutDetailsContext, order: Order, options: CloseoutDetailsOptions<Native>) {
  const business = { kind: "service" as const, id: order.id };
  const fulfillment = await createServiceContractFulfillmentSource({ runner: options.runner, contextIn: options.contextIn, orders: options.orders })
    (context.store, context.access, order.enterpriseId, business);
  if (!fulfillment || fulfillment.tenantId !== order.tenantId || fulfillment.enterpriseId !== order.enterpriseId
    || fulfillment.business.kind !== "service" || fulfillment.business.id !== order.id) return settlementConflict("结单缺少准确原服务验收来源");
  const deliveries = byId(ServiceDelivery.array().parse(await context.store.orders.deliveries(order.id)));
  for (const value of deliveries) {
    if (value.tenantId !== order.tenantId || value.enterpriseId !== order.enterpriseId || value.orderId !== order.id || value.customerId !== order.customerId)
      throw new MultimodalError("denied", "服务结单回执不属于本合同及客户");
    await options.orders().assertReadIn(context, { kind: "delivery", value }, "enterprise", order.enterpriseId);
    const original = await context.store.orders.version("delivery", value.id, value.revision);
    if (!original || requestFingerprint(ServiceDelivery.parse(original)) !== requestFingerprint(value)) settlementConflict("服务结单回执缺少准确原版本");
  }
  // 取消或变更未有原实施来源时，原服务参加者返回未知；明细不能自行把它变成零剩余。
  const quantities: CloseoutDetails["quantities"] = effectiveOrderAllocations(order).map(line => {
    const accepted = sumQuantity(deliveries.filter(value => value.state === "accepted").flatMap(value => value.lines)
      .filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity);
    const remaining = subtract(decimal(line.quantity), accepted);
    if (fulfillment.fulfillmentComplete !== null && compare(remaining, exact(0n)) < 0) settlementConflict("原客户验收累计超过服务合同范围");
    const title = order.payload.kind === "service" ? order.payload.services.find(item => item.lineId === line.lineId)?.title : undefined;
    return { cargoId: line.lineId, ...(title ? { title } : {}), unit: line.unit, contracted: line.quantity, firstReceived: null, delivered: quantity(accepted),
      returned: null, lost: null, remaining: fulfillment.fulfillmentComplete === null ? null : quantity(remaining) };
  }).sort((a, b) => a.cargoId < b.cargoId ? -1 : a.cargoId > b.cargoId ? 1 : 0);
  return { quantities, documents: deliveries.map(value => ({ id: value.id, kind: "service_delivery", state: value.state, version: String(value.revision) })),
    exceptions: deliveries.filter(value => value.state === "disputed").map(value => ({ id: value.id, state: value.state,
      summary: value.customerEvidence ?? "客户对原服务回执存在异议", financialImpact: null })),
    facts: { fulfillment, deliveries }, reasons: [...fulfillment.reasons,
      "服务数量仅将原客户明确接受的回执计入已验收，提交或异议回执不提前计入；服务单证、全部财务义务仍按原来源核实"] };
}
