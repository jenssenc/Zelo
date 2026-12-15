/** 需求和订单参加唯一原事务；计费、权益、通知和资金观察均由原责任模块在同一上下文提供。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { BillingAccess, BillingStore } from "../billing/ports";
import type { BenefitsAccess, BenefitsStore } from "../benefits/ports";
import type { MultimodalBillingService } from "../billing/service";
import type { BenefitsTransactions } from "../benefits/transactions";
import type { TransportResourcesRepository } from "../transport-resources/ports";
import type { OriginalPaymentGateFacts } from "./rules";
import type { Order, OrderDocument, OrderPermission, OrderRecordKind, OrderRecordOf, OrdersQuery, OrdersReceipt } from "./contracts";
import type { TransportProject } from "./project-contracts";
import type { ProjectDirectoryQuery } from "./project-directory-contracts";
import type { ProfileAccess, ProfileStore } from "../customer-profile/ports";
import type { MultimodalCustomerProfileService } from "../customer-profile/service";

export type OrdersAccess = BillingAccess & BenefitsAccess & ProfileAccess & { orderPermissions: readonly OrderPermission[] };
export type OrdersStore = BillingStore & BenefitsStore & ProfileStore & { orders: OrdersRepository; transportResources: TransportResourcesRepository };
export interface OrdersExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: OrderPermission }, work: (store: OrdersStore, access: OrdersAccess) => Promise<Result>): Promise<Result>;
}
export interface OrdersContext { store: OrdersStore; access: OrdersAccess; principal: CorePrincipal }
export type OrdersReadScope = { kind: "customer"; userId: string } | { kind: "enterprise"; enterpriseId: string } | { kind: "pool" };
export interface StoredOrdersReceipt extends OrdersReceipt { actorId: string; fingerprint: string }
export type OrdersOperation = { status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredOrdersReceipt };
export interface OrdersRepository {
  get<Kind extends OrderRecordKind>(kind: Kind, id: string): Promise<OrderRecordOf<Kind> | undefined>;
  version<Kind extends OrderRecordKind>(kind: Kind, id: string, revision: number): Promise<OrderRecordOf<Kind> | undefined>;
  page(query: OrdersQuery, scope: OrdersReadScope): Promise<{ rows: OrderDocument[]; total: number }>;
  save(document: OrderDocument, expectedRevision: number): Promise<void>;
  lockShare(id: string): Promise<void>;
  shares(demandId: string): Promise<OrderRecordOf<"share">[]>;
  inquiries(shareId: string): Promise<OrderRecordOf<"inquiry">[]>;
  latestQuote(inquiryId: string): Promise<OrderRecordOf<"quote"> | undefined>;
  orderForShare(enterpriseId: string, shareId: string): Promise<Order | undefined>;
  acceptedOrder(shareId: string): Promise<Order | undefined>;
  deliveries(orderId: string): Promise<OrderRecordOf<"delivery">[]>;
  recurringBatches(templateId: string): Promise<OrderRecordOf<"demand">[]>;
  project(id: string): Promise<TransportProject | undefined>;
  projectVersion(id: string, revision: number): Promise<TransportProject | undefined>;
  projectForSource(sourceShareId: string): Promise<TransportProject | undefined>;
  projectPage(enterpriseId: string, query: ProjectDirectoryQuery, at: Date): Promise<{ rows: TransportProject[]; total: number }>;
  projectShares(projectId: string): Promise<OrderRecordOf<"share">[]>;
  projectOrders(projectId: string): Promise<Order[]>;
  lockProject(id: string): Promise<void>;
  saveProject(project: TransportProject, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<OrdersOperation>;
  saveReceipt(receipt: StoredOrdersReceipt): Promise<void>;
}
export interface OrdersEvent {
  tenantId: string; enterpriseId: string | null; operationId: string; type: "demand_submitted" | "inquiry_assigned" | "quote_ready" | "quote_accepted" | "service_submitted" | "service_confirmed";
  requesterUserId: string; record: OrdersReceipt["records"][number]; evidence: string; occurredAt: string;
}
export interface OrdersDependencies {
  addresses?: Pick<MultimodalCustomerProfileService, "defaultAddressReferenceIn" | "addressSnapshotIn">;
  billing: Pick<MultimodalBillingService, "calculateIn">;
  benefits: Pick<BenefitsTransactions, "reserveForQuote" | "acceptForOrder" | "releaseForQuote">;
  events?: { appendIn(context: OrdersContext, event: OrdersEvent): Promise<void> };
  payments?: { observeIn(context: OrdersContext, order: Order): Promise<OriginalPaymentGateFacts> };
}
export function ordersAuditProjection(receipt: StoredOrdersReceipt) {
  const target = receipt.records[0];
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    targetType: `multimodal-${target.kind}`, targetId: target.id, revision: target.revision, state: target.state, fingerprint: receipt.fingerprint, action: receipt.action };
}
