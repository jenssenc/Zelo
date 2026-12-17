/** 正式能力目录与开发预设共用的呈现。版本绑定不授予执行权，实际任务仍由原服务端核验。 */
import { CorePageDescriptorSchema, CorePageTextSchema, corePageKey, corePageText, type CorePageDescriptor, type CorePageText, type CoreRegisteredPage } from "@rental-os/core-contracts";
import type { CoreAiConversationScene } from '@rental-os/core-contracts/ai';
import type { CoreAiMemberCapabilities } from "@rental-os/core-contracts/ai/http";
import type { AnimatedIconName } from "../../components/ui/AnimatedIcon";

export interface AgentCapabilityPreset {
  coreId: string;
  id: string;
  title: CorePageText;
  icon?: AnimatedIconName;
  description: CorePageText;
  prompt: CorePageText;
  requiredPages: readonly string[];
  permissions: CorePageDescriptor["permissions"];
  /** 服务端精确模板及配置依据；不能作为授权票据或提交时的当前事实。 */
  configuration?: { templateVersion: string; configurationRevision: number; templateDigest: string };
  /** 原Runtime准确场景；展示名称与页面ID不能用于猜测执行入口。 */
  conversationScene?: CoreAiConversationScene;
  /** Member-visible effects only. Never an authorization for a tool call. */
  tools?: readonly CoreAiMemberCapabilities["capabilities"][number]["tools"][number][];
}
export const agentCapabilityKey = (preset: AgentCapabilityPreset) => preset.configuration
  ? `${corePageKey(preset.coreId, preset.id)}@${preset.configuration.templateVersion}` : corePageKey(preset.coreId, preset.id);
export const agentCapabilityPath = (preset: AgentCapabilityPreset) => `/agent?view=new&capability=${encodeURIComponent(agentCapabilityKey(preset))}`;

/** Roles organize approved skills. A role never grants a tool, a task or a workspace. */
export interface AssistantProfile {
  id: string;
  name: string;
  description: string;
  icon: AnimatedIconName;
  skills: readonly AgentCapabilityPreset[];
  /** Registered GUI pages only. Never admitted as a tool or a conversation. */
  manualPages?: readonly { coreId: string; pageId: string; label: string; icon: AnimatedIconName }[];
  /** An optional drafting example, available only with its matching skill.
   * No customer IDs, budget, expiry or grant can be supplied by this preset. */
  delegationExample?: { coreId: string; skillId: string; label: string; goal: string; scope: string;
    trigger: "schedule" | "event"; condition: string };
}
export const manualPageKey = (role: AssistantProfile, page: NonNullable<AssistantProfile["manualPages"]>[number]) =>
  JSON.stringify(["manual", role.id, page.coreId, page.pageId]);
export type AssistantDefinition = Omit<AssistantProfile, "skills"> & {
  skills: readonly Pick<AgentCapabilityPreset, "coreId" | "id">[];
};
export const assistantPath = (id: string) => "/agent?view=assistant&role=" + encodeURIComponent(id);
/** Definitions may name future skills. Only a current directory item can
 * activate one. One skill has one primary desk for links and draft recovery. */
export function validateAssistantDefinitions(definitions: readonly AssistantDefinition[],
  pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>, owner?: string) {
  const ids = new Set<string>(), assigned = new Set<string>();
  const registered = new Set([...pages.values()].map(page => page.coreId));
  const id = (value: unknown) => CorePageDescriptorSchema.shape.id.safeParse(value).success;
  const label = (value: string, limit = 200) => typeof value === "string" && value.trim().length > 0 && value.length <= limit;
  for (const role of definitions) {
    if (!id(role.id) || ids.has(role.id) || !label(role.name) || !label(role.description, 1000)
      || !role.skills.length || role.skills.length > 64) throw new Error("岗位须有唯一标识、名称、说明与技能引用");
    ids.add(role.id);
    for (const skill of role.skills) {
      const key = corePageKey(skill.coreId, skill.id);
      if (!registered.has(skill.coreId) || (owner && skill.coreId !== owner) || !id(skill.id) || assigned.has(key))
        throw new Error("岗位技能需来自登记的 Core，且只能有一个默认归属");
      assigned.add(key);
    }
    const links = new Set<string>();
    for (const link of role.manualPages ?? []) {
      const key = corePageKey(link.coreId, link.pageId), page = pages.get(key);
      if (links.has(key) || !page || page.coreId !== link.coreId || page.path.includes(":")
        || page.definition.purpose === "original_read" || !label(link.label)
        || !role.skills.some(skill => skill.coreId === link.coreId)) throw new Error("岗位办理入口须为本业务已登记的静态页面");
      links.add(key);
    }
    const sample = role.delegationExample;
    if (sample && (!role.skills.some(skill => skill.coreId === sample.coreId && skill.id === sample.skillId)
      || !["schedule", "event"].includes(sample.trigger) || !label(sample.label) || !label(sample.goal, 4000)
      || !label(sample.scope, 1000) || !label(sample.condition, 1000))) throw new Error("委托示例须引用本岗位技能并明确目标、范围与条件");
  }
}
export function assistantProfiles(definitions: readonly AssistantDefinition[], skills: readonly AgentCapabilityPreset[],
  businessName: (id: string) => string | undefined, english: boolean): AssistantProfile[] {
  // Definitions have one owner per Core/skill. Preserve declaration order for
  // desks and directory order for all active versions of a skill.
  const owners = new Map<string, AgentCapabilityPreset[]>();
  const desks = new Map<AssistantDefinition, AgentCapabilityPreset[]>();
  const fallback = new Map<string, AgentCapabilityPreset[]>();
  for (const role of definitions) {
    const selected: AgentCapabilityPreset[] = [];
    desks.set(role, selected);
    for (const ref of role.skills) owners.set(corePageKey(ref.coreId, ref.id), selected);
  }
  for (const skill of skills) {
    const selected = owners.get(corePageKey(skill.coreId, skill.id)) ?? fallback.get(skill.coreId);
    if (selected) selected.push(skill);
    else fallback.set(skill.coreId, [skill]);
  }
  const result: AssistantProfile[] = [];
  for (const [role, selected] of desks) {
    if (selected.length) result.push({ ...role, skills: selected });
  }
  for (const [coreId, items] of fallback) {
    const name = businessName(coreId);
    if (!name) continue;
    result.push({ id: "business:" + coreId, name: name + (english ? " assistant" : "助手"),
      description: items.map(item => corePageText(item.title, english ? "en-US" : "zh-CN")).join(" · "),
      icon: "ai", skills: items });
  }
  return result;
}

/** 卡片与选择器使用同一名称，避免多个 Core 的同名能力无法区分。 */
export function agentCapabilityLabel(preset: AgentCapabilityPreset, presets: readonly AgentCapabilityPreset[], locale: string, coreName = preset.coreId) {
  const title = corePageText(preset.title, locale);
  const duplicate = presets.some(other => other !== preset && corePageText(other.title, locale) === title);
  const versions = presets.some(other => other !== preset && other.coreId === preset.coreId && other.id === preset.id);
  return `${duplicate ? `${coreName} · ${title}` : title}${versions && preset.configuration ? ` · ${preset.configuration.templateVersion}` : ""}`;
}

export function validateAgentCapabilities(presets: readonly AgentCapabilityPreset[], pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>) {
  const keys = new Set<string>();
  if (presets.length > 32) throw new Error("Agent 工作预设最多登记32项");
  for (const preset of presets) {
    const key = agentCapabilityKey(preset);
    if (preset.configuration !== undefined || preset.conversationScene !== undefined || preset.tools !== undefined)
      throw new Error("静态目标预设不能声明企业发布依据或执行场景");
    if (keys.has(key) || !CorePageDescriptorSchema.shape.id.safeParse(preset.id).success
      || ![preset.title, preset.description, preset.prompt].every(value => CorePageTextSchema.safeParse(value).success)
      || !CorePageDescriptorSchema.shape.permissions.safeParse(preset.permissions).success
      || !preset.requiredPages.length || new Set(preset.requiredPages).size !== preset.requiredPages.length
      || preset.requiredPages.some(id => {
        const page = pages.get(corePageKey(preset.coreId, id));
        return !page || page.coreId !== preset.coreId || page.definition.purpose === "original_read";
      }))
      throw new Error("Agent 工作预设须唯一登记已有Core页面与必要权限");
    keys.add(key);
  }
}

export function visibleAgentCapabilities(presets: readonly AgentCapabilityPreset[], pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>,
  canAccess: (coreId: string, permissions: CorePageDescriptor["permissions"]) => boolean) {
  return presets.filter(preset => canAccess(preset.coreId, preset.permissions) && preset.requiredPages.every(id => {
    const page = pages.get(corePageKey(preset.coreId, id));
    return page?.coreId === preset.coreId && page.definition.id === id && page.definition.purpose !== "original_read"
      && canAccess(preset.coreId, page.definition.permissions);
  }));
}
