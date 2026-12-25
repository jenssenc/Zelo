/** 治理只读取原客服责任/待接手与释放依据，不把待接手当已接手，不交接内部意见。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MULTIMODAL_CORE_VERSION, MultimodalError } from "../../contracts";
import { communicationEnvelope } from "../events";
import type { EventWorkItem } from "./contracts";
import { eventWorkItem } from "./identifiers";
import type { CommittedCommunication, EventContext, EventServices } from "./ports";
import { readGovernanceEventReceiptIn } from "./receipt-sources";
export async function governanceEventItems(context: EventContext, original: CommittedCommunication, services: EventServices,
  delivery: EventWorkItem["delivery"]): Promise<EventWorkItem[]> {
  const { event, operationId } = original, receipt = await readGovernanceEventReceiptIn(context, original), result = receipt.communications;
  const fixed = await context.store.communications.supportVersion(result.id, result.revision), current = await context.store.communications.support(result.id);
  const names = { create_assign: "support_assigned", assign: "support_assigned", accept_assignment: "support_assignment_accepted" } as const;
  const type = names[result.action as keyof typeof names];
  if (!type || !fixed || !current || receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== fixed.enterpriseId
    || result.actorAudience !== "operator" || fixed.id !== result.id || fixed.revision !== result.revision
    || fixed.updatedBy !== receipt.actorId || current.id !== fixed.id || current.tenantId !== fixed.tenantId)
    throw new MultimodalError("state_conflict", "治理原责任或操作不一致");
  const expected = communicationEnvelope({ tenantId: fixed.tenantId, enterpriseId: fixed.enterpriseId, operationId, type,
    requesterUserId: fixed.requesterUserId, record: { kind: "support", id: fixed.id, revision: fixed.revision, state: fixed.state },
    occurredAt: fixed.updatedAt, evidence: "原客服操作及版本" }, MULTIMODAL_CORE_VERSION);
  if (requestFingerprint(expected) !== requestFingerprint(event)) throw new MultimodalError("denied", "治理原事件与版本不符");
  if (!fixed.governance || !current.governance || context.principal.audience !== "operator" || context.access.supervisionRead) return [];
  const target = fixed.pendingAssignment ?? { enterpriseId: fixed.enterpriseId, assignedUserId: fixed.assignedUserId };
  if (target.assignedUserId && target.assignedUserId !== context.access.userId) return [];
  if (fixed.pendingAssignment && current.pendingAssignment) {
    if (requestFingerprint(fixed.pendingAssignment) !== requestFingerprint(current.pendingAssignment)) return [];
    await services.core.communications.assertAssignmentTargetIn(context, current);
  } else {
    if (current.enterpriseId !== target.enterpriseId || (target.assignedUserId !== null
      ? current.assignedUserId !== target.assignedUserId : current.assignedUserId !== context.access.userId)) return [];
    await services.core.communications.assertSupport(context, current, true);
  }
  // 发出转交后原责任方仍须负责。只有核过本次接手邀请的目标人看到待接手。
  const responsibility = current.state === "closed" ? "closed" : current.state === "resolved" ? "operations_review"
    : fixed.pendingAssignment && current.pendingAssignment ? "handoff" : "mine";
  return [eventWorkItem({ scenario: "governance", origin: { kind: "communication", eventId: event.id }, tenantId: context.access.tenantId,
    audience: "operator", enterpriseId: target.enterpriseId,
    source: { kind: "support", id: fixed.id, revision: fixed.revision, operationId, occurredAt: event.occurredAt, fingerprint: original.fingerprint },
    target: { kind: "support", id: fixed.id, revision: fixed.revision }, intent: fixed.pendingAssignment ? "governance_assignment" : "governance_reply",
    responsibility, currentRevision: current.revision, currentState: current.state, state: ["resolved", "closed"].includes(current.state) ? "resolved"
      : current.revision !== fixed.revision ? "changed" : "pending", delivery })];
}
