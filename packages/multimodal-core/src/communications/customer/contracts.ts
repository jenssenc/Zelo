/** 本人消息和客服投影；沿原消息、订阅、工单及操作结果，不发布内部人员或附件定位。 */
import { z } from "zod";
import { ChangeMessages, CommunicationQuery, CommunicationSource, CreateSupportCase, CustomerInboxTopic, SaveMessageSubscription,
  SupportAction, SupportCase, SupportClosure, SupportEntry, SupportQuery } from "../contracts";
import { CustomerSuggestionRewards } from "../../benefits/customer-rewards/contracts";

const Id = z.string().uuid();
export const CustomerMessageTopic = CustomerInboxTopic.exclude(["news"]);
export const CustomerSaveSubscription = SaveMessageSubscription.extend({ topic: CustomerMessageTopic }).strict();
export const CustomerChangeMessages = ChangeMessages;
export const CustomerSupportQuery = SupportQuery.omit({ enterpriseId: true }).strict();
export const CustomerSupportSubject = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("platform") }).strict(),
  z.object({ kind: z.literal("customer"), enterpriseId: Id, customerId: Id }).strict(),
  z.object({ kind: z.literal("business"), enterpriseId: Id, customerId: Id, source: CommunicationSource }).strict()
]);
export type CustomerSupportSubject = z.infer<typeof CustomerSupportSubject>;
export const CustomerSubjectQuery = CommunicationQuery.pick({ offset: true, limit: true, search: true })
  .extend({ kind: z.enum(["customer", "business", "statement"]) }).strict();
export const CustomerSubject = z.object({ reference: CustomerSupportSubject, label: z.string().min(1).max(400),
  revision: z.string().min(1).max(100) }).strict();
export const CustomerSubjectPage = z.object({ status: z.enum(["available", "not_connected"]), rows: z.array(CustomerSubject),
  total: z.number().int().min(0) }).strict();
export const CustomerCreateSupport = CreateSupportCase.pick({ operationId: true, category: true, title: true, description: true, severity: true })
  .extend({ subject: CustomerSupportSubject }).strict();
export const CustomerSupportResponse = SupportAction.pick({ operationId: true, expectedRevision: true, text: true, attachments: true })
  .extend({ action: z.enum(["reply", "close", "reopen"]) }).strict();
export const CustomerSupportCase = SupportCase.pick({ id: true, tenantId: true, requesterUserId: true, enterpriseId: true, customerId: true,
  source: true, category: true, title: true, description: true, severity: true, state: true, revision: true, dueAt: true,
  resolution: true, suggestionDecision: true, createdAt: true, updatedAt: true })
  .extend({ responsibility: z.enum(["awaiting_assignment", "assigned", "handoff_pending"]) }).strict();
export type CustomerSupportCase = z.infer<typeof CustomerSupportCase>;
export const CustomerSupportEntry = SupportEntry.pick({ id: true, revision: true, kind: true, text: true, evidence: true,
  occurredAt: true, recordedAt: true, phoneOutcome: true, attachments: true }).extend({ kind: SupportEntry.shape.kind.exclude(["recalculation_requested"]), author: z.enum(["me", "service"]),
    attachmentCount: z.number().int().min(0).max(10) }).strict();
export const CustomerSupportPage = z.object({ rows: z.array(CustomerSupportCase), total: z.number().int().min(0) }).strict();
export const CustomerSupportDetail = z.object({ value: CustomerSupportCase, entries: z.array(CustomerSupportEntry), overdue: z.boolean(),
  closure: SupportClosure,
  followUpStatus: z.enum(["not_required", "pending", "completed"]), allowedActions: z.array(CustomerSupportResponse.shape.action),
  // 未装配真实受控附件参加者时维持 not_connected；仅接入原附件权威后才开放 available。
  attachmentsStatus: z.enum(["available", "not_connected"]),
  rewardStatus: z.enum(["available", "unavailable", "not_connected", "not_applicable"]),
  // 仅提供同一原建议的获权奖励投影；旧未接入响应不要求奖励正文。
  suggestionRewards: CustomerSuggestionRewards.optional() }).strict();
export type CustomerSupportDetail = z.infer<typeof CustomerSupportDetail>;
export const CustomerSubscriptions = z.object({ rows: z.array(z.object({ topic: CustomerMessageTopic, enabled: z.boolean(),
  revision: z.number().int().min(0), inherited: z.boolean(), updatedAt: z.string().datetime().nullable() }).strict()),
  channels: z.array(z.object({ id: z.enum(["in_app", "sms", "email", "app_push"]), status: z.enum(["available", "not_connected"]) }).strict()) }).strict();
