/** 从原发布配置和原工具schema生成Rental标准能力的可信宿主选择。
 * 不读数据库、不授予企业/员工权限，不填默认资源额度，不创建模型或执行账。 */
import { z } from 'zod';
import { AI_TOOL_DRAFT_VERSION, AI_ORDER_FACTS_DRAFT_SCHEMAS, AI_SCENE_QUOTE_HTTP_SCHEMAS, AI_SCOPE_DRAFT_SCHEMAS,
  type AiOrderReadFactsDraft, type AiCoreQuotePreviewResultDraft, type AiOriginalQuoteReceiptResponseDraft,
  type AiSceneModelQuoteReceiptResponseDraft, type AiSceneModelAnswerQueryDraft,
  type AiSelectedQuoteTaskRequestDraft, type AiSelectedQuoteTaskResultDraft, AI_SCENE_REQUEST_DRAFT_SCHEMAS,
  validateAiSceneQuoteHttpResponse } from '@rental-os/shared';
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiGatewayResultDraft } from '@rental-os/platform-contracts/ai-gateway';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { RENTAL_STANDARD_AI_PRESET_IDS, RENTAL_STANDARD_AI_PRESET_TOOLS, RENTAL_STANDARD_AI_SCENES,
  type RentalStandardAiPresetRuntime, type RentalStandardAiTool, type RentalStandardAiToolContract } from '@rental-os/rental-core/ai';
import { AiTaskRepositoryError } from './ai-task.repository';
import { ModelGatewayError } from './model-gateway.ports';
import { aiCatalogReadInputSchema, aiCatalogReadProjectionSchema } from './catalog-read-facts.service';
import { aiAvailabilityReadInputSchema, aiAvailabilityReadProjectionSchema } from './availability-read-facts.service';
import { aiOpeningReadInputSchema, aiOpeningReadProjectionSchema } from './tools/diagnostic-read-facts.service';
import { aiPersistedOrderExplainInputSchema } from './runner/prisma-task-plan-input.source';
import { aiTaskRunnerLimitsSchema } from './runner/task-run-plan.repository';
import { isGatewayResult } from './gateway-contract-validation';
import { parseTaskModelInput, taskModelPolicy, TASK_TEXT_MODEL_TOOL } from './model-input/task-model-input';
import { readConversationConfiguration, readOrderExecutionConfiguration, readQuoteOrderConfiguration } from './scene-model-configuration';
import { immutable, type RuntimePublication } from './runtime-publication.schema';
import { rentalCoreConversationModelBoundsSchema, snapshotRentalCoreConversationModels } from './rental-core-conversation-policies';
import { aiQuotePreviewInputSchema } from './quote-preview.service';
import { originalRequestReferenceSchema } from './task-request/original-request.validation';
import { approvedOrderExecutorInputSchema, approvedOrderWaitingOutputSchema } from './approval-execution/approved-order-waiting.executor';
import { validateQuoteSelectionHttpRequest, validateQuoteSelectionResponse } from './task-request/quote-selection.validation';

const selectionSchema = rentalCoreConversationModelBoundsSchema.extend({ id: z.enum(RENTAL_STANDARD_AI_PRESET_IDS),
  resourceLimits: aiTaskRunnerLimitsSchema }).strict().refine(value => value.resourceLimits.maxStepMs <= value.resourceLimits.maxTotalMs
    && value.roles.every(role => role === 'DEFAULT' || role === 'REASONING'));
/** Source-selected ceilings on the original plan, never a tenant quota seed.
 * modelChoice optionally restricts explicit overrides. Enterprise configuration
 * may only tighten the source bounds. */
export type RentalStandardConversationPresetSelection = z.input<typeof selectionSchema>;
const selectionsSchema = z.array(selectionSchema).min(1).max(RENTAL_STANDARD_AI_PRESET_IDS.length)
  .refine(values => new Set(values.map(value => value.id)).size === values.length);
const configurations = { orders: 'orderModel', opening: 'openingModel', quote: 'quoteModel' } as const;
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const orderOutputSchema = z.custom<AiOrderReadFactsDraft>(value => validateAiLeafSchemaValue(
  AI_ORDER_FACTS_DRAFT_SCHEMAS.AiOrderReadFactsDraft, value, AI_EXECUTION_CONTEXT_SCHEMAS)).transform(value => structuredClone(value));
const modelOutputSchema = z.custom<AiGatewayResultDraft>(isGatewayResult)
  .transform(value => structuredClone(value));
const quoteOutputSchema = z.custom<AiCoreQuotePreviewResultDraft>(value => validateAiLeafSchemaValue(
  AI_SCENE_QUOTE_HTTP_SCHEMAS.AiCoreQuotePreviewResultDraft, value, AI_SCOPE_DRAFT_SCHEMAS)).transform(value => structuredClone(value));
const quoteReceiptInputSchema = z.union([originalRequestReferenceSchema,
  z.custom<AiSceneModelAnswerQueryDraft>(value => validateAiLeafSchemaValue(AI_SCENE_REQUEST_DRAFT_SCHEMAS.AiSceneModelAnswerQueryDraft,
    value, AI_SCENE_REQUEST_DRAFT_SCHEMAS)).transform(value => structuredClone(value))]);
const quoteReceiptOutputSchema = z.union([
  z.custom<AiOriginalQuoteReceiptResponseDraft>(value => validateAiSceneQuoteHttpResponse('AiOriginalQuoteReceiptResponseDraft', value)),
  z.custom<AiSceneModelQuoteReceiptResponseDraft>(value => validateAiSceneQuoteHttpResponse('AiSceneModelQuoteReceiptResponseDraft', value)),
]).transform(value => structuredClone(value));
const orderReceiptInputSchema = Object.freeze({ parse(value: unknown) {
  return validateQuoteSelectionHttpRequest('AiSelectedQuoteTaskRequestDraft', value) as AiSelectedQuoteTaskRequestDraft;
} });
const orderReceiptOutputSchema = Object.freeze({ parse(value: unknown): AiSelectedQuoteTaskResultDraft {
  return validateQuoteSelectionResponse('AiSelectedQuoteTaskResultDraft', value);
} });

/** All definitions come from the original producers. Passing an enabled
 * section does not bypass scene/action policy, current profile, budget or Core.
 * The exact immutable publication is also consumed by the host's DI factories. */
export function selectRentalStandardConversations(input: {
  presets: readonly RentalStandardConversationPresetSelection[];
  publication: RuntimePublication;
}) {
  let selected: z.output<typeof selectionsSchema>, publication: RuntimePublication;
  try {
    selected = selectionsSchema.parse(structuredClone(input.presets));
    publication = immutable(structuredClone(input.publication));
    if (publication.state !== 'configured' || !publication.revision
      || !readConversationConfiguration(publication.configurations.conversations).enabled) throw unavailable();
    if (selected.some(value => value.id === 'quote')) {
      const quote = readQuoteOrderConfiguration(publication.configurations.quoteOrderExecution);
      if (!quote.enabled) throw unavailable();
      const ceiling = selected.find(value => value.id === 'quote')!.resourceLimits;
      if (Object.entries(quote.limits).some(([name, limit]) => limit > ceiling[name as keyof typeof ceiling])) throw unavailable();
    }
  } catch { throw unavailable(); }
  const models = snapshotRentalCoreConversationModels(selected.map(value => {
    const scene = RENTAL_STANDARD_AI_SCENES[value.id], configuration = readOrderExecutionConfiguration(
      publication.configurations[configurations[value.id]]);
    if (!configuration.enabled) throw unavailable();
    const policy = taskModelPolicy({ sceneCode: scene.code, maxOutputTokens: configuration.maxOutputTokens,
      ...(value.id === 'orders' ? { orderExplainTool: true, nativeToolResults: true } : {}) });
    // Definition changes must invalidate the old template digest. The name
    // carries the full original-policy hash; current profiles remain uncached.
    // Omit the optional field for existing templates so their identities remain stable.
    const bounds = { platformProfileId: configuration.platformProfileId, serviceModes: value.serviceModes,
      roles: value.roles, ...(value.modelChoice ? { modelChoice: value.modelChoice } : {}) };
    const id = `rental.text.p${requestFingerprint({ scene, policy, ...bounds })}`;
    return { id, conversationScene: scene, policy, ...bounds };
  }));
  const presets: readonly RentalStandardAiPresetRuntime[] = immutable(selected.map((value, index) => ({ id: value.id,
    conversationScene: RENTAL_STANDARD_AI_SCENES[value.id], modelPolicies: [models[index].id], resourceLimits: value.resourceLimits })));
  const inputSchema = Object.freeze({ parse(value: unknown) {
    // This union is schema validation only. The original stored Step and its
    // bound conversation choose the actual scene policy before any dispatch.
    for (const model of models) {
      try { return parseTaskModelInput(value, model.policy); } catch { /* Try only another selected original schema. */ }
    }
    throw new ModelGatewayError('INVALID_REQUEST');
  } });
  const definitions: Record<RentalStandardAiTool, Pick<RentalStandardAiToolContract, 'inputSchema' | 'outputSchema'>> = {
    'rental.order.explain': { inputSchema: aiPersistedOrderExplainInputSchema, outputSchema: orderOutputSchema },
    'tenant.opening.diagnose': { inputSchema: aiOpeningReadInputSchema, outputSchema: aiOpeningReadProjectionSchema },
    'rental.catalog.search': { inputSchema: aiCatalogReadInputSchema, outputSchema: aiCatalogReadProjectionSchema },
    'rental.availability.check': { inputSchema: aiAvailabilityReadInputSchema, outputSchema: aiAvailabilityReadProjectionSchema },
    // Original human quote and order readers are fixed server ports, not
    // arbitrary model dispatchers or fabricated execution Steps.
    'rental.quote.preview': { inputSchema: aiQuotePreviewInputSchema, outputSchema: quoteOutputSchema },
    'rental.quote.receipt': { inputSchema: quoteReceiptInputSchema, outputSchema: quoteReceiptOutputSchema },
    'rental.order.commit': { inputSchema: approvedOrderExecutorInputSchema, outputSchema: approvedOrderWaitingOutputSchema },
    'rental.order.receipt': { inputSchema: orderReceiptInputSchema, outputSchema: orderReceiptOutputSchema },
    [TASK_TEXT_MODEL_TOOL]: { inputSchema, outputSchema: modelOutputSchema },
  };
  const used = new Set<RentalStandardAiTool>(selected.flatMap(value => [...RENTAL_STANDARD_AI_PRESET_TOOLS[value.id]]));
  const tools: readonly RentalStandardAiToolContract[] = Object.freeze([...used].map(code => Object.freeze({
    tool: Object.freeze({ code, version: AI_TOOL_DRAFT_VERSION }), ...definitions[code] })));
  return Object.freeze({ publication, presets, models, tools });
}
