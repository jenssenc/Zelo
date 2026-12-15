/** 同一发布服务的客户入口显式登记受众，复用原Guard及本人权限。 */
import { MULTIMODAL_PUBLISHING_HTTP as operator, MULTIMODAL_PUBLISHING_CLIENT_HTTP as customer } from "./communications/publishing/http";
type ClientPublishingHttp = { [K in keyof typeof customer as `self${Capitalize<K>}`]: typeof customer[K] & { readonly audience: "client" } };
const client: ClientPublishingHttp = {
  selfReportSubscriptions: { ...customer.reportSubscriptions, audience: "client" },
  selfReportSubscriptionCatalog: { ...customer.reportSubscriptionCatalog, audience: "client" },
  selfReportSubscription: { ...customer.reportSubscription, audience: "client" },
  selfReportSubscriptionSave: { ...customer.reportSubscriptionSave, audience: "client" },
  selfReportSubscriptionChange: { ...customer.reportSubscriptionChange, audience: "client" },
  selfNewsSubscription: { ...customer.newsSubscription, audience: "client" },
  selfNewsSubscriptionSave: { ...customer.newsSubscriptionSave, audience: "client" },
  selfPublishingOperation: { ...customer.publishingOperation, audience: "client" }
};
export const MULTIMODAL_PUBLISHING_HTTP: typeof operator & ClientPublishingHttp = { ...operator, ...client };
