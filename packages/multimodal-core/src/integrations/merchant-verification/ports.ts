/** 原 Native 注入账户、配置和文件参加者；不创建身份、审批 Runtime、支付作业或另一操作账。 */
import type { PlatformOperationsReadAccess } from "../../reporting/operations/access";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest } from "../../service";
import type { PaymentIntegrationPermission } from "../payments/contracts";
import type { MerchantEvidenceProof, MerchantVerificationFields, MerchantVerificationQuery, MerchantVerificationReceipt, MerchantVerificationRecord } from "./contracts";
export interface StoredMerchantVerificationReceipt extends MerchantVerificationReceipt { actorId: string; fingerprint: string }
export interface MerchantVerificationRepository {
  get(id: string): Promise<MerchantVerificationRecord | undefined>;
  version(id: string, revision: number): Promise<MerchantVerificationRecord | undefined>;
  page(enterpriseId: string, query: MerchantVerificationQuery): Promise<{ rows: MerchantVerificationRecord[]; total: number }>;
  save(value: MerchantVerificationRecord, expectedRevision: number): Promise<void>;
  operation(id: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredMerchantVerificationReceipt }>;
  saveReceipt(value: StoredMerchantVerificationReceipt): Promise<void>;
}
export interface MerchantVerificationStore extends Pick<EnterpriseRepository, "find" | "members" | "directory"> { merchantVerifications: MerchantVerificationRepository }
export interface MerchantVerificationContext<Native> { native: Native; tenantId: string; store: MerchantVerificationStore }
export type MerchantVerificationAccess = EnterpriseAccess & PlatformOperationsReadAccess & { paymentIntegrationPermissions: readonly PaymentIntegrationPermission[] };
export interface MerchantVerificationManagementContext<Native> extends MerchantVerificationContext<Native> { principal: CorePrincipal; access: MerchantVerificationAccess }
export interface MerchantVerificationExecution<Native> {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: PaymentIntegrationPermission }, work: (context: MerchantVerificationManagementContext<Native>) => Promise<T>): Promise<T>;
}
export interface MerchantVerificationFileSource<Native> {
  inspectIn(context: MerchantVerificationManagementContext<Native>, enterpriseId: string, files: MerchantVerificationFields["files"], merchantRecordId?: string): Promise<MerchantEvidenceProof[]>;
}
