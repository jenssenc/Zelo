/** 外部客户的身份与生命周期合同。客户入口不授员工角色、企业成员或任何Core对象权限。 */
export const PLATFORM_EXTERNAL_CLIENT_PATH = "/platform/external-clients" as const;
export const PLATFORM_CLIENT_MANAGE_PERMISSION = "system:client:manage" as const;
export const EXTERNAL_CLIENT_DATA_VERSION = "0.1.16" as const;
export type PlatformIdentityKind = "internal" | "external";
export type ClientRegistrationMode = "disabled" | "self_service" | "review";
export type ExternalClientState = "pending" | "active" | "rejected" | "suspended" | "closure_pending" | "closed";
export type ClientVerificationPurpose = "register" | "login" | "reset_password" | "change_phone" | "closure" | "public_action";
export interface CustomerCorePolicy {
  readonly coreId: string;
  readonly permissions: readonly string[];
  readonly receiptPermissions: readonly string[];
}
export interface ExternalClientPolicy {
  readonly enabled: boolean;
  readonly registration: ClientRegistrationMode;
  readonly passwordLogin: boolean;
  readonly smsLogin: boolean;
  readonly agreement: { readonly version: string; readonly title: string; readonly path: string };
  readonly cores: readonly CustomerCorePolicy[];
}
export interface ExternalClientPolicySummary extends ExternalClientPolicy { readonly revision: number }
export interface ClientVerificationRequest {
  readonly requestKey: string;
  readonly purpose: ClientVerificationPurpose;
  readonly phone: string;
  /** 单次办理使用原Core签发的凭证；普通认证不得借用该凭证。 */
  readonly grant?: string;
  readonly invitation?: string;
}
export interface ClientVerificationSummary {
  readonly challengeId: string;
  readonly purpose: ClientVerificationPurpose;
  readonly delivery: "sending" | "sent" | "unknown" | "failed";
  readonly expiresAt: string;
  readonly retryAfterSeconds: number;
}
export interface ClientVerificationProof {
  readonly challengeId: string;
  readonly proof: string;
  readonly expiresAt: string;
}
export interface ExternalClientSummary {
  readonly id: string;
  readonly displayName: string;
  readonly maskedPhone: string;
  readonly state: ExternalClientState;
  readonly revision: number;
  readonly createdAt: string;
}
export interface ExternalClientApplication {
  readonly id: string;
  readonly userId: string;
  readonly kind: "registration" | "closure";
  readonly state: "pending" | "approved" | "rejected";
  readonly reason: string;
  readonly revision: number;
  readonly createdAt: string;
}
export interface ClientRegistrationProgress {
  readonly account: ExternalClientSummary;
  readonly application?: ExternalClientApplication;
}
export interface ClientOperationReceipt {
  readonly operationId: string;
  readonly kind: string;
  readonly state: "completed";
  readonly account?: ExternalClientSummary;
  readonly application?: ExternalClientApplication;
  /** 凭据不写入回执；已完成但失应答的登录必须重新由本人发起。 */
  readonly signInRequired?: boolean;
}
export interface ClientProofSubmission {
  readonly requestKey: string;
  readonly challengeId: string;
  readonly proof: string;
}
export interface ClientRegistrationRequest extends ClientProofSubmission {
  readonly phone: string;
  readonly displayName: string;
  readonly password: string;
  readonly agreementVersion: string;
  readonly invitation?: string;
}
export interface PublicActionGrantSummary {
  readonly coreId: string;
  readonly purpose: string;
  readonly objectType: string;
  readonly objectId: string;
  readonly batchId: string;
  readonly version: string;
  readonly expiresAt: string;
}
