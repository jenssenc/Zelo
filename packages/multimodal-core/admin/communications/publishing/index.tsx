import type { ComponentType } from "react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { NotificationDetailPage, NotificationEditorPage, NotificationListPage } from "./notifications";
import { NotificationControlsPage } from "./controls";
import { ReportSubscriptionControlDetailPage, ReportSubscriptionControlsPage, ReportSubscriptionDetailPage, ReportSubscriptionEditorPage, ReportSubscriptionsPage } from "./reports";
import { permit } from "./shared";
import { NewsCategorySubscriptionsPage } from "./news";
/** 合并到原Core贡献与同一Router；不替代原消息列表。 */
export function publishingPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "news-category-subscriptions", path: "/news-category-subscriptions", title: "新闻分类订阅", parent: "messages", permissions: permit("messages:read"), component: NewsCategorySubscriptionsPage },
    { id: "notification-publishing", path: "/notification-publishing", title: "通知发布", menu: { order: 22 }, permissions: permit("notifications:read"), component: NotificationListPage },
    { id: "notification-controls", path: "/notification-controls", title: "通知原状态", parent: "notification-publishing", permissions: permit("notifications:read"), component: NotificationControlsPage },
    { id: "notification-create", path: "/notification-publishing/new", title: "新建通知", parent: "notification-publishing", permissions: permit("notifications:manage"), component: NotificationEditorPage },
    { id: "notification-detail", path: "/notification-publishing/:recordId", title: "通知详情", parent: "notification-publishing", permissions: permit("notifications:read"), component: NotificationDetailPage },
    { id: "notification-edit", path: "/notification-publishing/:recordId/edit", title: "准备通知版本", parent: "notification-publishing", permissions: permit("notifications:manage"), component: NotificationEditorPage },
    { id: "report-subscriptions", path: "/report-subscriptions", title: "周期报告订阅", menu: { order: 23 }, permissions: permit("messages:read"), component: ReportSubscriptionsPage },
    { id: "report-subscription-controls", path: "/report-subscription-controls", title: "管理本人订阅", parent: "report-subscriptions", permissions: permit("messages:read"), component: ReportSubscriptionControlsPage },
    { id: "report-subscription-control-detail", path: "/report-subscription-controls/:recordId", title: "本人订阅设置", parent: "report-subscription-controls", permissions: permit("messages:read"), component: ReportSubscriptionControlDetailPage },
    { id: "report-subscription-create", path: "/report-subscriptions/new", title: "订阅周期报告", parent: "report-subscriptions", permissions: permit("messages:manage"), component: ReportSubscriptionEditorPage },
    { id: "report-subscription-detail", path: "/report-subscriptions/:recordId", title: "报告订阅详情", parent: "report-subscriptions", permissions: permit("messages:read"), component: ReportSubscriptionDetailPage },
    { id: "report-subscription-edit", path: "/report-subscriptions/:recordId/edit", title: "调整周期订阅", parent: "report-subscriptions", permissions: permit("messages:manage"), component: ReportSubscriptionEditorPage }
  ];
}
