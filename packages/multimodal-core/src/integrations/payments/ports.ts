/** 所有In入口参加原Core Native；外发只由原Automation/AsyncJob执行，缺接点不创建替代运行器。 */
import type { PlatformOperationsReadAccess } from "../../reporting/operations/access";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { StoredTenantIntegration, TenantIntegrationTransaction } from "@rental-os/platform-server/integration-store";
import type { TenantIntegrationRuntimeConfig } from "@rental-os/platform-server/tenant-integration";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest } from "../../service";
import type { SettlementStore, SettlementAccess } from "../../settlements/ports";
import type { PaymentItem, PaymentOrder } from "../../settlements/payment-orders/contracts";
import type { MerchantBinding, PaymentDispatchReference, PaymentEvidence, PaymentIntegrationPermission, PaymentIntegrationQuery, PaymentIntegrationReceipt } from "./contracts";
export interface StoredPaymentIntegrationReceipt extends PaymentIntegrationReceipt { actorId: string; fingerprint: string }
export interface PaymentIntegrationRepository {
  binding(id: string): Promise<MerchantBinding | undefined>;
  version(id: string, revision: number): Promise<MerchantBinding | undefined>;
  page(enterpriseId: string, query: PaymentIntegrationQuery): Promise<{ rows: MerchantBinding[]; total: number }>;
  merchantOwner(provider: MerchantBinding["provider"], merchantId: string): Promise<string | undefined>;
  configurationBindings(configurationId: string): Promise<MerchantBinding[]>;
  saveBinding(value: MerchantBinding, expectedRevision: number): Promise<void>;
  evidence(id: string): Promise<PaymentEvidence | undefined>;
  evidenceBySource(key: string): Promise<PaymentEvidence | undefined>;
  itemEvidence(itemId: string): Promise<PaymentEvidence[]>;
  appendEvidence(value: PaymentEvidence): Promise<void>;
  operation(id: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredPaymentIntegrationReceipt }>;
  saveReceipt(receipt: StoredPaymentIntegrationReceipt): Promise<void>;
}
export interface PaymentIntegrationStore extends Pick<SettlementStore, "find" | "members" | "directory" | "settlements" | "receipt"> { paymentIntegrations: PaymentIntegrationRepository }
export interface PaymentIntegrationContext<Native> { native: Native; tenantId: string; store: PaymentIntegrationStore }
export interface PaymentManagementContext<Native> extends PaymentIntegrationContext<Native> {
  principal: CorePrincipal; access: EnterpriseAccess & PlatformOperationsReadAccess & { paymentIntegrationPermissions: readonly PaymentIntegrationPermission[] };
}
export interface PaymentIntegrationExecution<Native> {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: PaymentIntegrationPermission }, work: (context: PaymentManagementContext<Native>) => Promise<T>): Promise<T>;
}
export interface VerifiedMerchantIdentity {
  tenantId: string; enterpriseId: string; legalName: string; creditCode: string; accountId: string; accountRevision: number;
  accountName: string; bankName: string; accountNumber: string; provider: MerchantBinding["provider"]; configurationId: string;
  configurationVersion: string; appId: string; merchantId: string; reference: string; sourceVersion: string; verifiedBy: string; verifiedAt: string; maximumAmount: string;
}
export interface OriginalPayment { order: PaymentOrder; item: PaymentItem; reference: PaymentDispatchReference }
export interface PaymentIntegrationSources<Native> {
  /** 原平台审计同Native追加安全证据摘要；不记录原报文、密钥或完整账户。 */
  auditEvidenceIn(context: PaymentIntegrationContext<Native>, evidence: PaymentEvidence): Promise<void>;
  /** 原商户签约/法律主体核验权威，逐项返回已核事实；客户端填写的依据字符串不是核验。 */
  verifiedMerchantIn(context: PaymentIntegrationContext<Native>, binding: MerchantBinding): Promise<VerifiedMerchantIdentity | undefined>;
  /** 仅供原支付观察：同Native回读已持久原单/子单/派发/绑定版本及原核验证据，核当前法律主体和原账号身份。
   * 允许已核账号停用/修订及核验资格换版；不恢复新收款资格。缺接点必须拒绝，不能退回verifiedMerchantIn。 */
  originalMerchantIdentityIn?(context: PaymentIntegrationContext<Native>, binding: MerchantBinding, original: OriginalPayment): Promise<VerifiedMerchantIdentity | undefined>;
  /** 当前原支付产品、原回调注册及安全发送围栏的真实就绪；缺失不允许新收款。无网络。 */
  dispatchReadinessIn?(context: PaymentIntegrationContext<Native>, binding: MerchantBinding): Promise<{ ready: boolean; reasons: string[] }>;
  /** 验证notifyUrl确为已登记本Core回调，不能把Rental端点当成多式联运回调。 */
  assertCallbackRouteIn?(context: PaymentIntegrationContext<Native>, binding: MerchantBinding, settings: Readonly<Record<string, unknown>>): Promise<void>;
  /** 从原财务账读取本企业子单，逐订单/客户/项目复权；不得泄露其他企业子单。 */
  originalForOperatorIn(context: PaymentManagementContext<Native>, itemId: string, enterpriseId: string): Promise<OriginalPayment | undefined>;
  /** 仅供已验证回调/原worker，按真实配置+原商户号定位，不能从请求体取tenant。 */
  originalForProviderIn(context: PaymentIntegrationContext<Native>, configurationId: string, merchantOrderNo: string): Promise<OriginalPayment | undefined>;
  /** 返回当前完整原在途，包括queued/processing/unknown，不能以过期/无作业行推定没发送。 */
  usageIn(context: PaymentIntegrationContext<Native>, binding: MerchantBinding): Promise<{ complete: boolean; hasHistory: boolean; unresolved: boolean }>;
  /** 原付款observe服务的同Native参加者。结果必须已写原子单及唯一operations；不在此另跑runner.change。 */
  applyObservationIn?(context: PaymentIntegrationContext<Native>, original: OriginalPayment, evidence: PaymentEvidence): Promise<{ operationId: string; itemId: string; state: PaymentItem["state"] }>;
  /** 只创建原AsyncJob查询原号任务；不能调用create，operationId是管理收据号。 */
  enqueueRecoveryIn?(context: PaymentManagementContext<Native>, original: OriginalPayment, operationId: string): Promise<{ executionId: string; jobId: string; actionKey: string }>;
}
export interface PaymentConfigurationAccess<Native> {
  transaction(native: Native): TenantIntegrationTransaction;
  /** 可选独立平台集成只读窄端口；L2/L3 分库宿主可注入远端桥接实现，避免 Core 事务直查平台配置表。 */
  readConfigIn?(native: Native, tenantId: string, provider: string): Promise<StoredTenantIntegration | null>;
  listConfigsIn?(native: Native, tenantId: string): Promise<StoredTenantIntegration[]>;
}
export interface SettlementPaymentContext<Native> {
  /** 由原execution回调闭包关联，禁止cast请求对象为Native或另开事务。 */
  contextIn(store: SettlementStore, access: SettlementAccess): PaymentIntegrationContext<Native>;
}
/** 具名公共缺口：须由底座实现配置保存/停用和原作业派发共同围栏。先比版本再HTTP不满足此合同。 */
export interface PaymentSafeDispatchFence<Native> {
  readonly contract: "payment-configuration-dispatch-fence-v1";
  executeOnce<T>(native: Native, reference: PaymentDispatchReference,
    send: (configuration: TenantIntegrationRuntimeConfig) => Promise<T>): Promise<T>;
}
