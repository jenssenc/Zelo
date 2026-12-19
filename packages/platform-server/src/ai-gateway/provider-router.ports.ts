import type { AiProfileCapability, AiProfileScope, AiProviderProfileRecord, AiProviderProfileRole, AiProfileServiceMode, ProviderProfileRepository } from './provider-profile.ports';
import type { CapabilityPreflight, ProviderCapabilityService } from './provider-capability.service';

export type AiRouteScene = 'chat' | 'builder' | 'vision' | 'knowledge' | 'reasoning' | 'embedding';
export interface ProviderRouteRequest {
  consumerScope: AiProfileScope;
  configurationScope: AiProfileScope;
  mode: AiProfileServiceMode;
  scene: AiRouteScene;
  requiredCapabilities: readonly AiProfileCapability[];
  /** Server-projected human choice from an immutable original request. This
   * narrows the current route; it cannot change scopes or bypass preflight. */
  profileSelection?: { profileId: string; configRevision: number };
}
export interface ProviderRouteDecision {
  profile: AiProviderProfileRecord;
  scope: AiProfileScope;
  role: AiProviderProfileRole;
  preflight: CapabilityPreflight;
  probe?: { purpose: 'capability_text_probe'; operationId: string; profileFingerprint: string; intentHash: string };
}
export interface ProviderRouterPorts {
  profiles: ProviderProfileRepository;
  capabilities: Pick<ProviderCapabilityService, 'preflight'>;
}
