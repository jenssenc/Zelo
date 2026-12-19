/** 客户消息入口显式沿原Guard登记；经营客服草稿由其子域静态贡献。 */
import { MULTIMODAL_CUSTOMER_COMMUNICATION_HTTP as customer } from "./communications/customer/http";
type CustomerHttp = { [K in keyof typeof customer]: typeof customer[K] & { readonly audience: "client" } };
export const MULTIMODAL_SUPPORT_HTTP: CustomerHttp = {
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
