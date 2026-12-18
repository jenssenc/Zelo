/** 原需求/询价和已发布报价成为本人待办投影；不建询价、不报价、不将operator转换成客户。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MULTIMODAL_CORE_VERSION, MultimodalError } from "../../contracts";
import { createOrderEventSource } from "../../order-communications";
import { OrderDocumentSchema } from "../../orders/contracts";
import type { EventOrigin, EventWorkItem } from "./contracts";
import { eventWorkItem } from "./identifiers";
import type { CommittedCommunication, EventContext, EventServices } from "./ports";
import { readOrderEventReceiptIn } from "./receipt-sources";
export async function orderEventItems(context: EventContext, original: CommittedCommunication, services: EventServices,
  delivery: EventWorkItem["delivery"], at: Date): Promise<EventWorkItem[]> {
  const { event, operationId, fingerprint } = original, origin: EventOrigin = { kind: "communication", eventId: event.id };
  const receipt = await readOrderEventReceiptIn(context, original);
  await createOrderEventSource({ version: MULTIMODAL_CORE_VERSION, repository: () => context.store }).confirm(context.store, event, operationId);
  const first = receipt.records[0];
  if (!first || !["demand.submitted", "inquiry.assigned", "quote.ready"].includes(event.type)
    || first.kind !== ({ "demand.submitted": "demand", "inquiry.assigned": "share", "quote.ready": "quote" } as Record<string, string>)[event.type])
    throw new MultimodalError("state_conflict", "原订单事件不属于本有限场景");
  const fixedSource = await context.store.orders.version(first.kind, first.id, first.revision);
  if (!fixedSource || fixedSource.updatedBy !== receipt.actorId)
    throw new MultimodalError("state_conflict", "原订单事件版本与办理人不一致");
  const source = { kind: first.kind as "demand" | "share" | "quote", id: first.id, revision: first.revision,
    operationId, occurredAt: event.occurredAt, fingerprint };
  if (event.type === "quote.ready") {
    if (context.principal.audience !== "client") return [];
    const value = await context.store.orders.get("quote", first.id), originalQuote = await context.store.orders.version("quote", first.id, first.revision);
    if (!value || !originalQuote || !originalQuote.releasedAt || originalQuote.state !== "approved" || value.tenantId !== event.tenantId
      || originalQuote.id !== first.id || originalQuote.revision !== first.revision || originalQuote.tenantId !== event.tenantId
      || value.enterpriseId !== originalQuote.enterpriseId || value.customerUserId !== originalQuote.customerUserId || value.customerId !== originalQuote.customerId)
      throw new MultimodalError("denied", "原报价没有正式对客发布依据");
    await services.core.orders.assertReadIn(context, OrderDocumentSchema.parse({ kind: "quote", value }), "customer");
    const state = value.state === "accepted" ? "resolved" : value.revision !== originalQuote.revision || value.state !== "approved"
      || !Number.isFinite(at.getTime()) || Date.parse(value.validUntil) <= at.getTime() ? "changed" : "pending";
    return [eventWorkItem({ scenario: "quote", origin, tenantId: context.access.tenantId, audience: "client", enterpriseId: value.enterpriseId,
      source, target: { kind: "quote", id: originalQuote.id, revision: originalQuote.revision }, intent: "quote_review",
      currentRevision: value.revision, currentState: value.state, state, delivery })];
  }
  if (context.principal.audience !== "operator" || context.access.supervisionRead || context.access.operationsRead) return [];
  const items: EventWorkItem[] = [], references = receipt.records.filter(value => value.kind === "inquiry");
  if (references.length > 20) throw new MultimodalError("state_conflict", "原询价事件超过有限受众批次");
  for (const reference of references) {
    const fixed = await context.store.orders.version("inquiry", reference.id, reference.revision), current = await context.store.orders.get("inquiry", reference.id);
    if (!fixed || !current || fixed.id !== reference.id || fixed.revision !== reference.revision
      || fixed.tenantId !== event.tenantId || current.tenantId !== event.tenantId || fixed.state !== reference.state
      || current.enterpriseId !== fixed.enterpriseId || current.shareId !== fixed.shareId || current.demandId !== fixed.demandId)
      throw new MultimodalError("state_conflict", "原询价版本或企业关系不一致");
    try { await services.core.orders.workflow.enterprise(context, current.enterpriseId, "orders:read", true); }
    catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
    const share = await context.store.orders.get("share", current.shareId), demand = await context.store.orders.get("demand", current.demandId);
    if (!share || !demand || share.demandId !== demand.id || (first.kind === "demand" ? demand.id !== first.id : share.id !== first.id))
      throw new MultimodalError("state_conflict", "原需求、份额与询价不一致");
    const state = current.state === "withdrawn" || share.state !== "open" ? "resolved"
      : current.revision !== fixed.revision || (first.kind === "demand" ? demand.revision : share.revision) !== first.revision
        || !["submitted", "assigned", "partially_accepted"].includes(demand.state) ? "changed" : "pending";
    items.push(eventWorkItem({ scenario: "demand", origin, tenantId: context.access.tenantId, audience: "operator", enterpriseId: current.enterpriseId,
      source, target: { kind: "inquiry", id: fixed.id, revision: fixed.revision }, intent: "inquiry_review",
      currentRevision: current.revision, currentState: current.state, state, delivery }));
  }
  // 不用后来的询价候选补旧事件受众；同一原询价修订只有一个意图键。
  if (new Set(items.map(item => requestFingerprint(item.target))).size !== items.length) throw new MultimodalError("state_conflict", "原询价引用重复");
  return items;
}
