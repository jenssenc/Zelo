/** 原 Agent/Copilot 消费同一 Rental 会话及当前登记导航；不创建认证、业务授权或执行驱动。 */
import { createContext, useCallback, useContext, useMemo, useRef, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation as useRouterLocation, useNavigate as useRouterNavigate, type NavigateOptions } from "react-router-dom";
import { isTransientRefreshError } from "@rental-os/platform-admin/runtime";
import { AiAdminHostProvider, createAiAdminHost } from "@rental-os/rental-legacy-ai-admin/host";
import { createAiTaskCenterApi } from "@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter";
import type { RentalBrowserAdminSession } from "../browser";
import { createAiConversationsApi } from "./api/aiConversations";
import { createAiConversationDraftFilesApi } from "./api/aiConversationDraftFiles";
import { createAiQuoteSelectionsApi } from "./api/aiQuoteSelections";
import { createAiWorkbenchDisplaysApi } from "./api/aiWorkbenchDisplays";
import { createAiTaskOrderHandoffApi } from "./api/aiTaskOrderHandoff";
import { createAiEntryActionsApi } from "./api/aiEntryActions";
import { createAiTaskGuiControlApi } from "./api/aiTaskGuiControl";

export interface RentalAssistantRoute { path: string; label: string; permission: string; menu?: boolean }
export interface RentalAssistantNavigation {
  /** 保留完整原页面标识和原路径；宿主未登记或已撤权的页面由 canAccess 拒绝。 */
  routes: Record<string, RentalAssistantRoute>;
  canAccess(route: RentalAssistantRoute): boolean;
  /** 将原深链接定位到当前已登记且获权的宿主路径；失败返回 null。 */
  resolve(href: string): string | null;
  /** 当前登记路径的原页面路径，供原上下文、锚点及会话可见性判定。 */
  originalPath(pathname: string): string | null;
}
export interface RentalAssistantOptions {
  session: RentalBrowserAdminSession;
  useNavigation(): RentalAssistantNavigation;
  /** The selected browser host reads the active API before exposing optional ports. */
  discoverHostFeatures?: true;
  /** Enable only with the paired original conversation upload routes. */
  draftFileUploads?: true;
  /** The paired host has file-download with the original download audit. */
  draftFileDownloads?: true;
  /** The paired host has file-history and original-turn downloads with current ACLs. */
  originalFileDownloads?: true;
  /** Enable with the paired original task-control read, command and receipt routes. */
  taskGuiControl?: true;
}

export function createRentalAssistantContext(options: RentalAssistantOptions) {
  const { session, useNavigation } = options;
  if (typeof session?.useAuthStore !== "function" || typeof useNavigation !== "function")
    throw new Error("Agent 与 Copilot 需要原 Rental 会话和当前登记导航");
  const aiHost = createAiAdminHost({ runtime: session.runtime, getSession: () => {
    const auth = session.useAuthStore.getState();
    return { sessionVerified: auth.sessionVerified, authenticated: Boolean(auth.token), tenant: auth.tenant,
      user: auth.user, currentWorkspaceId: auth.currentWorkspaceId, hasPermission: auth.hasPermission };
  } });
  const transport = { session, aiHost };
  const files = options.draftFileUploads === true || options.originalFileDownloads === true
    ? createAiConversationDraftFilesApi(transport, options.draftFileDownloads === true, options.originalFileDownloads === true) : undefined;
  return Object.freeze({ session, useNavigation, aiHost, discoverHostFeatures: options.discoverHostFeatures === true,
    aiTaskCenterApi: createAiTaskCenterApi(session.runtime),
    aiTaskGuiControlApi: options.taskGuiControl === true ? createAiTaskGuiControlApi(transport, true) : undefined,
    aiConversationsApi: createAiConversationsApi(transport),
    aiConversationDraftFilesApi: options.draftFileUploads === true ? files : undefined,
    aiConversationOriginalFilesApi: options.originalFileDownloads === true ? files?.originalFiles : undefined,
    aiQuoteSelectionsApi: createAiQuoteSelectionsApi(transport),
    createAiWorkbenchDisplayPort: createAiWorkbenchDisplaysApi(transport),
    aiTaskOrderHandoffApi: createAiTaskOrderHandoffApi(transport),
    aiEntryActionsApi: createAiEntryActionsApi(transport),
  });
}

export type RentalAssistantContext = ReturnType<typeof createRentalAssistantContext>;
export type RentalAssistantSession = ReturnType<RentalBrowserAdminSession["useAuthStore"]["getState"]>;
const Context = createContext<RentalAssistantContext | null>(null);
type HostProps = { value: RentalAssistantContext; children: ReactNode };
function BoundAssistantHost({ value, children }: HostProps) {
  return <AiAdminHostProvider host={value.aiHost}><Context.Provider value={value}>{children}</Context.Provider></AiAdminHostProvider>;
}

const featureScope = (auth: RentalAssistantSession) => auth.sessionVerified && auth.token && auth.user && !auth.user.isSaasAdmin
  && auth.tenant?.tenantId && auth.currentWorkspaceId ? JSON.stringify([auth.tenant.tenantId, auth.currentWorkspaceId, auth.user]) : null;

function PairedAssistantHost({ value, children }: HostProps) {
  const { session } = value, auth = session.useAuthStore();
  const scope = featureScope(auth), epoch = session.currentSessionEpoch(), ownerSignal = session.currentSessionSignal();
  const current = () => scope !== null && !ownerSignal.aborted && epoch === session.currentSessionEpoch()
    && ownerSignal === session.currentSessionSignal() && scope === featureScope(session.useAuthStore.getState());
  const features = useQuery({ queryKey: ["rental-assistant-host-features", epoch, scope], enabled: current(),
    staleTime: 30_000, gcTime: 0, retry: (attempt, error) => attempt === 0 && isTransientRefreshError(error),
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, ownerSignal]);
      const check = () => { if (active.aborted || !current()) throw new DOMException("原宿主会话已变化", "AbortError"); };
      // Ordinary hosts omit the probe and may still use a fixed older SDK.
      const { AI_ASSISTANT_HOST_HTTP: route, isAiAssistantHostFeatures } = await import("@rental-os/platform-contracts");
      check();
      const read = (data: object) => session.runtime.request<unknown>(`/${route.path}`, { method: "post", data, signal: active, timeout: 10_000 });
      const projection = route.taskControlReadProjection;
      const response = projection ? await read({ projection }).catch((error: unknown) => {
        const rejected = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response;
        if (rejected?.status !== 400 || rejected.data?.code !== "AI_INVALID_INPUT") throw error;
        // The previous closed query accepted only an empty object. No retry
        // through that shape after an access denial or a temporary failure.
        check();
        return read({});
      }) : await read({});
      check();
      if (!isAiAssistantHostFeatures(response) || response.tenantId !== auth.tenant?.tenantId
        || response.workspaceId !== auth.currentWorkspaceId || response.subjectId !== auth.user?.id)
        throw new Error("AI_RESOURCE_UNAVAILABLE");
      return response;
    },
  }, session.queryClient);
  const published = current() && features.isSuccess ? features.data : undefined;
  // A transient metadata read must not destroy an already observed control
  // session with an outstanding original operation key. Control reads are fenced separately.
  const pairedControl = current() && (features.isSuccess || isTransientRefreshError(features.error)) ? features.data : undefined;
  const controlCommands = pairedControl?.taskGuiControl === true;
  const controlPublished = controlCommands || pairedControl?.taskGuiControlRead === true;
  const upload = published?.draftFiles === true, download = published?.fileDownloads === true, original = published?.originalFiles === true;
  const transport = useMemo(() => ({ session, aiHost: value.aiHost }), [session, value.aiHost]);
  const control = useMemo(() => controlPublished ? createAiTaskGuiControlApi(transport, controlCommands) : undefined,
    [transport, controlPublished, controlCommands]);
  const files = useMemo(() => upload || original ? createAiConversationDraftFilesApi(transport, download, original) : undefined,
    [transport, upload, download, original]);
  const paired = useMemo(() => ({ ...value, aiConversationDraftFilesApi: upload ? files : undefined,
    aiConversationOriginalFilesApi: original ? files?.originalFiles : undefined,
    aiTaskGuiControlApi: control }), [value, upload, original, files, control]);
  return <BoundAssistantHost value={paired}>{children}</BoundAssistantHost>;
}

export function RentalAssistantHost(props: HostProps) {
  return props.value.discoverHostFeatures ? <PairedAssistantHost {...props} /> : <BoundAssistantHost {...props} />;
}

export function useRentalAssistantContext() {
  const context = useContext(Context);
  if (!context) throw new Error("Agent 与 Copilot 必须绑定当前 Rental 宿主");
  return context;
}
/** 可选工作台插槽缺装配时显示不可用，不创建临时身份或运输作为回退。 */
export const useOptionalRentalAssistantContext = () => useContext(Context);
export function useRentalAssistant() {
  const context = useRentalAssistantContext(), navigation = context.useNavigation();
  const current = useRef(navigation); current.current = navigation;
  // 异步原收据读取会保留此检查函数；Core 菜单变化不一定改变登录代次。
  const canAccessRoute = useCallback((route: RentalAssistantRoute, ..._originalProjection: unknown[]) =>
    Boolean(route && current.current.canAccess(route)), []);
  return { ...context, ...context.session, APP_ROUTES: navigation.routes,
    canAccessRoute };
}

export function useLocation() {
  const location = useRouterLocation(), context = useRentalAssistantContext(), navigation = context.useNavigation();
  return { ...location, pathname: navigation.originalPath(location.pathname) ?? location.pathname };
}

/** 原页面只导航到宿主已登记且当前获权的目标；原状态与查询参数继续传给同一路由。 */
export function useNavigate() {
  const navigate = useRouterNavigate(), context = useRentalAssistantContext(), navigation = context.useNavigation();
  const current = useRef(navigation); current.current = navigation;
  return useCallback((href: string, options?: NavigateOptions) => {
    const target = current.current.resolve(href);
    if (!target) throw new Error("AI_ACCESS_DENIED");
    return navigate(target, options);
  }, [navigate]);
}
