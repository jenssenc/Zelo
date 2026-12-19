/** 原实收只定位下段执行来源；数量、场站作业和实际装载仍由原运输服务在提交时裁定。 */
import type { CoreAdminPageAction, useCoreRequest } from "@rental-os/platform-admin/core";
import { Id } from "../../src/enterprise-contracts";
import { HandoverRecordSchema, type Handover, type HandoverRecord } from "../../src/handovers/contracts";
import { isReverseHandoverExecution } from "../../src/handovers/execution-contracts";
import { ProjectPlansOverview } from "../../src/transport-plans/project-contracts";
import type { ProjectExecutionReference } from "../../src/transport-plans/project-execution-contracts";
import { WaybillExecutionTaskSchema, WaybillTaskSchema } from "../../src/waybills/contracts";
import { executionKey } from "../handovers/project-selection";
import { destination, permit } from "./shared";

type Scope = { tenantId: string; enterpriseId: string };
type ReceivingBasis = { kind: "project"; reference: ProjectExecutionReference }
  | { kind: "contract_commission"; commissionId: string; orderId: string; ownerEnterpriseId: string; node: Handover["node"] };
function receivingBasis(record: HandoverRecord, scope: Scope): ReceivingBasis | undefined {
  if (record.value.tenantId !== scope.tenantId) return;
  if (record.kind === "pickup_handover") {
    const value = record.value;
    if (value.state === "confirmed" && value.receiverEnterpriseId === scope.enterpriseId && value.destinationPositionIds.length
      && !isReverseHandoverExecution(value.receiverExecution)) return { kind: "project", reference: value.receiverExecution };
    return;
  }
  if (record.kind !== "handover" && record.kind !== "stay") return;
  if (record.kind === "handover" && record.value.directTarget) return; // 已直接实装，不从不存在的站内实收再建下段运单。
  const value = record.value, transfer = value.projectTransfer;
  if (value.reverseTransfer || record.kind === "handover" && (record.value.state !== "confirmed" || record.value.receiverEnterpriseId !== scope.enterpriseId || !record.value.destinationPositionIds.length)
    || record.kind === "stay" && (record.value.state !== "received" || record.value.operatorEnterpriseId !== scope.enterpriseId || !record.value.positionIds.length)) return;
  if (transfer) {
    if (transfer.receiverEnterpriseId !== scope.enterpriseId
      || value.receiverCommissionId !== (transfer.receiver.basis.kind === "commission" ? transfer.receiver.basis.id : null)) return;
    return { kind: "project", reference: transfer.receiver };
  }
  // 原单合同实收保存位置、交接和接收委托；位置的货物批次不是下段计划批次。
  if (!value.receiverCommissionId || !value.receivedAt
    || (record.kind === "handover" ? !record.value.movementId || record.value.reversedMovementId : !record.value.handoverId)) return;
  return { kind: "contract_commission", commissionId: value.receiverCommissionId, orderId: value.orderId,
    ownerEnterpriseId: value.enterpriseId, node: value.node };
}
export function receivingWaybillAction(record: HandoverRecord, scope: Scope): Extract<CoreAdminPageAction<unknown>, { kind: "navigate" }> | undefined {
  const basis = receivingBasis(record, scope);
  if (!basis) return;
  return { id: "receiving-waybill", kind: "navigate", label: "从原实收准备下段运单",
    permissions: [...permit("handovers:read"), ...permit("waybills:read"), ...permit("waybills:manage"),
      ...(basis.kind === "project" && basis.reference.basis.kind === "direct_contract" ? permit("plans:read") : [])],
    to: destination("waybills-from-receiving", { enterpriseId: scope.enterpriseId, receivingKind: record.kind, receivingId: record.value.id }) };
}
export async function readReceivingWaybillSource(request: ReturnType<typeof useCoreRequest>["request"],
  scope: Scope & { kind: string; id: string; canReadPlans: boolean }, signal?: AbortSignal) {
  if (!["handover", "stay", "pickup_handover"].includes(scope.kind)) throw new Error("请选择原已实收交接或存储");
  const enterpriseId = Id.parse(scope.enterpriseId), id = Id.parse(scope.id), kind = scope.kind;
  const record = HandoverRecordSchema.parse(await request("/enterprises/" + enterpriseId + "/handovers/" + kind + "/" + id, { signal }));
  if (record.kind !== kind || record.value.id !== id) throw new Error("实收来源与当前页面不符");
  const basis = receivingBasis(record, scope);
  if (!basis) throw new Error("原实收未确认、已更正或缺少本企业下段执行依据");
  if (basis.kind === "contract_commission") {
    const task = WaybillTaskSchema.parse(await request("/enterprises/" + enterpriseId + "/transport-tasks/" + basis.commissionId, { signal }));
    if (task.tenantId !== scope.tenantId || task.enterpriseId !== enterpriseId || task.ownerEnterpriseId !== basis.ownerEnterpriseId
      || task.orderId !== basis.orderId || task.commissionId !== basis.commissionId || task.segment.from.id !== basis.node.id
      || task.segment.from.version !== basis.node.version || task.flows.some(flow => flow.projectExecution))
      throw new Error("原实收与当前下段委托或接收节点不一致");
    if (!task.flows.length) throw new Error("原实收的下段委托没有当前可选的原批次");
    return { record, reference: undefined, task, fingerprint: JSON.stringify([record.kind, record.value.id, record.value.revision, task]) };
  }
  const { reference } = basis;
  let result: unknown;
  if (reference.basis.kind === "commission") {
    result = await request("/enterprises/" + enterpriseId + "/transport-tasks/" + reference.basis.id, { signal });
  } else {
    if (!scope.canReadPlans) throw new Error("读取本合同下段须有当前项目计划权限");
    const overview = ProjectPlansOverview.parse(await request("/enterprises/" + enterpriseId + "/transport-projects/" + reference.projectId + "/plans", { signal }));
    const plan = overview.plans.find(value => value.id === reference.planId && value.version === reference.planVersion && ["confirmed", "superseded"].includes(value.state));
    const flow = plan?.flows.find(value => value.id === reference.flowId);
    if (overview.projectId !== reference.projectId || !overview.contracts.some(value => value.own && value.orderId === reference.orderId)
      || !plan?.bindings.some(value => value.orderId === reference.orderId && value.flowIds.includes(reference.flowId)) || !flow)
      throw new Error("原实收的合同或计划已变化，请先核定原业务衔接");
    result = await request("/enterprises/" + enterpriseId + "/transport-contract-tasks/" + reference.orderId,
      { signal, params: { planId: reference.planId, segmentId: flow.segmentId } });
  }
  const task = WaybillExecutionTaskSchema.parse(result), flow = task.flows.find(value => value.id === reference.flowId);
  if (task.tenantId !== scope.tenantId || task.enterpriseId !== enterpriseId || task.orderId !== reference.orderId || task.planId !== reference.planId
    || task.planVersion !== reference.planVersion || !flow || !("projectExecution" in flow) || !flow.projectExecution
    || executionKey(flow.projectExecution) !== executionKey(reference)
    || task.commissionId !== (reference.basis.kind === "commission" ? reference.basis.id : null)
    || reference.basis.kind === "commission" && task.commissionVersion !== reference.basis.version)
    throw new Error("原实收与当前下段执行版本不一致");
  // 仅采用本次原批次的货物定义；承运数量仍由用户填写，当前可用量留原预留/装载服务核验。
  const selected = WaybillExecutionTaskSchema.parse({ ...task, flows: [flow],
    cargo: task.cargo.filter(line => flow.cargo.some(item => item.lineId === line.lineId && item.unit === line.unit)) });
  return { record, reference, task: selected, fingerprint: JSON.stringify([record.kind, record.value.id, record.value.revision, selected]) };
}
