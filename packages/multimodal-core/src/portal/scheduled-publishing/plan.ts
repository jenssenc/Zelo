/** 原批准版本映射到原每日日历的单次窗口；不取整、入队或另建预约账。 */
import { AutomationRuleDefinitionSchema, CoreAutomationActionSchema, type AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { previewAutomationSchedule } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { ContentDecision } from "../contracts";
import { SchedulePortalPublication, ScheduledPublicationConfirmation } from "./contracts";
export { SchedulePortalPublication, CancelPortalPublication, ScheduledPublicationConfirmation, ScheduledPublicationBinding } from "./contracts";

export const PORTAL_SCHEDULED_PUBLISH_ACTION = CoreAutomationActionSchema.parse({ id: "portal.content.publish", version: 1,
  title: "按本人持久委托发布已审核的准确内容版本", approval: "original_authority", retry: "never",
  permissions: [{ resource: "portal", action: "read" }, { resource: "portal", action: "publish" }], input: [
    ...["id", "scheduleOperationId", "publishOperationId"].map(id => ({ id, type: "text", maxLength: 36, required: true, nullable: false })),
    { id: "enterpriseId", type: "text", maxLength: 36, required: true, nullable: true },
    ...["tenantId", "publisherId"].map(id => ({ id, type: "text", maxLength: 191, required: true, nullable: false })),
    { id: "revision", type: "number", required: true, nullable: false },
    { id: "approvedHash", type: "text", maxLength: 64, required: true, nullable: false },
    ...["publishAt", "confirmedAt"].map(id => ({ id, type: "text", maxLength: 30, required: true, nullable: false })),
    { id: "note", type: "text", maxLength: 2000, required: true, nullable: false }] });

/** publishAt是已审核稿的绝对时刻。UTC只用于无歧义地表达原瞬间，不改写用户时区或源时间。 */
export function scheduledPublicationDefinition(input: ScheduledPublicationConfirmation): AutomationRuleDefinition {
  const confirmation = ScheduledPublicationConfirmation.parse(input), instant = Date.parse(confirmation.publishAt);
  if (!Number.isFinite(instant) || instant % 60_000 !== 0)
    throw new MultimodalError("state_conflict", "原日历只支持整分钟的单次发布，秒或毫秒计划尚未接入；不会自动取整");
  const endsAt = new Date(instant + 1).toISOString();
  const definition = AutomationRuleDefinitionSchema.parse({ name: `预约发布 ${confirmation.id} v${confirmation.revision}`,
    trigger: { kind: "schedule", schedule: { kind: "daily", timeZone: "UTC", localTime: confirmation.publishAt.slice(11, 16),
      weekdays: [0, 1, 2, 3, 4, 5, 6], startsAt: confirmation.publishAt, endsAt,
      missingTime: "skip", repeatedTime: "earlier", catchUp: "skip", catchUpLimit: 1, catchUpHours: 1, overlap: "skip" } },
    conditions: [], action: { kind: "core", coreId: "multimodal", id: PORTAL_SCHEDULED_PUBLISH_ACTION.id,
      version: PORTAL_SCHEDULED_PUBLISH_ACTION.version,
      input: Object.fromEntries(Object.entries(confirmation).map(([key, value]) => [key, { kind: "literal", value }])) },
    limits: { maxAttempts: 1, backoffSeconds: 30, maxBackoffSeconds: 30, concurrency: 1, backlog: 1, maxDepth: 1, perMinute: 1 } });
  const preview = previewAutomationSchedule(definition.trigger.kind === "schedule" ? definition.trigger.schedule : undefined,
    new Date(instant - 1).toISOString(), endsAt, 2);
  if (preview.truncated || preview.occurrences.length !== 1 || preview.occurrences[0].at !== confirmation.publishAt)
    throw new MultimodalError("state_conflict", "原日历不能准确表达该单次发布时刻");
  return definition;
}
export function scheduledConfirmationFromDefinition(input: unknown): ScheduledPublicationConfirmation {
  const definition = AutomationRuleDefinitionSchema.parse(input);
  if (definition.action.kind !== "core" || Object.values(definition.action.input).some(value => value.kind !== "literal"))
    throw new MultimodalError("denied", "定时发布只接受原确认的固定计划");
  const confirmation = ScheduledPublicationConfirmation.parse(Object.fromEntries(Object.entries(definition.action.input)
    .map(([key, value]) => [key, value.kind === "literal" ? value.value : undefined])));
  if (requestFingerprint(definition) !== requestFingerprint(scheduledPublicationDefinition(confirmation)))
    throw new MultimodalError("denied", "发布计划、原版本或运行政策偏离了原确认");
  return confirmation;
}
export function scheduledPublicationRequest(confirmation: ScheduledPublicationConfirmation) {
  return SchedulePortalPublication.parse({ operationId: confirmation.scheduleOperationId, publishOperationId: confirmation.publishOperationId,
    expectedRevision: confirmation.revision, note: confirmation.note });
}
export function scheduledPublicationDecision(confirmation: ScheduledPublicationConfirmation) {
  return ContentDecision.parse({ operationId: confirmation.publishOperationId, expectedRevision: confirmation.revision, action: "publish", note: confirmation.note });
}
export function scheduledPublicationFingerprint(confirmation: ScheduledPublicationConfirmation, action: "schedule_publish" | "publish") {
  const input = action === "schedule_publish" ? scheduledPublicationRequest(confirmation) : scheduledPublicationDecision(confirmation);
  return requestFingerprint({ actor: confirmation.publisherId, permission: "portal:publish", action, input: { ...input, id: confirmation.id } });
}
