/** Safe projection of an original Gateway result. Human choice, actual result
 * configuration and billing origin remain distinct; this is never a grant. */
import { leafClosed, leafEnum, leafId, leafInt, type AiLeafSchemaDraft } from './ai-leaf-schema';
import { validateAiLeafSchemaValue } from './ai-leaf-schema-validation';

export const AI_GATEWAY_MODEL_OBSERVATION_VERSION = 'gateway-model-observation-1' as const;
type Basis = { observationVersion: typeof AI_GATEWAY_MODEL_OBSERVATION_VERSION;
  source: 'original_gateway_result'; consumption: 'not_inferred_from_configuration' };
type Original = { state: 'observed'; invocationId: string; callId: string; runId: string; stepId: string;
  configRevision: number; selectedBy: 'organization' | 'model' | 'not_recorded';
  resultStatus: 'completed' | 'failed' | 'unknown'; evidence: 'live' | 'mock' };
export type AiGatewayModelObservationDraft = Basis & (
  | { state: 'not_recorded' }
  | Original & ({ serviceMode: 'platform_managed'; billingSource: 'platform_ai' }
    | { serviceMode: 'tenant_managed'; billingSource: 'provider_direct'; model: string }));
const basis = { observationVersion: leafEnum(AI_GATEWAY_MODEL_OBSERVATION_VERSION), source: leafEnum('original_gateway_result'),
  consumption: leafEnum('not_inferred_from_configuration') };
const original = { ...basis, state: leafEnum('observed'), invocationId: { ...leafId(), maxLength: 36 },
  callId: { ...leafId(), maxLength: 128 }, runId: leafId(), stepId: leafId(), configRevision: leafInt(1, 4294967295),
  selectedBy: leafEnum('organization', 'model', 'not_recorded'), resultStatus: leafEnum('completed', 'failed', 'unknown'),
  evidence: leafEnum('live', 'mock') };
export const AI_GATEWAY_MODEL_OBSERVATION_SCHEMA: AiLeafSchemaDraft = { oneOf: [
  leafClosed({ ...basis, state: leafEnum('not_recorded') }),
  leafClosed({ ...original, serviceMode: leafEnum('platform_managed'), billingSource: leafEnum('platform_ai') }),
  leafClosed({ ...original, serviceMode: leafEnum('tenant_managed'), billingSource: leafEnum('provider_direct'),
    model: { type: 'string', minLength: 1, maxLength: 256 } }),
] };
export function isAiGatewayModelObservation(value: unknown): value is AiGatewayModelObservationDraft {
  return validateAiLeafSchemaValue(AI_GATEWAY_MODEL_OBSERVATION_SCHEMA, value, {});
}
