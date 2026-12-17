/** 员工能力目录共用原会话与Core目录；每个Core独立失败，旧身份/失败缓存不供菜单或创建入口使用。
 * 只有明确的开发预览可读静态目标。配置发现不启动模型、不创建任务，也不证明执行已接通。 */
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CORE_AI_MEMBER_CAPABILITIES_HTTP as route } from "@rental-os/core-contracts/ai/http";
import { CorePageDescriptorSchema, corePageKey, corePermissionCode, type CoreRegisteredPage } from "@rental-os/core-contracts";
import { useAdminRuntime, useAdminSession, isTransientRefreshError } from "../../runtime";
import { useCoreSession } from "../../core/useCoreSession";
import { visibleAgentCapabilities, type AgentCapabilityPreset } from "./agent-capabilities";

export interface AgentCapabilitiesSourceOptions {
  enabled: boolean;
  preview: boolean;
  presets?: readonly AgentCapabilityPreset[];
  pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>;
}
type AgentDirectoryAvailability =
  | { state: "inactive" | "preview" | "loading" | "configured" | "empty" | "denied" | "unavailable" | "paused" }
  | { state: "failed"; error: unknown };

function directoryFailure(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response;
  if (response?.status === 401 || response?.status === 403) return "denied";
  if (response?.status === 404 || response?.status === 410 || response?.data?.code === "core_unavailable") return "unavailable";
  return "failed";
}

const AgentCapabilityDirectory = createContext<ReturnType<typeof useAgentCapabilities> | null>(null);
const noPresets: readonly AgentCapabilityPreset[] = [];
const unavailable = new Error("工作能力须由共享应用装配同一目录");
const admissionUnverified = new Error("暂无法确认工作能力所属业务的部署准入");
const directoryUnread = new Error("工作能力目录尚未读取");
const unavailableDirectory: ReturnType<typeof useAgentCapabilities> = { data: [], errors: [unavailable], isPending: false,
  availability: () => ({ state: "inactive" }),
  refetch: async (): Promise<never> => { throw unavailable; }, isCurrent: (_preset: AgentCapabilityPreset) => false };
export function AgentCapabilityDirectoryProvider({ children, ...options }: AgentCapabilitiesSourceOptions & { children: ReactNode }) {
  const directory = useAgentCapabilities(options);
  return <AgentCapabilityDirectory.Provider value={directory}>{children}</AgentCapabilityDirectory.Provider>;
}
export function useAgentCapabilityDirectory() {
  const directory = useContext(AgentCapabilityDirectory);
  return directory ?? unavailableDirectory;
}

export function useAgentCapabilities({ enabled, preview, presets = noPresets, pages }: AgentCapabilitiesSourceOptions) {
  const runtime = useAdminRuntime(), client = useQueryClient(), session = useAdminSession(), cores = useCoreSession();
  const epoch = runtime.currentSessionEpoch(), tenantId = session.tenant?.tenantId, subjectId = session.user?.id;
  const member = JSON.stringify(session.user);
  const reader = useId();
  const [, renderGeneration] = useState(0);
  const liveLifetime = useRef<{ generation: number; abort: AbortController } | null>(null), attached = useRef(true);
  const lifetime = liveLifetime.current ??= { generation: 0, abort: new AbortController() };
  useLayoutEffect(() => {
    attached.current = true;
    let verified = runtime.getSession().sessionVerified;
    const unsubscribe = runtime.subscribe(() => {
      const next = runtime.getSession().sessionVerified;
      const lost = verified && !next;
      verified = next;
      if (!lost) return;
      // A token rotated in another tab can withdraw verification without
      // advancing the original session epoch. Latch that gap before React
      // commits so a quick recovery cannot restore the previous directory.
      const previous = liveLifetime.current;
      if (!previous) return;
      const replacement = { generation: previous.generation + 1, abort: new AbortController() };
      liveLifetime.current = replacement;
      previous.abort.abort();
      renderGeneration(replacement.generation);
    });
    return () => { attached.current = false; unsubscribe(); };
  }, [runtime]);
  const current = () => {
    if (!attached.current || liveLifetime.current !== lifetime || lifetime.abort.signal.aborted) return false;
    const latest = runtime.getSession();
    return enabled && Boolean(tenantId && subjectId) && session.sessionVerified && latest.sessionVerified && !latest.user?.isSaasAdmin
      && !latest.user?.mustChangePassword && runtime.currentSessionEpoch() === epoch && latest.tenant?.tenantId === tenantId
      && latest.user?.id === subjectId && JSON.stringify(latest.user) === member;
  };
  const assigned = current() ? cores.data?.cores ?? [] : [];
  const entries = preview ? [] : assigned.filter(entry => cores.canAccess(entry.core.id, []));
  const descriptors = entries.map(entry => ({ entry,
    key: ["agent-member-capabilities", epoch, tenantId, subjectId, entry.core.id, JSON.stringify(entry), member, reader, lifetime.generation] }));
  const previewPresets = useMemo(() => {
    if (!preview) return noPresets;
    const keys = presets.map(preset => corePageKey(preset.coreId, preset.id));
    // Static presets have no authority to select a real template revision or runtime scene.
    return presets.flatMap(({ configuration: _configuration, conversationScene: _scene, ...preset }, index) =>
      keys.indexOf(keys[index]) === keys.lastIndexOf(keys[index]) ? [preset] : []);
  }, [presets, preview]);
  const queries = useQueries({ queries: descriptors.map(({ entry, key }) => ({
    queryKey: key, retry: false, gcTime: 0, staleTime: 15_000, refetchOnWindowFocus: "always" as const,
    refetchIntervalInBackground: false,
    refetchInterval: (query: { state: { error: unknown } }) => query.state.error
      && (directoryFailure(query.state.error) !== "failed" || !isTransientRefreshError(query.state.error)) ? false : 30_000,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<AgentCapabilityPreset[]> => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal(), lifetime.abort.signal]);
      const assertCurrent = () => {
        if (active.aborted || !current() || !cores.isCurrent(entry.core.id) || !cores.canAccess(entry.core.id, []))
          throw new DOMException("原能力读取已失效", "AbortError");
      };
      assertCurrent();
      const response = await runtime.request<unknown>(`/${route.path}`, {
        method: "post", data: route.request.parse({ coreId: entry.core.id }), signal: active,
      });
      assertCurrent();
      const data = route.response.parse(response);
      if (data.tenantId !== tenantId || data.subjectId !== subjectId || data.coreId !== entry.core.id)
        throw new Error("工作能力目录与当前身份不一致");
      const seen = new Set<string>();
      return data.capabilities.map(item => {
        const key = JSON.stringify([item.presetId, item.templateVersion]);
        if (item.coreId !== entry.core.id || seen.has(key)) throw new Error("工作能力目录的来源或版本重复");
        seen.add(key);
        const permissions = CorePageDescriptorSchema.shape.permissions.parse(item.permissions.map(code => {
          const [coreId, resource, action] = code.split(":");
          if (coreId !== entry.core.id || corePermissionCode(coreId, { resource, action }) !== code)
            throw new Error("工作能力权限不属于当前Core");
          return { resource, action };
        }));
        return { coreId: item.coreId, id: item.presetId, title: item.title, description: item.description,
          prompt: item.goal, requiredPages: item.requiredPages, permissions,
          ...(item.conversationScene ? { conversationScene: item.conversationScene } : {}),
          configuration: { templateVersion: item.templateVersion, configurationRevision: item.configurationRevision, templateDigest: item.templateDigest } };
      });
    },
  })) });
  const data = !current() ? [] : preview ? visibleAgentCapabilities(previewPresets, pages, cores.canAccess)
    : queries.flatMap((query, index) => !query.error && query.status === "success"
      && cores.isCurrent(entries[index].core.id) ? visibleAgentCapabilities(query.data, pages, cores.canAccess) : []);
  const collectErrors = (reads: readonly { error: unknown }[]) => reads.flatMap(read => read.error ? [read.error] : []);
  const hasUnverifiedAdmission = (coreId?: string) => assigned.some(entry => (!coreId || entry.core.id === coreId)
    && (entry.admission.state === "unknown" || !cores.isCurrent(entry.core.id)));
  function availability(coreId?: string): AgentDirectoryAvailability {
    if (!current()) return { state: "inactive" };
    if (!preview && data.some(preset => !coreId || preset.coreId === coreId)) return { state: "configured" };
    const scoped = queries.filter((_, index) => !coreId || entries[index].core.id === coreId);
    const reads = [cores, ...scoped];
    if (reads.some(read => read.isPending && read.fetchStatus !== "paused")) return { state: "loading" };
    const errors = collectErrors(reads), failed = errors.find(error => directoryFailure(error) === "failed");
    if (failed) return { state: "failed", error: failed };
    if (hasUnverifiedAdmission(coreId)) return { state: "failed", error: admissionUnverified };
    if (reads.some(read => read.isPending && read.fetchStatus === "paused")) return { state: "failed", error: directoryUnread };
    if (preview && data.some(preset => !coreId || preset.coreId === coreId)) return { state: "preview" };
    // A successful empty member directory is distinct from a paused Core, a
    // missing host entry or a known refusal. Do not guess a hidden Core's grant.
    if (scoped.some(read => read.status === "success")) return { state: "empty" };
    if (errors.length) return { state: errors.every(error => directoryFailure(error) === "denied") ? "denied" : "unavailable" };
    const relevant = assigned.filter(entry => !coreId || entry.core.id === coreId);
    if (relevant.length && relevant.every(entry => entry.admission.state === "stopped")) return { state: "paused" };
    if (!coreId && !assigned.length && cores.data?.tenantHasRegisteredGrant) return { state: "denied" };
    return { state: preview ? "preview" : "unavailable" };
  }
  return {
    data, isPending: !data.length && availability().state === "loading", availability,
    errors: [...collectErrors([cores, ...queries]).filter(error => directoryFailure(error) === "failed"),
      ...(hasUnverifiedAdmission() ? [admissionUnverified] : [])],
    refetch: async () => {
      if (!current()) throw new DOMException("原能力读取已失效", "AbortError");
      const directory = await cores.refetch();
      if (!current()) throw new DOMException("原能力读取已失效", "AbortError");
      if (directory.isError) throw directory.error;
      return Promise.all(queries.filter(query => !query.error || directoryFailure(query.error) === "failed").map(query => query.refetch()));
    },
    /** 点击旧菜单或示例前重核同一个缓存状态；不能在请求失败后沿闭包继续消费旧配置。 */
    isCurrent(preset: AgentCapabilityPreset): boolean {
      if (!current() || !visibleAgentCapabilities([preset], pages, cores.canAccess).length) return false;
      if (preview) return data.includes(preset);
      const descriptor = descriptors.find(item => item.entry.core.id === preset.coreId);
      const cached = descriptor && client.getQueryState<AgentCapabilityPreset[]>(descriptor.key);
      const binding = (item: AgentCapabilityPreset) => JSON.stringify([item.configuration, item.conversationScene, item.requiredPages, item.permissions]);
      return Boolean(cached?.status === "success" && !cached.error && cached.data?.some(item => item.id === preset.id && binding(item) === binding(preset)));
    },
  };
}
