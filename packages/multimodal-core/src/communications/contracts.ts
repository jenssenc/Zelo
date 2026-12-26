/** 消息只保留原事件引用和个人状态；客服保存真实责任、答复与回访。合同不授予对象或客户权限。 */
import { z } from "zod";
import type { ExceptionEvent } from "../exceptions/ports";
import { GovernanceReportTarget, GovernanceReview, GovernanceReviewEvidence, GovernanceSupportReference, GovernanceSupportView } from "./governance-contracts";
import { OperationsDataset } from "../reporting/operations/contracts";
import { RailwayRequestPhase } from "../waybills/rail-requests/contracts";
import { railwayCommunicationStageTypes } from "./railway-events";
import { AttachmentId } from "../attachments/contracts";
const Id = z.string().uuid(), UserId = z.string().min(1).max(191), Text = z.string().trim().min(1).max(2000);
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1), Expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
export const CommunicationAudience = z.enum(["operator", "client"]);
export const CustomerInboxTopic = z.enum(["quotation", "orders", "departure", "arrival", "handover", "delay", "delivery", "payment_due", "invoice", "support", "news"]);
export const MessageTopic = z.enum([...CustomerInboxTopic.options, "supervision"]);
/** MM09只登记原生产者已有事件；独立对象名避免将最终签收误当原服务回执delivery。 */
export const ExceptionCommunicationEventType = z.enum(["delivery_offered", "delivery_proxy_recorded", "delivery_proxy_disputed", "delivery_confirmed", "delivery_cancelled",
  "incident_reported", "incident_resolved", "disposition_proposed", "disposition_withdrawn", "disposition_decided", "reverse_return_handed_over", "disposition_executed",
  "change_submitted", "change_withdrawn", "change_responded", "change_agreement_offered", "change_agreement_decided", "change_contract_applied", "change_commissions_applied",
  "policy_documented", "policy_cancelled", "claim_submitted", "claim_offered", "claim_decided", "claim_closed", "emergency_recorded", "emergency_decided", "emergency_closed"]) satisfies z.ZodType<ExceptionEvent["type"]>;
export type ExceptionCommunicationEventType = z.infer<typeof ExceptionCommunicationEventType>;
export const ExceptionCommunicationRecordKind = z.enum(["exception_delivery", "exception_incident", "exception_disposition", "exception_change_request", "exception_policy", "exception_claim", "exception_emergency"]);
export type ExceptionCommunicationRecordKind = z.infer<typeof ExceptionCommunicationRecordKind>;
export const CommunicationEventType = z.enum(["demand_submitted", "inquiry_assigned", "quote_ready", "quote_accepted", "service_submitted", "service_confirmed",
  "pickup_handover_submitted", "pickup_handover_confirmed", "pickup_handover_rejected", "pickup_handover_withdrawn",
  "pickup_handover_correction_requested", "pickup_handover_correction_rejected", "pickup_handover_correction_withdrawn", "pickup_handover_reversed",
  "plan_confirmed", "reverse_plan_confirmed", "project_plan_confirmed", "commission_issued", "commission_responded", "commission_cancel_requested",
  "waybill_assigned", "waybill_loaded", "waybill_departed", "waybill_arrived", "waybill_cancelled",
  "booking_requested", "booking_offered", "booking_responded", "booking_external_recorded", "booking_cancel_requested", "booking_cancelled", "booking_rejected", "booking_allocated", "booking_restored",
  "handover_submitted", "handover_confirmed", "handover_rejected", "handover_withdrawn", "handover_correction_requested", "handover_correction_rejected", "handover_correction_withdrawn", "handover_reversed", "cargo_quality_recorded", "station_task_scheduled", "station_task_updated",
  "container_grant_offered", "container_grant_decided", "container_packed", "container_unpacked", "container_seal_changed", "tracking_point_recorded",
  "content_published", "content_corrected", "content_withdrawn", "cooperation_updated",
  "invoice_request_split", "route_plan_adopted",
  "supervision_requested", "supervision_supplement_requested", "supervision_replied", "supervision_closed", "supervision_reminded",
  "support_opened", "support_replied", "support_assigned", "support_assignment_accepted", "support_assignment_rejected", "support_resolved", "support_followed_up", "support_closed", "support_reopened", "support_recalculation_requested", "suggestion_decided",
  ...ExceptionCommunicationEventType.options, ...railwayCommunicationStageTypes]);
export const CommunicationEvent = z.object({ tenantId: UserId, enterpriseId: Id.nullable(), operationId: Id, type: CommunicationEventType,
  projectId: Id.optional(),
  requesterUserId: UserId.nullable(), actorEnterpriseId: Id.nullable().optional(), supplierEnterpriseId: Id.nullable().optional(), operatorEnterpriseId: Id.optional(), receiverEnterpriseId: Id.nullable().optional(), orderId: Id.nullable().optional(),
  railwayPhase: RailwayRequestPhase.optional(),
  record: z.object({ kind: z.enum(["demand", "share", "inquiry", "quote", "order", "delivery", "support", "supervision_case", "plan", "reverse_plan", "project_plan", "route_plan", "commission", "waybill", "booking", "handover", "pickup_handover", "quality", "task", "grant", "binding", "seal", "tracking", "content", "cooperation", "invoice_request_split", ...ExceptionCommunicationRecordKind.options]), id: Id, revision: Revision, state: z.string().min(1).max(40) }).strict(),
  evidence: Text, occurredAt: z.string().datetime({ precision: 3 }) }).strict();
export type CommunicationEvent = z.infer<typeof CommunicationEvent>;
export type CommunicationAudience = z.infer<typeof CommunicationAudience>;
export type MessageTopic = z.infer<typeof MessageTopic>;
export const MessageSubscription = z.object({ topic: MessageTopic, enabled: z.boolean(), revision: Revision,
  categoryIds: z.array(Id).min(1).max(30).nullable().optional(),
  channels: z.array(z.literal("in_app")).max(1), updatedAt: z.string().datetime() }).strict();
export type MessageSubscription = z.infer<typeof MessageSubscription>;
export const SaveMessageSubscription = z.object({ operationId: Id, topic: MessageTopic, enabled: z.boolean(), expectedRevision: Expected,
  channels: z.array(z.literal("in_app")).max(1) }).strict();
export const CommunicationSource = z.object({ kind: z.enum(["order", "service", "statement"]), id: Id }).strict();
export const SupportAssignment = z.object({ enterpriseId: Id.nullable(), assignedUserId: UserId.nullable(), dueAt: z.string().datetime().nullable(),
  requestedBy: UserId, requestedAt: z.string().datetime() }).strict();
export const SupportClosure = z.object({ status: z.enum(["ready", "blocked", "unavailable"]),
  reasons: z.array(z.enum(["resolution_required", "assignment_pending", "follow_up_pending", "business_dispute", "refund_pending", "business_unavailable"])).max(6) }).strict();
export type SupportClosure = z.infer<typeof SupportClosure>;
export const SupportCase = z.object({ id: Id, tenantId: UserId, enterpriseId: Id.nullable(), requesterUserId: UserId, requesterAudience: CommunicationAudience,
  customerId: Id.nullable(), source: CommunicationSource.nullable(), category: z.enum(["consultation", "complaint", "suggestion"]),
  title: z.string().trim().min(1).max(160), description: Text, severity: z.enum(["ordinary", "serious"]),
  state: z.enum(["open", "processing", "awaiting_customer", "resolved", "closed"]), revision: Revision,
  dueAt: z.string().datetime().nullable(), assignedUserId: UserId.nullable(), resolution: Text.nullable(),
  pendingAssignment: SupportAssignment.nullable().optional(),
  governance: GovernanceSupportReference.optional(),
  suggestionDecision: z.enum(["pending", "approved", "revoked"]), decisionEvidence: Text.nullable(),
  createdAt: z.string().datetime(), updatedAt: z.string().datetime(), updatedBy: UserId }).strict();
export type SupportCase = z.infer<typeof SupportCase>;
export const SupportEntry = z.object({ id: Id, caseId: Id, revision: Revision, actorId: UserId, audience: CommunicationAudience,
  governanceReview: GovernanceReviewEvidence.optional(),
  kind: z.enum(["reply", "assignment", "assignment_accepted", "assignment_rejected", "resolution", "follow_up", "closure", "reopen", "recalculation_requested", "suggestion_decision"]),
  responsibilityEnterpriseId: Id.nullable().optional(),
  visibility: z.enum(["shared", "internal"]), text: Text, evidence: Text, occurredAt: z.string().datetime(), recordedAt: z.string().datetime(),
  phoneOutcome: z.enum(["reached", "unreachable"]).nullable(), attachments: z.array(AttachmentId).max(10) }).strict();
export type SupportEntry = z.infer<typeof SupportEntry>;
export const SupportDetail = z.object({ value: SupportCase, entries: z.array(SupportEntry), overdue: z.boolean(),
  governance: GovernanceSupportView.nullable().optional(), governanceReview: GovernanceReview.optional(),
  access: z.enum(["requester", "staff", "supervisor", "handoff"]), assignmentDecisionAllowed: z.boolean(), closure: SupportClosure,
  followUpStatus: z.enum(["not_required", "pending", "completed"]), attachmentsStatus: z.enum(["available", "not_connected"]) }).strict();
export const CreateSupportCase = z.object({ operationId: Id, enterpriseId: Id.nullable(), customerId: Id.nullable(), source: CommunicationSource.nullable(),
  category: SupportCase.shape.category, title: SupportCase.shape.title, description: Text, severity: SupportCase.shape.severity }).strict();
export const SupportAction = z.object({ operationId: Id, expectedRevision: Revision, action: z.enum(["reply", "assign", "accept_assignment", "reject_assignment", "resolve", "follow_up", "close", "reopen", "request_recalculation", "approve_suggestion", "revoke_suggestion"]),
  reviewVersion: GovernanceReview.shape.version.optional(),
  report: GovernanceReportTarget.optional(),
  text: Text, evidence: Text, visibility: z.enum(["shared", "internal"]).default("shared"),
  enterpriseId: Id.nullable().optional(), assignedUserId: UserId.nullable().optional(), dueAt: z.string().datetime().nullable().optional(),
  occurredAt: z.string().datetime().optional(), phoneOutcome: z.enum(["reached", "unreachable"]).optional(), attachments: z.array(AttachmentId).max(10).default([]) }).strict();
export const CommunicationQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(), from: z.string().datetime().optional(), until: z.string().datetime().optional() }).strict();
export const SupportQuery = CommunicationQuery.extend({ enterpriseId: Id.optional(), category: SupportCase.shape.category.optional(), state: SupportCase.shape.state.optional() }).strict();
export type SupportQuery = z.infer<typeof SupportQuery>;
/** 原客户查询仍只使用 SupportQuery 子集。后台个人责任由当前登录人确定。 */
export const OperatorSupportQuery = SupportQuery.extend({
  origin: z.enum(["all", "client", "operator", "governance"]).optional(),
  governanceCategory: GovernanceSupportView.shape.category.optional(), dataset: OperationsDataset.optional(),
  responsibility: z.enum(["assigned", "pending", "submitted"]).optional(),
  dateField: z.enum(["updated", "due", "proposed"]).optional()
}).strict();
export type OperatorSupportQuery = z.infer<typeof OperatorSupportQuery>;
export const SupportListItem = SupportCase.extend({ governanceCategory: GovernanceSupportView.shape.category.optional() });
export type SupportListItem = z.infer<typeof SupportListItem>;
export const SupportPage = z.object({ rows: z.array(SupportListItem), total: z.number().int().min(0) }).strict();
export const MessageQuery = CommunicationQuery.extend({ topic: MessageTopic.optional(), state: z.enum(["inbox", "unread", "archived"]).default("inbox") }).strict();
export type MessageQuery = z.infer<typeof MessageQuery>;
const MessageSourceReference = z.object({ kind: z.enum([...CommunicationEvent.shape.record.shape.kind.options, "notification", "report_subscription", "report", "notice", "enterprise"]), id: Id, revision: Revision }).strict();
/** 客户详情可带已复权的分票客户或运单原合同定位；列表仍只提供原事件对象引用。 */
export const MessageSource = z.discriminatedUnion("kind", [
  MessageSourceReference.extend({ kind: MessageSourceReference.shape.kind.exclude(["invoice_request_split", "waybill"]) }),
  MessageSourceReference.extend({ kind: z.literal("invoice_request_split"), customerId: Id.optional() }),
  MessageSourceReference.extend({ kind: z.literal("waybill"), orderId: Id.optional() })
]);
export const Message = z.object({ id: Id, eventId: z.string().min(1).max(128), title: z.string().min(1).max(160), topic: MessageTopic,
  text: z.string().max(5000).nullable().optional(), state: z.enum(["available", "withdrawn", "expired"]).optional(), category: z.string().max(191).optional(), importance: z.enum(["normal", "important"]).optional(),
  revision: Revision, source: MessageSource,
  enterpriseId: Id.nullable(), occurredAt: z.string().datetime(), receivedAt: z.string().datetime(), readAt: z.string().datetime().nullable(),
  archivedAt: z.string().datetime().nullable(), delivery: z.literal("in_app_recorded") }).strict();
export type Message = z.infer<typeof Message>;
export const MessagePage = z.object({ rows: z.array(Message), total: z.number().int().min(0) }).strict();
/** 本人主动重送只恢复同一封报告的收件状态，原投递和原报告均由服务端核对。 */
export const ReportInbox = z.object({ deliveryOperationId: Id, reportId: Id, messageId: Id, revision: Revision,
  receivedAt: z.string().datetime(), state: z.enum(["unread", "read", "archived", "cleared"]) }).strict();
export type ReportInbox = z.infer<typeof ReportInbox>;
export const RedeliverReport = z.object({ operationId: Id, reportId: Id, messageId: Id, expectedRevision: Revision }).strict();
const ReportRedelivery = z.object({ deliveryOperationId: Id, reportId: Id,
  previousReceivedAt: z.string().datetime(), receivedAt: z.string().datetime() }).strict();
export const ReportRedeliveryQuery = CommunicationQuery.pick({ offset: true, limit: true }).extend({
  currentRevision: Revision, limit: z.number().int().min(1).max(100).default(10)
}).strict();
export type ReportRedeliveryQuery = z.infer<typeof ReportRedeliveryQuery>;
const ReportRedeliveryRow = ReportRedelivery.pick({ previousReceivedAt: true, receivedAt: true }).extend({ operationId: Id, revision: Revision });
export type ReportRedeliveryRow = z.infer<typeof ReportRedeliveryRow>;
export const ReportRedeliveryPage = ReportInbox.pick({ deliveryOperationId: true, reportId: true, messageId: true, revision: true }).extend({
  rows: z.array(ReportRedeliveryRow).max(100), total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)
}).strict();
/** 阅读、清空也会推进收件修订，历次重送按修订倒序，但不可假设版号连续。 */
export function parseReportRedeliveryPage(inbox: ReportInbox, query: ReportRedeliveryQuery, input: unknown) {
  const page = ReportRedeliveryPage.parse(input);
  if (page.deliveryOperationId !== inbox.deliveryOperationId || page.reportId !== inbox.reportId || page.messageId !== inbox.messageId
    || page.revision !== inbox.revision || query.currentRevision !== inbox.revision || page.total >= inbox.revision
    || page.rows.length !== Math.min(query.limit, Math.max(0, page.total - query.offset))
    || new Set(page.rows.map(row => row.operationId)).size !== page.rows.length
    || page.rows.some((row, i) => row.revision < 2 || row.revision > inbox.revision || row.operationId === page.deliveryOperationId
      || (i === 0 ? query.offset === 0 && row.receivedAt !== inbox.receivedAt
        : row.revision >= page.rows[i - 1].revision || row.receivedAt !== page.rows[i - 1].previousReceivedAt)))
    throw new Error("重送收据与原投递、接收时间或收件修订不一致，请刷新接收状态");
  return page;
}
export const ChangeMessages = z.object({ operationId: Id, action: z.enum(["read", "unread", "archive", "restore", "clear"]),
  items: z.array(z.object({ id: Id, expectedRevision: Revision }).strict()).min(1).max(100) }).strict();
export const CommunicationReceipt = z.object({ operationId: Id, tenantId: UserId, enterpriseId: Id.nullable(),
  communications: z.object({ kind: z.enum(["support", "messages", "subscription"]), id: z.string().min(1).max(191), revision: Revision,
    action: z.string().min(1).max(40), actorAudience: CommunicationAudience,
    targets: z.array(z.object({ id: Id, revision: Revision }).strict()).max(100), redelivery: ReportRedelivery.optional() }).strict() }).strict();
export type CommunicationReceipt = z.infer<typeof CommunicationReceipt>;
export const CommunicationReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: CommunicationReceipt }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
export const COMMUNICATION_PERMISSIONS = ["messages:read", "messages:manage", "support:read", "support:create", "support:manage", "support:assign"] as const;
export type CommunicationPermission = typeof COMMUNICATION_PERMISSIONS[number];
