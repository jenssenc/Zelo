/** 读取原项目货物账的已授权投影；不从合同分配推导实收，不合并他企保管量或执行货物移动。 */
import type { z } from "zod";
import { MultimodalError } from "../../src/contracts";
import { ProjectCargoView, ProjectPlansOverview } from "../../src/transport-plans/project-contracts";
import type { ProjectCargoExplainInput } from "./contracts";
import type { TransportToolCall } from "./ports";

const denied = (message: string): never => { throw new MultimodalError("denied", message); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };

export async function explainProjectPhysicalCargo(input: z.infer<typeof ProjectCargoExplainInput>, call: TransportToolCall,
  rawOverview: z.infer<typeof ProjectPlansOverview>, maxSourceRows: number) {
  if (call.principal.audience !== "operator") return denied("项目实物说明仅由当前获权企业读取");
  if (input.section !== "cargo" || !input.physicalCargo) return denied("项目实物选择须使用货物节及明确原项目修订");
  const request = input.physicalCargo, overview = ProjectPlansOverview.parse(rawOverview);
  const assertOverview = (value: z.infer<typeof ProjectPlansOverview>) => {
    if (value.projectId !== input.id) return conflict("原项目货物来源返回其他项目");
    if (value.projectRevision !== request.expectedProjectRevision)
      throw new MultimodalError("revision_conflict", "原项目修订已变化，请重新读取");
  };
  assertOverview(overview);
  call.signal.throwIfAborted(); await call.revalidate();
  const source = ProjectCargoView.parse(await call.services.plans.projects.ledger(call.principal, input.enterpriseId, input.id));
  const projectId = source.visibility === "coordination" ? source.ledger.projectId : source.projectId;
  if (projectId !== input.id || source.visibility !== overview.visibility) return conflict("原项目实物与当前合同／协调读取范围不一致");
  if (source.visibility === "coordination" && source.ledger.projectRevision !== request.expectedProjectRevision)
    throw new MultimodalError("revision_conflict", "原项目实物修订已变化，请重新读取");
  const view = source.visibility === "coordination" ? source.ledger : source;
  if (source.visibility === "contract") {
    const contracts = new Set(overview.contracts.filter(value => value.own).map(value => value.orderId));
    const positions = new Set(source.positions.map(value => value.id));
    if (source.positions.some(value => value.custodianEnterpriseId !== input.enterpriseId || !contracts.has(value.contractId))
      || source.reservations.some(value => value.executorEnterpriseId !== input.enterpriseId || !contracts.has(value.contractId))
      || source.holds.some(value => !positions.has(value.positionId))) return denied("本方项目实物投影包含其他企业范围");
    if (request.section === "balances") return denied("项目共同余额仅向当前协调方开放，本合同企业请读取本方保管、预留或隔离");
  }
  let rows: readonly unknown[];
  if (request.section === "balances") {
    if (source.visibility !== "coordination") return denied("当前范围没有项目共同余额");
    rows = source.ledger.balances;
  } else if (request.section === "positions") rows = view.positions.map(value => ({ id: value.id, revision: value.revision,
    batchId: value.batchId, lineId: value.lineId, unit: value.unit, quantity: value.quantity, location: value.location,
    contractId: value.contractId, custodianEnterpriseId: value.custodianEnterpriseId, sourceFlowId: value.sourceFlowId,
    receivingFlowId: value.receivingFlowId ?? null, receivingCommissionId: value.receivingCommissionId ?? null, sourceUpdatedAt: value.updatedAt }));
  else if (request.section === "reservations") rows = view.reservations.map(value => ({ id: value.id, revision: value.revision,
    state: value.state, positionId: value.positionId, batchId: value.batchId, lineId: value.lineId, unit: value.unit, quantity: value.quantity,
    contractId: value.contractId, executorEnterpriseId: value.executorEnterpriseId, planId: value.planId, segmentId: value.segmentId,
    flowId: value.flowId ?? null, commissionId: value.commissionId ?? null, waybillId: value.waybillId, endedAt: value.endedAt, sourceUpdatedAt: value.updatedAt }));
  else rows = view.holds.map(value => ({ id: value.id, revision: value.revision, state: value.state, positionId: value.positionId,
    lineId: value.lineId, unit: value.unit, quantity: value.quantity, contractId: value.contractId,
    responsibleEnterpriseId: value.responsibleEnterpriseId, sourceId: value.sourceId, releasedAt: value.releasedAt, sourceUpdatedAt: value.updatedAt }));
  call.signal.throwIfAborted(); await call.revalidate();
  const current = ProjectPlansOverview.parse(await call.services.plans.projects.overview(call.principal, input.enterpriseId, input.id));
  assertOverview(current);
  if (JSON.stringify(current) !== JSON.stringify(overview)) return conflict("原项目合同或共同计划已变化，请重新读取");
  const limit = Math.min(input.limit, maxSourceRows);
  return { kind: "project", projectId: input.id, revision: overview.projectRevision, mode: overview.mode,
    visibility: source.visibility, contractCount: overview.contracts.length, planCount: overview.plans.length,
    section: request.section, quantityBasis: "original_project_physical_ledger", observed: "original_core", businessEffect: "none",
    page: { rows: rows.slice(input.offset, input.offset + limit), total: rows.length, offset: input.offset,
      limit, hasMore: input.offset + limit < rows.length },
    fulfillmentBoundary: "原保管、预留和隔离分别记录；预留不等于装载，末段到达不等于货主签收" };
}
