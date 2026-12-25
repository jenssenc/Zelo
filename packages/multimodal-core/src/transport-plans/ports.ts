/** 本模块的仓储及同事务参加者；只有原Core执行边界可供给，缺少在途或事件观察时拒绝依赖动作。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { OrdersAccess, OrdersDependencies, OrdersStore } from "../orders/ports";
import type { Commission, PlanPermission, PlanRecord, PlanRecordKind, PlanRecordOf, PlansQuery, PlansReceipt, ReversePlanAvailability, ReversePlanSource, ReverseTransportPlan, TransportPlan } from "./contracts";
import type { PlanFlow, PlanSegment } from "./contracts";
import type { ReversePlanContinuation } from "./reverse-continuation-contracts";
import type { ReversePlanChangeImpact } from "../exceptions/reverse-plan-change-contracts";
import type { ProjectPlansDependencies, ProjectPlansRepository } from "./project-ports";
import type { ProjectPosition } from "./project-contracts";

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
  operationsPositions?(enterpriseId: string, query: { recordId: string | null; offset: number; limit: number }):
    Promise<{ rows: (PlanRecordOf<"position"> | ProjectPosition)[]; total: number }>;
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
  operationId: string; type: "plan_confirmed" | "reverse_plan_confirmed" | "commission_issued" | "commission_responded" | "commission_cancel_requested";
  record: PlansReceipt["records"][number]; evidence: string; occurredAt: string }
export interface ApprovedReversePlanChangeSource {
  source: ReversePlanSource;
  availability: ReversePlanAvailability;
  continuation: ReversePlanContinuation;
  segments: PlanSegment[];
  flows: PlanFlow[];
  requiredReleases: ReversePlanChangeImpact["requiredReleases"];
  requiredCustodyContinuations: string[];
}
export interface PlansDependencies extends Pick<OrdersDependencies, "billing" | "payments" | "trunkFormation"> {
  projects?: ProjectPlansDependencies;
  /** 中心转换同一Native视图后读取原MM09接回；来源读取不移动量，可用量仍来自原合同或项目账。 */
  reverseTransport?: {
    sourceIn(context: PlansContext, pickupId: string): Promise<ReversePlanSource>;
    /** 原执行入口已核当前权限；只比对原接回事实，不授客户或责任企业的读取权。 */
    assertExecutionSourceIn?(context: PlansContext, source: ReversePlanSource): Promise<void>;
    availabilityIn(context: PlansContext, source: ReversePlanSource): Promise<ReversePlanAvailability>;
    /** 原MM09已确认后继条款及当前实物；不授予新的承运权或预留货物。 */
    planChangeIn?(context: PlansContext, requestId: string): Promise<ApprovedReversePlanChangeSource>;
    /** 已核后继的原历史/保管参加者；未接齐时后继只能保存草稿，不能确认执行。 */
    assertContinuationIn?(context: PlansContext, plan: ReverseTransportPlan): Promise<void>;
  };
  events?: { appendIn(context: PlansContext, event: PlansEvent): Promise<void> };
  executionFacts?: {
    planIn(context: PlansContext, plan: TransportPlan): Promise<{ tenantId: string; orderId: string; planId: string; status: "known" | "not_connected"; executedSegmentIds: string[] }>;
    commissionIn(context: PlansContext, commission: Commission): Promise<{ tenantId: string; commissionId: string; status: "known" | "not_connected"; hasExecution: boolean; hasReservations: boolean }>;
    reversePlanIn?(context: PlansContext, plan: ReverseTransportPlan): Promise<{ tenantId: string; orderId: string; planId: string;
      status: "known" | "not_connected"; hasExecution: boolean; hasReservations: boolean }>;
  };
}
export function plansAuditProjection(receipt: StoredPlansReceipt) {
  const record = receipt.records[0];
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId, enterpriseId: receipt.enterpriseId,
    targetType: `multimodal-plan-${record.kind}`, targetId: record.id, revision: record.revision, state: record.state, fingerprint: receipt.fingerprint, action: receipt.action };
}
