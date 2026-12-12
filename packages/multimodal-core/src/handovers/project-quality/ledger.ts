/** 项目检验只追加原项目隔离／释放和位置修订；不改变数量、保管主体、首接或项目合同。 */
import type { Order } from "../../orders/contracts";
import type { ProjectHold, ProjectPlanRecord } from "../../transport-plans/project-contracts";
import { projectCargoBalances } from "../../transport-plans/project-rules";
import { expectPlanRevision } from "../../transport-plans/context";
import { compare, decimal } from "../../billing/decimal";
import { planConflict, positive, positionAvailability } from "../../transport-plans/rules";
import type { Quality } from "../contracts";
import type { HandoversContext } from "../ports";
import type { HandoversWorkflow } from "../context";
import { projectInspectionSourceIn } from "./source";

export async function inspectProjectCargoIn(workflow: HandoversWorkflow, context: HandoversContext, order: Order, quality: Quality, passed: boolean) {
  if (!order.projectScope) planConflict("项目检验缺少原合同项目关联");
  await context.store.orders.lockProject(order.projectScope.projectId);
  const repository = context.store.transportPlans.projects; await repository.lockPositions([quality.positionId]);
  const { project, facts, position } = await projectInspectionSourceIn(workflow, context, quality.operatorEnterpriseId, order, quality.positionId);
  expectPlanRevision(position, quality.positionRevision);
  const source = quality.sourceHoldId ? facts.holds.find(value => value.id === quality.sourceHoldId) : undefined, changes: ProjectPlanRecord[] = [],
    original = workflow.projects().workflow;
  if (source) {
    if (source.projectId !== project.id || source.positionId !== position.id || source.contractId !== order.id || source.responsibleEnterpriseId !== quality.operatorEnterpriseId
      || source.lineId !== position.lineId || source.unit !== position.unit || source.sourceId !== quality.isolationSourceId || source.state !== "frozen"
      || compare(decimal(source.quantity), decimal(quality.quantity)) !== 0) planConflict("项目复检须沿本企业同合同、同位置的准确原隔离量");
  } else if (quality.sourceHoldId || compare(positive(quality.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0)
    planConflict("项目检验量超出未预留、未冻结实存，须先处理原重叠预留");
  let holdId = source?.id ?? null;
  if (passed && source) changes.push({ kind: "hold", value: { ...source, ...original.stamp(context, project.id, source), state: "released",
    releasedAt: workflow.clock().toISOString(), releaseEvidence: quality.evidence } });
  else if (!passed && !source) {
    const hold: ProjectHold = { ...original.stamp(context, project.id), state: "frozen", positionId: position.id, contractId: order.id,
      responsibleEnterpriseId: quality.operatorEnterpriseId, lineId: position.lineId, unit: position.unit, quantity: quality.quantity,
      sourceId: quality.isolationSourceId, reason: "原项目货物检验未通过或待核；仅逻辑隔离", releasedAt: null, releaseEvidence: null };
    changes.push({ kind: "hold", value: hold }); holdId = hold.id;
  }
  changes.push({ kind: "position", value: { ...position, ...original.stamp(context, project.id, position) } });
  for (const change of changes) await repository.save(change, change.value.revision - 1);
  const positions = await repository.records(project.id, "position"), movements = await repository.records(project.id, "movement"),
    reservations = await repository.records(project.id, "reservation"), holds = await repository.records(project.id, "hold");
  projectCargoBalances(project, positions, movements, reservations, holds); return holdId;
}
