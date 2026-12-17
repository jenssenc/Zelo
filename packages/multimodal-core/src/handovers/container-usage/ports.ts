import type { ExecutionRequest } from "../../service";
import type { ContainersStore } from "../containers/ports";
import type { HandoverPermission } from "../contracts";
import type { HandoversAccess } from "../ports";
import type { z } from "zod";
import type { ContainerUsage, ContainerUsageQuery, ContainerUsageReceipt } from "./contracts";

export type StoredContainerUsageReceipt = ContainerUsageReceipt & { actorId: string; fingerprint: string };
export interface ContainerUsageRepository {
  get(id: string): Promise<ContainerUsage | undefined>;
  version(id: string, revision: number): Promise<ContainerUsage | undefined>;
  active(containerId: string): Promise<ContainerUsage | undefined>;
  /** 只找覆盖原装箱发生时刻的周期，不能以本箱当前或最近一次用箱代替。 */
  covering(containerId: string, packedAt: string): Promise<ContainerUsage | undefined>;
  lastReturnAt(containerId: string): Promise<string | null>;
  page(enterpriseId: string, query: z.output<typeof ContainerUsageQuery>): Promise<{ rows: ContainerUsage[]; total: number }>;
  save(row: ContainerUsage, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredContainerUsageReceipt }>;
  saveReceipt(row: StoredContainerUsageReceipt): Promise<void>;
}
export type ContainerUsageStore = ContainersStore & { containerUsage: ContainerUsageRepository };
export interface ContainerUsageExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: HandoverPermission },
    work: (store: ContainerUsageStore, access: HandoversAccess) => Promise<Result>): Promise<Result>;
}

/** 定位原动作自己的事件；后续再次呈交不能改写已保存的拒收凭据。 */
export function matchesContainerUsageReceipt(row: ContainerUsage, receipt: ContainerUsageReceipt, actorId: string) {
  const basis = receipt.action === "issue" ? { state: "in_use", enterprise: row.managerEnterpriseId, event: row.issue }
    : receipt.action === "present_return" ? { state: "awaiting_receipt", enterprise: row.responsibleEnterpriseId, event: row.presentation }
      : { state: receipt.action === "receive_return" ? "returned" : "return_rejected", enterprise: row.destination.enterpriseId, event: row.decision };
  return row.id === receipt.record.id && row.revision === receipt.record.version && row.tenantId === receipt.tenantId
    && row.state === basis.state && basis.enterprise === receipt.enterpriseId && basis.event?.operationId === receipt.operationId && basis.event.by === actorId
    && (!row.decision || (row.decision.decision === "receive") === (receipt.action === "receive_return"));
}
