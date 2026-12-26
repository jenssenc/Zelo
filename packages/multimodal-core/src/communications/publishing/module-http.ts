/** 发布者与本人设置的增量读口；复用原schema和解析器，不贡献发送、作业或批准执行入口。 */
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import type { MultimodalPublishingService } from "./service";
import { MULTIMODAL_PUBLISHING_HTTP as HTTP, MULTIMODAL_PUBLISHING_CLIENT_CONTROL_HTTP as controls,
  MULTIMODAL_PUBLISHING_CLIENT_DELIVERY_HTTP as deliveries, MULTIMODAL_PUBLISHING_CLIENT_NEWS_CONTROL_HTTP as news,
  createPublishingHttpHandlers, createPublishingClientControlHttpHandlers, createPublishingClientDeliveryHttpHandlers,
  createPublishingClientNewsControlHttpHandlers } from "./http";

export const MULTIMODAL_PUBLISHING_READ_HTTP = {
  notificationCategories: HTTP.notificationCategories,
  notificationRecipients: HTTP.notificationRecipients,
  notificationVersions: HTTP.notificationVersions,
  notificationControls: HTTP.notificationControls,
  notificationControl: HTTP.notificationControl,
  reportSubscriptionControls: HTTP.reportSubscriptionControls,
  reportCalendar: HTTP.reportCalendar,
  reportScheduleCheck: HTTP.reportScheduleCheck,
  reportVersions: HTTP.reportVersions,
  reportSubscriptionControl: HTTP.reportSubscriptionControl,
  reportDeliveries: HTTP.reportDeliveries,
  newsSubscriptionControl: HTTP.newsSubscriptionControl,
  selfReportSubscriptionControls: { ...controls.reportSubscriptionControls, audience: "client" },
  selfReportSubscriptionControl: { ...controls.reportSubscriptionControl, audience: "client" },
  selfReportDeliveries: { ...deliveries.reportDeliveries, audience: "client" },
  selfNewsSubscriptionControl: { ...news.newsSubscriptionControl, audience: "client" }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;

export function createPublishingReadHttpHandlers(service: MultimodalPublishingService) {
  const ordinary = createPublishingHttpHandlers(service), control = createPublishingClientControlHttpHandlers(service),
    delivery = createPublishingClientDeliveryHttpHandlers(service), preference = createPublishingClientNewsControlHttpHandlers(service);
  return {
    notificationCategories: ordinary.notificationCategories,
    notificationRecipients: ordinary.notificationRecipients,
    notificationVersions: ordinary.notificationVersions,
    notificationControls: ordinary.notificationControls,
    notificationControl: ordinary.notificationControl,
    reportSubscriptionControls: ordinary.reportSubscriptionControls,
    reportCalendar: ordinary.reportCalendar,
    reportScheduleCheck: ordinary.reportScheduleCheck,
    reportVersions: ordinary.reportVersions,
    reportSubscriptionControl: ordinary.reportSubscriptionControl,
    reportDeliveries: ordinary.reportDeliveries,
    newsSubscriptionControl: ordinary.newsSubscriptionControl,
    selfReportSubscriptionControls: control.reportSubscriptionControls,
    selfReportSubscriptionControl: control.reportSubscriptionControl,
    selfReportDeliveries: delivery.reportDeliveries,
    selfNewsSubscriptionControl: preference.newsSubscriptionControl
  };
}
