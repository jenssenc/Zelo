/** 客服草稿与客户入口显式沿原Guard登记；草稿不发布成Agent工具。 */
import { SUPPORT_REPLY_DRAFT_HTTP as draft } from "./communications/support-drafts/http";
import { MULTIMODAL_CUSTOMER_COMMUNICATION_HTTP as customer } from "./communications/customer/http";
type DraftHttp = {
  supportReplyDraftContext: typeof draft.context;
  supportReplyDraftPage: typeof draft.page;
  supportReplyDraftDetail: typeof draft.detail;
  saveSupportReplyDraft: typeof draft.save;
  sendSupportReplyDraft: typeof draft.send;
};
type CustomerHttp = { [K in keyof typeof customer]: typeof customer[K] & { readonly audience: "client" } };
export const MULTIMODAL_SUPPORT_HTTP: DraftHttp & CustomerHttp = {
  supportReplyDraftContext: draft.context,
  supportReplyDraftPage: draft.page,
  supportReplyDraftDetail: draft.detail,
  saveSupportReplyDraft: draft.save,
  sendSupportReplyDraft: draft.send,
  customerMessages: { ...customer.customerMessages, audience: "client" },
  customerMessage: { ...customer.customerMessage, audience: "client" },
  customerMessageChange: { ...customer.customerMessageChange, audience: "client" },
  customerSubscriptions: { ...customer.customerSubscriptions, audience: "client" },
  customerSubscribe: { ...customer.customerSubscribe, audience: "client" },
  customerSupport: { ...customer.customerSupport, audience: "client" },
  customerSupportDetail: { ...customer.customerSupportDetail, audience: "client" },
  customerSupportSubjects: { ...customer.customerSupportSubjects, audience: "client" },
  customerSupportSubject: { ...customer.customerSupportSubject, audience: "client" },
  customerSupportCreate: { ...customer.customerSupportCreate, audience: "client" },
  customerSupportResponse: { ...customer.customerSupportResponse, audience: "client" },
  customerInboxOperation: { ...customer.customerInboxOperation, audience: "client" },
  customerSubscriptionOperation: { ...customer.customerSubscriptionOperation, audience: "client" },
  customerSupportOperation: { ...customer.customerSupportOperation, audience: "client" },
};
