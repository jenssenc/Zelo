/** 普通事项、要求消息与后续催办使用同一轮的原待办。本人收件状态单独从站内事件核对。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { decodeReportingResult } from "../../reporting/receipts";
import { mayHandleReply, replyAssignmentsIn } from "../../reporting/reply-work";
import { supervisionEvent } from "../../reporting/supervision-events";
import type { CommunicationEvent } from "../contracts";
import type { MultimodalOperationIndex } from "../../operation-index";
import type { EventOrigin, EventWorkItem } from "./contracts";
import { eventWorkItem } from "./identifiers";
import type { EventContext, EventServices } from "./ports";
import { readSupervisionEventReceiptIn } from "./receipt-sources";
export async function supervisionEventItems(context: EventContext, origin: Extract<EventOrigin, { kind: "supervision" }>, services: EventServices,
  index: MultimodalOperationIndex, delivery?: (event: CommunicationEvent) => Promise<EventWorkItem["delivery"]>): Promise<EventWorkItem[]> {
  if (context.principal.audience !== "operator" || context.access.supervisionRead || context.access.operationsRead
    || !context.access.reportingPermissions?.includes("reporting:supervision-reply")) return [];
  const scope = await services.core.reporting.authorizeReportIn(context.store, context.access, context.principal, origin.enterpriseId);
  if (!mayHandleReply(scope)) return [];
  const receipt = await readSupervisionEventReceiptIn(context, origin.operationId, index);
  const result = decodeReportingResult(receipt.reporting, context.access.tenantId, origin.enterpriseId);
  if (!result || result.kind !== "supervision_case" || result.value.state !== "awaiting_reply") throw new MultimodalError("state_conflict", "原监管收据不是企业说明要求");
  await services.core.reporting.assertReceipt(context.store, context.access, receipt);
  const fixed = result.value, current = await context.store.reporting.supervisionCase(origin.enterpriseId, fixed.id);
  const events = (await context.store.reporting.caseEvents(origin.enterpriseId, fixed.id)).filter(value => value.caseRevision === fixed.revision
    && ["requested", "supplement_requested"].includes(value.kind));
  if (!current || current.tenantId !== fixed.tenantId || current.enterpriseId !== fixed.enterpriseId
    || current.id !== fixed.id || current.sourceVersion !== fixed.sourceVersion
    || requestFingerprint(current.reference) !== requestFingerprint(fixed.reference)
    || events.length !== 1 || events[0].tenantId !== context.access.tenantId || events[0].enterpriseId !== origin.enterpriseId
    || events[0].caseId !== fixed.id || events[0].actorKind !== "government" || events[0].updatedBy !== receipt.actorId || fixed.updatedBy !== receipt.actorId)
    throw new MultimodalError("state_conflict", "原监管事项、事件和收据未一致保存");
  // 原监管服务分别stamp事项和事件；同事务以caseRevision/主体关联，不要求两次取时完全相等。
  const projection = await services.reporting.referenceIn(context, current.reference);
  if (!projection || projection.tenantId !== context.access.tenantId || projection.enterpriseId !== origin.enterpriseId
    || projection.sourceVersion !== fixed.sourceVersion || requestFingerprint(projection.reference) !== requestFingerprint(current.reference))
    throw new MultimodalError("denied", "监管原对象或精确来源版本当前不可读");
  const owner = (await replyAssignmentsIn(scope, [current])).get(current.id);
  if (owner && owner.assigneeId !== context.access.userId) return [];
  const responsibility = current.state === "closed" ? "closed" : current.state === "awaiting_review" ? "supervision_review"
    : owner ? "mine" : "unclaimed";
  return [eventWorkItem({ scenario: "supervision", origin, tenantId: context.access.tenantId, audience: "operator", enterpriseId: origin.enterpriseId,
    source: { kind: "supervision_case", id: fixed.id, revision: fixed.revision, operationId: origin.operationId,
      occurredAt: events[0].updatedAt, fingerprint: requestFingerprint({ operationId: origin.operationId, fixed, event: events[0] }) },
    target: { kind: "supervision_case", id: fixed.id, revision: fixed.revision }, intent: "supervision_reply", currentRevision: current.revision,
    responsibility, currentState: current.state, state: current.state !== "awaiting_reply" ? "resolved" : current.revision !== fixed.revision ? "changed" : "pending",
    delivery: delivery ? await delivery(supervisionEvent(origin.operationId, fixed)) : { state: "not_connected", messageId: null } })];
}
