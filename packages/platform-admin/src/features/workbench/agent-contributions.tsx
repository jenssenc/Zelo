/** One browser registry per selected application. An adapter can present an
 * authorized template, never publish it, grant a tool or start a second Task. */
import { corePageKey, corePageText, type CoreAdminContribution, type CoreRegisteredPage } from "@rental-os/core-contracts";
import { CoreAiCapabilityReferenceSchema, CoreAiConversationSceneSchema, CoreAiPresetSchema, defineCoreAgentDirectory,
  type CoreAgentDirectory, type CoreAiConversationScene } from "@rental-os/core-contracts/ai";
import type { PlatformAdminApplicationOptions, PlatformAgentChatProps, PlatformAgentDraftContext } from "../../application-context";
import { validateAssistantDefinitions, type AgentCapabilityPreset, type AssistantDefinition } from "./agent-capabilities";
import type { PlatformAgentTaskSource } from "./agent-task-sources";
import type { AdminRuntime } from "../../runtime";
import { Fragment, type ComponentType, type ReactNode } from "react";
import { AgentConversationHistory, type AgentHistoryProps, type AgentHistorySource } from "./AgentConversationHistory";
import { referenceRegistry, type AgentReferenceBinding } from "./agent-reference-registry";

type AssistantPresentation = Pick<AssistantDefinition, "icon" | "manualPages" | "delegationExample">;
type PreviewGoal = Pick<AgentCapabilityPreset, "id" | "title" | "description" | "prompt" | "icon"> & { pageId: string };

/** 组合开发宿主默认只装配页面。可选目标工厂在注册完成后才读取本次实际装配的页面。 */
export interface PlatformCoreAdminContribution<TComponent> extends CoreAdminContribution<TComponent> {
  agentPreview?(pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>): PlatformAgentContribution;
  agentPreparation?(pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>): PlatformAgentContribution;
  agentTaskSources?(runtime: AdminRuntime): readonly PlatformAgentTaskSource[];
}

export type AgentPreparationProps = {
  configuration: NonNullable<AgentCapabilityPreset["configuration"]>;
  /** 仅当前技能原草稿。跨页保留定位，业务正文由原读口重取。 */
  draft?: Pick<PlatformAgentDraftContext, "read" | "update">;
  returned?: { reference: unknown; operationId?: string };
  isCurrent(): boolean;
  openPage(pageId: string, params: Record<string, string>, reference?: unknown): void;
  /** 仅为已匹配来源、写动作和收据读口的显式交办技能提供。 */
  assignment?: { goal: string; openOriginal(taskId: string): Promise<void> };
};

type Capability = { id: string; version: string };

export interface PlatformAgentContribution {
  version: 1;
  coreId: string;
  /** 与服务端共用岗位及技能归属。图标、手动入口和委托示例只由受控界面提供。 */
  agentDirectory?: CoreAgentDirectory;
  presentation?: (english: boolean) => Readonly<Record<string, AssistantPresentation>>;
  previewGoals?: readonly PreviewGoal[];
  /** 兼容早期只有界面岗位的 Core。 */
  assistants?: (english: boolean) => readonly AssistantDefinition[];
  taskSources?: readonly PlatformAgentTaskSource[];
  /** Only declared sources may contribute a reference. Missing means none. */
  references?: readonly AgentReferenceBinding[];
  /** 普通核对仅登记一项只读能力。显式交办另需原任务来源与完整强制审批链。 */
  preparations?: readonly { presetId: string; templateVersion: string; capability: Capability;
    assignment?: { action: Capability; receipt: Capability };
    Panel: ComponentType<AgentPreparationProps> }[];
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

export function coreAssistantDefinitions(directory: CoreAgentDirectory, english: boolean,
  presentation: Readonly<Record<string, AssistantPresentation>> = {}): AssistantDefinition[] {
  const locale = english ? "en-US" : "zh-CN";
  const ids = new Set(directory.assistants.map(role => role.id));
  if (Object.keys(presentation).some(id => !ids.has(id))) throw new Error("岗位展示必须引用本 Core 已登记的助手");
  return directory.assistants.map(role => {
    const view = Object.hasOwn(presentation, role.id) ? presentation[role.id] : undefined;
    return { id: role.id, name: corePageText(role.name, locale), description: corePageText(role.description, locale),
      skills: role.skills.map(id => ({ coreId: directory.coreId, id })), icon: view?.icon ?? "ai",
      manualPages: view?.manualPages, delegationExample: view?.delegationExample };
  });
}

export function assembleAgentContributions(input: PlatformAdminApplicationOptions) {
  const pages = input.pages ?? new Map(), owners = new Set<string>();
  const references = referenceRegistry(pages);
  const registered = new Set([...pages.values()].map(page => page.coreId));
  const capabilityOwners = new Set<string>();
  const preparations = new Map<string, NonNullable<PlatformAgentContribution["preparations"]>[number]>();
  const adapters = new Map<string, { Chat: NonNullable<PlatformAgentContribution["conversation"]>["Chat"];
    versions: Set<string> | null }>();
  const history: Record<string, NonNullable<PlatformAdminApplicationOptions["assistantHistory"]>[string]> = Object.create(null);
  const sources: PlatformAgentTaskSource[] = [];
  const goals = [...(input.agentCapabilities ?? [])];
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
    const directory = entry.agentDirectory && defineCoreAgentDirectory(entry.agentDirectory);
    if (directory && (directory.coreId !== coreId || entry.assistants) || !directory && (entry.presentation || entry.previewGoals))
      throw new Error("岗位、展示与技能必须沿同一 Core 目录登记");
    const skills = directory && new Set(directory.assistants.flatMap(role => role.skills));
    for (const { taskBinding } of taskSources) {
      if (!taskBinding) continue;
      const { presetId, templateVersion, scene } = taskBinding;
      if (!skills?.has(presetId) || !CoreAiPresetSchema.shape.version.safeParse(templateVersion).success
        || !CoreAiConversationSceneSchema.safeParse(scene).success
        || !entry.preparations?.some(item => item.presetId === presetId && item.templateVersion === templateVersion))
        throw new Error("任务来源必须绑定本岗位已登记的准确核对技能版本");
    }
    if (skills && (conversation?.bindings.some(binding => !skills.has(binding.presetId))
      || goals.some(goal => goal.coreId === coreId && !skills.has(goal.id))))
      throw new Error("会话或预览目标引用了未登记的岗位技能");
    if (entry.previewGoals) {
      if (!input.agentDemo || input.agentCapabilitySource !== "preview" || conversation)
        throw new Error("预览目标只允许在显式开发预览中装配");
      for (const { id, pageId, title, description, prompt, icon } of entry.previewGoals) {
        if (!skills?.has(id)) throw new Error("预览目标必须引用本 Core 的岗位技能");
        const page = pages.get(corePageKey(coreId, pageId));
        if (page) goals.push({ coreId, id, title, description, prompt, icon, requiredPages: [pageId], permissions: page.definition.permissions });
      }
    }
    let localRoles: readonly AssistantDefinition[] = [];
    for (const index of [0, 1] as const) {
      // Copy before asking for the other locale. A factory may reuse its
      // working array, but must not change a validated role after assembly.
      const english = index === 1;
      const definitions = structuredClone(directory ? coreAssistantDefinitions(directory, english, entry.presentation?.(english))
        : entry.assistants?.(english) ?? []);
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
      if (!english) localRoles = definitions;
    }
    // Every Core contribution closes its reference namespace explicitly. An
    // omitted list means that this Core currently exposes no page references.
    // Leaving the registry untouched would let a stale or legacy reference
    // survive after a Core has opted into the unified directory.
    references.register(coreId, entry.references ?? [], localRoles);
    for (const item of entry.preparations ?? []) {
      const capability = CoreAiCapabilityReferenceSchema.parse(item.capability);
      const version = CoreAiPresetSchema.shape.version.parse(item.templateVersion);
      const target = JSON.stringify([coreId, item.presetId, version]);
      if (!skills?.has(item.presetId) || input.agentDemo || preparations.has(target) || typeof item.Panel !== "function"
        || !capability.id.startsWith(coreId + ".") || conversation?.bindings.some(binding => binding.presetId === item.presetId
          && (!binding.templateVersion || binding.templateVersion === version)))
        throw new Error("资料核对须独立绑定本 Core 的准确技能版本和只读能力");
      if (item.assignment) {
        const refs = [capability, item.assignment.action, item.assignment.receipt].map(ref => CoreAiCapabilityReferenceSchema.parse(ref));
        const sources = taskSources.filter(source => source.taskBinding?.presetId === item.presetId && source.taskBinding.templateVersion === version);
        if (sources.length !== 1 || new Set(refs.map(ref => ref.id)).size !== refs.length || refs.some(ref => !ref.id.startsWith(coreId + ".")))
          throw new Error("交办须登记同一 Core 的来源、审批动作、原收据与唯一任务入口");
      }
      preparations.set(target, item);
      capabilityOwners.add(coreId);
    }
    if (!conversation) continue;
    capabilityOwners.add(coreId);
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
  const preparationFor = (preset: AgentCapabilityPreset) => {
    if (!preset.configuration || preset.conversationScene || !preset.tools?.length) return;
    const panel = preparations.get(JSON.stringify([preset.coreId, preset.id, preset.configuration.templateVersion]));
    if (!panel || preset.tools.length !== (panel.assignment ? 3 : 1)) return;
    const matches = (ref: Capability) => (tool?: Capability) => tool?.id === ref.id && tool.version === ref.version;
    const readable = (ref: Capability) => {
      const tool = preset.tools?.find(matches(ref));
      return tool?.effectLevel === "read" && tool.approvalPolicy === "none" && !tool.requiresApproval;
    };
    if (!readable(panel.capability)) return;
    if (panel.assignment) {
      const { action, receipt } = panel.assignment, write = preset.tools.find(matches(action));
      if (!readable(receipt) || write?.effectLevel !== "commit" || write.approvalPolicy !== "mandatory_proposal"
        || !write.requiresApproval || !matches(receipt)(write.reconcileRead)) return;
    }
    return panel.Panel;
  };
  function RegisteredChat(props: PlatformAgentChatProps) {
    const Chat = resolve(props.capability);
    return Chat && props.isCapabilityCurrent?.() ? <Chat {...props} /> : null;
  }
  return {
    agentCapabilities: goals,
    agentWorkspaceChat: adapters.size ? RegisteredChat : undefined, assistantHistory: history, agentTaskSources: sources,
    registeredAssistants: (english: boolean) => roles[english ? 1 : 0],
    referenceDirectory: references.directory,
    preparationFor: preparations.size ? preparationFor : undefined,
    hasCapabilitySource: (coreId: string) => capabilityOwners.has(coreId),
    acceptsCapability: (preset: AgentCapabilityPreset) => Boolean(resolve(preset) || preparationFor(preset)),
  };
}
