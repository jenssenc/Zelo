/** 原订单、开业和方案模型工厂共用的发布配置校验。
 * 只读已选配置，不选Provider、不授权任务，也不设置缺省费用或资源额度。 */
import { z } from 'zod';
import { AiTaskRepositoryError } from './ai-task.repository';
import { gatewayPricingSelectionSchema } from './budget/gateway-pricing-evidence';
import { taskInputCountingConfigurationSchema } from './task-model-gateway.composition';
import { aiTaskRunnerLimitsSchema } from './runner/task-run-plan.repository';

export const orderExecutionConfiguration = z.discriminatedUnion('enabled', [
  z.object({ enabled: z.literal(false) }).strict(),
  z.object({ enabled: z.literal(true), platformProfileId: z.string().min(1).max(36).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u),
    maxOutputTokens: z.number().int().min(1).max(32768), pricing: gatewayPricingSelectionSchema,
    inputCounting: taskInputCountingConfigurationSchema.optional(),
    host: z.object({ holderId: z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u),
      leaseMs: z.number().int().min(1).max(120000) }).strict(), includeKnowledge: z.boolean() }).strict()
]);

/** Omission retains the original closed host; invalid or non-data DI values
 * never become a usable selection. Counting still requires recorded pricing. */
export function readOrderExecutionConfiguration(value: unknown) {
  try {
    const parsed = orderExecutionConfiguration.safeParse(structuredClone(value ?? { enabled: false }));
    if (parsed.success && !(parsed.data.enabled && parsed.data.inputCounting && parsed.data.pricing.kind !== 'recorded')) return parsed.data;
  } catch { /* Non-data DI values cannot become configuration. */ }
  throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
}

export type AiSceneModelExecutionConfiguration = ReturnType<typeof readOrderExecutionConfiguration>;

/** Same original quote-selection/order host declaration used by its DI
 * producer and standard template. Metadata never opens that host implicitly. */
export const quoteOrderConfiguration = z.discriminatedUnion('enabled', [z.object({ enabled: z.literal(false) }).strict(),
  z.object({ enabled: z.literal(true), host: orderExecutionConfiguration.options[1].shape.host,
    limits: aiTaskRunnerLimitsSchema }).strict()]);
export function readQuoteOrderConfiguration(value: unknown) {
  try { return quoteOrderConfiguration.parse(structuredClone(value ?? { enabled: false })); }
  catch { throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE'); }
}

/** Draft files opt in separately; enabling a conversation does not expose storage. */
export function readConversationConfiguration(value: unknown) {
  try {
    const parsed = z.object({ enabled: z.boolean(), draftFiles: z.literal(true).optional() }).strict()
      .refine(config => config.enabled || !config.draftFiles).safeParse(structuredClone(value ?? { enabled: false }));
    if (parsed.success) return parsed.data;
  } catch { /* No executable or non-data configuration. */ }
  throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
}
