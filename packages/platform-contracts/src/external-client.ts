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
  readonly agentPermissions?: readonly string[];
  readonly agentReceiptPermissions?: readonly string[];
}
export interface ExternalClientCoreCatalogue {
  readonly coreId: string;
  readonly name: string;
  readonly version: string;
  readonly businessPermissions: readonly { readonly code: string; readonly name: string }[];
  readonly receiptPermissions: readonly { readonly code: string; readonly name: string }[];
  readonly agentPermissions: readonly { readonly code: string; readonly name: string }[];
  readonly agentReceiptPermissions: readonly { readonly code: string; readonly name: string }[];
}
export interface ExternalClientPage<T> { readonly items: readonly T[]; readonly nextCursor?: string }
/** 管理查找覆盖本租户匹配记录后再游标分页；手机号只按尾四位查找，不提供明文目录。 */
export interface ExternalClientAccountQuery { readonly after?: string; readonly search?: string; readonly state?: ExternalClientState }
export interface ExternalClientApplicationQuery { readonly after?: string; readonly search?: string; readonly state?: ExternalClientApplication["state"] }
export type ClientManagementOperationKind = "policy" | "invitation" | "application_decision" | "account_state";
export interface ClientManagementOriginal { readonly requestKey: string; readonly kind: ClientManagementOperationKind }
export type ClientManagementResult = { readonly state: "completed"; readonly receipt: ClientOperationReceipt; readonly invitation?: string }
  | { readonly state: "unknown" | "cancelled" };
export interface ClientInvitationResult { readonly receipt: ClientOperationReceipt; readonly invitation: string }
export interface ClientPolicySaveRequest { readonly requestKey: string; readonly revision: number; readonly policy: ExternalClientPolicy }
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
  readonly delivery: "sending" | "sent" | "unknown" | "failed" | "cancelled";
  readonly expiresAt: string;
  readonly retryAfterSeconds: number;
  /** 原证明已经用于完成或关闭办理；投递状态不代表是否消费。 */
  readonly consumed: boolean;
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
  readonly invitationExpiresAt?: string;
}
export interface ClientWebsiteSummary { readonly id: string; readonly origin: string }
export interface ClientApplicationInspection { readonly account: ExternalClientSummary; readonly application: ExternalClientApplication;
  readonly closureChecks?: readonly { readonly coreId: string; readonly allowed: boolean; readonly reasons: readonly string[] }[] }
export interface ExternalClientApplication {
  readonly id: string;
  readonly userId: string;
  readonly kind: "registration" | "closure";
  readonly state: "pending" | "approved" | "rejected";
  readonly reason: string;
  /** 原申请原因保持；人工审核依据另存，不覆盖客户提交。 */
  readonly decisionReason?: string;
  readonly handledAt?: string;
  readonly revision: number;
  readonly createdAt: string;
  /** 管理列表的当前脱敏身份；本人原注册查询仍返回原申请投影。 */
  readonly customer?: { readonly displayName: string; readonly maskedPhone: string };
}
export interface ClientRegistrationProgress {
  readonly account: ExternalClientSummary;
  readonly application?: ExternalClientApplication;
}
/** 原注销证明只读取同一申请的处理进度，不恢复账号登录、资料或Core业务权限。 */
export interface ClientClosureProgress {
  readonly application: ExternalClientApplication;
}
export interface ClientOperationReceipt {
  readonly operationId: string;
  readonly kind: string;
  readonly state: "completed";
  readonly account?: ExternalClientSummary;
  readonly application?: ExternalClientApplication;
  /** 凭据不写入回执；已完成但失应答的登录必须重新由本人发起。 */
  readonly signInRequired?: boolean;
  readonly policyRevision?: number;
}
/** 查询只返回原状态；unknown不构成重新提交许可，cancelled在原事务内阻止迟到写入。 */
export type ClientAccountOriginalResult = { readonly state: "completed"; readonly receipt: ClientOperationReceipt }
  | { readonly state: "unknown" | "cancelled" };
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
export type ClientSmsLoginResponse = { readonly status: "authenticated"; readonly operationId: string;
  readonly login: import("./client-session").PlatformClientLoginResponse }
  | { readonly status: "completed"; readonly receipt: ClientOperationReceipt };
export interface ExternalClientOwnAccount {
  readonly account: ExternalClientSummary;
  readonly applications: readonly ExternalClientApplication[];
}
export interface PublicActionVerificationResponse { readonly verifiedToken: string; readonly scope: PublicActionGrantSummary }
export type PublicActionVerificationOriginal = ClientProofSubmission & { readonly grant: string;
  /** 原短信请求键将未提交核验绑定到同一办理凭证；旧原结果只读可不带此字段。 */
  readonly verificationRequestKey?: string };
export type PublicActionVerificationRequest = PublicActionVerificationOriginal & { readonly phone: string;
  readonly verificationRequestKey: string };
export type PublicActionVerificationResult = { readonly state: "completed"; readonly verification: PublicActionVerificationResponse }
  | { readonly state: "unknown" | "cancelled" };
export type ClientResetPasswordRequest = ClientProofSubmission & { readonly phone: string; readonly newPassword: string };
export type ClientChangePhoneRequest = ClientProofSubmission & { readonly phone: string };
export type ClientClosureRequest = ClientProofSubmission & { readonly reason: string };
