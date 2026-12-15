/** 本模块的仓储及同事务参加者；只有原Core执行边界可供给，缺少在途或事件观察时拒绝依赖动作。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { OrdersAccess, OrdersDependencies, OrdersStore } from "../orders/ports";
import type { Commission, PlanPermission, PlanRecord, PlanRecordKind, PlanRecordOf, PlansQuery, PlansReceipt, TransportPlan } from "./contracts";
import type { ProjectPlansDependencies, ProjectPlansRepository } from "./project-ports";

export type PlansAccess = OrdersAccess & { planPermissions: readonly PlanPermission[] };
export type PlansStore = OrdersStore & { transportPlans: TransportPlansRepository };
export interface PlansContext { store: PlansStore; access: PlansAccess; principal: CorePrincipal }
export interface PlansExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: PlanPermission }, work: (store: PlansStore, access: PlansAccess) => Promise<Result>): Promise<Result>;
}
export interface StoredPlansReceipt extends PlansReceipt { actorId: string; fingerprint: string }
export type PlansOperation = { status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredPlansReceipt };
export interface TransportPlansRepository {
  readonly projects: ProjectPlansRepository;
  get<Kind extends PlanRecordKind>(kind: Kind, id: string): Promise<PlanRecordOf<Kind> | undefined>;
  version<Kind extends PlanRecordKind>(kind: Kind, id: string, revision: number): Promise<PlanRecordOf<Kind> | undefined>;
  page(enterpriseId: string, query: PlansQuery, side: "owner" | "supplier", executionOnly?: boolean): Promise<{ rows: PlanRecord[]; total: number }>;
  records<Kind extends PlanRecordKind>(orderId: string, kind: Kind): Promise<PlanRecordOf<Kind>[]>;
  save(record: PlanRecord, expectedRevision: number): Promise<void>;
  lockPositions(ids: readonly string[]): Promise<void>;
  operation(operationId: string): Promise<PlansOperation>;
  saveReceipt(receipt: StoredPlansReceipt): Promise<void>;
}
export interface PlansEvent { tenantId: string; enterpriseId: string; actorEnterpriseId: string; supplierEnterpriseId: string | null; orderId: string;
  operationId: string; type: "plan_confirmed" | "commission_issued" | "commission_responded" | "commission_cancel_requested";
  record: PlansReceipt["records"][number]; evidence: string; occurredAt: string }
export interface PlansDependencies extends Pick<OrdersDependencies, "billing" | "payments"> {
  projects?: ProjectPlansDependencies;
  events?: { appendIn(context: PlansContext, event: PlansEvent): Promise<void> };
  executionFacts?: {
    planIn(context: PlansContext, plan: TransportPlan): Promise<{ tenantId: string; orderId: string; planId: string; status: "known" | "not_connected"; executedSegmentIds: string[] }>;
    commissionIn(context: PlansContext, commission: Commission): Promise<{ tenantId: string; commissionId: string; status: "known" | "not_connected"; hasExecution: boolean; hasReservations: boolean }>;
  };
}
export function plansAuditProjection(receipt: StoredPlansReceipt) {
  const record = receipt.records[0];
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId, enterpriseId: receipt.enterpriseId,
    targetType: `multimodal-plan-${record.kind}`, targetId: record.id, revision: record.revision, state: record.state, fingerprint: receipt.fingerprint, action: receipt.action };
}
