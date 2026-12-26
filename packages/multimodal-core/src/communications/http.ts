/** 消息和客服显式路由；由原Guard注册。外部渠道状态不生成发送器，原操作恢复仍走统一入口。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ChangeMessages, CommunicationReceipt, CreateSupportCase, Message, MessagePage, MessageQuery, MessageSubscription, SaveMessageSubscription,
  OperatorSupportQuery, RedeliverReport, ReportInbox, ReportRedeliveryPage, ReportRedeliveryQuery, SupportAction, SupportDetail, SupportPage } from "./contracts";
import type { MultimodalCommunicationService } from "./service";
import { GovernanceReportPage, GovernanceReportQuery } from "./governance-contracts";
const business = { purpose: "business", startsNewBusiness: false } as const;
const record = z.object({ recordId: z.string().uuid() }).strict();
const ordinaryAction = SupportAction.omit({ reviewVersion: true, report: true });
export const MessageSubscriptionsView = z.object({ rows: z.array(MessageSubscription), channels: z.array(z.object({
  id: z.enum(["in_app", "sms", "email", "app_push"]), status: z.enum(["available", "not_connected"]) }).strict()) }).strict();
export const MULTIMODAL_COMMUNICATION_HTTP = {
  messages: { ...business, method: "GET", path: "message-pages", permission: "messages:read", summary: "读取本人当前仍获权的持久业务消息", query: MessageQuery, response: MessagePage },
  message: { ...business, method: "GET", path: "messages/:recordId", permission: "messages:read", summary: "读取本人消息及原业务定位", params: record, response: Message },
  messageChange: { ...business, method: "POST", path: "messages/state", permission: "messages:manage", summary: "保存本人已读、归档或个人清空状态，保留原业务证据", body: ChangeMessages, response: CommunicationReceipt },
  reportInbox: { ...business, method: "GET", path: "report-deliveries/:recordId/inbox", permission: "messages:read",
    summary: "核对本人原周期报告的站内接收状态", params: record, response: ReportInbox },
  reportRedeliveries: { ...business, method: "GET", path: "report-deliveries/:recordId/redeliveries", permission: "messages:read",
    summary: "按收件修订核对本人原周期报告的历次重送收据", params: record, query: ReportRedeliveryQuery, response: ReportRedeliveryPage },
  reportRedeliver: { ...business, method: "POST", path: "report-deliveries/:recordId/redeliver", permission: "messages:manage",
    summary: "按原投递及收件修订将获权报告重送至本人站内消息", params: record, body: RedeliverReport, response: CommunicationReceipt },
  messageSubscriptions: { ...business, method: "GET", path: "message-subscriptions", permission: "messages:read", summary: "读取本人事件订阅及真实渠道状态", response: MessageSubscriptionsView },
  messageSubscribe: { ...business, method: "POST", path: "message-subscriptions", permission: "messages:manage", summary: "保存本人站内业务事件订阅", body: SaveMessageSubscription, response: CommunicationReceipt },
  supportPage: { ...business, method: "GET", path: "support-pages", permission: "support:read", summary: "按来源、问题、本人责任及办理或响应期限查询获权工单", query: OperatorSupportQuery, response: SupportPage },
  supportDetail: { ...business, method: "GET", path: "support/:recordId", permission: "support:read", summary: "读取客服工单及获权答复和实际回访", params: record, response: SupportDetail },
  supportGovernanceReports: { ...business, method: "GET", path: "support/:recordId/governance-reports", permission: "support:read",
    summary: "按治理材料和报表读权核对关联周期报告及本轮重算通知", params: record, query: GovernanceReportQuery, response: GovernanceReportPage },
  supportCreate: { ...business, method: "POST", path: "support", permission: "support:create", startsNewBusiness: true, summary: "提交本人咨询、投诉或建议", body: CreateSupportCase, response: CommunicationReceipt },
  supportResponse: { ...business, method: "POST", path: "support/:recordId/responses", permission: "support:create", summary: "本人答复、确认关闭或重开工单", params: record,
    body: ordinaryAction.extend({ action: z.enum(["reply", "close", "reopen"]), visibility: z.literal("shared") }), response: CommunicationReceipt },
  supportAction: { ...business, method: "POST", path: "support/:recordId/actions", permission: "support:manage", summary: "责任方答复、登记处理及真实回访、确认建议采纳", params: record,
    body: ordinaryAction.extend({ action: z.enum(["reply", "resolve", "follow_up", "approve_suggestion", "revoke_suggestion"]) }), response: CommunicationReceipt },
  supportGovernanceReview: { ...business, method: "POST", path: "support/:recordId/governance-review", permission: "support:assign",
    summary: "核对运营治理原业务与企业处理结果，退补、复核关闭、重开或通知企业重算指定报告", params: record,
    body: SupportAction.pick({ operationId: true, expectedRevision: true, text: true, evidence: true, attachments: true, report: true }).extend({
      action: z.enum(["close", "reopen", "request_recalculation"]), visibility: z.literal("shared"), reviewVersion: SupportAction.shape.reviewVersion.unwrap()
    }).strict(), response: CommunicationReceipt },
  supportAssign: { ...business, method: "POST", path: "support/:recordId/assignment", permission: "support:assign", summary: "获权公共运营明确转交客服责任及响应期限", params: record,
    body: ordinaryAction.extend({ action: z.literal("assign") }), response: CommunicationReceipt },
  supportAssignmentDecision: { ...business, method: "POST", path: "support/:recordId/assignment-decision", permission: "support:manage", summary: "目标责任方确认接手或据实拒接；确认前保留原责任", params: record,
    body: ordinaryAction.extend({ action: z.enum(["accept_assignment", "reject_assignment"]) }), response: CommunicationReceipt }
} as const;
function paging(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit", "currentRevision"]) if (typeof query[key] === "string" && /^\d+$/.test(query[key] as string)) query[key] = Number(query[key]);
  return query;
}
export function createCommunicationHttpHandlers(service: MultimodalCommunicationService) {
  return {
    messages: (principal: CorePrincipal, input: unknown) => service.messages(principal, paging(input)),
    message: (principal: CorePrincipal, params: unknown) => service.message(principal, record.parse(params).recordId),
    messageChange: (principal: CorePrincipal, input: unknown) => service.changeMessages(principal, input),
    reportInbox: (principal: CorePrincipal, params: unknown) => service.reportInbox(principal, record.parse(params).recordId),
    reportRedeliveries: (principal: CorePrincipal, params: unknown, input: unknown) => service.reportRedeliveries(principal, record.parse(params).recordId, paging(input)),
    reportRedeliver: (principal: CorePrincipal, params: unknown, input: unknown) => service.redeliverReport(principal, record.parse(params).recordId, input),
    messageSubscriptions: (principal: CorePrincipal) => service.subscriptions(principal),
    messageSubscribe: (principal: CorePrincipal, input: unknown) => service.subscribe(principal, input),
    supportPage: (principal: CorePrincipal, input: unknown) => service.supportPage(principal, paging(input)),
    supportDetail: (principal: CorePrincipal, params: unknown) => service.supportDetail(principal, record.parse(params).recordId),
    supportGovernanceReports: (principal: CorePrincipal, params: unknown, input: unknown) =>
      service.governanceReports(principal, record.parse(params).recordId, paging(input)),
    supportCreate: (principal: CorePrincipal, input: unknown) => service.createSupport(principal, input),
    supportResponse: (principal: CorePrincipal, params: unknown, input: unknown) => service.actSupport(principal, record.parse(params).recordId, MULTIMODAL_COMMUNICATION_HTTP.supportResponse.body.parse(input), true),
    supportAction: (principal: CorePrincipal, params: unknown, input: unknown) => service.actSupport(principal, record.parse(params).recordId, MULTIMODAL_COMMUNICATION_HTTP.supportAction.body.parse(input)),
    supportGovernanceReview: (principal: CorePrincipal, params: unknown, input: unknown) => service.actSupport(principal,
      record.parse(params).recordId, MULTIMODAL_COMMUNICATION_HTTP.supportGovernanceReview.body.parse(input)),
    supportAssign: (principal: CorePrincipal, params: unknown, input: unknown) => service.actSupport(principal, record.parse(params).recordId, MULTIMODAL_COMMUNICATION_HTTP.supportAssign.body.parse(input)),
    supportAssignmentDecision: (principal: CorePrincipal, params: unknown, input: unknown) => service.actSupport(principal, record.parse(params).recordId, MULTIMODAL_COMMUNICATION_HTTP.supportAssignmentDecision.body.parse(input))
  };
}
