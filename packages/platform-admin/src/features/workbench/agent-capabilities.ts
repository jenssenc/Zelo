/** 正式能力目录与开发预设共用的呈现。版本绑定不授予执行权，实际任务仍由原服务端核验。 */
import { CorePageDescriptorSchema, CorePageTextSchema, corePageKey, corePageText, type CorePageDescriptor, type CorePageText, type CoreRegisteredPage } from "@rental-os/core-contracts";
import type { CoreAiConversationScene } from '@rental-os/core-contracts/ai';

export interface AgentCapabilityPreset {
  coreId: string;
  id: string;
  title: CorePageText;
  description: CorePageText;
  prompt: CorePageText;
  requiredPages: readonly string[];
  permissions: CorePageDescriptor["permissions"];
  /** 服务端精确模板及配置依据；不能作为授权票据或提交时的当前事实。 */
  configuration?: { templateVersion: string; configurationRevision: number; templateDigest: string };
  /** 原Runtime准确场景；展示名称与页面ID不能用于猜测执行入口。 */
  conversationScene?: CoreAiConversationScene;
}
export const agentCapabilityKey = (preset: AgentCapabilityPreset) => preset.configuration
  ? `${corePageKey(preset.coreId, preset.id)}@${preset.configuration.templateVersion}` : corePageKey(preset.coreId, preset.id);
export const agentCapabilityPath = (preset: AgentCapabilityPreset) => `/agent?view=new&capability=${encodeURIComponent(agentCapabilityKey(preset))}`;

/** 菜单与选择器使用同一名称，避免多个 Core 的同名能力无法区分。 */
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
    if (keys.has(key) || !CorePageDescriptorSchema.shape.id.safeParse(preset.id).success
      || ![preset.title, preset.description, preset.prompt].every(value => CorePageTextSchema.safeParse(value).success)
      || !CorePageDescriptorSchema.shape.permissions.safeParse(preset.permissions).success
      || !preset.requiredPages.length || preset.requiredPages.some(id => !pages.has(corePageKey(preset.coreId, id))))
      throw new Error("Agent 工作预设须唯一登记已有Core页面与必要权限");
    keys.add(key);
  }
}

export function visibleAgentCapabilities(presets: readonly AgentCapabilityPreset[], pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>,
  canAccess: (coreId: string, permissions: CorePageDescriptor["permissions"]) => boolean) {
  return presets.filter(preset => canAccess(preset.coreId, preset.permissions) && preset.requiredPages.every(id => {
    const page = pages.get(corePageKey(preset.coreId, id));
    return page && canAccess(preset.coreId, page.definition.permissions);
  }));
}
