import type { ComponentType } from "react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { MessageDetailPage, MessagesPage, SubscriptionsPage } from "./messages";
import { SupportCreatePage, SupportDetailPage, SupportListPage } from "./support";
import { permit } from "./shared";
export function communicationPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "messages", path: "/messages", title: "业务消息", menu: { order: 20 }, permissions: permit("messages:read"), component: MessagesPage },
    { id: "message-detail", path: "/messages/:recordId", title: "消息详情", parent: "messages", permissions: permit("messages:read"), component: MessageDetailPage },
    { id: "message-subscriptions", path: "/message-subscriptions", title: "消息订阅", parent: "messages", permissions: permit("messages:read"), component: SubscriptionsPage },
    { id: "support", path: "/support", title: "客服与投诉", menu: { order: 21 }, permissions: permit("support:read"), component: SupportListPage },
    { id: "support-create", path: "/support/new", title: "提交咨询或投诉", parent: "support", permissions: permit("support:create"), component: SupportCreatePage },
    { id: "support-detail", path: "/support/:recordId", title: "客服工单", parent: "support", permissions: permit("support:read"), component: SupportDetailPage }
  ];
}
