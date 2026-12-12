/** 逆向中转页面只读原服务准备资料；URL只定位原段，采用的版本不得被刷新静默替换。 */
import type { useCoreRequest } from "@rental-os/platform-admin/core";
import { ReverseReceivingOptions, ReverseStationTaskPreparation } from "../../src/handovers/contracts";
import type { StationStay } from "../../src/handovers/station-contracts";
import { ReverseExecutionReference } from "../../src/transport-plans/reverse-execution-contracts";
import { Id } from "../../src/enterprise-contracts";

type Request = ReturnType<typeof useCoreRequest>["request"];
export type ReceivingOptions = ReturnType<typeof ReverseReceivingOptions.parse>;
export type ReceivingWaybill = ReceivingOptions["rows"][number];
export type ReceivingSource = { options: ReceivingOptions; waybill: ReceivingWaybill };
export type TaskPreparation = ReturnType<typeof ReverseStationTaskPreparation.parse>;
export function sameReverseExecution(left: ReverseExecutionReference, right: ReverseExecutionReference) {
  return JSON.stringify(ReverseExecutionReference.parse(left)) === JSON.stringify(ReverseExecutionReference.parse(right));
}
function sameReverseBatch(left: ReverseExecutionReference, right: ReverseExecutionReference) {
  const { commission: _left, ...leftPlan } = left, { commission: _right, ...rightPlan } = right;
  return sameReverseExecution({ ...leftPlan, flowId: right.flowId }, rightPlan);
}
export async function readReverseReceiving(request: Request, enterpriseId: string, planId: string, flowId: string,
  params: { waybillId?: string; receiverCommissionId?: string; offset?: number; limit?: number } = {}, signal?: AbortSignal) {
  const value = ReverseReceivingOptions.parse(await request(`/enterprises/${Id.parse(enterpriseId)}/reverse-receiving-options/${Id.parse(planId)}`,
    { signal, params: { flowId: Id.parse(flowId), offset: params.offset ?? 0, limit: params.limit ?? 20, ...(params.receiverCommissionId ? { receiverCommissionId: Id.parse(params.receiverCommissionId) } : {}), ...(params.waybillId ? { waybillId: Id.parse(params.waybillId) } : {}) } }));
  if (value.receiverExecution.planId !== planId || value.receiverExecution.flowId !== flowId
    || (value.receiverExecution.commission?.id ?? null) !== (params.receiverCommissionId ?? null) || value.rows.some(row =>
    row.sourceEnterpriseId !== enterpriseId && value.receiverEnterpriseId !== enterpriseId || !sameReverseBatch(row.sourceExecution, value.receiverExecution)
    || row.sourceExecution.flowId === flowId || params.waybillId && row.waybillId !== params.waybillId
    || row.positions.some(position => !row.cargo.some(line => line.lineId === position.lineId))))
    throw new Error("原逆向接收来源、合同或货物行与当前段不符");
  return value;
}
export async function readReverseReceivingWaybill(request: Request, enterpriseId: string, planId: string, flowId: string, waybillId: string, signal?: AbortSignal, receiverCommissionId?: string): Promise<ReceivingSource> {
  const options = await readReverseReceiving(request, enterpriseId, planId, flowId, { waybillId, limit: 1, receiverCommissionId }, signal);
  if (options.total !== 1 || options.rows.length !== 1) throw new Error("原上段运单不在本段当前可接收范围中");
  return { options, waybill: options.rows[0] };
}
export function assertReceivingUnchanged(observed: ReceivingSource, current: ReceivingSource) {
  if (!sameReverseExecution(observed.options.receiverExecution, current.options.receiverExecution)
    || !sameReverseExecution(observed.waybill.sourceExecution, current.waybill.sourceExecution)
    || observed.waybill.waybillId !== current.waybill.waybillId || observed.waybill.waybillRevision !== current.waybill.waybillRevision
    || observed.options.node.id !== current.options.node.id || observed.options.node.version !== current.options.node.version)
    throw new Error("原逆向来源版本已变化，请保留输入并重新核对采用");
}
export function reverseStayMatches(stay: StationStay, source: ReceivingSource, enterpriseId: string) {
  const transfer = stay.reverseTransfer;
  return Boolean(transfer && !stay.projectTransfer && stay.operatorEnterpriseId === enterpriseId && stay.waybillId === source.waybill.waybillId
    && transfer.sourceEnterpriseId === source.waybill.sourceEnterpriseId && transfer.receiverEnterpriseId === enterpriseId
    && sameReverseExecution(transfer.source, source.waybill.sourceExecution) && sameReverseExecution(transfer.receiver, source.options.receiverExecution)
    && stay.node.id === source.options.node.id && stay.node.version === source.options.node.version);
}
export async function readReverseTaskPreparation(request: Request, enterpriseId: string, stayId: string, process: "unload" | "load", outboundWaybillId?: string, signal?: AbortSignal) {
  const value = ReverseStationTaskPreparation.parse(await request(`/enterprises/${Id.parse(enterpriseId)}/reverse-station-task-preparation/${Id.parse(stayId)}`,
    { signal, params: { process, ...(outboundWaybillId ? { outboundWaybillId: Id.parse(outboundWaybillId) } : {}) } }));
  if (value.stayId !== stayId || value.process !== process || value.outboundWaybillId !== (outboundWaybillId ?? null)
    || !sameReverseBatch(value.sourceExecution, value.receiverExecution)) throw new Error("原逆向作业准备与存储、工序或下段运单不符");
  return value;
}
export function assertTaskPreparationUnchanged(observed: TaskPreparation, current: TaskPreparation) {
  const selectedRevision = (value: TaskPreparation) => value.outboundWaybills.find(row => row.id === value.outboundWaybillId)?.revision;
  if (observed.stayId !== current.stayId || observed.stayRevision !== current.stayRevision || observed.stationId !== current.stationId
    || observed.stationRevision !== current.stationRevision || observed.process !== current.process || observed.outboundWaybillId !== current.outboundWaybillId
    || selectedRevision(observed) !== selectedRevision(current) || !sameReverseExecution(observed.sourceExecution, current.sourceExecution)
    || !sameReverseExecution(observed.receiverExecution, current.receiverExecution)) throw new Error("原存储、场站或下段执行版本已变化，请重新核对采用");
}
