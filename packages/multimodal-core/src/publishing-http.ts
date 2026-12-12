/** 同一发布服务的客户入口显式登记受众，复用原Guard及本人权限。 */
import { MULTIMODAL_PUBLISHING_HTTP as operator, MULTIMODAL_PUBLISHING_CLIENT_HTTP as customer } from "./communications/publishing/http";
import { MULTIMODAL_PUBLISHING_READ_HTTP as reads } from "./communications/publishing/module-http";
type OriginalPublishingHttp = Omit<typeof operator, keyof typeof reads>;
// 增量读口由子域控制器唯一登记，旧控制器继续保留原16项普通入口。
const original = Object.fromEntries(Object.entries(operator).filter(([key]) => !Object.prototype.hasOwnProperty.call(reads, key))) as OriginalPublishingHttp;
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
export const MULTIMODAL_PUBLISHING_HTTP: OriginalPublishingHttp & ClientPublishingHttp = { ...original, ...client };
