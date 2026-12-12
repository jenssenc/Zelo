/** 合同签署与独立服务履行；付款只来自原财务观察，服务回执不生成运输主单或运单。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ConfirmServiceDelivery, OrderSchema, RegisterSignature, ServiceDelivery, SubmitServiceDelivery, type Order } from "./contracts";
import type { OrdersContext } from "./ports";
import { expectedOrderRevision, orderConflict, OrdersWorkflow } from "./context";
import { evaluateContractGates, validateServiceDelivery } from "./rules";
import { OrdersTrunkFormation } from "./trunk-formation";

export class OrdersFulfillment {
  constructor(private readonly workflow: OrdersWorkflow) {}
  async gatesIn(context: OrdersContext, order: Order) {
    const payment = this.workflow.dependencies.payments ? await this.workflow.dependencies.payments.observeIn(context, order) : null;
    const formation = await new OrdersTrunkFormation(this.workflow).observeIn(context, order);
    return evaluateContractGates(order, payment, this.workflow.clock(), formation);
  }
  signature(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = RegisterSignature.parse(input), workflow = this.workflow, permission = principal.audience === "client" ? "orders:self" : "orders:manage";
    return workflow.change(principal, permission, "register_signature", id, parsed, false, async context => {
      const previous = await workflow.get(context, "order", id); expectedOrderRevision(previous, parsed.expectedRevision);
      if (principal.audience === "client") {
        workflow.customer(context, previous.customerUserId); await workflow.customerParty(context, previous.enterpriseId, previous.customerId, context.access.userId, true);
        if (parsed.party !== "customer") orderConflict("客户不能代签企业合同");
      } else await workflow.enterprise(context, previous.enterpriseId, "orders:manage", true);
      if (previous.state !== "customer_confirmed" || !previous.acceptedQuote || previous.signatures.some(value => value.party === parsed.party)) orderConflict("须先由客户接受报价，已登记签署不能覆盖");
      if (Date.parse(parsed.signedAt) > workflow.clock().getTime() || Date.parse(parsed.signedAt) < Date.parse(previous.acceptedQuote!.createdAt)) orderConflict("签署时间不能早于所签版本或晚于当前时间");
      const { operationId: _operation, expectedRevision: _revision, ...signature } = parsed;
      const value = OrderSchema.parse({ ...previous, ...workflow.stamp(context, previous), signatures: [...previous.signatures,
        { ...signature, registeredBy: context.access.userId, registeredAt: workflow.clock().toISOString() }], gateProjection: null });
      await context.store.orders.save({ kind: "order", value }, previous.revision);
      return workflow.result(context, parsed.operationId, "register_signature", value.enterpriseId, value.customerUserId, [{ kind: "order", value }]);
    });
  }
  submitService(principal: CorePrincipal, enterpriseId: string, orderId: string, input: unknown) {
    const parsed = SubmitServiceDelivery.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:manage", "submit_delivery", `${enterpriseId}:${orderId}`, parsed, false, async context => {
      await workflow.enterprise(context, enterpriseId, "orders:manage", true);
      const order = await workflow.get(context, "order", orderId); expectedOrderRevision(order, parsed.expectedRevision);
      if (order.enterpriseId !== enterpriseId) orderConflict("独立服务合同不属于本企业");
      if (Date.parse(parsed.performedAt) > workflow.clock().getTime() || !order.acceptedAt || Date.parse(parsed.performedAt) < Date.parse(order.acceptedAt)) orderConflict("实际服务时间须在合同接受之后且不能位于未来");
      const previous = await context.store.orders.deliveries(orderId);
      if (parsed.externalReference && previous.some(value => value.externalReference === parsed.externalReference)) orderConflict("该外部服务完成凭证已登记，请核对原回执");
      validateServiceDelivery(order, previous, parsed.lines, await this.gatesIn(context, order));
      const { operationId: _operation, expectedRevision: _revision, ...fields } = parsed;
      const value = ServiceDelivery.parse({ ...workflow.stamp(context), ...fields, enterpriseId, orderId, customerId: order.customerId,
        state: "submitted", customerEvidence: null, confirmedBy: null, confirmedAt: null });
      await context.store.orders.save({ kind: "delivery", value }, 0);
      const updated = OrderSchema.parse({ ...order, ...workflow.stamp(context, order) }); await context.store.orders.save({ kind: "order", value: updated }, order.revision);
      const receipt = workflow.result(context, parsed.operationId, "submit_delivery", enterpriseId, order.customerUserId, [{ kind: "delivery", value }, { kind: "order", value: updated }]);
      await workflow.event(context, receipt, "service_submitted", parsed.evidence); return receipt;
    });
  }
  confirmService(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = ConfirmServiceDelivery.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "confirm_delivery", id, parsed, false, async context => {
      const previous = await workflow.get(context, "delivery", id), order = await workflow.get(context, "order", previous.orderId);
      workflow.customer(context, order.customerUserId); await workflow.customerParty(context, order.enterpriseId, order.customerId, context.access.userId, true);
      expectedOrderRevision(previous, parsed.expectedRevision);
      if (previous.state !== "submitted" || previous.enterpriseId !== order.enterpriseId || previous.customerId !== order.customerId) orderConflict("只能确认本合同待确认的原服务回执");
      const value = ServiceDelivery.parse({ ...previous, ...workflow.stamp(context, previous), state: parsed.decision === "accept" ? "accepted" : "disputed",
        customerEvidence: parsed.evidence, confirmedBy: context.access.userId, confirmedAt: workflow.clock().toISOString() });
      await context.store.orders.save({ kind: "delivery", value }, previous.revision);
      const receipt = workflow.result(context, parsed.operationId, "confirm_delivery", order.enterpriseId, order.customerUserId, [{ kind: "delivery", value }]);
      await workflow.event(context, receipt, "service_confirmed", parsed.evidence); return receipt;
    });
  }
}
