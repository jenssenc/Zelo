/** 连接既有目录和三组工具贡献；只供原发布/Runner选择，不向HTTP暴露任意invoke。 */
import { createMultimodalAgentCatalog } from "../catalog/contribution";
import { definitionTools, type CatalogTool } from "../catalog/tools";
import { createCommonToolContribution } from "../common/contribution";
import type { CommonToolIntegration } from "../common/ports";
import { createFinanceSupervisionContribution } from "../finance-supervision/contribution";
import type { FinanceSupervisionIntegration } from "../finance-supervision/ports";
import { createTransportContribution } from "../transport/contribution";
import type { TransportToolIntegration } from "../transport/ports";
import { OperatorRole, type ScopeProof, Publication, OperatorAssistantError } from "./contracts";
import type { OperatorIntegration } from "./ports";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";

export const OPERATOR_SCENES = {
  carrier: { sceneCode: "multimodal.carrier", ownerCode: "multimodal.agent.carrier", templateCode: "multimodal.template.carrier", title: "承运商业务助手" },
  regulator: { sceneCode: "multimodal.regulator", ownerCode: "multimodal.agent.regulator", templateCode: "multimodal.template.regulator", title: "政府监管助手" },
  operator: { sceneCode: "multimodal.operator", ownerCode: "multimodal.agent.operator", templateCode: "multimodal.template.operator", title: "平台运营助手" }
} as const;
type Catalog = ReturnType<typeof createMultimodalAgentCatalog>;
type Common = ReturnType<typeof createCommonToolContribution>;
type Finance = ReturnType<typeof createFinanceSupervisionContribution>;
type Transport = ReturnType<typeof createTransportContribution>;
interface OperatorToolContributions {
  readonly catalog: Catalog;
  readonly common: Common | undefined;
  readonly finance: Finance | undefined;
  readonly transport: Transport | undefined;
  forRole(raw: OperatorRole): {
    spec: typeof OPERATOR_SCENES[OperatorRole];
    template: Catalog["material"]["templates"][number];
    definitions: Array<CatalogTool & { connected: boolean }>;
    tools: Array<(Common | Finance | Transport)["tools"][number]>;
    confirmations: Array<(Finance | Transport)["confirmations"][number]>;
  };
}
export function createOperatorToolContributions(input: {
  common?: CommonToolIntegration; transport?: TransportToolIntegration; finance?: FinanceSupervisionIntegration;
} = {}): OperatorToolContributions {
  const catalog = createMultimodalAgentCatalog();
  const common = input.common ? createCommonToolContribution(input.common) : undefined;
  const finance = input.finance ? createFinanceSupervisionContribution(input.finance) : undefined;
  const transport = input.transport ? createTransportContribution(input.transport) : undefined;
  const tools = [...(common?.tools ?? []), ...(finance?.tools ?? []), ...(transport?.tools ?? [])];
  const confirmations = [...(finance?.confirmations ?? []), ...(transport?.confirmations ?? [])];
  const codes = new Set<string>([...tools.map(tool => tool.code), ...confirmations.map(tool => tool.definition.code)]);
  if (codes.size !== tools.length + confirmations.length) throw new OperatorAssistantError("invalid", "工具贡献存在重复归属");
  const connected = new Set<string>([
    ...(common?.tools.map(tool => tool.code) ?? []),
    ...(finance?.catalogue().filter(tool => tool.executor !== "dependency_missing").map(tool => tool.code) ?? []),
    ...(transport?.catalogue().tools.filter(tool => tool.executor !== "dependency_missing").map(tool => tool.code) ?? [])
  ]);
  return Object.freeze({ catalog, common, finance, transport,
    forRole(raw: OperatorRole) {
      const role = OperatorRole.parse(raw), spec = OPERATOR_SCENES[role], allowed = definitionTools(spec.ownerCode);
      return { spec, template: catalog.material.templates.find(value => value.code === spec.templateCode)!,
        definitions: allowed.map(tool => ({ ...tool, connected: connected.has(tool.code) })),
        // 原authority.withCall、原C05 executor与原服务保持原封不动；此筛选不授执行权。
        tools: tools.filter(tool => allowed.some(value => value.code === tool.code)),
        confirmations: confirmations.filter(tool => connected.has(tool.definition.code) && allowed.some(value => value.code === tool.definition.code)) };
    }
  });
}
export async function readOperatorPublication(integration: OperatorIntegration, context: AiExecutionContext, scope: ScopeProof,
  purpose: "prepare" | "create" | "continue" | "inspect") {
  const selected = integration.contributions.forRole(scope.selection.role);
  const fallback = { state: "not_connected" as const, revision: null, reason: "原场景、定义与工具发布权威尚未接入", tools: [] };
  const read = Publication.parse(integration.publication ? await integration.publication.read(context, scope, purpose) : fallback);
  const permitted = new Set(selected.definitions.map(tool => tool.code));
  if (new Set(read.tools.map(tool => tool.code)).size !== read.tools.length || read.tools.some(tool => !permitted.has(tool.code)))
    throw new OperatorAssistantError("denied", "原工具发布投影超出该负责人白名单");
  const tools = selected.definitions.map(definition => {
    const actual = read.tools.find(value => value.code === definition.code);
    if (actual && actual.risk !== definition.risk) throw new OperatorAssistantError("denied", "原工具风险与唯一目录不一致");
    if (!definition.connected) return { code: definition.code, version: definition.version, risk: definition.risk,
      state: "not_connected" as const, publicationRevision: null, reason: "原工具参加者未装配" };
    if (!actual) return { code: definition.code, version: definition.version, risk: definition.risk,
      state: "unpublished" as const, publicationRevision: null, reason: "未取得当前正式工具发布" };
    if (actual.state === "published" && actual.publicationRevision === null) throw new OperatorAssistantError("denied", "工具缺原发布版本");
    return actual;
  });
  if (read.state === "available" && read.revision === null) throw new OperatorAssistantError("denied", "场景缺原发布版本");
  return Publication.parse({ ...read, tools });
}
