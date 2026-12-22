/** 三类后台页贡献由中心合并到原CoreRouter；不自动登记权限、不替换公共Agent壳。 */
import type { ComponentType } from "react";
import type { CoreAdminContribution, CorePageDescriptor } from "@rental-os/core-contracts";
import { CarrierAssistantHome, OperatorAssistantPage } from "./page";

export function operatorAssistantPages(input: { taskPermissions: CorePageDescriptor["permissions"] }): CoreAdminContribution<ComponentType>["pages"] {
  // 中心必须传原公共Task业务权限；不借配置管理员权限或自定义默认allow-all。
  if (!input.taskPermissions.length) throw new Error("后台助手缺少原Task业务入口权限");
  const rolePermissions = (resource: string, action: string) => [...input.taskPermissions, { resource, action }];
  const regulatorPermissions = [...rolePermissions("reporting", "read"), { resource: "supervision", action: "read" }];
  return [
    { id: "assistant-carrier", path: "/assistant/carrier", title: "承运商业务助手", menu: { order: 40 }, permissions: rolePermissions("enterprise", "read"), component: CarrierAssistantHome },
    { id: "assistant-carrier-enterprise", path: "/assistant/carrier/:enterpriseId", title: "本企业业务助手", parent: "assistant-carrier", permissions: rolePermissions("enterprise", "read"), component: () => <OperatorAssistantPage role="carrier" /> },
    { id: "assistant-carrier-task", path: "/assistant/carrier/:enterpriseId/tasks/:taskId", title: "本企业原任务", parent: "assistant-carrier-enterprise", permissions: rolePermissions("enterprise", "read"), component: () => <OperatorAssistantPage role="carrier" /> },
    { id: "assistant-carrier-proposal", path: "/assistant/carrier/:enterpriseId/tasks/:taskId/proposals/:proposalId/:proposalRevision", title: "本企业原批准", parent: "assistant-carrier-task", permissions: rolePermissions("enterprise", "read"), component: () => <OperatorAssistantPage role="carrier" /> },
    { id: "assistant-regulator", path: "/assistant/regulator", title: "政府监管助手", menu: { order: 41 }, permissions: regulatorPermissions, component: () => <OperatorAssistantPage role="regulator" /> },
    { id: "assistant-regulator-task", path: "/assistant/regulator/tasks/:taskId", title: "监管原任务", parent: "assistant-regulator", permissions: regulatorPermissions, component: () => <OperatorAssistantPage role="regulator" /> },
    { id: "assistant-regulator-proposal", path: "/assistant/regulator/tasks/:taskId/proposals/:proposalId/:proposalRevision", title: "监管原批准", parent: "assistant-regulator-task", permissions: regulatorPermissions, component: () => <OperatorAssistantPage role="regulator" /> },
    { id: "assistant-operator", path: "/assistant/operator", title: "平台运营助手", menu: { order: 42 }, permissions: rolePermissions("platform-operations", "read"), component: () => <OperatorAssistantPage role="operator" /> },
    { id: "assistant-operator-task", path: "/assistant/operator/tasks/:taskId", title: "运营原任务", parent: "assistant-operator", permissions: rolePermissions("platform-operations", "read"), component: () => <OperatorAssistantPage role="operator" /> },
    { id: "assistant-operator-proposal", path: "/assistant/operator/tasks/:taskId/proposals/:proposalId/:proposalRevision", title: "运营原批准", parent: "assistant-operator-task", permissions: rolePermissions("platform-operations", "read"), component: () => <OperatorAssistantPage role="operator" /> }
  ];
}
