/** Core页面在当前React宿主中的正式适配出口；框架无关合同仍从core-contracts导入。 */
export { CorePage, CorePageActions, CorePageHostProvider, useCorePageHost } from "./CorePage";
export type { CoreAdminActionSlot, CoreAdminPageAction, CorePageHost } from "./CorePage";
export { useCoreRequest } from "./useCoreRequest";
export { useCoreForm } from "./useCoreForm";
export { CoreList } from "./CoreList";
export type { CoreListQuery } from "./CoreList";
export { CoreTenantGrantPanel, CoreMemberAssignmentPanel, CoreDeploymentAdmissionPanel } from "./CoreAccessPanel";
export { createCoreManagementApi, useCoreManagementApi } from "./management-client";
export { useCoreSession } from "./useCoreSession";
export { useAgentConversationTaskReadRecorder, useOriginalTaskReadRecorder } from "./useOriginalTaskReadRecorder";
export { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useAgentTaskReadExpiry as useOriginalTaskReadExpiry } from "../features/workbench/useAgentTaskReadExpiry";
export { AGENT_TASK_METADATA_READ_WINDOW_MS as ORIGINAL_TASK_METADATA_READ_WINDOW_MS } from "../features/workbench/agent-task-sources";
export { useCoreScope } from "./useCoreScope";
export type { CoreWorkSource, CoreWorkItem } from "./work-sources";
export { useCoreBinding } from "./useCoreBinding";
export { createCoreRouteElements } from "./CoreRoutes";
export type { CoreRouteOptions, CoreRouteAlias, CoreRouteComponent } from "./CoreRoutes";
// 复用当前公共组件入口，Core无需导入宿主内部路径或复制交互实现。
export { Alert, Button, DataTableText, Form, Input, ListSection, SaveButton, Select, Table } from "../components/ui";
export { QueryState } from "../components/QueryState";
export { useLocale } from "../app/locale";
export { UnsavedChangesGuard } from "../components/UnsavedChangesGuard";
export { useAgentTaskNavigation } from './AgentTaskNavigation';
export type { AgentTaskLocator, AgentTaskNavigationState } from './AgentTaskNavigation';
export { AgentTaskPlan } from './AgentTaskPlan';
export type { AgentTaskPlanProps } from './AgentTaskPlan';
export type { AgentTaskPlanSource } from './useAgentTaskPlan';
export { AgentGoalVerificationSummary } from './AgentTaskPlanPresentation';
