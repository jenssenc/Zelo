/** 箱货仓储参加宿主原租户事务/写锁；container_result仍写唯一multimodal_operations，不建立另一操作账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../../service";
import type { MultimodalOrdersService } from "../../orders/service";
import type { HandoverPermission } from "../contracts";
import type { HandoversAccess, HandoversContext, HandoversStore } from "../ports";
import type { ContainerBinding, ContainerGrant, ContainerSeal, TrackingTarget } from "../container-contracts";
import type { ContainerQuery, ContainerReceipt, ContainerRecord, ContainerRecordKind, ContainerRecordOf, StoredTrackingPoint, StoredContainerBinding } from "./contracts";
export type ContainersStore = HandoversStore & { containers: ContainersRepository };
export interface ContainersContext extends HandoversContext { store: ContainersStore }
export interface ContainersExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { principal: CorePrincipal; permission: HandoverPermission | "orders:self" },
    work: (store: ContainersStore, access: HandoversAccess) => Promise<Result>): Promise<Result>;
}
export interface StoredContainerReceipt extends ContainerReceipt { actorId: string; fingerprint: string }
export interface ContainersRepository {
  get<Kind extends ContainerRecordKind>(kind: Kind, id: string): Promise<ContainerRecordOf<Kind> | undefined>;
  version<Kind extends ContainerRecordKind>(kind: Kind, id: string, revision: number): Promise<ContainerRecordOf<Kind> | undefined>;
  page(enterpriseId: string, query: ContainerQuery): Promise<{ rows: ContainerRecord[]; total: number }>;
  available(enterpriseId: string, at: string, offset: number, limit: number): Promise<{ rows: ContainerRecordOf<"container">[]; total: number }>;
  identity(registry: string, identifier: string, exceptId?: string): Promise<boolean>;
  grants(containerId: string): Promise<ContainerGrant[]>;
  bindings(filter: { containerId?: string; orderId?: string }): Promise<StoredContainerBinding[]>;
  seals(containerId: string): Promise<Array<ContainerSeal & { operatorEnterpriseId: string }>>;
  points(target: TrackingTarget): Promise<StoredTrackingPoint[]>;
  pointIdentity(target: TrackingTarget, provider: string, originalEventId: string): Promise<StoredTrackingPoint | undefined>;
  save(record: ContainerRecord, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredContainerReceipt }>;
  saveReceipt(receipt: StoredContainerReceipt): Promise<void>;
}
export interface ContainerEvent { tenantId: string; enterpriseId: string; actorEnterpriseId: string; orderId: string | null;
  operationId: string; type: "container_grant_offered" | "container_grant_decided" | "container_packed" | "container_unpacked" | "container_seal_changed" | "tracking_point_recorded";
  record: ContainerReceipt["records"][number]; occurredAt: string; evidence: string }
export interface ContainersDependencies {
  events?: { appendIn(context: ContainersContext, event: ContainerEvent): Promise<void> };
  orders?: Pick<MultimodalOrdersService, "assertReadIn">;
}
export function containersAuditProjection(receipt: StoredContainerReceipt) {
  const first = receipt.records[0]; return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    targetType: `multimodal-${first.kind}`, targetId: first.id, revision: first.revision, state: receipt.action, fingerprint: receipt.fingerprint };
}
