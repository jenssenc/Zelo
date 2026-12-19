/** 只从当前获权请车的原委托定位既有详情；目标页面仍按当前企业重新核权，配车不代表已建单或实装。 */
import type { z } from "zod";
import type { RailwayRequestView } from "../../src/waybills/rail-requests/contracts";

export function railwayCommissionOrigin(view: z.infer<typeof RailwayRequestView>, enterpriseId: string, tenantId: string | undefined):
  { pageId: "transport-plans-detail" | "transport-plans-received"; params: Record<string, string> } | undefined {
  const request = view.request, execution = request?.origin.execution, source = request?.source;
  if (!tenantId || !source || execution?.kind !== "commission" || source.tenantId !== tenantId
    || source.operatorEnterpriseId !== enterpriseId || view.orderId !== source.orderId || execution.orderId !== source.orderId
    || execution.orderRevision !== source.orderRevision || execution.planId !== source.planId
    || execution.planVersion !== source.planVersion || execution.flowId !== source.flowId) return;
  return source.enterpriseId === enterpriseId
    ? { pageId: "transport-plans-detail", params: { enterpriseId, kind: "commission", recordId: execution.commissionId } }
    : { pageId: "transport-plans-received", params: { enterpriseId, recordId: execution.commissionId } };
}
