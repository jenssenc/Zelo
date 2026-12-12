/** 交出选择保留当次原预留和运单版本；只读复核不能替代原服务的事务校验。 */
import { ProjectHandoverPreparation, MULTIMODAL_PROJECT_HANDOVER_HTTP } from "../../src/project-handover-contracts";
import { ReverseSendingOptions } from "../../src/handovers/contracts";
import { isReverseHandoverExecution } from "../../src/handovers/execution-contracts";
import type { Waybill } from "../../src/waybills/contracts";
import { executionKey, type CoreRequest } from "./project-selection";
type Preparation = ReturnType<typeof ProjectHandoverPreparation.parse> | ReturnType<typeof ReverseSendingOptions.parse>;
type Target = Preparation["rows"][number];
export const projectDestinationKey = (page: Preparation, target: Target) => JSON.stringify([page.waybillId, page.waybillRevision, target.id, target.revision,
  target.receiverEnterpriseId, target.receiverCommissionId, isReverseHandoverExecution(target.receiverExecution) ? JSON.stringify(target.receiverExecution) : executionKey(target.receiverExecution)]);
export async function readProjectSending(request: CoreRequest, enterpriseId: string, waybillId: string, offset: number, signal?: AbortSignal, reverse = false) {
  const route = MULTIMODAL_PROJECT_HANDOVER_HTTP.projectHandoverPreparation;
  const schema = reverse ? ReverseSendingOptions : ProjectHandoverPreparation;
  const result = schema.parse(await request(reverse ? `/enterprises/${enterpriseId}/reverse-handover-preparation/${waybillId}` : `/${route.path.replace(":enterpriseId", enterpriseId).replace(":id", waybillId)}`,
    { signal, params: { offset, limit: 20 } }));
  if (result.waybillId !== waybillId) throw new Error("原交出准备与当前运单不符"); return result;
}
export async function verifyProjectSending(request: CoreRequest, enterpriseId: string, waybill: Waybill, selectedKey: unknown, offset: number) {
  if (!(waybill.projectExecution || waybill.reverseExecution) || waybill.operatorEnterpriseId !== enterpriseId || waybill.state !== "arrived") throw new Error("须沿本企业已到达的原项目运单交出");
  const page = await readProjectSending(request, enterpriseId, waybill.id, offset, undefined, Boolean(waybill.reverseExecution));
  const target = page.rows.find(row => projectDestinationKey(page, row) === selectedKey);
  if (!target || page.waybillRevision !== waybill.revision) throw new Error("原运单或接收预留版本已变化，请重新选择");
  const reference = target.receiverExecution;
  if (isReverseHandoverExecution(reference) ? !waybill.reverseExecution || reference.planId !== waybill.reverseExecution.planId
    || reference.planVersion !== waybill.reverseExecution.planVersion || reference.pickupId !== waybill.reverseExecution.pickupId
    || reference.sourceHash !== waybill.reverseExecution.sourceHash || target.receiverCommissionId !== (reference.commission?.id ?? null)
    : !waybill.projectExecution || reference.projectId !== waybill.projectExecution.projectId
      || target.receiverCommissionId !== (reference.basis.kind === "commission" ? reference.basis.id : null))
    throw new Error("原运单或接收预留版本已变化；输入仍保留，请重新核对并选择");
  return { stationStayId: target.id, receiverEnterpriseId: target.receiverEnterpriseId, receiverCommissionId: target.receiverCommissionId,
    receiverExecution: target.receiverExecution, expectedWaybillRevision: page.waybillRevision };
}
