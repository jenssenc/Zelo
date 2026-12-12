/** 固定报告计划映射到原自动化合同；不推进时钟、不入队、不创建调度器。 */
import { z } from "zod";
import { AutomationRuleDefinitionSchema, CoreAutomationActionSchema, type AutomationRuleDefinition } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { ReportSubscription, ReportSubscriptionCriteria } from "../publishing/contracts";
import { reportSubscriptionQuery } from "../publishing/service";

export const REPORT_SUBSCRIPTION_ACTION = CoreAutomationActionSchema.parse({ id: "report.subscription.generate", version: 1,
  title: "生成本人已确认企业周期报告并投递站内消息", approval: "original_authority", retry: "never",
  permissions: [{ resource: "messages", action: "read" }, { resource: "messages", action: "manage" },
    { resource: "reporting", action: "read" }, { resource: "reporting", action: "reports" }], input: [
    ...["subscriptionId", "confirmationOperationId", "enterpriseId"].map(id => ({ id, type: "text", maxLength: 36, required: true, nullable: false })),
    ...["tenantId", "userId"].map(id => ({ id, type: "text", maxLength: 191, required: true, nullable: false })),
    ...["createdAt", "confirmedAt"].map(id => ({ id, type: "text", maxLength: 30, required: true, nullable: false })),
    { id: "subscriptionRevision", type: "number", required: true, nullable: false },
    { id: "reportKind", type: "text", choices: ReportSubscriptionCriteria.shape.kind.options, required: true, nullable: false },
    { id: "period", type: "text", choices: ReportSubscriptionCriteria.shape.period.options, required: true, nullable: false },
    ...["filterCustomerId", "filterRouteId"].map(id => ({ id, type: "text", maxLength: 36, required: true, nullable: true })),
    { id: "filterMode", type: "text", maxLength: 20, required: true, nullable: true },
    { id: "filterRegion", type: "text", maxLength: 160, required: true, nullable: true }] });
export const ReportConfirmation = ReportSubscription.omit({ job: true }).extend({ audience: z.literal("operator"), state: z.literal("active") }).strict();
export type ReportConfirmation = z.infer<typeof ReportConfirmation>;
export const ReportActionInput = z.object({ subscriptionId: z.string().uuid(), subscriptionRevision: z.number().int().min(1),
  confirmationOperationId: z.string().uuid(), tenantId: z.string().min(1).max(191), userId: z.string().min(1).max(191), enterpriseId: z.string().uuid(),
  reportKind: ReportSubscriptionCriteria.shape.kind, period: ReportSubscriptionCriteria.shape.period,
  filterCustomerId: z.string().uuid().nullable(), filterRouteId: z.string().uuid().nullable(),
  filterMode: z.enum(["road", "rail", "water", "air", "transfer"]).nullable(), filterRegion: z.string().max(160).nullable(),
  createdAt: z.string().datetime({ precision: 3 }), confirmedAt: z.string().datetime({ precision: 3 }) }).strict();
export function reportConfirmation(subscription: ReportSubscription): ReportConfirmation {
  const { job: _job, ...value } = subscription;
  return ReportConfirmation.parse(value);
}
export function reportActionInput(confirmation: ReportConfirmation) {
  const value = ReportConfirmation.parse(confirmation);
  return ReportActionInput.parse({ subscriptionId: value.id, subscriptionRevision: value.revision, confirmationOperationId: value.operationId,
    tenantId: value.tenantId, userId: value.userId, enterpriseId: value.criteria.enterpriseId, reportKind: value.criteria.kind, period: value.criteria.period,
    filterCustomerId: value.criteria.filter.customerId ?? null, filterRouteId: value.criteria.filter.routeId ?? null,
    filterMode: value.criteria.filter.mode ?? null, filterRegion: value.criteria.filter.region ?? null, createdAt: value.createdAt, confirmedAt: value.updatedAt });
}
export function readReportConfirmation(input: unknown): ReportConfirmation {
  const value = ReportActionInput.parse(input);
  return ReportConfirmation.parse({ id: value.subscriptionId, revision: value.subscriptionRevision, operationId: value.confirmationOperationId,
    tenantId: value.tenantId, userId: value.userId, audience: "operator", state: "active", createdAt: value.createdAt, updatedAt: value.confirmedAt,
    criteria: { enterpriseId: value.enterpriseId, kind: value.reportKind, period: value.period, timeZone: "Asia/Shanghai",
      templateId: "multimodal.previous-period.v1", channel: "in_app", filter: {
        ...(value.filterCustomerId === null ? {} : { customerId: value.filterCustomerId }), ...(value.filterRouteId === null ? {} : { routeId: value.filterRouteId }),
        ...(value.filterMode === null ? {} : { mode: value.filterMode }), ...(value.filterRegion === null ? {} : { region: value.filterRegion }) } } });
}
export function reportRuleDefinition(confirmation: ReportConfirmation): AutomationRuleDefinition {
  const value = ReportConfirmation.parse(confirmation), input = reportActionInput(value);
  // 月报只在原日历的每月首日运行；日/周不添加monthDays，保留历史定义字节与指纹。
  return AutomationRuleDefinitionSchema.parse({ name: `企业周期报告 ${value.id} v${value.revision}`,
    trigger: { kind: "schedule", schedule: { kind: "daily", timeZone: value.criteria.timeZone, localTime: "08:00",
      weekdays: value.criteria.period === "weekly" ? [1] : [0, 1, 2, 3, 4, 5, 6],
      ...(value.criteria.period === "monthly" ? { monthDays: [1] } : {}), startsAt: value.updatedAt, endsAt: null,
      missingTime: "skip", repeatedTime: "earlier", catchUp: "latest", catchUpLimit: 1, catchUpHours: 168, overlap: "queue_one" } },
    conditions: [], action: { kind: "core", coreId: "multimodal", id: REPORT_SUBSCRIPTION_ACTION.id, version: REPORT_SUBSCRIPTION_ACTION.version,
      input: Object.fromEntries(Object.entries(input).map(([key, entry]) => [key, { kind: "literal", value: entry }])) },
    limits: { maxAttempts: 1, backoffSeconds: 30, maxBackoffSeconds: 30, concurrency: 1, backlog: 2, maxDepth: 1, perMinute: 1 } });
}
export function confirmationFromDefinition(input: unknown) {
  const definition = AutomationRuleDefinitionSchema.parse(input);
  if (definition.action.kind !== "core" || Object.values(definition.action.input).some(value => value.kind !== "literal"))
    throw new MultimodalError("denied", "报告只允许固定原订阅计划");
  const confirmation = readReportConfirmation(Object.fromEntries(Object.entries(definition.action.input).map(([key, value]) => [key, value.kind === "literal" ? value.value : undefined])));
  if (requestFingerprint(definition) !== requestFingerprint(reportRuleDefinition(confirmation)))
    throw new MultimodalError("denied", "报告计划、模板或运行限制已偏离原确认");
  return confirmation;
}
/** 同一订阅完整期间只有一个业务号；重启、恢复或新规则版均不换号生成第二份报告。 */
export function reportPeriodOperationId(confirmation: ReportConfirmation, scheduledFor: string) {
  const query = reportSubscriptionQuery(confirmation.criteria, scheduledFor);
  const hash = requestFingerprint({ format: "multimodal-report-period-1", tenantId: confirmation.tenantId, subscriptionId: confirmation.id,
    from: query.from, until: query.until });
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}
