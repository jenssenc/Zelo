/** 员工能力目录共用原会话与Core目录；每个Core独立失败，旧身份/失败缓存不供菜单或创建入口使用。
 * 只有明确的开发预览可读静态目标。配置发现不启动模型、不创建任务，也不证明执行已接通。 */
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { PlatformApplicationContext, type PlatformAdminApplicationOptions } from "../../application-context";
import { agentTaskContainerKeyForCore } from "./agent-task-sources";
import { recoverableCoreAiCapabilities } from "@rental-os/core-contracts/ai";
import { CORE_AI_MEMBER_CAPABILITIES_HTTP as route } from "@rental-os/core-contracts/ai/http";
import { CorePageDescriptorSchema, corePageKey, corePermissionCode, type CoreRegisteredPage } from "@rental-os/core-contracts";
import { useAdminRuntime, useAdminSession, isTransientRefreshError } from "../../runtime";
import { useCoreSession } from "../../core/useCoreSession";
import { agentCapabilityKey, visibleAgentCapabilities, type AgentCapabilityPreset } from "./agent-capabilities";

export interface AgentCapabilitiesSourceOptions {
  enabled: boolean;
  preview: boolean;
  acceptsConversation?: (preset: AgentCapabilityPreset) => boolean;
  hasConversationSource?: (coreId: string) => boolean;
  presets?: readonly AgentCapabilityPreset[];
  pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>;
}
type AgentDirectoryAvailability =
  | { state: "inactive" | "preview" | "loading" | "configured" | "empty" | "denied" | "unavailable" }
  | { state: "failed"; error: unknown };

type SkillBinding = {
  key: string;
  preset: AgentCapabilityPreset;
  grant: string;
  material: string;
  scope: string;
  getter: PlatformAdminApplicationOptions["getCoreContainer"];
  retired: boolean;
};

function directoryFailure(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response;
  if (response?.status === 401 || response?.status === 403) return "denied";
  if (response?.status === 429 || (response?.status ?? 0) >= 500) return "failed";
  if (response?.status === 404 || response?.status === 410 || response?.data?.code === "core_unavailable") return "unavailable";
  return "failed";
}

const AgentCapabilityDirectory = createContext<ReturnType<typeof useAgentCapabilities> | null>(null);
const unavailable = new Error("工作能力须由共享应用装配同一目录");
const unavailableDirectory: ReturnType<typeof useAgentCapabilities> = { data: [], errors: [unavailable], isPending: false,
  availability: () => ({ state: "inactive" }), partial: false, retryFailed: async () => [],
  draftBasis: () => { throw unavailable; },
  pageScope: () => "unavailable",
  matchesPageScope: () => false,
  refetch: async (): Promise<never> => { throw unavailable; }, isCurrent: (_preset: AgentCapabilityPreset) => false };
export function AgentCapabilityDirectoryProvider({ children, ...options }: AgentCapabilitiesSourceOptions & { children: ReactNode }) {
  const directory = useAgentCapabilities(options);
  return <AgentCapabilityDirectory.Provider value={directory}>{children}</AgentCapabilityDirectory.Provider>;
}
export function useAgentCapabilityDirectory() {
  const directory = useContext(AgentCapabilityDirectory);
  return directory ?? unavailableDirectory;
}

export function useAgentCapabilities({ enabled, preview, presets = [], pages, acceptsConversation, hasConversationSource }: AgentCapabilitiesSourceOptions) {
  const runtime = useAdminRuntime(), client = useQueryClient(), session = useAdminSession(), cores = useCoreSession();
  const epoch = runtime.currentSessionEpoch(), tenantId = session.tenant?.tenantId, subjectId = session.user?.id;
  const current = () => {
    const latest = runtime.getSession();
    return enabled && Boolean(tenantId && subjectId) && session.sessionVerified && latest.sessionVerified && !latest.user?.isSaasAdmin
      && runtime.currentSessionEpoch() === epoch && latest.tenant?.tenantId === tenantId && latest.user?.id === subjectId;
  };
  const previewCores = preview ? new Set(presets.map(item => item.coreId)) : undefined;
  const sources = current() ? (cores.data?.cores ?? []).filter(entry => previewCores
    ? previewCores.has(entry.core.id)
    : !hasConversationSource || hasConversationSource(entry.core.id)) : [];
  const byCore = new Map(sources.map(entry => [entry.core.id, entry]));
  const unknown = sources.filter(entry => entry.admission.state === "unknown");
  const admissionError = new Error("业务准入状态暂时无法核实");
  const entries = preview ? [] : sources.filter(entry => cores.canAccess(entry.core.id, []));
  const descriptors = entries.map(entry => ({ entry, key: ["agent-member-capabilities", epoch, tenantId, subjectId, entry.core.id, JSON.stringify(entry)] }));
  const byDescriptor = new Map(descriptors.map(descriptor => [descriptor.entry.core.id, descriptor]));
  const queries = useQueries({ queries: descriptors.map(({ entry, key }) => ({
    queryKey: key, retry: false, gcTime: 0, staleTime: 15_000, refetchOnWindowFocus: "always" as const,
    refetchIntervalInBackground: false,
    refetchInterval: (query: { state: { error: unknown } }) => query.state.error
      && (directoryFailure(query.state.error) !== "failed" || !isTransientRefreshError(query.state.error)) ? false : 30_000,
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<AgentCapabilityPreset[]> => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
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
      return data.capabilities.flatMap(item => {
        const key = JSON.stringify([item.presetId, item.templateVersion]);
        if (item.coreId !== entry.core.id || seen.has(key)) throw new Error("工作能力目录的来源或版本重复");
        seen.add(key);
        if (item.tools.some(tool => !tool.id.startsWith(`${entry.core.id}.`)
          || tool.approvalPolicy === "mandatory_proposal" && !tool.requiresApproval))
          throw new Error("工作能力工具来源或审批登记不完整");
        const tools = recoverableCoreAiCapabilities(item.tools);
        if (!tools.length) return [];
        const permissions = CorePageDescriptorSchema.shape.permissions.parse(item.permissions.map(code => {
          const [coreId, resource, action] = code.split(":");
          if (coreId !== entry.core.id || corePermissionCode(coreId, { resource, action }) !== code)
            throw new Error("工作能力权限不属于当前Core");
          return { resource, action };
        }));
        return { coreId: item.coreId, id: item.presetId, title: item.title, description: item.description,
          prompt: item.goal, requiredPages: item.requiredPages, permissions, tools,
          ...(item.conversationScene ? { conversationScene: item.conversationScene } : {}),
          configuration: { templateVersion: item.templateVersion, configurationRevision: item.configurationRevision, templateDigest: item.templateDigest } };
      });
    },
  })) });
  // Do not advertise another Core's renderer. Original Task reads remain independent.
  const supported = (preset: AgentCapabilityPreset) => !acceptsConversation || acceptsConversation(preset);
  // Cache only positions. Validate against the live query on every use, including
  // a refresh that reorders the catalogue before React receives the new render.
  const positions = new Map<string, number>();
  for (const query of queries) query.data?.forEach((item, index) => positions.set(agentCapabilityKey(item), index));
  const eligible = !current() ? [] : preview ? visibleAgentCapabilities(presets, pages, cores.canAccess)
    : queries.flatMap((query, index) => !query.error && query.status === "success"
      && cores.isCurrent(entries[index].core.id) ? visibleAgentCapabilities(query.data.filter(supported), pages, cores.canAccess) : []);
  // The catalogue is member-wide. Bind its usable projection to the actual
  // page containers, including changes that do not start a new login epoch.
  const getter = useContext(PlatformApplicationContext)?.getCoreContainer;
  const active = useRef(new Map<string, SkillBinding>());
  const unresolved = useRef(new Set<string>());
  const mounted = useRef(true);
  const [, refresh] = useState(0);
  const scopeOf = (preset: AgentCapabilityPreset) => {
    const scope = byCore.get(preset.coreId)?.core.scope;
    if (!scope || !cores.isCurrent(preset.coreId)) return null;
    try {
      const pageKey = (page: string) => agentTaskContainerKeyForCore(scope, getter?.(preset.coreId, page));
      // Without a required page there is no trusted container selector. Only
      // an explicitly permitted tenant scope can have the empty key.
      const [first, ...others] = preset.requiredPages;
      const key = first ? pageKey(first) : agentTaskContainerKeyForCore(scope, undefined);
      return key === null || others.some(page => pageKey(page) !== key) ? null : key;
    } catch { return null; }
  };
  const bindings = new Map<string, SkillBinding>();
  const missing: AgentCapabilityPreset[] = [];
  const grants = new Map<string, string>();
  for (const item of eligible) {
    const key = agentCapabilityKey(item), scope = unresolved.current.has(key) ? null : scopeOf(item);
    if (scope === null) { missing.push(item); continue; }
    let grant = grants.get(item.coreId);
    if (!grant) {
      grant = JSON.stringify([epoch, tenantId, subjectId, byCore.get(item.coreId)]);
      grants.set(item.coreId, grant);
    }
    const material = JSON.stringify(item);
    const old = active.current.get(key);
    // Return a distinct handle for each lifetime, even when the cache reuses
    // the same response object. Reordering other skills is not a scope change.
    bindings.set(key, old && !old.retired && old.grant === grant && old.material === material && old.scope === scope && old.getter === getter
      ? old : { key, preset: { ...item }, grant, material, scope, getter, retired: false });
  }
  const data = [...bindings.values()].map(binding => binding.preset);
  const scopeError = missing.length ? new Error("业务范围暂时无法核实") : undefined;
  function valid(binding: SkillBinding, onChange = false) {
    const { preset } = binding;
    if (!mounted.current || binding.retired || !current() || !cores.isCurrent(preset.coreId)
      || !visibleAgentCapabilities([preset], pages, cores.canAccess).length) return false;
    const scope = scopeOf(preset);
    if (binding.scope !== scope) {
      // A getter that disagrees during a single render must not cause an
      // endless remount. Only a host notification or explicit retry clears it.
      if (!onChange || scope === null) unresolved.current.add(binding.key);
      return false;
    }
    if (preview) return true;
    const descriptor = byDescriptor.get(preset.coreId);
    const cached = descriptor && client.getQueryState<AgentCapabilityPreset[]>(descriptor.key);
    if (!supported(preset) || cached?.status !== "success" || cached.error || !cached.data) return false;
    const position = positions.get(binding.key);
    const row = position === undefined ? undefined : cached.data[position];
    const live = row && agentCapabilityKey(row) === binding.key ? row : cached.data.find(item => agentCapabilityKey(item) === binding.key);
    return live !== undefined && JSON.stringify(live) === binding.material && JSON.stringify(preset) === binding.material;
  }
  function retire(binding: SkillBinding) {
    if (binding.retired) return;
    binding.retired = true;
    queueMicrotask(() => { if (mounted.current && active.current.get(binding.key) === binding) refresh(n => n + 1); });
  }
  // A reference can come from an optional page. A failed selector belongs to
  // that page only; it must not withdraw the skill from its other sources.
  function pageScope(preset: AgentCapabilityPreset, pageId: string): "current" | "unavailable" | "different" | "unresolved" {
    const binding = bindings.get(agentCapabilityKey(preset));
    const page = pageId && pages.get(corePageKey(preset.coreId, pageId));
    if (binding?.preset !== preset || !page || page.coreId !== preset.coreId || page.definition.id !== pageId
      || page.definition.purpose === "original_read" || !cores.canAccess(preset.coreId, page.definition.permissions)) return "unavailable";
    if (!valid(binding)) { retire(binding); return "unavailable"; }
    const scope = byCore.get(preset.coreId)?.core.scope;
    try {
      const key = agentTaskContainerKeyForCore(scope, getter?.(preset.coreId, pageId));
      return key === null ? "unresolved" : key === binding.scope ? "current" : "different";
    } catch { return "unresolved"; }
  }
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => {
    for (const [key, old] of active.current) if (bindings.get(key) !== old) old.retired = true;
    active.current = bindings;
    // Observe the intermediate withdrawal synchronously, even if React batches
    // A -> B -> A into one render. Invalid handles never become valid again.
    const check = () => { for (const binding of bindings.values()) if (!valid(binding, true)) retire(binding); };
    const stopSession = runtime.subscribe(() => {
      unresolved.current.clear();
      check();
      if (missing.some(item => scopeOf(item) !== null)) refresh(n => n + 1);
    });
    const stopDirectory = cores.subscribeDirectory(check);
    const stopSkills = client.getQueryCache().subscribe(event => {
      if ((event.type === "updated" || event.type === "removed") && event.query.queryKey[0] === "agent-member-capabilities") check();
    });
    for (const binding of bindings.values()) if (!valid(binding)) retire(binding);
    return () => { stopSession(); stopDirectory(); stopSkills(); };
  });
  const collectErrors = (reads: readonly { error: unknown }[]) => reads.flatMap(read => read.error ? [read.error] : []);
  function availability(coreId?: string, capabilityId?: string | ((item: AgentCapabilityPreset) => boolean)): AgentDirectoryAvailability {
    if (!current()) return { state: "inactive" };
    const matches = (item: AgentCapabilityPreset) => (!coreId || item.coreId === coreId)
      && (typeof capabilityId === "function" ? capabilityId(item) : !capabilityId || agentCapabilityKey(item) === capabilityId);
    if (data.some(matches)) return { state: preview ? "preview" : "configured" };
    const reads = [cores, ...queries.filter((_, index) => !coreId || entries[index].core.id === coreId)];
    if (reads.some(read => read.isPending && read.fetchStatus !== "paused")) return { state: "loading" };
    const errors = collectErrors(reads), failed = errors.find(error => directoryFailure(error) === "failed");
    if (failed) return { state: "failed", error: failed };
    if (reads.some(read => read.isPending && read.fetchStatus === "paused"))
      return { state: "failed", error: new Error("工作能力目录尚未读取") };
    if (scopeError && missing.some(matches))
      return { state: "failed", error: scopeError };
    if (unknown.some(entry => !coreId || entry.core.id === coreId)) return { state: "failed", error: admissionError };
    if (errors.length) return { state: errors.every(error => directoryFailure(error) === "denied") ? "denied" : "unavailable" };
    return { state: preview ? "preview" : "empty" };
  }
  const retryable = (query: { error: unknown; isPending: boolean; fetchStatus: string }) => query.error
    ? directoryFailure(query.error) === "failed" : query.isPending && query.fetchStatus === "paused";
  const reads = [cores, ...queries];
  const failures = reads.filter(retryable).map(read => read.error ?? new Error("工作能力目录尚未读取"));
  if (scopeError) failures.push(scopeError);
  if (unknown.length) failures.push(admissionError);
  // A failure on the first read is blocking only when no usable projection
  // remains. Retrying one source must not restart successful source queries.
  const partial = data.length > 0 && failures.length > 0;
  async function reload(failedOnly: boolean, coreId?: string) {
    const ensureCurrent = () => {
      if (!mounted.current || !current()) throw new DOMException("原能力读取已失效", "AbortError");
    };
    ensureCurrent();
    const unresolvedSources = unknown.filter(entry => !coreId || entry.core.id === coreId);
    let stillUnknown = false;
    if (!failedOnly || retryable(cores) || unresolvedSources.length) {
      const directory = await cores.refetch({ cancelRefetch: false });
      ensureCurrent();
      if (!directory.isSuccess) throw directory.error ?? new Error("业务目录尚未读取");
      stillUnknown = directory.data.cores.some(entry => entry.admission.state === "unknown"
        && unresolvedSources.some(previous => previous.core.id === entry.core.id));
    }
    // Scope comes from the host, not the member API. Retry the failed page
    // samples locally. Never refetch under a previous directory revision.
    const retryScopes = missing.filter(item => (!coreId || item.coreId === coreId) && cores.isCurrent(item.coreId));
    const results = await Promise.all(queries.flatMap((query, index) => {
      const source = entries[index].core.id;
      if (coreId && source !== coreId || !cores.isCurrent(source) || !cores.canAccess(source, [])
        || !retryable(query) && (failedOnly || !!query.error)) return [];
      return [query.refetch({ cancelRefetch: false })];
    }));
    ensureCurrent();
    for (const item of retryScopes) unresolved.current.delete(agentCapabilityKey(item));
    if (retryScopes.length) refresh(n => n + 1);
    for (const result of results) if (!result.isSuccess) throw result.error ?? new Error("工作能力目录尚未读取");
    if (stillUnknown) throw admissionError;
    if (retryScopes.some(item => cores.isCurrent(item.coreId) && scopeOf(item) === null)) throw scopeError;
    return results;
  }
  return {
    data, isPending: !data.length && availability().state === "loading", availability,
    partial, errors: partial ? [] : failures,
    retryFailed: (coreId?: string) => reload(true, coreId),
    refetch: () => reload(failures.length > 0),
    pageScope,
    matchesPageScope(preset: AgentCapabilityPreset, pageId: string) {
      return pageScope(preset, pageId) === "current";
    },
    /** Local draft matching only. This value does not travel to a tool or authorize a request. */
    draftBasis(preset: AgentCapabilityPreset) {
      const binding = bindings.get(agentCapabilityKey(preset));
      if (binding?.preset !== preset) throw new Error("工作能力不属于当前目录");
      return JSON.stringify([preset.configuration ?? null, binding.scope]);
    },
    /** 点击旧菜单或示例前重核同一个缓存状态；不能在请求失败后沿闭包继续消费旧配置。 */
    isCurrent(preset: AgentCapabilityPreset): boolean {
      const binding = bindings.get(agentCapabilityKey(preset));
      if (binding?.preset !== preset) return false;
      if (valid(binding)) return true;
      retire(binding);
      return false;
    },
  };
}
