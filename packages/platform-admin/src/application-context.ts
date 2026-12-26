/** 公共应用组合依赖，只由宿主提供；业务Core不创建第二个会话或修改公共路由内部判断。 */
import { createContext, useContext, type ComponentType, type ReactNode } from "react";
import type { CoreRegisteredPage, CoreScopeReference } from "@rental-os/core-contracts";
import type { CoreRouteAlias, CoreRouteComponent } from "./core/CoreRoutes";
import type { createBrowserAdminSession } from "./runtime/browser-session";
import type { PlatformShellProps } from "./PlatformShell";
import type { AdminLoginDisplay } from "./session-pages";
import type { PublicManagementCoreAdapter } from "./features/access/management-adapter";
import type { AdminMessages } from "./app/locale";
import type { CoreWorkSource } from "./core/work-sources";
import type { AgentCapabilityPreset } from "./features/workbench/agent-capabilities";
import type { PlatformAgentContribution, assembleAgentContributions } from "./features/workbench/agent-contributions";
import type { PlatformAgentTaskSource } from './features/workbench/agent-task-sources';
import type { PlatformAgentLandingReaders } from './features/workbench/PublicAgentLanding';

export interface PlatformAdminApplicationOptions {
  brandName: string;
  brand: ReactNode;
  /** 原登录展示的可选宿主端口，不赋予租户或 Core 权限。 */
  loginDisplay?: AdminLoginDisplay;
  /** 宿主合并 Core 词条，沿同一语言上下文呈现。 */
  messages?: AdminMessages;
  /** 所选 Core 对原账号/租户页提供业务内容；公共权限与会话仍由同一宿主裁定。 */
  management?: PublicManagementCoreAdapter;
  /** 显式选用的原平台模型配置页；入口仍受同一 SaaS 权限限制。 */
  platformAiPage?: ComponentType;
  /** Optional tenant-only AI settings supplied by a public host; no Core or workspace capability. */
  tenantAiPage?: ComponentType;
  /** 公共 AI 工作中心的显式装配。沿同一 Router/会话；不为 SaaS 身份创建租户范围。 */
  agentPage?: ComponentType<PlatformAgentPageProps>;
  /** Independent original reads used only to decide the optional public Agent landing. */
  agentLanding?: PlatformAgentLandingReaders;
  /** 默认提供共享 Agent 工作入口。false 供独立旧宿主兼容。入口不启用模型、不授予业务权限。 */
  agentWorkspace?: boolean;
  /** Per-Core adapters for the shared workbench. Never combine with a global chat or task source. */
  agentContributions?: readonly PlatformAgentContribution[];
  /** Local demo renderer only. Never offered to the production capability directory. */
  agentDemoChat?: ComponentType<PlatformAgentChatProps>;
  /** 复用宿主已有聊天与原会话消费者；插槽、目录和URL不提供执行权限。
   * 后端仍逐次核准确模板、原身份、工具及Task/Gateway。 */
  agentWorkspaceChat?: ComponentType<PlatformAgentChatProps>;
  /** Explicit host readers. A selection is a locator, never permission to read or send. */
  assistantHistory?: Readonly<Record<string, ComponentType<Pick<PlatformAgentChatProps, "capability" | "isCapabilityCurrent">
    & { compact?: boolean;
      hasDraft?(id: string, point?: AssistantHistoryPoint): boolean;
      onConversationChange(id: string, point?: AssistantHistoryPoint): void }>>>;
  /** Original task ledger reads supplied by paired hosts; no parallel task store. */
  agentTaskSources?: readonly PlatformAgentTaskSource[];
  /** Core 自带的目标预设；只准备输入，登记与页面准入均不等于执行能力就绪。 */
  agentCapabilities?: readonly AgentCapabilityPreset[];
  /** 默认读取企业配置后的本人能力；preview仅与agentDemo一起显式用于开发目标演示。 */
  agentCapabilitySource?: "configured" | "preview";
  /** 显式提供不连接业务或模型的交互示例，不进入真实任务历史。 */
  agentDemo?: boolean;
  /** 所选 Core 的 SaaS 管理页；复用公共身份守卫，不要求租户业务分配或经营空间。 */
  saasPages?: readonly PlatformSaasPage[];
  /** 原公共页面的领域文案由 Core 提供，不改变路由、权限或数据范围。 */
  publicPageContent?: {
    subscription?: { description?: string };
    subscriptionPro?: { standardDescription?: string };
    dispatch?: { description?: string; businessScopeLabel?: string };
    operatorInvitation?: { invitationTitle?: string; businessScopeLabel?: string };
  };
  session: ReturnType<typeof createBrowserAdminSession>;
  pages?: ReadonlyMap<string, CoreRegisteredPage<CoreRouteComponent>>;
  /** 固定Core的只读工作/搜索贡献，复用当前目录、范围和原业务接口。 */
  workSources?: readonly CoreWorkSource[];
  /** 同源自动化页面是否已由应用工厂登记；只控制入口，仍核当前原管理权限。 */
  automationPage?: ComponentType;
  coreRouteAliases?: readonly CoreRouteAlias[];
  /** 首选的已登记业务入口；未获权时仍从当前可用集合定位，不把偏好作为授权。 */
  initialPage?: { coreId: string; pageId: string };
  /** 登录后优先进入的已登记 Core Agent 页面，继续核当前目录准入。 */
  agentInitialPage?: { coreId: string; pageId: string };
  /** 原登录响应明确需要初始化时优先进入此已获权登记页。 */
  onboardingPage?: { coreId: string; pageId: string };
  /** 宿主向同一公共外壳供给业务上下文、通知和详情。 */
  Shell?: ComponentType<PlatformShellProps>;
  /** 同一 Router 内的无 DOM 宿主桥接，覆盖登录和受保护页面，不创建第二个 Router。 */
  RouterBridge?: ComponentType;
  /** 原客户端授权内容，固定公共路径及租户 system:params:manage 守卫。 */
  clientAuthorizationPage?: ComponentType;
  /** 显式选装商业运营；不改变旧订阅或登录权威，匿名向导只使用宿主原公开HTTP。 */
  commerce?: {
    tenantPage: ComponentType;
    operatorPage: ComponentType;
    onboardingPage: ComponentType<{ apiBaseURL: string; brandName: string }>;
  };
  /** 宿主复用原菜单呈现 hook，仅重排当前公共/Core 登记项及品类称呼。 */
  useNavigationPresentation?: () => PlatformShellProps["mapNavigation"];
  /** 各 Core 自己的受权空间和原切换命令；由公共壳呈现 Core → 空间，不创建第二份身份。 */
  useCoreWorkspaces?: () => PlatformShellProps["coreWorkspaces"];
  /** 当前已验证业务投影；变化时调用同一 session.invalidateBusinessScope，使旧请求和页面失效。 */
  getCoreContainer?: (coreId: string, pageId: string) => CoreScopeReference["container"];
  /** 宿主提供原页面图标，沿公共页头呈现，不改变页面准入。 */
  getCorePageIcon?: (coreId: string, pageId: string) => ReactNode;
}
/** Original task receipt projected for location and draft continuity only. */
export interface PlatformAgentTaskLocation {
  conversationId: string;
  admissionKey: string;
  taskId: string;
}
export type PlatformAgentDraftTarget = { conversationId: string; closedTask?: Pick<PlatformAgentTaskLocation, "admissionKey" | "taskId"> }
  | PlatformAgentTaskLocation;
export type PlatformAgentDraftHandoff = (target: PlatformAgentDraftTarget) => boolean;
export type PlatformAgentDraftFields = Readonly<Record<string, unknown>>;
export type AssistantHistoryPoint = Readonly<{ revision: number; admissionKey: string; taskId?: string }>;
/** Current composer only. The Core owns the meaning of these in-memory fields. */
export interface PlatformAgentDraftContext {
  read(): PlatformAgentDraftFields | undefined;
  update(change: (current: PlatformAgentDraftFields | undefined) => PlatformAgentDraftFields | undefined): void;
  /** Input preferences follow the draft; they are never submitted as task material. */
  presentation?: Pick<PlatformAgentDraftContext, "read" | "update">;
  /** Settle only this submitted text revision and its original opaque fields. */
  captureSubmittedText?(text: string): ((expectedFields: PlatformAgentDraftFields | undefined) => void) | undefined;
  /** Remove the current entry when the original authority withdraws access. */
  discard(): void;
}

export interface PlatformAgentPageProps {
  conversationId?: string;
  admissionKey?: string;
  taskId?: string;
  capabilityId?: string;
  demo?: "multimodal";
  view?: "home" | "new" | "tasks" | "attention" | "recent";
  onConversationChange(id?: string): void;
  onTaskLocationChange?(location: PlatformAgentTaskLocation): void;
  onSettings(): void;
}
export interface PlatformAgentDemoStreamSource {
  id: string;
  title: string;
  url: string;
  description?: string;
  brand?: string;
}
export interface PlatformAgentDemoStreamTool {
  id: string;
  name: string;
  status: "running" | "done" | "error";
  summary?: string;
  input?: string;
  output?: string;
  queries?: string[];
  sources?: PlatformAgentDemoStreamSource[];
  kind?: "search" | "query";
  brand?: string;
}
export type PlatformAgentDemoStreamEvent =
  | { type: "reasoning"; delta: string }
  | { type: "reasoning-end"; seconds?: number }
  | { type: "text"; delta: string }
  | { type: "tool"; tool: PlatformAgentDemoStreamTool }
  | { type: "sources"; sources: PlatformAgentDemoStreamSource[] }
  | { type: "error"; message: string };
export interface PlatformAgentDemoSuggestion {
  label: string;
  description?: string;
  prompt?: string;
  icon?: "database" | "timer" | "activity" | "search";
}
export interface PlatformAgentDemoSession {
  chatId: string;
  resetVersion: number;
  greeting: string;
  placeholder: string;
  suggestions: readonly PlatformAgentDemoSuggestion[];
  queuedPrompt: { id: string; text: string; chatId: string } | null;
  onQueuedPromptUsed(): void;
  canSend?(text: string): boolean;
  onStop?(): void;
  respond(
    messages: readonly { id: string; role: "user" | "assistant"; content: string }[],
    options: { signal: AbortSignal }
  ): AsyncIterable<PlatformAgentDemoStreamEvent>;
}
export interface PlatformAgentChatProps {
  home: boolean;
  draft: string;
  onDraftChange(value: string): void;
  contextDraft?: PlatformAgentDraftContext;
  /** 服务端本人目录投影；不代表模型/业务执行已经就绪。 */
  capability?: AgentCapabilityPreset;
  isCapabilityCurrent?(): boolean;
  /** 随页对话绑定发起访问，页内引用与技能仍由 isCapabilityCurrent 逐次核对。 */
  businessPageKey?: string;
  conversationId?: string;
  /** Original turn/task locators are reauthorized; they do not grant execution. */
  admissionKey?: string;
  taskId?: string;
  /** 保留当前能力路径，只记录原会话定位，不创建执行任务。 */
  onConversationChange?(id?: string, origin?: "created"): void;
  /** Capture the current draft location before sending or reading the original receipt. */
  beginDraftHandoff?(): PlatformAgentDraftHandoff | undefined;
  /** 明确标注的只读静态演示材料，不得用于模型或业务请求。 */
  preview?: { messages: readonly { id: string; role: "user" | "assistant"; content: string }[] };
  /** 明确标注的本地流式双通道演示会话，仅在当前身份内存回放脚本，不发起模型或业务请求。 */
  demoSession?: PlatformAgentDemoSession;
}
export interface PlatformSaasPage {
  path: `/platform/${string}`;
  label: string;
  permission: string;
  component: ComponentType;
  icon?: ReactNode;
  section: { key: string; label: string; icon?: ReactNode };
}
type MountedApplication = PlatformAdminApplicationOptions & Partial<Pick<ReturnType<typeof assembleAgentContributions>,
  "acceptsCapability" | "hasCapabilitySource" | "preparationFor" | "registeredAssistants" | "referenceDirectory">>;
export const PlatformApplicationContext = createContext<MountedApplication | null>(null);
export function usePlatformApplication() {
  const value = useContext(PlatformApplicationContext);
  if (!value) throw new Error("公共应用必须由正式组合入口创建");
  return value;
}
