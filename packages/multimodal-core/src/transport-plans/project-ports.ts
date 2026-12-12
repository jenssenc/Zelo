/** 项目仓储仍由原计划仓储提供相同事务和原版本表；事件及执行观察缺失时不能提交依赖动作。 */
import type { PlansContext } from "./ports";
import type { ProjectPlan, ProjectPlanRecord, ProjectPlanRecordKind, ProjectPlanRecordOf, ProjectPlansReceipt } from "./project-contracts";
import type { OrdersProjects } from "../orders/projects";
export interface StoredProjectPlansReceipt extends ProjectPlansReceipt { actorId: string; fingerprint: string }
export interface ProjectPlansRepository {
  get<Kind extends ProjectPlanRecordKind>(kind: Kind, id: string): Promise<ProjectPlanRecordOf<Kind> | undefined>;
  version<Kind extends ProjectPlanRecordKind>(kind: Kind, id: string, revision: number): Promise<ProjectPlanRecordOf<Kind> | undefined>;
  records<Kind extends ProjectPlanRecordKind>(projectId: string, kind: Kind): Promise<ProjectPlanRecordOf<Kind>[]>;
  save(record: ProjectPlanRecord, expectedRevision: number): Promise<void>;
  lockPositions(ids: readonly string[]): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredProjectPlansReceipt }>;
  saveReceipt(receipt: StoredProjectPlansReceipt): Promise<void>;
}
export interface ProjectPlansDependencies {
  orders: Pick<OrdersProjects, "contractScopeIn">;
  events: { appendIn(context: PlansContext, event: { tenantId: string; projectId: string; enterpriseId: string; operationId: string;
    type: "project_plan_confirmed"; record: ProjectPlansReceipt["records"][number]; occurredAt: string; evidence: string }): Promise<void> };
  executionFacts?: { planIn(context: PlansContext, plan: ProjectPlan): Promise<{ tenantId: string; projectId: string; planId: string; status: "known" | "not_connected"; executedSegmentIds: string[] }> };
}
export function projectPlansAuditProjection(receipt: StoredProjectPlansReceipt) {
  const record = receipt.records[0];
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId, enterpriseId: receipt.enterpriseId,
    projectId: receipt.projectId, targetType: `multimodal-project-${record.kind}`, targetId: record.id, revision: record.revision, state: record.state, fingerprint: receipt.fingerprint, action: receipt.action };
}
