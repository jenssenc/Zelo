/** One browser registry per selected application. An adapter can present an
 * authorized template, never publish it, grant a tool or start a second Task. */
import { CoreAiConversationSceneSchema, CoreAiPresetSchema, type CoreAiConversationScene } from "@rental-os/core-contracts/ai";
import type { PlatformAdminApplicationOptions, PlatformAgentChatProps } from "../../application-context";
import { validateAssistantDefinitions, type AgentCapabilityPreset, type AssistantDefinition } from "./agent-capabilities";
import type { PlatformAgentTaskSource } from "./agent-task-sources";
import { Fragment, type ComponentType, type ReactNode } from "react";
import { AgentConversationHistory, type AgentHistoryProps, type AgentHistorySource } from "./AgentConversationHistory";
import { referenceRegistry, type AgentReferenceBinding } from "./agent-reference-registry";

export interface PlatformAgentContribution {
  version: 1;
  coreId: string;
  assistants?: (english: boolean) => readonly AssistantDefinition[];
  taskSources?: readonly PlatformAgentTaskSource[];
  /** Only declared sources may contribute a reference. Missing means none. */
  references?: readonly AgentReferenceBinding[];
  /** Transitional adapter for the original conversation and its history. */
  conversation?: {
    /** Existing adapters may support every template revision of one exact scene.
     * A version-specific adapter must list each supported template explicitly. */
    bindings: readonly { presetId: string; templateVersion?: string; scene: CoreAiConversationScene }[];
    Chat: NonNullable<PlatformAdminApplicationOptions["agentWorkspaceChat"]>;
    history?: {
      Provider?: ComponentType<{ children: ReactNode }>;
      useSource(props: Pick<AgentHistoryProps, "capability">): AgentHistorySource;
    };
  };
}

export function assembleAgentContributions(input: PlatformAdminApplicationOptions) {
  const pages = input.pages ?? new Map(), owners = new Set<string>();
  const references = referenceRegistry(pages);
  const registered = new Set([...pages.values()].map(page => page.coreId));
  const conversationOwners = new Set<string>();
  const adapters = new Map<string, { Chat: NonNullable<PlatformAgentContribution["conversation"]>["Chat"];
    versions: Set<string> | null }>();
  const history: Record<string, NonNullable<PlatformAdminApplicationOptions["assistantHistory"]>[string]> = Object.create(null);
  const sources: PlatformAgentTaskSource[] = [];
  const roles: [AssistantDefinition[], AssistantDefinition[]] = [[], []];
  if (input.agentWorkspaceChat || input.assistantHistory || input.agentTaskSources || input.agentPage)
    throw new Error("按 Core 登记 Agent 后不能混用全局对话、历史、任务来源或独立工作中心");
  const key = (coreId: string, id: string, scene: CoreAiConversationScene) =>
    JSON.stringify([coreId, id, scene.code, scene.version]);
  for (const entry of input.agentContributions ?? []) {
    const { coreId, conversation, taskSources = [] } = entry;
    if (entry.version !== 1 || !registered.has(coreId) || owners.has(coreId)
      || taskSources.some(source => source.coreId !== coreId))
      throw new Error("Agent 贡献必须来自唯一已登记的 Core，原任务来源须与其一致");
    owners.add(coreId);
    sources.push(...taskSources);
    for (const index of [0, 1] as const) {
      // Copy before asking for the other locale. A factory may reuse its
      // working array, but must not change a validated role after assembly.
      const definitions = structuredClone(entry.assistants?.(index === 1) ?? []);
      validateAssistantDefinitions(definitions, pages, coreId);
      for (const role of definitions) {
        role.skills.forEach(Object.freeze);
        Object.freeze(role.skills);
        role.manualPages?.forEach(Object.freeze);
        if (role.manualPages) Object.freeze(role.manualPages);
        if (role.delegationExample) Object.freeze(role.delegationExample);
        Object.freeze(role);
      }
      roles[index].push(...definitions);
    }
    // Every Core contribution closes its reference namespace explicitly. An
    // omitted list means that this Core currently exposes no page references.
    // Leaving the registry untouched would let a stale or legacy reference
    // survive after a Core has opted into the unified directory.
    references.register(coreId, entry.references ?? [], roles[0]);
    if (!conversation) continue;
    conversationOwners.add(coreId);
    const { bindings, Chat, history: reader } = conversation;
    if (!bindings.length || bindings.length > 64 || typeof Chat !== "function"
      || (reader !== undefined && typeof reader?.useSource !== "function"))
      throw new Error("会话必须登记有效适配器与明确的模板场景");
    if (reader) {
      const { useSource, Provider = Fragment } = reader;
      function OriginalHistory(props: AgentHistoryProps) {
        const source = useSource({ capability: props.capability });
        return <AgentConversationHistory {...props} source={source} />;
      }
      history[coreId] = function RegisteredHistory(props) {
        return props.capability?.coreId === coreId && resolve(props.capability) && props.isCapabilityCurrent?.()
          ? <Provider><OriginalHistory {...props} /></Provider> : null;
      };
    }
    for (const binding of bindings) {
      const id = CoreAiPresetSchema.shape.id.parse(binding.presetId);
      const scene = CoreAiConversationSceneSchema.parse(binding.scene);
      const target = key(coreId, id, scene);
      const version = CoreAiPresetSchema.shape.version.optional().parse(binding.templateVersion);
      const previous = adapters.get(target);
      if (!previous) adapters.set(target, { Chat, versions: version ? new Set([version]) : null });
      else if (!version || !previous.versions || previous.versions.has(version))
        throw new Error("同一 Core 的模板与场景不能重复绑定或混用通用和指定版本");
      else previous.versions.add(version);
    }
  }
  for (const definitions of roles) {
    validateAssistantDefinitions(definitions, pages);
    Object.freeze(definitions);
  }
  const identity = (definitions: AssistantDefinition[]) => JSON.stringify(definitions.map(role => [
    role.id, role.skills.map(skill => [skill.coreId, skill.id]), role.manualPages?.map(page => [page.coreId, page.pageId]),
    role.delegationExample?.coreId, role.delegationExample?.skillId, role.delegationExample?.trigger,
  ]));
  if (identity(roles[0]) !== identity(roles[1])) throw new Error("切换语言不能改变岗位、技能或办理入口");
  const resolve = (preset?: AgentCapabilityPreset) => {
    if (!preset?.configuration || !preset.conversationScene) return;
    const adapter = adapters.get(key(preset.coreId, preset.id, preset.conversationScene));
    if (adapter && (!adapter.versions || adapter.versions.has(preset.configuration.templateVersion))) return adapter.Chat;
  };
  function RegisteredChat(props: PlatformAgentChatProps) {
    const Chat = resolve(props.capability);
    return Chat && props.isCapabilityCurrent?.() ? <Chat {...props} /> : null;
  }
  return {
    agentWorkspaceChat: adapters.size ? RegisteredChat : undefined, assistantHistory: history, agentTaskSources: sources,
    registeredAssistants: (english: boolean) => roles[english ? 1 : 0],
    referenceDirectory: references.directory,
    hasConversationSource: (coreId: string) => conversationOwners.has(coreId),
    acceptsConversation: (preset: AgentCapabilityPreset) => Boolean(resolve(preset)),
  };
}
