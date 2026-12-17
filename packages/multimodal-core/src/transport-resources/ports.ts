/** 本模块参加原Core事务；宿主须供给同一企业仓储、租户锁、提交前复权与审计，不能独立运行。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest } from "../service";
import type { BillingRepository } from "../billing/ports";
import type { TransportPermission, TransportQuery, TransportRecord, TransportReference, TransportReceipt } from "./contracts";

export interface TransportAccess extends EnterpriseAccess { transportPermissions: readonly TransportPermission[] }
export interface StoredTransportReceipt extends TransportReceipt { actorId: string; fingerprint: string }
export type TransportOperation = { status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredTransportReceipt };
export type TransportReadView = "current" | "published" | "review";
export interface TransportResourcesRepository {
  page(query: TransportQuery, view: TransportReadView): Promise<{ rows: TransportRecord[]; total: number }>;
  get(id: string): Promise<TransportRecord | undefined>;
  version(reference: TransportReference): Promise<TransportRecord | undefined>;
  history(id: string, offset: number, limit: number): Promise<{ rows: TransportRecord[]; total: number }>;
  save(value: TransportRecord, expectedRevision: number, references: TransportReference[]): Promise<void>;
  hasReferences(id: string): Promise<boolean>;
  identityExists(resourceType: string, registry: string, identifier: string, exceptId?: string): Promise<boolean>;
  overlappingSupply(resourceId: string, from: string, until: string, exceptId?: string): Promise<boolean>;
  overlappingShare(provider: string, shareReference: string, from: string, until: string, exceptId?: string): Promise<boolean>;
  operation(operationId: string): Promise<TransportOperation>;
  saveOperation(value: StoredTransportReceipt): Promise<void>;
}
export interface TransportRepository extends EnterpriseRepository {
  transportResources: TransportResourcesRepository;
  billing?: Pick<BillingRepository, "rule">;
}
export interface TransportExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { principal: CorePrincipal; permission: TransportPermission },
    work: (store: TransportRepository, access: TransportAccess) => Promise<Result>): Promise<Result>;
}

export function transportAuditProjection(value: StoredTransportReceipt) {
  return { coreId: "multimodal", tenantId: value.record.tenantId, userId: value.actorId,
    targetType: `multimodal-transport-${value.record.kind}`, targetId: value.record.id,
    operationId: value.operationId, revision: value.record.revision, fingerprint: value.fingerprint, state: value.record.state };
}
