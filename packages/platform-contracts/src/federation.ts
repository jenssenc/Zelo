/** 联邦管理只返回配置定位/证书摘要；令牌、断言、私钥及稳定外部标识不下发到列表或日志。 */
export const FEDERATION_PATH = "/auth/federation" as const;
export const FEDERATION_MANAGEMENT_PATH = "/platform/federation" as const;
export const FEDERATION_PERMISSION = "system:integration:manage" as const;
export type FederationProtocol = "oidc" | "saml" | "google" | "apple" | "wechat" | "github";
export interface FederationProviderSummary {
  id: string; name: string; protocol: FederationProtocol; revision: number; version: number; enabled: boolean;
  issuer: string; metadataExpiresAt: string; sessionSeconds: number; configurationHash: string;
  callbackUrl: string; signingFingerprints: string[]; createdAt: string; updatedAt: string;
}
export interface FederationBindingSummary {
  id: string; providerId: string; userId: string; revision: number; enabled: boolean;
  protocol: FederationProtocol; createdAt: string; revokedAt: string | null;
}
export interface FederationRevocationBoundary {
  audience: "operator";
  supportsExternalBackchannelLogout: false;
  localRevocation: "original_session_transaction";
  maximumFederatedSessionSeconds: 900;
  externalRevocation: "next_idp_login_or_absolute_expiry";
  localRecovery: "registered_maintainer_with_password_and_audit";
}
export interface FederationLoginPolicy { revision: number; password: "allowed" | "maintainers_only"; recoveryUserIds: string[] }
export interface FederationOverview { items: FederationProviderSummary[]; policy: FederationLoginPolicy; boundary: FederationRevocationBoundary }
export interface FederationDiscovery { items: Pick<FederationProviderSummary, "id" | "name" | "protocol">[] }
export interface FederationBindings { items: FederationBindingSummary[]; nextCursor: string | null }
/** Matches a login start to its own exchange. Never a ticket, identity or navigation target. */
export interface FederationLoginCorrelation { loginFlowRef?: string }
export interface FederationBrowserStart extends FederationLoginCorrelation { providerId: string; protocol: FederationProtocol; redirect: string }
