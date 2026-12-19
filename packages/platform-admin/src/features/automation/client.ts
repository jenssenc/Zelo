/** 沿宿主唯一会话请求。写入只发送一次；断线/401不自动刷新重发，原实例按同键读取。 */
import type { AuthUser } from "@rental-os/platform-contracts";
import { PLATFORM_AUTOMATION_PATH, PLATFORM_AUTOMATION_PERMISSION, type AutomationRuleSummary, type AutomationRuleDisabled,
  type AutomationRuleListItem, type AutomationExecutionSummary, type AutomationSchedulePreview, type AutomationWorkerResult } from "@rental-os/platform-contracts/automation";
import type { PlatformEventSummary } from "@rental-os/platform-contracts/events";
import type { RegisteredAutomationEvent } from "@rental-os/core-contracts/platform-events";
import type { AutomationRuleDefinition, AutomationSchedule, RegisteredCoreAutomationAction } from "@rental-os/core-contracts/automation";
import { AutomationRuleDisabledSchema } from "@rental-os/core-contracts/automation/http";
import { AutomationRuleSuggestionSchema, type AutomationRuleSuggestion } from "@rental-os/core-contracts/automation";
import { useMemo } from "react";
import { useAdminRuntime, type AdminRuntime } from "../../runtime";

export const AUTOMATION_PAGE_PATH = "/settings/automation";
export type Rule = AutomationRuleSummary<AutomationRuleDefinition>;
export type RuleRow = AutomationRuleListItem;
export type ExecutionRow = Pick<AutomationExecutionSummary, "id" | "ruleId" | "ruleVersion" | "state" | "reason" | "attempt" | "maxAttempts" | "createdAt">;
export interface AutomationCatalog { events: RegisteredAutomationEvent[]; actions: RegisteredCoreAutomationAction[];
  suggestions?: AutomationRuleSuggestion[];
  notification: { channel: "IN_APP"; recipient: "delegate" }; worker: "disabled" | "stopped" | "running" }
export interface AutomationState { worker: AutomationCatalog["worker"]; paused: boolean;
  policy: { tenantRules: number; tenantBacklog: number; tenantConcurrency: number; eventReplayDays: number; retentionDays: number } }
export interface Page<T> { rows: T[]; nextCursor: string | null }
export interface InboxRow { id: string; executionId: string; title: string; text: string; sentAt: string }
export function canManageAutomation(user?: AuthUser): boolean {
  const permissions = user?.tenantMembership?.permissions ?? user?.permissions ?? [];
  return Boolean(user && !user.isSaasAdmin && (permissions.includes("*") || permissions.includes(PLATFORM_AUTOMATION_PERMISSION)));
}
export function createAutomationApi(request: AdminRuntime["request"]) {
  const read = <T>(path: string, params?: unknown, signal?: AbortSignal) => request<T>(PLATFORM_AUTOMATION_PATH + path, { params, signal });
  const write = <T>(path: string, data: unknown, method: "post" | "put" = "post") =>
    request<T>(PLATFORM_AUTOMATION_PATH + path, { method, data, retryAuthentication: false });
  return {
    catalog: async (signal?: AbortSignal) => {
      const result = await read<AutomationCatalog>("/catalog", undefined, signal);
      return { ...result, suggestions: AutomationRuleSuggestionSchema.array().max(12).parse(result.suggestions ?? []) };
    },
    state: (signal?: AbortSignal) => read<AutomationState>("/state", undefined, signal),
    rules: (cursor?: string, signal?: AbortSignal) => read<Page<RuleRow>>("/rules", { cursor }, signal),
    rule: (id: string, signal?: AbortSignal) => read<Rule>(`/rules/${encodeURIComponent(id)}`, undefined, signal),
    save: (definition: AutomationRuleDefinition, current?: Rule) => current
      ? write<Rule>(`/rules/${encodeURIComponent(current.id)}`, { definition, revision: current.revision }, "put")
      : write<Rule>("/rules", { definition }),
    validate: (definition: AutomationRuleDefinition) => write<{ definition: AutomationRuleDefinition; hash: string }>("/rules/validate", { definition }),
    publish: (rule: Rule, hash: string) => write<Rule>(`/rules/${encodeURIComponent(rule.id)}/publish`, { revision: rule.revision, hash }),
    disable: async (rule: Pick<Rule, "id" | "revision">): Promise<AutomationRuleDisabled> => AutomationRuleDisabledSchema.parse(
      await write<unknown>(`/rules/${encodeURIComponent(rule.id)}/disable`, { revision: rule.revision })),
    preview: (schedule: AutomationSchedule, after: string, through: string) => write<AutomationSchedulePreview>("/schedule/preview", { schedule, after, through }),
    executions: (cursor?: string, ruleId?: string, signal?: AbortSignal) => read<Page<ExecutionRow>>("/executions", { cursor, ruleId }, signal),
    execution: (id: string, signal?: AbortSignal) => read<AutomationExecutionSummary>(`/executions/${encodeURIComponent(id)}`, undefined, signal),
    executionAction: (id: string, action: "cancel" | "reconcile" | "resume") => write<{ id: string; state: string }>(`/executions/${encodeURIComponent(id)}/${action}`, {}),
    reprocess: (id: string, data: { requestId: string; version: number; definitionHash: string }) =>
      write<{ id: string }>(`/executions/${encodeURIComponent(id)}/reprocess`, data),
    reprocessResult: (id: string, data: { requestId: string; version: number; definitionHash: string }) =>
      write<{ state: "recorded" | "unknown"; id: string | null }>(`/executions/${encodeURIComponent(id)}/reprocess-result`, data),
    events: (cursor?: string, signal?: AbortSignal) => read<Page<PlatformEventSummary>>("/events", { cursor }, signal),
    inbox: (cursor?: string, signal?: AbortSignal) => read<Page<InboxRow>>("/inbox", { cursor }, signal),
    pause: (paused: boolean) => write<{ paused: boolean }>("/pause", { paused }),
    advance: () => write<AutomationWorkerResult & { scheduled: number }>("/advance", { limit: 10 }),
  };
}
export function useAutomationApi() { const runtime = useAdminRuntime(); return useMemo(() => createAutomationApi(runtime.request), [runtime]); }
