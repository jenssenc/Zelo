/** 项目质检普通页面贡献及原对象导航；中心登记路由，不拼URL或取得新的企业经营权。 */
import type { ComponentType } from "react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { Id } from "../../../src/enterprise-contracts";
import { destination, permit } from "../shared";
import { ProjectQualityPage } from "./page";
export function projectQualityAction(enterpriseId: string, orderId: string): CoreAdminPageAction<Record<string, unknown>> {
  return { id: "project-quality", kind: "navigate", label: "项目货物检验", permissions: permit("handovers:inspect"),
    to: destination("project-quality-order", { enterpriseId: Id.parse(enterpriseId), orderId: Id.parse(orderId) }) };
}
export function projectQualityPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [
    { id: "project-quality-order", title: "项目货物检验", path: "/handovers/enterprises/:enterpriseId/project-quality/:orderId", component: ProjectQualityPage, permissions: permit("handovers:read") },
    { id: "project-quality-recheck", title: "原项目货物复检", path: "/handovers/enterprises/:enterpriseId/project-quality/:orderId/recheck/:qualityId", component: ProjectQualityPage, permissions: permit("handovers:read") }
  ];
}
