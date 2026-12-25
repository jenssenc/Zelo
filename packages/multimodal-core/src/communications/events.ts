/** 原事件身份、贡献和信封复用同源纯目录；稳定原操作号和字段保持，不建立第二事件账。 */
import { createHash } from "node:crypto";
import { CORE_EVENT_FORMAT, type CoreEventContribution, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { CommunicationEvent } from "./contracts";
import { communicationEvents, communicationEventName, isContainerKind, isHandoverKind, isExceptionKind } from "./event-declarations";
import { isRailwayCommunicationEventType } from "./railway-events";
export { communicationEvents, communicationEventName, communicationEventType, COMMUNICATION_EVENT_FIELDS, communicationEventFields } from "./event-declarations";
/** 原事件保持旧身份；同一运输操作可产生多个对象事件，暂存与持久投递必须使用同一键。 */
export function communicationEventIdentity(value: CommunicationEvent): string {
  const multiple = value.record.kind === "waybill" || value.record.kind === "booking" || isHandoverKind(value.record.kind) || isContainerKind(value.record.kind);
  return JSON.stringify([value.tenantId, value.operationId, value.type,
    ...(multiple ? [value.record.kind, value.record.id, value.record.revision] : [])]);
}
export function createCommunicationEventContribution(version: string): CoreEventContribution {
  return { coreId: "multimodal", implementationVersion: version, events: Object.entries(communicationEvents).map(([type, value]) => ({
    type: communicationEventName(type as CommunicationEvent["type"]), version: 1, objectType: value.kind.replaceAll("_", "-"), title: value.title, ordering: "unordered",
    readPermissions: [{ resource: "messages", action: "read" }], fields: [
      { id: "recordId", type: "text", maxLength: 36, required: true, nullable: false }, { id: "revision", type: "number", required: true, nullable: false },
      { id: "state", type: "text", maxLength: 40, required: true, nullable: false }, { id: "enterpriseId", type: "text", maxLength: 36, required: true, nullable: true },
      { id: "requesterUserId", type: "text", maxLength: 191, required: true, nullable: true },
      ...["actorEnterpriseId", "supplierEnterpriseId", "orderId"].map(id => ({ id, type: "text" as const, maxLength: 36, required: true, nullable: true })),
      ...(isRailwayCommunicationEventType(type) ? [{ id: "railwayPhase", type: "text" as const, maxLength: 40, required: true, nullable: false }] : []),
      ...(value.kind === "invoice_request_split" || value.kind === "route_plan" || value.kind === "supervision_case" ? [{ id: "operationId", type: "text" as const, maxLength: 36, required: true, nullable: false }] : []),
      ...(value.kind === "project_plan" ? [{ id: "projectId", type: "text" as const, maxLength: 36, required: true, nullable: false }] : []),
      ...(isExceptionKind(value.kind) || value.kind === "route_plan" ? [{ id: "projectId", type: "text" as const, maxLength: 36, required: true, nullable: true }] : []),
      ...(value.kind === "waybill" || isHandoverKind(value.kind) ? [{ id: "operatorEnterpriseId", type: "text" as const, maxLength: 36, required: true, nullable: false }] : []),
      ...(isHandoverKind(value.kind) ? [{ id: "receiverEnterpriseId", type: "text" as const, maxLength: 36, required: true, nullable: true }] : [])
    ] })) };
}
export function communicationEventId(value: CommunicationEvent) {
  return "multimodal:" + createHash("sha256").update(communicationEventIdentity(value)).digest("hex");
}
export function communicationEnvelope(input: CommunicationEvent, version: string): CoreEventEnvelope {
  const value = CommunicationEvent.parse(input), definition = communicationEvents[value.type];
  if (value.record.kind !== definition.kind) throw new Error("通知类型与原业务对象不符");
  const plan = value.record.kind === "plan" || value.record.kind === "reverse_plan" || value.record.kind === "commission";
  const container = isContainerKind(value.record.kind), project = value.record.kind === "project_plan", routePlan = value.record.kind === "route_plan";
  const waybill = value.record.kind === "waybill", booking = value.record.kind === "booking", handover = isHandoverKind(value.record.kind), exception = isExceptionKind(value.record.kind);
  const invoiceSplit = value.record.kind === "invoice_request_split";
  const supervision = value.record.kind === "supervision_case";
  const railwayStage = isRailwayCommunicationEventType(value.type);
  const railwayBooking = booking && (railwayStage || (value.type === "booking_allocated" || value.type === "booking_restored")
    && value.actorEnterpriseId !== undefined && value.orderId !== undefined);
  if (!project && !exception && !routePlan && value.projectId !== undefined || !handover && value.receiverEnterpriseId !== undefined
    || !railwayStage && value.railwayPhase !== undefined || (project
    ? !value.projectId || !value.enterpriseId || value.requesterUserId !== null || value.orderId !== undefined || value.actorEnterpriseId !== undefined || value.supplierEnterpriseId !== undefined || value.operatorEnterpriseId !== undefined
    : routePlan
    ? !value.enterpriseId || !value.orderId || value.requesterUserId !== null || value.actorEnterpriseId !== undefined
      || value.supplierEnterpriseId !== undefined || value.operatorEnterpriseId !== undefined || value.record.state !== "adopted"
    : exception ? !value.enterpriseId || !value.orderId || value.actorEnterpriseId === undefined || value.requesterUserId === null
      || value.operatorEnterpriseId !== undefined || value.supplierEnterpriseId !== undefined
    : handover
    ? !value.enterpriseId || !value.orderId || !value.operatorEnterpriseId || !value.actorEnterpriseId || value.requesterUserId !== null || value.supplierEnterpriseId !== undefined
      || (value.record.kind === "handover" || value.record.kind === "pickup_handover" ? !value.receiverEnterpriseId : value.receiverEnterpriseId !== null)
    : container ? !value.enterpriseId || !value.actorEnterpriseId || value.requesterUserId !== null || value.operatorEnterpriseId !== undefined || value.supplierEnterpriseId !== undefined
      || (value.record.kind === "binding" ? !value.orderId : value.orderId !== null)
    : railwayBooking ? !value.enterpriseId || !value.actorEnterpriseId || !value.orderId || value.requesterUserId === null
      || value.operatorEnterpriseId !== undefined || value.supplierEnterpriseId !== undefined || railwayStage && value.railwayPhase === undefined
    : waybill ? !value.enterpriseId || !value.orderId || !value.operatorEnterpriseId || value.actorEnterpriseId !== value.operatorEnterpriseId || value.requesterUserId !== null || value.supplierEnterpriseId !== undefined
    : plan ? !value.enterpriseId || !value.orderId || !value.actorEnterpriseId || value.supplierEnterpriseId === undefined || value.requesterUserId !== null || value.operatorEnterpriseId !== undefined
    : supervision ? !value.enterpriseId || value.requesterUserId !== null || value.orderId !== undefined || value.actorEnterpriseId !== undefined
      || value.supplierEnterpriseId !== undefined || value.operatorEnterpriseId !== undefined || value.record.state !== (value.type === "supervision_replied"
        ? "awaiting_review" : value.type === "supervision_closed" ? "closed" : "awaiting_reply")
    : invoiceSplit ? !value.enterpriseId || value.requesterUserId !== null || value.orderId !== undefined || value.actorEnterpriseId !== undefined
      || value.supplierEnterpriseId !== undefined || value.operatorEnterpriseId !== undefined || value.record.state !== "recorded"
    : value.record.kind === "content" ? value.requesterUserId !== null || value.orderId !== undefined || value.actorEnterpriseId !== undefined || value.supplierEnterpriseId !== undefined || value.operatorEnterpriseId !== undefined
    : value.requesterUserId === null || value.orderId !== undefined || value.actorEnterpriseId !== undefined || value.supplierEnterpriseId !== undefined || value.operatorEnterpriseId !== undefined || booking && !value.enterpriseId))
    throw new Error("通知缺少原业务参与主体或带入了其他领域身份");
  // 原事件重放保留原键和原字段；新增运输事件可在一份整趟收据中对应多个业务对象。
  const id = communicationEventId(value);
  return { format: CORE_EVENT_FORMAT, id, tenantId: value.tenantId, coreId: "multimodal", coreVersion: version,
    type: communicationEventName(value.type), version: 1, object: { coreId: "multimodal", tenantId: value.tenantId, objectType: value.record.kind.replaceAll("_", "-"),
      objectId: value.record.id, revision: String(value.record.revision), sequence: null }, occurredAt: value.occurredAt,
    rootEventId: id, causeEventId: null, depth: 0, payload: { recordId: value.record.id, revision: value.record.revision, state: value.record.state,
      enterpriseId: value.enterpriseId, requesterUserId: value.requesterUserId, actorEnterpriseId: value.actorEnterpriseId ?? null,
      supplierEnterpriseId: value.supplierEnterpriseId ?? null, orderId: value.orderId ?? null,
      ...(railwayStage ? { railwayPhase: value.railwayPhase! } : {}),
      ...(invoiceSplit || routePlan || supervision ? { operationId: value.operationId } : {}),
      ...(project ? { projectId: value.projectId! } : {}),
      ...(exception || routePlan ? { projectId: value.projectId ?? null } : {}),
      ...(waybill || handover ? { operatorEnterpriseId: value.operatorEnterpriseId! } : {}),
      ...(handover ? { receiverEnterpriseId: value.receiverEnterpriseId! } : {}) } };
}
