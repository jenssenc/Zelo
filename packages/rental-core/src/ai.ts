/** Rental标准工作模板，复用原Runtime工具和原输入/输出合同。只有可信宿主供齐
 * 准确场景、政策、资源及schema后才能装配；不导入Runtime、模型SDK或业务执行器。 */
import { CORE_AI_CONTRIBUTION_VERSION, defineCoreAgentDirectory, parseCoreAiContribution,
  type CoreAiCapability, type CoreAiConversationScene, type CoreAiContribution, type CoreAiPreset } from '@rental-os/core-contracts/ai';
import type { CoreManifest } from '@rental-os/core-contracts';
import { AI_TOOL_DRAFT_VERSION, AI_TEXT_MODEL_STEP_CODE } from '@rental-os/platform-contracts/ai-task';
import { AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER } from '@rental-os/platform-contracts/ai-task-plan';
import { RENTAL_CORE_ID, RENTAL_CORE_VERSION } from './core-identity';

export const RENTAL_AI_SCOPE_POLICIES = ['rental.current-workspace', 'rental.original-order'] as const;
export const RENTAL_STANDARD_AI_ENTRY = 'dist/ai.js' as const;
export const RENTAL_AGENT_DIRECTORY = defineCoreAgentDirectory({
  version: 1, coreId: RENTAL_CORE_ID, assistants: [
    { id: 'rental-service', name: { default: '租赁助手', translations: { 'en-US': 'Rental assistant' } },
      description: { default: '从预约准备到订单跟进，协助处理租赁业务。', translations: { 'en-US': 'Prepare reservations and follow up on orders.' } },
      skills: ['booking', 'quote', 'orders'] },
    { id: 'rental-operations', name: { default: '经营助手', translations: { 'en-US': 'Operations assistant' } },
      description: { default: '检查开业准备，找出尚未完成的经营配置。', translations: { 'en-US': 'Check launch readiness and identify missing setup.' } },
      skills: ['opening'] },
  ],
});
export const RENTAL_STANDARD_AI_PRESET_IDS = ['orders', 'opening', 'quote'] as const;
export type RentalStandardAiPresetId = typeof RENTAL_STANDARD_AI_PRESET_IDS[number];
export const RENTAL_STANDARD_AI_SCENES = Object.freeze({
  orders: Object.freeze({ code: 'order_explanation', version: '1' }),
  opening: Object.freeze({ code: 'opening_diagnosis', version: '1' }),
  quote: Object.freeze({ code: 'quote_clarification', version: '1' }),
});
export const RENTAL_STANDARD_AI_PRESET_TOOLS = Object.freeze({
  orders: Object.freeze(['rental.order.explain', AI_TEXT_MODEL_STEP_CODE] as const),
  opening: Object.freeze(['tenant.opening.diagnose', AI_TEXT_MODEL_STEP_CODE] as const),
  quote: Object.freeze(['rental.catalog.search', 'rental.availability.check', AI_TEXT_MODEL_STEP_CODE,
    'rental.quote.preview', 'rental.quote.receipt', 'rental.order.commit', 'rental.order.receipt'] as const),
});
export const RENTAL_STANDARD_AI_TOOLS = ['rental.order.explain', 'tenant.opening.diagnose', 'rental.catalog.search',
  'rental.availability.check', AI_TEXT_MODEL_STEP_CODE, 'rental.quote.preview', 'rental.quote.receipt',
  'rental.order.commit', 'rental.order.receipt'] as const;
export type RentalStandardAiTool = typeof RENTAL_STANDARD_AI_TOOLS[number];
export type RentalStandardAiToolContract = Pick<CoreAiCapability, 'inputSchema' | 'outputSchema'> & {
  tool: { code: RentalStandardAiTool; version: typeof AI_TOOL_DRAFT_VERSION };
};
export type RentalStandardAiPresetRuntime = {
  id: RentalStandardAiPresetId;
  conversationScene: CoreAiConversationScene;
  modelPolicies: string[];
  /** The original server plan provides these upper bounds. No default quota. */
  resourceLimits: CoreAiPreset['resourceLimits'];
};

const toolDeclarations = {
  'rental.order.explain': { id: 'rental.order.explain', permissions: ['rental:order:view'], resources: ['order'], purpose: 'order-explanation', projection: 'original-order-read' },
  'tenant.opening.diagnose': { id: 'rental.setup.diagnose', permissions: ['rental:order:view'], resources: ['workspace'], purpose: 'opening-diagnosis', projection: 'original-readiness-sections' },
  'rental.catalog.search': { id: 'rental.catalog.search', permissions: ['rental:order:create'], resources: ['item-group'], purpose: 'quote-preparation', projection: 'original-bounded-catalog' },
  'rental.availability.check': { id: 'rental.availability.check', permissions: ['rental:order:create'], resources: ['location', 'item-group'], purpose: 'quote-preparation', projection: 'original-availability' },
  [AI_TEXT_MODEL_STEP_CODE]: { id: 'rental.agent.text', permissions: ['rental:page.ai-operator:view'], resources: ['task'], purpose: 'original-scene-analysis', projection: 'original-model-material' },
  'rental.quote.preview': { id: 'rental.quote.prepare', permissions: ['rental:order:create'], resources: ['quote'], purpose: 'human-confirmed-quote', projection: 'original-core-quote' },
  'rental.quote.receipt': { id: 'rental.quote.receipt', permissions: ['rental:order:create'], resources: ['quote'], purpose: 'original-quote-reconciliation', projection: 'original-core-quote' },
  'rental.order.commit': { id: 'rental.order.commit', permissions: ['rental:order:create'], resources: ['order', 'quote'], purpose: 'approved-order-creation', projection: 'original-approved-order' },
  'rental.order.receipt': { id: 'rental.order.receipt', permissions: ['rental:order:create'], resources: ['order'], purpose: 'original-order-reconciliation', projection: 'original-approved-order' },
} as const;
const reference = (tool: RentalStandardAiTool) => ({ id: toolDeclarations[tool].id, version: RENTAL_CORE_VERSION });
const originalCheckpoints = [
  { id: 'quote-reviewed-parameters', tools: ['rental.quote.preview'] },
  { id: 'quote-current-core-basis', tools: ['rental.quote.preview'] },
  { id: 'order-current-quote', tools: ['rental.order.commit'] },
  { id: 'order-human-approval', tools: ['rental.order.commit'] },
] as const;
const templates = {
  orders: { title: '订单查询', titleEn: 'Order inquiry',
    description: '读取原订单、历史依据和办理状态，解释缺项并提供业务页面入口。',
    goal: '核对订单现状与原始依据，说明可办理事项、缺失资料和待人工处理的问题。',
    pages: ['orders'], permissions: ['rental:order:view'], resources: ['order'],
    tools: RENTAL_STANDARD_AI_PRESET_TOOLS.orders,
    scopePolicies: ['rental.current-workspace', 'rental.original-order'] },
  opening: { title: '开业检查', titleEn: 'Readiness check',
    description: '检查当前经营空间的原配置和开业条件，列出缺项及人工办理入口。',
    goal: '核对当前经营空间的开业条件与已有配置，区分必需项、可选项和不可核实项。',
    pages: ['tenant-readiness'], permissions: ['rental:order:view'], resources: ['workspace'],
    tools: RENTAL_STANDARD_AI_PRESET_TOOLS.opening,
    scopePolicies: ['rental.current-workspace'] },
  quote: { title: '租赁方案准备', titleEn: 'Rental planning',
    description: '澄清需求、核对目录与可用量，确认报价和选单，经人工审批后按原业务流程建单并核对结果。',
    goal: '核对租赁目标、客户、商品、租期与履约条件，确认Core报价和选单，展示准确审批材料，取得批准后创建订单并核对原收据。',
    pages: ['order-create'], permissions: ['rental:order:create'], resources: ['location', 'item-group', 'quote', 'order'],
    tools: RENTAL_STANDARD_AI_PRESET_TOOLS.quote,
    scopePolicies: ['rental.current-workspace'] },
} as const;

/** Source for tenant configuration and employee discovery. Supply the original
 * schemas and selected scene policies; missing inputs reject the whole selection.
 * Declared quote/order operations retain their original human checkpoints,
 * approval, idempotency and result readers. No funds/settings write is added. */
export function createRentalStandardAiContribution(input: {
  manifest: CoreManifest;
  tools: readonly RentalStandardAiToolContract[];
  presets: readonly RentalStandardAiPresetRuntime[];
}): CoreAiContribution {
  if (input.manifest.id !== RENTAL_CORE_ID || input.manifest.version !== RENTAL_CORE_VERSION
    || input.manifest.entries.ai !== RENTAL_STANDARD_AI_ENTRY
    || !Array.isArray(input.presets) || !input.presets.length || input.presets.length > RENTAL_STANDARD_AI_PRESET_IDS.length
    || !Array.isArray(input.tools) || input.tools.length > RENTAL_STANDARD_AI_TOOLS.length) throw new Error('Rental标准工作模板缺少同版Core与原Runtime声明');
  const contracts = new Map<RentalStandardAiTool, RentalStandardAiToolContract>();
  for (const contract of input.tools) {
    const code = contract.tool.code;
    if (!(RENTAL_STANDARD_AI_TOOLS as readonly string[]).includes(code) || contract.tool.version !== AI_TOOL_DRAFT_VERSION
      || contracts.has(code)) throw new Error('Rental标准模板只接受已登记的原工具及准确版本');
    contracts.set(code, contract);
  }
  const seen = new Set<string>(), used = new Set<RentalStandardAiTool>();
  const presets = input.presets.map((runtime: RentalStandardAiPresetRuntime) => {
    if (!(RENTAL_STANDARD_AI_PRESET_IDS as readonly string[]).includes(runtime.id) || seen.has(runtime.id))
      throw new Error('Rental标准工作模板重复或未登记');
    seen.add(runtime.id);
    const template = templates[runtime.id], scene = RENTAL_STANDARD_AI_SCENES[runtime.id];
    if (runtime.conversationScene.code !== scene.code || runtime.conversationScene.version !== scene.version)
      throw new Error('工作模板须对应原场景和版本，不能用另一对话的场景替代');
    for (const tool of template.tools) {
      if (!contracts.has(tool)) throw new Error('工作模板所需的原输入和输出合同未提供');
      used.add(tool);
    }
    return { id: runtime.id, version: RENTAL_CORE_VERSION,
      title: { default: template.title, translations: { 'en-US': template.titleEn } }, description: { default: template.description },
      goal: template.goal, conversationScene: runtime.conversationScene, requiredPages: template.pages,
      permissions: template.permissions, resourceTypes: template.resources,
      capabilities: template.tools.map(reference),
      modelPolicies: runtime.modelPolicies, resourceLimits: runtime.resourceLimits,
      requiredScopePolicies: template.scopePolicies, optionalScopePolicies: [],
      requireApprovalFor: runtime.id === 'quote' ? [reference('rental.order.commit')] : [],
      configurable: ['capabilities', 'modelPolicies', 'resourceLimits', 'requireApprovalFor'],
    };
  });
  const capabilities: CoreAiCapability[] = [...used].map(tool => {
    const definition = toolDeclarations[tool], contract = contracts.get(tool)!;
    const persisted = tool === 'rental.quote.preview' || tool === 'rental.order.commit';
    return { id: definition.id, version: RENTAL_CORE_VERSION,
      effectLevel: tool === 'rental.quote.preview' ? 'draft' : tool === 'rental.order.commit' ? 'commit' : 'read', tool: contract.tool,
      inputSchema: contract.inputSchema, outputSchema: contract.outputSchema, permissions: [...definition.permissions],
      scopeKinds: ['container'], resourceTypes: [...definition.resources], purposes: [definition.purpose],
      projectionPolicy: definition.projection,
      preconditions: originalCheckpoints.filter(checkpoint => (checkpoint.tools as readonly string[]).includes(tool)).map(checkpoint => checkpoint.id),
      approvalPolicy: tool === 'rental.order.commit' ? 'mandatory_proposal' : 'none',
      ...(persisted ? { idempotencyPolicy: tool === 'rental.quote.preview' ? 'original-scene-quote' : 'original-approved-order',
        reconcileRead: reference(tool === 'rental.quote.preview' ? 'rental.quote.receipt' : 'rental.order.receipt') } : {}),
    };
  });
  const checkpoints = originalCheckpoints.filter(checkpoint => checkpoint.tools.some(tool => used.has(tool)))
    .map(checkpoint => ({ id: checkpoint.id, capabilities: checkpoint.tools.filter(tool => used.has(tool)).map(reference) }));
  return parseCoreAiContribution(input.manifest, { contractVersion: CORE_AI_CONTRIBUTION_VERSION, agentDirectory: RENTAL_AGENT_DIRECTORY,
    coreId: RENTAL_CORE_ID, implementationVersion: RENTAL_CORE_VERSION, capabilities, checkpoints, presets,
    artifactRenderers: [AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER], proposalTargets: [] });
}
