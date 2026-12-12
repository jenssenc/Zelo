/** 页面只核原执行引用和已观察版本；当前权限、数量与同事务提交始终由原Core裁定。 */
import { z } from "zod";
import type { useCoreRequest } from "@rental-os/platform-admin/core";
import { Id } from "../../src/enterprise-contracts";
import { ProjectReceivingOptions, ProjectReceivingQuery } from "../../src/handovers/contracts";
import { MULTIMODAL_HANDOVERS_HTTP } from "../../src/handovers/http";
import { ProjectExecutionReference } from "../../src/transport-plans/project-execution-contracts";
import { TransportReference, TransportRevision } from "../../src/transport-resources/contracts";
export type CoreRequest = ReturnType<typeof useCoreRequest>["request"];
export type ReceivingCandidate = z.infer<typeof ProjectReceivingOptions>["rows"][number];
export const ProjectReceivingSelection = z.object({ waybillId: Id, receiverExecution: ProjectExecutionReference,
  observed: z.object({ waybillRevision: TransportRevision, sourceExecution: ProjectExecutionReference, sourceEnterpriseId: Id,
    node: TransportReference, offset: ProjectReceivingQuery.shape.offset, limit: ProjectReceivingQuery.shape.limit }).strict().optional() }).strict();
export type ProjectReceivingSelection = z.infer<typeof ProjectReceivingSelection>;
export const executionKey = (ref: ProjectExecutionReference) => JSON.stringify([ref.projectId, ref.orderId, ref.planId, ref.planVersion, ref.flowId,
  ref.basis.kind, ref.basis.kind === "commission" ? ref.basis.id : null, ref.basis.kind === "commission" ? ref.basis.version : null]);
export const executionLabel = (ref: ProjectExecutionReference) => ref.basis.kind === "commission"
  ? `委托 ${ref.basis.id} · 版本 ${ref.basis.version}` : "直接合同执行";
export function receivingQuery(ref: ProjectExecutionReference, offset = 0, limit = 20) {
  return ProjectReceivingQuery.parse({ orderId: ref.orderId, planId: ref.planId, flowId: ref.flowId, offset, limit,
    ...(ref.basis.kind === "commission" ? { commissionId: ref.basis.id } : {}) });
}
export async function readProjectReceiving(request: CoreRequest, enterpriseId: string, ref: ProjectExecutionReference, offset = 0, limit = 20, signal?: AbortSignal) {
  const route = MULTIMODAL_HANDOVERS_HTTP.handoversProjectReceiving;
  const result = ProjectReceivingOptions.parse(await request(`/${route.path.replace(":enterpriseId", Id.parse(enterpriseId)).replace(":id", ref.projectId)}`,
    { signal, params: receivingQuery(ref, offset, limit) }));
  if (executionKey(result.receiverExecution) !== executionKey(ref) || result.rows.some(row => row.sourceExecution.projectId !== ref.projectId))
    throw new Error("原接收执行版本已变化，请核对本方合同或委托后重新选择");
  return result;
}
export function receivingSelection(page: z.infer<typeof ProjectReceivingOptions>, row: ReceivingCandidate, offset: number, limit = 20): ProjectReceivingSelection {
  return ProjectReceivingSelection.parse({ waybillId: row.waybillId, receiverExecution: page.receiverExecution,
    observed: { waybillRevision: row.waybillRevision, sourceExecution: row.sourceExecution, sourceEnterpriseId: row.sourceEnterpriseId, node: page.node, offset, limit } });
}
export async function verifyProjectReceiving(request: CoreRequest, enterpriseId: string, raw: unknown, node: z.infer<typeof TransportReference>) {
  const selected = ProjectReceivingSelection.parse(raw);
  if (!selected.observed) throw new Error("请核对并采用原接收关系的当前来源版本");
  const { offset, limit } = selected.observed, page = await readProjectReceiving(request, enterpriseId, selected.receiverExecution, offset, limit);
  const row = page.rows.find(value => value.waybillId === selected.waybillId);
  if (!row || JSON.stringify(receivingSelection(page, row, offset, limit)) !== JSON.stringify(selected))
    throw new Error("原运单或接收关系已变化；输入仍保留，请重新核对并选择");
  if (page.node.id !== node.id || page.node.version !== node.version) throw new Error("接收节点与所选场站的公共节点版本不符");
  return { waybillId: selected.waybillId, receiverExecution: selected.receiverExecution,
    receiverCommissionId: selected.receiverExecution.basis.kind === "commission" ? selected.receiverExecution.basis.id : null };
}
