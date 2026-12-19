/** Human model metadata in the original current Core/identity transaction.
 * Reuses configuration, router and persisted capability receipts. No Provider
 * call, secret decryption, grant, budget reservation or new execution ledger. */
import type { Prisma } from '@prisma/client';
import type { CoreAiConversationSelection } from '@rental-os/core-contracts/ai';
import { AI_GATEWAY_MODEL_CATALOGUE_VERSION, AI_GATEWAY_MODEL_SELECTION_VERSION, isAiGatewayModelCatalogue,
  isAiGatewayModelSelection, type AiGatewayModelCatalogueDraft, type AiGatewayModelCandidateDraft,
  type AiGatewayModelSelectionDraft } from '@rental-os/platform-contracts/ai-gateway';
import { ModelGatewayError, ProviderCapabilityReader, ProviderRouterService,
  type AiProviderProfileRecord, type ProviderRouteRequest } from '@rental-os/platform-server/ai-gateway';
import { SECRET_BOX_ENVELOPE_PATTERN } from '@rental-os/platform-server/secret-box';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { PrismaTextCapabilityEvidenceReader, type TextProbeEvidenceDatabase } from '../configuration/text-capability-evidence.reader';
import { listCapabilityEvidence } from '../configuration/provider-capability-evidence';
import { platformModelCredentialReference } from '../configuration/platform-model-connection';
import { PrismaProviderProfileRepository } from './provider-profile.repository';
import { PrismaTenantModelConfigRepository } from './tenant-model-config.repository';
import { tenantModelCredentialReference } from './tenant-model-config.service';
import { tenantModelMode, tenantModelServiceEnabled } from './model-config-compatibility';
import { isNativeModelProtocol } from './native-model-protocols';
import { aiPersistenceScopeColumns } from './persistence-scope';
import { AiTaskRepositoryError } from './ai-task.repository';
import { coreConversationModelPolicyHash, type AiCoreConversationModelPolicy,
  type AiCoreConversationPresetOwner } from './core-conversation-bindings';

type Bounds = (id: string) => AiCoreConversationModelPolicy | undefined;
type Reason = Extract<AiGatewayModelCatalogueDraft, { status: 'unavailable' }>['reason'];
/** Internal locator on the existing conversation-operation ledger. A durable
 * refusal fences this exact admission key; it is not an execution record. */
export const modelAdmissionRejectionKey = (conversationId: string, admissionKey: string) =>
  `admission-reject:${requestFingerprint({ conversationId, admissionKey })}`;
export class AiModelAdmissionRejectedError extends AiTaskRepositoryError {
  constructor() { super('AI_REVISION_CONFLICT'); }
}
export function unavailableConversationModels(reason: Reason, clock: () => Date): AiGatewayModelCatalogueDraft {
  return { catalogueVersion: AI_GATEWAY_MODEL_CATALOGUE_VERSION, observedAt: clock().toISOString(),
    executionGranted: false, status: 'unavailable', reason, candidates: [], defaultSelection: null };
}

/** Caller must have current Auth, original scene entitlement and exact template
 * restrictions. Native owns coherent reads and final identity revalidation. */
export async function readCoreConversationModelsIn(db: TextProbeEvidenceDatabase, native: Prisma.TransactionClient,
  owner: AiCoreConversationPresetOwner, selection: CoreAiConversationSelection, bounds: Bounds,
  clock: () => Date = () => new Date()): Promise<AiGatewayModelCatalogueDraft> {
  if (!native || '$transaction' in native || selection.binding.tenantId !== owner.tenantId
    || selection.binding.subjectId !== owner.ownerId || selection.binding.audience !== 'operator')
    throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  const policies = selection.limits.modelPolicies.map(id => bounds(id));
  if (!policies.length || policies.some(policy => !policy)) return unavailableConversationModels('no_allowed_model', clock);
  try {
    // The original repository rejects unconverted legacy configuration instead
    // of treating it as absence. Read only; no config/service import or save.
    const record = await new PrismaTenantModelConfigRepository(native).read(owner.tenantId);
    if (!record) return unavailableConversationModels('configuration_missing', clock);
    if (!tenantModelServiceEnabled(record)) return unavailableConversationModels('service_disabled', clock);
    const mode = tenantModelMode(record), allowed = policies.filter((policy): policy is AiCoreConversationModelPolicy =>
      Boolean(policy?.serviceModes.includes(mode)));
    if (!allowed.length) return unavailableConversationModels('no_allowed_model', clock);
    const choicePolicy = mode === 'platform_managed' ? 'platform_routed'
      : allowed.some(policy => policy.modelChoice === 'organization_only') ? 'organization_only' : 'member_choice';
    const columns = aiPersistenceScopeColumns(mode === 'platform_managed' ? { kind: 'platform' }
      : { kind: 'tenant', tenantId: owner.tenantId });
    const scope = await native.aiScope.findFirst({ where: columns });
    if (!scope || Object.entries(columns).some(([key, value]) => scope[key as keyof typeof columns] !== value))
      return unavailableConversationModels('configuration_missing', clock);
    const proof = new PrismaTextCapabilityEvidenceReader(db, clock);
    const capabilities = new ProviderCapabilityReader({ list: profile => listCapabilityEvidence(native, profile) },
      { liveEvidenceVerifier: { verify: input => proof.verifyIn(native, input) } }, clock);
    const router = new ProviderRouterService({ profiles: new PrismaProviderProfileRepository(native), capabilities });
    const policyHash = coreConversationModelPolicyHash(selection, owner), basis = { selectionVersion: AI_GATEWAY_MODEL_SELECTION_VERSION,
      serviceMode: mode, selectionRevision: record.revision, policyHash };
    const models = new Map<string, AiGatewayModelCandidateDraft>();
    let organization = false, reason: Reason = 'capability_unverified';
    const ready = async (profile: AiProviderProfileRecord, policy: AiCoreConversationModelPolicy) => {
      if (!policy.roles.includes(profile.role) || !isNativeModelProtocol(profile.protocol)) return false;
      if (mode === 'tenant_managed') {
        const settings = record.settings;
        if (!settings?.enabled || !record.credentialsEncrypted || !SECRET_BOX_ENVELOPE_PATTERN.test(record.credentialsEncrypted)) {
          reason = 'credential_missing'; return false;
        }
        if (profile.configRevision !== record.revision || profile.credentialRef !== tenantModelCredentialReference(owner.tenantId, record.revision)
          || profile.protocol !== settings.protocol || !(settings.models ?? [settings.model]).includes(profile.model)
          || policy.maxOutputTokens > settings.maxOutputTokens) { reason = 'configuration_changed'; return false; }
        return true;
      }
      if (profile.id !== policy.platformProfileId) { reason = 'no_allowed_model'; return false; }
      const connection = await native.aiPlatformModelConnection.findUnique({ where: { profileId: profile.id },
        select: { profileId: true, configRevision: true, maxOutputTokens: true, credentialsEncrypted: true } });
      if (!connection?.credentialsEncrypted || !SECRET_BOX_ENVELOPE_PATTERN.test(connection.credentialsEncrypted)) {
        reason = 'credential_missing'; return false;
      }
      if (connection.profileId !== profile.id || connection.configRevision !== profile.configRevision
        || profile.credentialRef !== platformModelCredentialReference(profile.id, profile.configRevision)
        || !Number.isSafeInteger(connection.maxOutputTokens) || connection.maxOutputTokens < policy.maxOutputTokens) {
        reason = 'configuration_changed'; return false;
      }
      return true;
    };
    for (const policy of allowed) {
      const request: ProviderRouteRequest = { consumerScope: { kind: 'WORKSPACE', id: owner.scopeId,
        tenantId: owner.tenantId, workspaceId: owner.workspaceId },
        configurationScope: { kind: scope.kind, id: scope.id, ...(mode === 'tenant_managed' ? { tenantId: owner.tenantId } : {}) },
        mode, scene: 'chat', requiredCapabilities: policy.requiredCapabilities };
      // A locked template exposes only the actual automatic route. A secondary
      // candidate cannot make an unavailable first route appear ready.
      const routes = choicePolicy === 'member_choice' ? await router.available(request) : [await router.resolve(request)];
      for (const [index, route] of routes.entries()) {
        if (!await ready(route.profile, policy)) continue;
        // The automatic route uses the router's real first winner. A later
        // credential-ready profile cannot make that winner silently fall back.
        if (index === 0) organization = true;
        if (choicePolicy === 'member_choice') models.set(route.profile.id, { display: 'tenant_model', model: route.profile.model,
          selection: { ...basis, serviceMode: 'tenant_managed', kind: 'model',
            profileId: route.profile.id, configRevision: route.profile.configRevision } });
      }
    }
    const candidates: AiGatewayModelCandidateDraft[] = [...(organization
      ? [{ display: 'organization' as const, selection: { ...basis, kind: 'organization' as const } }] : []), ...models.values()];
    if (!candidates.length) return unavailableConversationModels(reason, clock);
    const result: AiGatewayModelCatalogueDraft = { catalogueVersion: AI_GATEWAY_MODEL_CATALOGUE_VERSION,
      observedAt: clock().toISOString(), executionGranted: false, status: 'available', candidates,
      defaultSelection: candidates[0].selection, choicePolicy };
    if (!isAiGatewayModelCatalogue(result)) throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
    return result;
  } catch (error) {
    if (!(error instanceof ModelGatewayError)) throw error;
    if (error.code === 'PROVIDER_UNAVAILABLE' || error.code === 'MODEL_NOT_ALLOWED')
      return unavailableConversationModels('no_allowed_model', clock);
    if (error.code === 'CREDENTIAL_UNAVAILABLE') return unavailableConversationModels('credential_missing', clock);
    if (error.code === 'CAPABILITY_UNSUPPORTED') return unavailableConversationModels('capability_unverified', clock);
    if (error.code === 'DISABLED') return unavailableConversationModels('service_disabled', clock);
    if (error.code === 'CONFIG_INVALID') return unavailableConversationModels('configuration_changed', clock);
    throw error;
  }
}

/** Exact current candidate check before admission/Step work. The catalogue hash
 * is only metadata and cannot substitute for the caller's current authority. */
export async function assertCoreConversationModelSelectionIn(db: TextProbeEvidenceDatabase, native: Prisma.TransactionClient,
  owner: AiCoreConversationPresetOwner, selection: CoreAiConversationSelection, bounds: Bounds,
  value: AiGatewayModelSelectionDraft, clock: () => Date = () => new Date()): Promise<void> {
  if (!isAiGatewayModelSelection(value) || value.policyHash !== coreConversationModelPolicyHash(selection, owner))
    throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
  const catalogue = await readCoreConversationModelsIn(db, native, owner, selection, bounds, clock);
  if (catalogue.status !== 'available' || !catalogue.candidates.some(candidate =>
    requestFingerprint(candidate.selection) === requestFingerprint(value))) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
}
