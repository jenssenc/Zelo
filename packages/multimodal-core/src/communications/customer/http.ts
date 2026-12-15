/** 待宿主登记的客户显式HTTP合同；Guard/会话提供principal，客户端不能传租户、操作者或受众。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { CommunicationReceipt, CommunicationReceiptLookup, Message, MessagePage, MessageQuery } from "../contracts";
import { CustomerChangeMessages, CustomerCreateSupport, CustomerSaveSubscription, CustomerSubject, CustomerSubjectPage, CustomerSubjectQuery,
  CustomerSubscriptions, CustomerSupportDetail, CustomerSupportPage, CustomerSupportQuery, CustomerSupportResponse, CustomerSupportSubject } from "./contracts";
import type { MultimodalCustomerCommunicationService } from "./service";
const business = { purpose: "business", startsNewBusiness: false, targetAudience: "client" } as const;
const record = z.object({ recordId: z.string().uuid() }).strict(), operation = z.object({ operationId: z.string().uuid() }).strict();
const subjectQuery = z.object({ reference: z.string().min(1).max(1000) }).strict();
export const MULTIMODAL_CUSTOMER_COMMUNICATION_HTTP = {
  customerMessages: { ...business, method: "GET", path: "my/messages/inbox", permission: "messages:read", query: MessageQuery, response: MessagePage, summary: "读取本人当前获权收件箱" },
  customerMessage: { ...business, method: "GET", path: "my/messages/inbox/:recordId", permission: "messages:read", params: record, response: Message, summary: "读取本人消息详情及当前撤回状态" },
  customerMessageChange: { ...business, method: "POST", path: "my/messages/inbox/state", permission: "messages:manage", body: CustomerChangeMessages, response: CommunicationReceipt, summary: "保存本人消息已读、归档或清空状态" },
  customerSubscriptions: { ...business, method: "GET", path: "my/messages/subscriptions", permission: "messages:read", response: CustomerSubscriptions, summary: "读取本人业务事件订阅" },
  customerSubscribe: { ...business, method: "POST", path: "my/messages/subscriptions", permission: "messages:manage", body: CustomerSaveSubscription, response: CommunicationReceipt, summary: "保存本人原站内事件订阅" },
  customerSupport: { ...business, method: "GET", path: "my/messages/support", permission: "support:read", query: CustomerSupportQuery, response: CustomerSupportPage, summary: "查询本人咨询投诉建议" },
  customerSupportDetail: { ...business, method: "GET", path: "my/messages/support/:recordId", permission: "support:read", params: record, response: CustomerSupportDetail, summary: "读取本人客服共享答复及处理结果" },
  customerSupportSubjects: { ...business, method: "GET", path: "my/messages/support-subjects", permission: "support:read", query: CustomerSubjectQuery, response: CustomerSubjectPage, summary: "选择本人获权客户组织或原订单服务" },
  customerSupportSubject: { ...business, method: "GET", path: "my/messages/support-subject", permission: "support:create", query: subjectQuery, response: CustomerSubject, summary: "核对所选客服对象当前提交权限及关系" },
  customerSupportCreate: { ...business, method: "POST", path: "my/messages/support", permission: "support:create", startsNewBusiness: true, body: CustomerCreateSupport, response: CommunicationReceipt, summary: "提交本人咨询投诉建议" },
  customerSupportResponse: { ...business, method: "POST", path: "my/messages/support/:recordId/responses", permission: "support:create", params: record, body: CustomerSupportResponse, response: CommunicationReceipt, summary: "本人追加、确认关闭或重开原工单" },
  customerInboxOperation: { ...business, purpose: "original_receipt", method: "GET", path: "my/messages/inbox-operations/:operationId", permission: "messages:read", params: operation, response: CommunicationReceiptLookup, summary: "恢复原消息状态操作" },
  customerSubscriptionOperation: { ...business, purpose: "original_receipt", method: "GET", path: "my/messages/subscription-operations/:operationId", permission: "messages:read", params: operation, response: CommunicationReceiptLookup, summary: "恢复原订阅操作" },
  customerSupportOperation: { ...business, purpose: "original_receipt", method: "GET", path: "my/messages/support-operations/:operationId", permission: "support:read", params: operation, response: CommunicationReceiptLookup, summary: "恢复原客服操作" }
} as const;
function paging(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/u.test(query[key] as string)) query[key] = Number(query[key]);
  return query;
}
function subject(input: unknown) {
  const query = subjectQuery.parse(input);
  let value: unknown; try { value = JSON.parse(query.reference); }
  catch { throw new z.ZodError([{ code: "custom", path: ["reference"], message: "客服对象定位格式无效" }]); }
  return CustomerSupportSubject.parse(value);
}
export function createCustomerCommunicationHttpHandlers(service: MultimodalCustomerCommunicationService) {
  return {
    customerMessages: (principal: CorePrincipal, query: unknown) => service.messages(principal, paging(query)),
    customerMessage: (principal: CorePrincipal, params: unknown) => service.message(principal, record.parse(params).recordId),
    customerMessageChange: (principal: CorePrincipal, input: unknown) => service.changeMessages(principal, input),
    customerSubscriptions: (principal: CorePrincipal) => service.subscriptions(principal),
    customerSubscribe: (principal: CorePrincipal, input: unknown) => service.subscribe(principal, input),
    customerSupport: (principal: CorePrincipal, query: unknown) => service.supportPage(principal, paging(query)),
    customerSupportDetail: (principal: CorePrincipal, params: unknown) => service.supportDetail(principal, record.parse(params).recordId),
    customerSupportSubjects: (principal: CorePrincipal, query: unknown) => service.subjectPage(principal, paging(query)),
    customerSupportSubject: (principal: CorePrincipal, query: unknown) => service.subject(principal, subject(query)),
    customerSupportCreate: (principal: CorePrincipal, input: unknown) => service.createSupport(principal, input),
    customerSupportResponse: (principal: CorePrincipal, params: unknown, input: unknown) => service.respond(principal, record.parse(params).recordId, input),
    customerInboxOperation: (principal: CorePrincipal, params: unknown) => service.receipt(principal, operation.parse(params).operationId, "messages"),
    customerSubscriptionOperation: (principal: CorePrincipal, params: unknown) => service.receipt(principal, operation.parse(params).operationId, "subscription"),
    customerSupportOperation: (principal: CorePrincipal, params: unknown) => service.receipt(principal, operation.parse(params).operationId, "support")
  };
}
