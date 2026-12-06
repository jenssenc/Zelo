/** 外部客户账号端口，不拥有令牌或Core业务；认证恢复证明由原浏览器认证适配私有保存。 */
import type { ClientLifetime } from "./contracts";
import type { ClientVerificationRequest, ClientVerificationSummary, ClientVerificationProof, ClientRegistrationRequest,
  ClientOperationReceipt, ClientRegistrationProgress, ClientClosureProgress, ExternalClientPolicySummary, ExternalClientOwnAccount,
  ClientResetPasswordRequest, ClientChangePhoneRequest, ClientClosureRequest,
  PublicActionVerificationResponse, PublicActionVerificationResult, PublicActionVerificationRequest, PublicActionGrantSummary,
  ClientVerificationPurpose, ClientAccountOriginalResult } from "@rental-os/platform-contracts/external-client";

export type ExternalClientOperationKind = "registration" | "sms_login" | "reset_password" | "change_phone" | "closure";
/** 展示定位不含验证码/密码/证明；原证明不进入通用业务OperationStore或模型上下文。 */
export interface ExternalClientRecovery {
  readonly id: string;
  readonly kind: ExternalClientOperationKind;
  readonly status: "pending" | "completed" | "cancelled";
  readonly receipt?: ClientOperationReceipt;
}
export interface ClientVerificationRecovery { readonly requestKey: string; readonly purpose: ClientVerificationPurpose; readonly maskedPhone: string;
  readonly summary?: ClientVerificationSummary }
/** 只投影办理状态和范围；核验证明及已验证token留在原认证适配，不进入任务上下文。 */
export interface PublicActionVerificationRecovery { readonly id: string; readonly status: "pending" | "completed" | "cancelled";
  readonly scope?: PublicActionGrantSummary }
export interface ExternalCustomerAccountPort {
  readonly writable: boolean;
  policy(lifetime: ClientLifetime): Promise<ExternalClientPolicySummary>;
  requestVerification(input: ClientVerificationRequest, lifetime: ClientLifetime): Promise<ClientVerificationSummary>;
  verificationStatus(requestKey: string, lifetime: ClientLifetime): Promise<ClientVerificationSummary>;
  verificationRequests(context?: Pick<ClientVerificationRequest, "purpose" | "grant" | "invitation">): readonly ClientVerificationRecovery[];
  cancelVerification(requestKey: string, purpose: ClientVerificationPurpose, lifetime: ClientLifetime): Promise<ClientVerificationSummary>;
  dismissVerification(requestKey: string): void;
  verifyCode(challengeId: string, code: string, lifetime: ClientLifetime): Promise<ClientVerificationProof>;
  register(input: ClientRegistrationRequest, lifetime: ClientLifetime): Promise<ClientOperationReceipt>;
  resetPassword(input: ClientResetPasswordRequest, lifetime: ClientLifetime): Promise<ClientOperationReceipt>;
  changePhone(input: ClientChangePhoneRequest, lifetime: ClientLifetime): Promise<ClientOperationReceipt>;
  requestClosure(input: ClientClosureRequest, lifetime: ClientLifetime): Promise<ClientOperationReceipt>;
  ownAccount(lifetime: ClientLifetime): Promise<ExternalClientOwnAccount>;
  /** 只展示本标签原定位；读取仍按原证明/当前权威核定，不能重新提交。 */
  recoveries(): readonly ExternalClientRecovery[];
  subscribe(listener: () => void): () => void;
  readReceipt(id: string, lifetime: ClientLifetime): Promise<ClientAccountOriginalResult>;
  cancelRecovery(id: string, lifetime: ClientLifetime): Promise<ClientAccountOriginalResult>;
  registrationProgress(id: string, lifetime: ClientLifetime): Promise<ClientRegistrationProgress>;
  /** 注销或拒绝处理撤销会话后，仍只按原证明查询同一申请。 */
  closureProgress(id: string, lifetime: ClientLifetime): Promise<ClientClosureProgress>;
  dismissCompleted(id: string): void;
  verifyPublicAction(input: PublicActionVerificationRequest, lifetime: ClientLifetime): Promise<PublicActionVerificationResponse>;
  publicActionRecoveries(grant: string): readonly PublicActionVerificationRecovery[];
  readPublicAction(id: string, lifetime: ClientLifetime): Promise<PublicActionVerificationResult>;
  cancelPublicAction(id: string, lifetime: ClientLifetime): Promise<PublicActionVerificationResult>;
  dismissPublicAction(id: string): void;
}
