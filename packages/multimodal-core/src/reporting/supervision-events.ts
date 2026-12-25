/** 站内通知只携带事项、轮次和原操作引用。收件和回读均按当前岗位复核原对象，内审及对外正文留在报表域。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../contracts";
import type { MultimodalAccess, MultimodalRepository } from "../service";
import type { CommunicationEvent } from "../communications/contracts";
import { communicationEnvelope } from "../communications/events";
import type { CommunicationContext } from "../communications/ports";
import type { SupervisionCase, SupervisionReminder } from "./contracts";
import { mayHandleReply, replyAssignmentsIn } from "./reply-work";
import type { MultimodalReportingService } from "./service";

export function supervisionEvent(operationId: string, value: SupervisionCase | SupervisionReminder): CommunicationEvent {
  const reminder = "caseId" in value;
  const state = reminder ? "awaiting_reply" : value.state;
  const type = reminder ? "supervision_reminded" : state === "closed" ? "supervision_closed"
    : state === "awaiting_review" ? "supervision_replied" : value.revision === 1 ? "supervision_requested" : "supervision_supplement_requested";
  return { operationId, tenantId: value.tenantId, enterpriseId: value.enterpriseId, type, requesterUserId: null,
    record: { kind: "supervision_case", id: reminder ? value.caseId : value.id, revision: reminder ? value.caseRevision : value.revision, state },
    evidence: "监管事项原要求、往返及催办收据", occurredAt: value.updatedAt };
}

function unavailable(): never { throw new MultimodalError("denied", "当前账号无法读取该轮监管事项的原通知"); }

async function source(store: MultimodalRepository, event: CoreEventEnvelope) {
  const operationId = Id.parse(event.payload.operationId);
  const receipt = await store.receipt(operationId), result = receipt?.reporting;
  if (!receipt || receipt.operationId !== operationId || receipt.enterprise.tenantId !== event.tenantId
    || receipt.enterprise.id !== event.payload.enterpriseId || (result?.kind !== "supervision_case" && result?.kind !== "supervision_reminder")
    || result.value.updatedBy !== receipt.actorId) return unavailable();
  const original = supervisionEvent(operationId, result.value);
  if (requestFingerprint(communicationEnvelope(original, event.coreVersion)) !== requestFingerprint(event)) return unavailable();
  const enterpriseId = receipt.enterprise.id, { id, revision } = original.record;
  const record = await store.reporting.supervisionCase(enterpriseId, id);
  if (!record || record.tenantId !== event.tenantId || record.enterpriseId !== enterpriseId || record.revision < revision) return unavailable();
  const events = await store.reporting.caseEvents(enterpriseId, id);
  const step = events[revision - 1], preceding = events[revision - 2];
  if (!step || step.caseRevision !== revision || step.caseId !== id || step.tenantId !== event.tenantId || step.enterpriseId !== enterpriseId
    || step.actorKind !== (original.type === "supervision_replied" ? "enterprise" : "government")) return unavailable();
  if (result.kind === "supervision_reminder") {
    const terms = await store.supervisionTerms.get(enterpriseId, id);
    if (!["requested", "supplement_requested"].includes(step.kind) || terms?.dueAt !== result.value.dueAt
      || Date.parse(original.occurredAt) <= Date.parse(terms.dueAt)) return unavailable();
  } else if (original.type !== "supervision_" + step.kind || step.updatedBy !== receipt.actorId
    || record.sourceVersion !== result.value.sourceVersion || requestFingerprint(record.reference) !== requestFingerprint(result.value.reference)) return unavailable();
  // 只把答复交给本轮签发人，把办结结果交给本轮答复人。
  let recipient: string | undefined;
  if (step.kind === "replied" || step.kind === "closed") {
    if (!preceding || preceding.caseRevision !== revision - 1 || preceding.caseId !== id || preceding.tenantId !== event.tenantId
      || preceding.enterpriseId !== enterpriseId || (step.kind === "closed" ? preceding.kind !== "replied"
        : !["requested", "supplement_requested"].includes(preceding.kind))) return unavailable();
    recipient = preceding.updatedBy;
  } else if (result.kind === "supervision_reminder" && record.revision === revision) {
    const assignments = await replyAssignmentsIn({ store, enterprise: receipt.enterprise,
      access: { tenantId: event.tenantId } }, [record]);
    recipient = assignments.get(id)?.assigneeId;
  }
  return { receipt, record, recipient, government: step.kind === "replied" };
}

export async function assertSupervisionMessage(reporting: MultimodalReportingService, context: CommunicationContext, event: CoreEventEnvelope) {
  const { principal } = context, store = context.store as MultimodalRepository, access = context.access as MultimodalAccess;
  if (principal.audience !== "operator" || principal.subjectId !== access.userId || principal.tenantId !== event.tenantId
    || !access.reportingPermissions.includes("reporting:read")) return unavailable();
  const { receipt, record, recipient, government } = await source(store, event);
  if (recipient && recipient !== access.userId) return unavailable();
  if (government) {
    if (!access.supervisionRead || access.dataScope !== "all" || !access.reportingPermissions.includes("reporting:supervision-note")) return unavailable();
  } else {
    const enterprise = await store.find(record.enterpriseId);
    if (!enterprise || !mayHandleReply({ store, access, enterprise })) return unavailable();
  }
  await reporting.assertReceipt(store, access, receipt);
}

export function createSupervisionEventSource<Tx>(input: { version: string; repository(tx: Tx, tenantId: string): MultimodalRepository }) {
  return {
    async confirm(tx: Tx, event: CoreEventEnvelope, reference: string) {
      if (event.coreVersion !== input.version || event.payload.operationId !== reference) return unavailable();
      const { record } = await source(input.repository(tx, event.tenantId), event);
      if (String(record.revision) !== event.object.revision || event.payload.state !== record.state) return unavailable();
    },
    async recipients(tx: Tx, event: CoreEventEnvelope) {
      const store = input.repository(tx, event.tenantId);
      const { record, recipient } = await source(store, event);
      if (recipient) return [{ userId: recipient, audience: "operator" as const }];
      const members = await store.members(record.enterpriseId);
      return members.filter(member => member.active).map(member => ({ userId: member.userId, audience: "operator" as const }));
    }
  };
}
