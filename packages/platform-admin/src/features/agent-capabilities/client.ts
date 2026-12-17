/** 企业工作能力只消费正式合同和宿主会话；配置写入单次发送，失败后不刷新重发。 */
import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CORE_AI_CONFIGURATION_HTTP as routes, CORE_AI_CONFIGURATION_HTTP_BASE } from "@rental-os/core-contracts/ai/http";
import type { ChangeCoreAiTenantConfiguration, CoreAiPresetReference } from "@rental-os/core-contracts/ai";
import { useAdminRuntime, type AdminRuntime } from "../../runtime";
import { canManagePublicResource } from "../../application-access";

export const AGENT_CAPABILITIES_PATH = "/settings/agent-capabilities";
export const canManageAgentCapabilities = (user: ReturnType<AdminRuntime["getSession"]>["user"]) =>
  canManagePublicResource(user, "tenant", "system:user:manage");
export type TemplateEntry = ReturnType<typeof routes.templates.response.parse>[number];
export function capabilityLocation(ref: CoreAiPresetReference) {
  return `${AGENT_CAPABILITIES_PATH}?${new URLSearchParams({ core: ref.coreId, preset: ref.presetId, version: ref.templateVersion })}`;
}
export function createAgentCapabilitiesApi(runtime: AdminRuntime, onConfigurationChanged?: (epoch: number) => void) {
  async function send<T>(route: { path: string; request: { parse(input: unknown): unknown }; response: { parse(input: unknown): T } },
    input: unknown, signal: AbortSignal, writing = false): Promise<T> {
    const epoch = runtime.currentSessionEpoch(), active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
    const data = route.request.parse(input);
    if (active.aborted) throw new DOMException("会话已变化", "AbortError");
    let response: unknown;
    try {
      response = await runtime.request<unknown>(`/${CORE_AI_CONFIGURATION_HTTP_BASE}/${route.path}`, {
        method: "post", data, signal: active, retryAuthentication: !writing,
      });
    } finally {
      // 停用成功或失应答都不能继续拿旧目录呈现可用；只重新读取，不重发配置写入。
      if (writing && runtime.currentSessionEpoch() === epoch && !runtime.currentSessionSignal().aborted) {
        onConfigurationChanged?.(epoch);
      }
    }
    if (active.aborted || runtime.currentSessionEpoch() !== epoch) throw new DOMException("原响应已失效", "AbortError");
    return route.response.parse(response);
  }
  return {
    list: (after: string | undefined, signal: AbortSignal) => send(routes.list, { after, limit: 50 }, signal),
    templates: (coreId: string, signal: AbortSignal) => send(routes.templates, { coreId }, signal),
    read: (ref: CoreAiPresetReference, signal: AbortSignal) => send(routes.read, ref, signal),
    change: (input: ChangeCoreAiTenantConfiguration, signal: AbortSignal) => send(routes.change, input, signal, true),
    operation: (ref: CoreAiPresetReference & { operationId: string }, signal: AbortSignal) => send(routes.readOperation, ref, signal),
  };
}
export function useAgentCapabilitiesApi() {
  const runtime = useAdminRuntime(), client = useQueryClient();
  return useMemo(() => createAgentCapabilitiesApi(runtime, epoch => {
    void client.resetQueries({ queryKey: ["agent-member-capabilities", epoch] }).catch(() => undefined);
  }), [runtime, client]);
}
