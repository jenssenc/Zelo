/** 需求和订单参加唯一原事务；计费、权益、通知和资金观察均由原责任模块在同一上下文提供。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { BillingAccess, BillingStore } from "../billing/ports";
import type { BenefitsAccess, BenefitsStore } from "../benefits/ports";
import type { MultimodalBillingService } from "../billing/service";
import type { BenefitsTransactions } from "../benefits/transactions";
import type { TransportResourcesRepository } from "../transport-resources/ports";
import type { OriginalPaymentGateFacts } from "./rules";
import type { DemandServiceContentReference, DemandServiceContentSource, Order, OrderDocument, OrderPermission, OrderRecordKind, OrderRecordOf, OrdersQuery, OrdersReceipt } from "./contracts";
import type { TransportProject } from "./project-contracts";
import type { ProjectDirectoryQuery } from "./project-directory-contracts";
import type { ProfileAccess, ProfileStore } from "../customer-profile/ports";
import type { MultimodalCustomerProfileService } from "../customer-profile/service";
import type { ConfirmedContractChange, ContractQuantityChangeReference, ProjectReleasedContractReference } from "./contract-adjustment-contracts";
import type { OriginalTrunkFormationFacts } from "./trunk-formation-contracts";
import type { TrunkFailureBasis, TrunkFailureReference, TrunkFailureChoices, TrunkTransportRelease } from "./trunk-failure-contracts";

export type OrdersAccess = BillingAccess & BenefitsAccess & ProfileAccess & { orderPermissions: readonly OrderPermission[] };
export type OrdersStore = BillingStore & BenefitsStore & ProfileStore & { orders: OrdersRepository; transportResources: TransportResourcesRepository };
export interface OrdersExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: OrderPermission }, work: (store: OrdersStore, access: OrdersAccess) => Promise<Result>): Promise<Result>;
}
export interface OrdersContext { store: OrdersStore; access: OrdersAccess; principal: CorePrincipal }
export type OrdersReadScope = { kind: "customer"; userId: string } | { kind: "enterprise"; enterpriseId: string } | { kind: "pool" };
type CurrentRecords = { recordId?: string | null; from?: string; until?: string };
export type OrderPageQuery = OrdersQuery & CurrentRecords & { search?: string; projectId?: string; customerId?: string; region?: string; mode?: TransportProject["mode"] };
export type ProjectPageQuery = ProjectDirectoryQuery & CurrentRecords & { state?: TransportProject["state"] };
export interface StoredOrdersReceipt extends OrdersReceipt { actorId: string; fingerprint: string }
export type OrdersOperation = { status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredOrdersReceipt };
export interface OrdersRepository {
  get<Kind extends OrderRecordKind>(kind: Kind, id: string): Promise<OrderRecordOf<Kind> | undefined>;
  version<Kind extends OrderRecordKind>(kind: Kind, id: string, revision: number): Promise<OrderRecordOf<Kind> | undefined>;
  page(query: OrderPageQuery, scope: OrdersReadScope): Promise<{ rows: OrderDocument[]; total: number }>;
  save(document: OrderDocument, expectedRevision: number): Promise<void>;
  lockShare(id: string): Promise<void>;
  /** 仅查本页受邀份额的原事实，缺该能力的仓储不提供列表摘要。 */
  inquirySources?(rows: readonly OrderRecordOf<"inquiry">[]): Promise<{
    shares: OrderRecordOf<"share">[]; demands: OrderRecordOf<"demand">[]; projects: TransportProject[];
  }>;
  shares(demandId: string): Promise<OrderRecordOf<"share">[]>;
  demandInquiries?(demandId: string): Promise<OrderRecordOf<"inquiry">[]>;
  /** 只取当前已授权询价对应的原提交收据，派单、转派及补材料均不产生新发布。 */
  demandSubmissions?(demandIds: readonly string[]): Promise<StoredOrdersReceipt[]>;
  inquiries(shareId: string): Promise<OrderRecordOf<"inquiry">[]>;
  latestQuote(inquiryId: string): Promise<OrderRecordOf<"quote"> | undefined>;
  /** 当前正式发出的报价；草稿及待审修订不替代它。时效由办理动作复核。 */
  publishedQuote(inquiryId: string): Promise<OrderRecordOf<"quote"> | undefined>;
  previousPublishedQuote(inquiryId: string, version: number): Promise<OrderRecordOf<"quote"> | undefined>;
  orderForShare(enterpriseId: string, shareId: string): Promise<Order | undefined>;
  acceptedOrder(shareId: string): Promise<Order | undefined>;
  deliveries(orderId: string): Promise<OrderRecordOf<"delivery">[]>;
  recurringBatches(templateId: string): Promise<OrderRecordOf<"demand">[]>;
  project(id: string): Promise<TransportProject | undefined>;
  projectVersion(id: string, revision: number): Promise<TransportProject | undefined>;
  projectForSource(sourceShareId: string): Promise<TransportProject | undefined>;
  projectPage(enterpriseId: string, query: ProjectPageQuery, at: Date): Promise<{ rows: TransportProject[]; total: number }>;
  projectShares(projectId: string): Promise<OrderRecordOf<"share">[]>;
  projectOrders(projectId: string): Promise<Order[]>;
  lockProject(id: string): Promise<void>;
  saveProject(project: TransportProject, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<OrdersOperation>;
  /** 按本企业、原动作与准确不可变对象定位唯一收据；缺接点不推定未执行。 */
  receiptForRecord?(enterpriseId: string, action: "receive_inquiry" | "accept_quote",
    record: { kind: "order" | "quote"; id: string; revision: number }): Promise<StoredOrdersReceipt | undefined>;
  saveReceipt(receipt: StoredOrdersReceipt): Promise<void>;
}
export interface OrdersEvent {
  tenantId: string; enterpriseId: string | null; operationId: string; type: "demand_submitted" | "inquiry_assigned" | "quote_ready" | "quote_accepted" | "service_submitted" | "service_confirmed";
  requesterUserId: string; record: OrdersReceipt["records"][number]; evidence: string; occurredAt: string;
}
export interface OrdersDependencies {
  /** 官网目录由原发布服务在同一事务复权，缺来源时拒绝绑定所选服务。 */
  serviceContent?: { readIn(context: OrdersContext, reference: DemandServiceContentReference): Promise<DemandServiceContentSource>;
    lockIn?(context: OrdersContext, reference: DemandServiceContentReference): Promise<void> };
  /** 同一Native内核原明确失败并调用原取消动作；没有真实运输参加者不能解除或重开份额。 */
  trunkFailures?: {
    choicesIn?(context: OrdersContext, order: Order): Promise<TrunkFailureChoices>;
    readIn(context: OrdersContext, order: Order, reference: TrunkFailureReference): Promise<TrunkFailureBasis>;
    releaseIn(context: OrdersContext, order: Order, operationId: string, evidence: string): Promise<TrunkTransportRelease>;
    /** 有原退还历史的解除，在恢复和重订时继续核同次原货主收据；缺参加者拒绝。 */
    assertPhysicalIn?(context: OrdersContext, order: Order, transport: TrunkTransportRelease): Promise<void>;
  };
  /** 原订单条件参加者的只读观察；计划／发运在同一Native消费，缺接点保持待成团。 */
  trunkFormation?: { observeIn(context: OrdersContext, order: Order): Promise<OriginalTrunkFormationFacts | null> };
  /** 原异常域读取双方已确认方案及当前事实；只能沿调用者同一Native，未供给不可实施。 */
  contractChanges?: { readIn(context: OrdersContext, reference: ContractQuantityChangeReference): Promise<ConfirmedContractChange>;
    /** 只核原解除及其唯一收据；重订仍由原询报价办理，缺此原证据不能使用释放份额。 */
    assertReleaseIn?(context: OrdersContext, reference: ProjectReleasedContractReference): Promise<void> };
  addresses?: Pick<MultimodalCustomerProfileService, "defaultAddressReferenceIn" | "addressSnapshotIn">;
  billing: Pick<MultimodalBillingService, "calculateIn">;
  benefits: Pick<BenefitsTransactions, "reserveForQuote" | "acceptForOrder" | "releaseForQuote">
    & Partial<Pick<BenefitsTransactions, "returnForCancellation">>;
  events?: { appendIn(context: OrdersContext, event: OrdersEvent): Promise<void> };
  payments?: { observeIn(context: OrdersContext, order: Order): Promise<OriginalPaymentGateFacts> };
}
export function ordersAuditProjection(receipt: StoredOrdersReceipt) {
  const target = receipt.records[0];
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    targetType: `multimodal-${target.kind}`, targetId: target.id, revision: target.revision, state: target.state, fingerprint: receipt.fingerprint, action: receipt.action };
}
