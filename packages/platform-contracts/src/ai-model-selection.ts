/** Human model choice projected from a current authorized catalogue. No key,
 * endpoint, prompt or grant. The original request freezes this choice and the
 * Gateway rechecks current policy/configuration and any explicit profile
 * before a new dispatch. */
import { leafClosed, leafEnum, leafId, leafInt, leafList, leafTime, type AiLeafSchemaDraft } from './ai-leaf-schema';
import { validateAiLeafSchemaValue } from './ai-leaf-schema-validation';

export const AI_GATEWAY_MODEL_SELECTION_VERSION = 'gateway-model-selection-1' as const;
interface SelectionBasis {
  selectionVersion: typeof AI_GATEWAY_MODEL_SELECTION_VERSION;
  serviceMode: 'platform_managed' | 'tenant_managed';
  selectionRevision: number;
  /** Current Core template/model-policy intersection; not a bearer token. */
  policyHash: string;
}
/** Organization policy does not reveal or pin a private platform profile.
 * Explicit human choice is limited to the tenant's authorized BYOK models. */
export type AiGatewayModelSelectionDraft = SelectionBasis & ({ kind: 'organization' }
  | { kind: 'model'; serviceMode: 'tenant_managed'; profileId: string; configRevision: number });
const basis = {
  selectionVersion: leafEnum(AI_GATEWAY_MODEL_SELECTION_VERSION),
  serviceMode: leafEnum('platform_managed', 'tenant_managed'), selectionRevision: leafInt(0, 4294967295),
  policyHash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
} satisfies Record<string, AiLeafSchemaDraft>;
export const AI_GATEWAY_MODEL_SELECTION_SCHEMA: AiLeafSchemaDraft = { oneOf: [
  leafClosed({ ...basis, kind: leafEnum('organization') }),
  leafClosed({ ...basis, kind: leafEnum('model'), serviceMode: leafEnum('tenant_managed'),
    profileId: { ...leafId(), maxLength: 36 }, configRevision: leafInt(1, 4294967295) }),
] };
export function isAiGatewayModelSelection(value: unknown): value is AiGatewayModelSelectionDraft {
  if (!validateAiLeafSchemaValue(AI_GATEWAY_MODEL_SELECTION_SCHEMA, value, {})) return false;
  const selection = value as AiGatewayModelSelectionDraft;
  return selection.kind !== 'model' || selection.configRevision === selection.selectionRevision;
}
/** Browser-safe equality/selection identity; never a credential or authority. */
export function aiGatewayModelSelectionKey(selection: AiGatewayModelSelectionDraft): string {
  return JSON.stringify([selection.selectionVersion, selection.kind, selection.serviceMode, selection.selectionRevision, selection.policyHash,
    selection.kind === 'model' ? selection.profileId : null, selection.kind === 'model' ? selection.configRevision : null]);
}

export const AI_GATEWAY_MODEL_CATALOGUE_VERSION = 'gateway-model-catalogue-1' as const;
/** Why the picker is restricted. A single ready model alone never proves a lock.
 * Absence on an older receipt means no policy explanation was supplied. */
export const AI_GATEWAY_MODEL_CHOICE_POLICIES = ['platform_routed', 'organization_only', 'member_choice'] as const;
export type AiGatewayModelChoicePolicy = typeof AI_GATEWAY_MODEL_CHOICE_POLICIES[number];
export const AI_GATEWAY_MODEL_UNAVAILABLE_REASONS = ['runtime_unavailable', 'configuration_missing', 'service_disabled',
  'no_allowed_model', 'capability_unverified', 'credential_missing', 'configuration_changed'] as const;
export type AiGatewayModelCandidateDraft = { selection: Extract<AiGatewayModelSelectionDraft, { kind: 'organization' }>; display: 'organization' }
  | { selection: Extract<AiGatewayModelSelectionDraft, { kind: 'model' }>; display: 'tenant_model'; model: string };
/** A metadata preflight, never a dispatch, budget reservation or provider probe. */
export type AiGatewayModelCatalogueDraft = { catalogueVersion: typeof AI_GATEWAY_MODEL_CATALOGUE_VERSION;
  observedAt: string; executionGranted: false } & (
  | { status: 'available'; candidates: AiGatewayModelCandidateDraft[]; defaultSelection: AiGatewayModelSelectionDraft;
      choicePolicy?: AiGatewayModelChoicePolicy }
  | { status: 'unavailable'; reason: typeof AI_GATEWAY_MODEL_UNAVAILABLE_REASONS[number]; candidates: []; defaultSelection: null });
const catalogue = { catalogueVersion: leafEnum(AI_GATEWAY_MODEL_CATALOGUE_VERSION), observedAt: leafTime,
  executionGranted: { type: 'boolean', const: false } } satisfies Record<string, AiLeafSchemaDraft>;
const candidate: AiLeafSchemaDraft = { oneOf: [
  leafClosed({ selection: AI_GATEWAY_MODEL_SELECTION_SCHEMA.oneOf![0], display: leafEnum('organization') }),
  leafClosed({ selection: AI_GATEWAY_MODEL_SELECTION_SCHEMA.oneOf![1], display: leafEnum('tenant_model'),
    model: { type: 'string', minLength: 1, maxLength: 256 } }),
] };
export const AI_GATEWAY_MODEL_CATALOGUE_SCHEMA: AiLeafSchemaDraft = { oneOf: [
  leafClosed({ ...catalogue, status: leafEnum('available'), candidates: leafList(candidate, 101, 1),
    defaultSelection: AI_GATEWAY_MODEL_SELECTION_SCHEMA, choicePolicy: leafEnum(...AI_GATEWAY_MODEL_CHOICE_POLICIES) },
    [...Object.keys(catalogue), 'status', 'candidates', 'defaultSelection']),
  leafClosed({ ...catalogue, status: leafEnum('unavailable'), reason: leafEnum(...AI_GATEWAY_MODEL_UNAVAILABLE_REASONS),
    candidates: { type: 'array', maxItems: 0, items: candidate }, defaultSelection: { type: 'null' } }),
] };
export function isAiGatewayModelCatalogue(value: unknown): value is AiGatewayModelCatalogueDraft {
  if (!validateAiLeafSchemaValue(AI_GATEWAY_MODEL_CATALOGUE_SCHEMA, value, {})) return false;
  const catalogue = value as AiGatewayModelCatalogueDraft;
  if (catalogue.status === 'unavailable') return true;
  if (catalogue.choicePolicy !== undefined) {
    const platform = catalogue.defaultSelection.serviceMode === 'platform_managed';
    if ((catalogue.choicePolicy === 'platform_routed') !== platform) return false;
    if (catalogue.choicePolicy !== 'member_choice' && (catalogue.candidates.length !== 1
      || catalogue.defaultSelection.kind !== 'organization' || catalogue.candidates[0].display !== 'organization')) return false;
  }
  const values = catalogue.candidates.map(candidate => aiGatewayModelSelectionKey(candidate.selection));
  return new Set(values).size === values.length && values.includes(aiGatewayModelSelectionKey(catalogue.defaultSelection))
    && isAiGatewayModelSelection(catalogue.defaultSelection)
    && catalogue.candidates.every(candidate => isAiGatewayModelSelection(candidate.selection)
      && candidate.selection.policyHash === catalogue.defaultSelection.policyHash
      && candidate.selection.serviceMode === catalogue.defaultSelection.serviceMode
      && candidate.selection.selectionRevision === catalogue.defaultSelection.selectionRevision);
}
