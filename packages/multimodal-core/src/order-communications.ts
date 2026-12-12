/** 订单与消息的同事务接点。来源取原收据及精确版本；查看回到原订单权威，不复制订单状态或客户规则。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import type { CommunicationContext, CommunicationSources } from "./communications/ports";
import { CommunicationEvent, type CommunicationAudience } from "./communications/contracts";
import { communicationEnvelope, communicationEventType } from "./communications/events";
import { OrderDocumentSchema, OrderRecordKind, type OrderDocument } from "./orders/contracts";
import type { OrdersContext } from "./orders/ports";
import type { MultimodalOrdersService } from "./orders/service";
const denied = (): never => { throw new MultimodalError("denied", "当前原订单关系不能读取此业务消息"); };
const orderContext = (context: CommunicationContext): OrdersContext => ({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess });
async function document(store: MultimodalRepository, event: CoreEventEnvelope): Promise<OrderDocument> {
  const kind = OrderRecordKind.parse(event.object.objectType), value = await store.orders.get(kind, event.object.objectId);
  if (!value || value.tenantId !== event.tenantId) denied();
  return OrderDocumentSchema.parse({ kind, value });
}
async function invitations(store: MultimodalRepository, value: OrderDocument) {
  const shares = value.kind === "demand" ? await store.orders.shares(value.value.id) : value.kind === "share" ? [value.value] : [];
  return (await Promise.all(shares.map(share => store.orders.inquiries(share.id)))).flat();
}
export function createOrderCommunicationSources(service: () => MultimodalOrdersService): Pick<CommunicationSources, "event" | "business"> {
  return {
    async business(context, enterpriseId, customerId, source) {
      const current = orderContext(context), store = context.store as MultimodalRepository, access = context.access as MultimodalAccess;
      if (source.kind === "statement") {
        const statement = await store.settlements.statement(enterpriseId, source.id);
        if (!statement || statement.id !== source.id || statement.tenantId !== access.tenantId
          || statement.enterpriseId !== enterpriseId || statement.direction !== "receivable" || !statement.lines.length
          || customerId !== null && statement.counterpartyId !== customerId) denied();
        if (current.principal.audience === "client") {
          if (statement!.state === "draft" || customerId === null || statement!.counterpartyId !== customerId
            || !access.settlementPermissions?.includes("settlements:self")) denied();
          const clientCustomerId = customerId!;
          const party = await store.directory.party(enterpriseId, clientCustomerId);
          const members = await store.directory.customerMembers(enterpriseId, clientCustomerId);
          if (!party || party.tenantId !== access.tenantId || party.enterpriseId !== enterpriseId
            || party.kind !== "customer" || party.state === "deleted"
            || !members.some(row => row.active && row.userId === access.userId)) denied();
        }
        const audience = current.principal.audience === "client" ? "customer" : "enterprise";
        const seen = new Set<string>();
        for (const line of statement!.lines) {
          const charge = await store.settlements.charge(enterpriseId, line.chargeId);
          if (!charge || charge.id !== line.chargeId || charge.tenantId !== access.tenantId
            || charge.enterpriseId !== enterpriseId || charge.counterpartyId !== statement!.counterpartyId
            || charge.direction !== "receivable" || charge.state !== "confirmed") denied();
          const targets = [charge!.business];
          const snapshot = statement!.chargeSnapshots.find(row => row.chargeId === line.chargeId);
          if (snapshot) targets.push(snapshot.business);
          for (const target of targets) {
            const key = `${target.kind}:${target.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            const order = await store.orders.get("order", target.id);
            if (!order || order.tenantId !== access.tenantId || order.enterpriseId !== enterpriseId
              || order.customerId !== statement!.counterpartyId
              || (target.kind === "service") !== (order.kind === "service")) denied();
            await service().assertReadIn(current, { kind: "order", value: order! }, audience, enterpriseId);
          }
        }
        return;
      }
      const value = await store.orders.get("order", source.id);
      if (!value || value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || customerId !== null && value.customerId !== customerId
        || (source.kind === "service") !== (value.kind === "service")) denied();
      await service().assertReadIn(current, { kind: "order", value: value! }, current.principal.audience === "client" ? "customer" : "enterprise", enterpriseId);
    },
    async event(context, event) {
      const current = orderContext(context), store = current.store as MultimodalRepository, value = await document(store, event);
      if (current.principal.audience === "client") return service().assertReadIn(current, value, "customer");
      if (current.principal.audience !== "operator") denied();
      if ("enterpriseId" in value.value) return service().assertReadIn(current, value, "enterprise", value.value.enterpriseId);
      if (current.access.dataScope === "all" && current.access.orderPermissions.includes("inquiries:assign")) return service().assertReadIn(current, value, "pool");
      // 受邀方只核当前本企业询价关系；收件摘要不附整需求、客户金额或竞争报价。
      for (const inquiry of await invitations(store, value)) {
        try { await service().assertReadIn(current, { kind: "inquiry", value: inquiry }, "enterprise", inquiry.enterpriseId); return; }
        catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
      }
      denied();
    }
  };
}
export function createOrderEventSource<Tx>(input: { version: string; repository(tx: Tx, tenantId: string): MultimodalRepository }) {
  const actions: Record<string, CommunicationEvent["type"]> = { submit_demand: "demand_submitted", assign_inquiry: "inquiry_assigned", review_quote: "quote_ready",
    accept_quote: "quote_accepted", submit_delivery: "service_submitted", confirm_delivery: "service_confirmed" };
  return {
    async confirm(tx: Tx, event: CoreEventEnvelope, reference: string) {
      const store = input.repository(tx, event.tenantId), original = await store.orders.operation(reference);
      if (original.status !== "recorded") throw new Error("订单事件缺少原操作收据");
      const receipt = original.receipt, record = receipt.records[0], type = actions[receipt.action];
      if (!type || type !== communicationEventType(event.type) || type === "quote_ready" && record.state !== "approved") throw new Error("订单原动作与通知类型不符");
      const value = await store.orders.version(record.kind, record.id, record.revision);
      if (!value || value.tenantId !== receipt.tenantId || value.state !== record.state) throw new Error("订单通知缺少准确的原业务版本");
      const envelope = communicationEnvelope(CommunicationEvent.parse({ tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId, operationId: reference, type, record,
        requesterUserId: receipt.requesterUserId, evidence: "原订单操作与准确版本", occurredAt: value.updatedAt }), input.version);
      if (requestFingerprint(envelope) !== requestFingerprint(event)) throw new Error("订单原事件与收据或版本不一致");
    },
    async recipients(tx: Tx, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> {
      const store = input.repository(tx, event.tenantId), value = await document(store, event), candidates: Array<{ userId: string; audience: CommunicationAudience }> = [];
      if (typeof event.payload.requesterUserId === "string") candidates.push({ userId: event.payload.requesterUserId, audience: "client" });
      const enterpriseIds = "enterpriseId" in value.value ? [value.value.enterpriseId] : (await invitations(store, value)).map(inquiry => inquiry.enterpriseId);
      for (const enterpriseId of new Set(enterpriseIds)) for (const member of await store.members(enterpriseId)) {
        if (member.active && ["administrator", "business"].includes(member.role)) candidates.push({ userId: member.userId, audience: "operator" });
      }
      return [...new Map(candidates.map(candidate => [JSON.stringify(candidate), candidate])).values()];
    }
  };
}
