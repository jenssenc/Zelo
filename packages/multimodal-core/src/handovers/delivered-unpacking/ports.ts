import type { ExceptionPermission } from "../../exceptions/contracts";
import type { ExceptionsAccess, ExceptionsStore } from "../../exceptions/ports";
import type { ExecutionRequest } from "../../service";
import type { HandoverPermission } from "../contracts";
import type { ContainersStore } from "../containers/ports";
import type { DeliveredUnpackingReceipt, DeliveredUnpackingRecord } from "./contracts";

export type StoredUnpackingReceipt = DeliveredUnpackingReceipt & { actorId: string; fingerprint: string };
export interface DeliveredUnpackingRepository {
  get(id: string): Promise<DeliveredUnpackingRecord | undefined>;
  list(deliveryId: string, workerEnterpriseId?: string): Promise<DeliveredUnpackingRecord[]>;
  save(row: DeliveredUnpackingRecord, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredUnpackingReceipt }>;
  saveReceipt(receipt: StoredUnpackingReceipt): Promise<void>;
}
export type DeliveredUnpackingStore = ContainersStore & ExceptionsStore & { deliveredUnpacking: DeliveredUnpackingRepository };
export interface DeliveredUnpackingExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: ExceptionPermission | HandoverPermission | "orders:self" },
    work: (store: DeliveredUnpackingStore, access: ExceptionsAccess) => Promise<Result>): Promise<Result>;
}
export function matchesUnpackingReceipt(row: DeliveredUnpackingRecord, receipt: DeliveredUnpackingReceipt, actorId: string) {
  const original = receipt.action === "authorize" ? row.authorization : row.outcome?.kind === "revoked" ? row.outcome : null;
  return row.tenantId === receipt.tenantId && row.id === receipt.record.id && row.delivery.id === receipt.delivery.id && row.delivery.version === receipt.delivery.version
    && receipt.record.version === (receipt.action === "authorize" ? 1 : 2) && row.revision >= receipt.record.version
    && original?.operationId === receipt.operationId && original.actorId === actorId;
}
