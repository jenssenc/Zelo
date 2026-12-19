/** 原 AI 页面与独立任务读取页合入同一 Rental 贡献，复用既有助手、设置与任务中心正文。
 * 本入口不创建会话、QueryClient 或执行器；页面仍经过当前 Core 目录和原服务端权限。
 */
import { coreOriginalReadPage, type CoreAdminContribution, type CorePageDescriptor } from "@rental-os/core-contracts";
import { useCorePageHost, useCoreSession, type CoreRouteComponent } from "@rental-os/platform-admin/core";
import { AiModelSettingsPage } from "@rental-os/rental-legacy-ai-admin/tenant-model-settings";
import { rentalPagePermissions } from "@rental-os/rental-core/permissions";
import type { createRentalAssistant } from "./assistant";
import { useRentalAssistantContext } from "./assistant/host";
import { TaskCenterPage } from "./task-center";
import { OriginalTaskPage } from "./task-center/OriginalTaskPage";
import { rentalRelatedTaskPages } from "./task-center/related-task-pages";
import type { AgentCapabilityPreset } from "@rental-os/platform-admin/application";
import { OPERATOR_CAPABILITIES } from "./assistant/ai-operator/capabilities";
export { AgentWorkbenchChat } from "./assistant/ai-operator/AgentWorkbenchChat";

/** 沿原能力目录准备目标。只读UI预设不代表运行时就绪，不扩大原业务页面或执行权限。 */
export function createRentalAgentPresets(): AgentCapabilityPreset[] {
  return OPERATOR_CAPABILITIES.filter(item => Boolean(item.nativeScene)).map(item => ({
    coreId: "rental", id: item.id, icon: item.icon, title: item.name, description: item.description, prompt: item.prompt,
    requiredPages: [item.id === "opening" ? "governance" : "orders"], permissions: rentalPagePermissions("ai-operator"),
  }));
}

const serviceGroup = { default: "服务与渠道", translations: { "en-US": "Services & channels" } };
export const RENTAL_ASSISTANT_PAGES = {
  aiOperator: {
    id: "ai-operator", path: "/ai-operator", title: { default: "Agent工作台", translations: { "en-US": "Agent" } },
    permissions: rentalPagePermissions("ai-operator"),
  },
  aiSettings: {
    id: "ai-settings", path: "/settings/ai", title: { default: "AI 服务设置", translations: { "en-US": "AI service settings" } },
    permissions: rentalPagePermissions("ai-settings"), menu: { group: serviceGroup, order: 40 },
  },
  aiTasks: {
    id: "ai-tasks", path: "/ai/tasks", title: { default: "AI 任务中心", translations: { "en-US": "AI task center" } },
    permissions: rentalPagePermissions("ai-tasks"), menu: { group: serviceGroup, order: 50 }, originalReadPage: "ai-task-history",
  },
  aiTaskHistory: {
    id: "ai-task-history", path: "/ai/task-history", title: { default: "原任务记录", translations: { "en-US": "Original task records" } },
    // The original-read route is gated by the member's Core assignment and
    // the original Task reader; it does not inherit new-work page permissions.
    purpose: "original_read", permissions: [],
  },
} satisfies Record<string, CorePageDescriptor>;

export function createRentalAssistantAdminContribution(
  implementationVersion: string,
  { assistant }: { assistant: ReturnType<typeof createRentalAssistant> },
): CoreAdminContribution<CoreRouteComponent> {
  function SettingsContents() {
    const context = useRentalAssistantContext(), navigation = context.useNavigation();
    // 原调用记录的链接来自当前真实登记；不以原 URL 或设置权限捏造任务中心入口。
    const taskCenterPath = navigation.resolve(RENTAL_ASSISTANT_PAGES.aiTasks.path) ?? undefined;
    return <AiModelSettingsPage taskCenterPath={taskCenterPath} />;
  }
  function SettingsPage() {
    return <assistant.Provider><SettingsContents /></assistant.Provider>;
  }
  function TasksPage() {
    const host = useCorePageHost(), cores = useCoreSession();
    const original = coreOriginalReadPage(host.pages, host.page);
    const history = original && !original.path.includes(':') ? { path: original.path, current: () => {
      try {
        return host.canAccess(host.page.coreId, host.page.definition.permissions) && host.pages.get(original.key) === original
          && cores.canReadPage(original);
      } catch { return false; }
    } } : undefined;
    return <assistant.Provider><TaskCenterPage originalHistory={history} /></assistant.Provider>;
  }
  function TaskHistoryPage() {
    return <assistant.Provider><OriginalTaskPage /></assistant.Provider>;
  }
  return {
    coreId: "rental", implementationVersion,
    pages: [
      { ...RENTAL_ASSISTANT_PAGES.aiOperator, component: assistant.AiOperatorPage },
      { ...RENTAL_ASSISTANT_PAGES.aiSettings, component: SettingsPage },
      { ...RENTAL_ASSISTANT_PAGES.aiTasks, component: TasksPage },
      { ...RENTAL_ASSISTANT_PAGES.aiTaskHistory, component: TaskHistoryPage },
      ...rentalRelatedTaskPages(assistant),
    ],
  };
}
