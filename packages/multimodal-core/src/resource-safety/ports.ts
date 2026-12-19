/** 安全维护参加原Core严格事务；未来调度只读安全依据后仍须在原占用事务内重核。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { TransportAccess, TransportRepository } from "../transport-resources/ports";
import type { TransportReference } from "../transport-resources/contracts";
import type { ResourceSafetyPermission, SafetyQuery, SafetyRecord, SafetyReceipt, SafetyImpactLookup } from "./contracts";

export interface ResourceSafetyAccess extends TransportAccess { resourceSafetyPermissions: readonly ResourceSafetyPermission[] }
export interface StoredSafetyReceipt extends SafetyReceipt { actorId: string; fingerprint: string }
export type SafetyOperation = { status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredSafetyReceipt };
export interface SafetyReference { kind: "transport" | "safety"; reference: TransportReference }
export interface ResourceSafetyRepository {
  page(query: SafetyQuery): Promise<{ rows: SafetyRecord[]; total: number }>;
  get(id: string): Promise<SafetyRecord | undefined>;
  version(ref: TransportReference): Promise<SafetyRecord | undefined>;
  history(id: string, offset: number, limit: number): Promise<{ rows: SafetyRecord[]; total: number }>;
  save(value: SafetyRecord, expectedRevision: number, references: SafetyReference[]): Promise<void>;
  referenced(id: string): Promise<boolean>;
  equipmentIdentity(registry: string, identifier: string, exceptId?: string): Promise<boolean>;
  targetRecords(targetId: string, enterpriseId: string | null): Promise<{ rows: SafetyRecord[]; coverageComplete: boolean }>;
  operation(operationId: string): Promise<SafetyOperation>;
  saveReceipt(receipt: StoredSafetyReceipt): Promise<void>;
}
export interface ResourceSafetyStore extends TransportRepository {
  resourceSafety: ResourceSafetyRepository;
  transportImpacts?: { forResource(resourceId: string, access: ResourceSafetyAccess): Promise<SafetyImpactLookup> };
}
export interface ResourceSafetyExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { principal: CorePrincipal; permission: ResourceSafetyPermission },
    work: (store: ResourceSafetyStore, access: ResourceSafetyAccess) => Promise<Result>): Promise<Result>;
}
export function safetyAuditProjection(value: StoredSafetyReceipt) {
  return { coreId: "multimodal", tenantId: value.safety.tenantId, userId: value.actorId, targetType: `multimodal-safety-${value.safety.kind}`,
    targetId: value.safety.id, operationId: value.operationId, revision: value.safety.revision, fingerprint: value.fingerprint, state: value.safety.state };
}
