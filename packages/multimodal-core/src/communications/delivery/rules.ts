import { createHash } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { MultimodalError } from "../../contracts";
import { communicationEvents, communicationEventType } from "../events";
import { SmsBinding, SmsOutcome, SmsView, type SmsRecipient, type SmsRecord } from "./contracts";
export const smsDeliveryId = (tenantId: string, eventId: string, recipient: SmsRecipient) =>
  `mm-sms-${createHash("sha256").update(JSON.stringify([tenantId, eventId, recipient.userId, recipient.audience])).digest("hex")}`;
export function smsVariables(event: CoreEventEnvelope) {
  const type = communicationEventType(event.type); if (!type) throw new MultimodalError("state_conflict", "原事件没有短信变量映射");
  return { eventTitle: communicationEvents[type].title, reference: event.object.objectId, revision: event.object.revision };
}
export function smsPreparedHash(binding: Pick<SmsBinding, "tenantId" | "eventId" | "eventFingerprint" | "recipient" | "basis">) {
  return requestFingerprint({ tenantId: binding.tenantId, eventId: binding.eventId, eventFingerprint: binding.eventFingerprint, recipient: binding.recipient, basis: binding.basis });
}
export function assertSmsRecord(record: SmsRecord) {
  const { binding, outcome } = record; SmsBinding.parse(binding); SmsOutcome.parse(outcome);
  if (binding.id !== smsDeliveryId(binding.tenantId, binding.eventId, binding.recipient) || binding.preparedHash !== smsPreparedHash(binding)
    || Boolean(binding.basis) !== Boolean(binding.protectedPayload) || binding.basis && binding.basis.enterpriseId !== binding.enterpriseId
    || !binding.basis && ["queued", "delivery_uncertain", "accepted", "pending", "delivered", "failed"].includes(outcome.status)
    || ["accepted", "pending", "delivered", "failed"].includes(outcome.status) && (!outcome.dispatchedAt || !outcome.providerMessageId)
    || outcome.status === "queued" && outcome.dispatchedAt) throw new Error("原业务短信绑定与投递事实不一致");
}
export const smsTerminal = (status: SmsOutcome["status"]) => status === "delivered" || status === "failed";
export function smsView(record: SmsRecord, manageable: boolean, connected: boolean) {
  const { binding: b, outcome: o } = record;
  return SmsView.parse({ id: b.id, eventId: b.eventId, sourceOperationReference: b.sourceOperationReference, enterpriseId: b.enterpriseId,
    recipient: b.recipient, targetMasked: b.targetMasked, templateCode: b.basis?.template.code ?? null, provider: b.basis?.configuration.provider ?? null,
    configurationReference: b.basis?.configuration.id ?? null, status: o.status, revision: o.revision, reason: o.reason,
    dispatchedAt: o.dispatchedAt, acceptedAt: o.acceptedAt, observedAt: o.observedAt, conflict: o.conflict,
    lastQueryStatus: o.lastQueryStatus, lastQueryAt: o.lastQueryAt,
    canDispatch: manageable && connected && o.status === "queued" && !o.dispatchedAt,
    canQuery: manageable && connected && Boolean(o.dispatchedAt && o.providerMessageId) && !smsTerminal(o.status) });
}
