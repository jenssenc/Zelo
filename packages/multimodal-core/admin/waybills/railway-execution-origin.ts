/** 从获权请车的原执行引用定位委托或计划；只返回既有页面，目标读取仍由当前企业重新核权。 */
import type { z } from "zod";
import type { RailwayRequestView } from "../../src/waybills/rail-requests/contracts";
import { railwayCommissionOrigin } from "./railway-commission-origin";

type RailwayExecutionOrigin = {
  pageId: "transport-plans-detail" | "transport-plans-received" | "transport-project-plans" | "transport-reverse-plan-detail";
  params: Record<string, string>;
  label: string;
};

export function railwayExecutionOrigin(view: z.infer<typeof RailwayRequestView>, enterpriseId: string, tenantId: string | undefined):
  RailwayExecutionOrigin | undefined {
  const request = view.request, execution = request?.origin.execution, source = request?.source;
  if (!tenantId || !source || !execution || source.tenantId !== tenantId
    || source.operatorEnterpriseId !== enterpriseId || view.orderId !== source.orderId) return;
  if (execution.kind === "commission") {
    const origin = railwayCommissionOrigin(view, enterpriseId, tenantId);
    return origin && { ...origin, label: "原委托与运单" };
  }
  const reference = execution.reference;
  if (reference.orderId !== source.orderId || execution.orderRevision !== source.orderRevision
    || reference.planId !== source.planId || reference.planVersion !== source.planVersion || reference.flowId !== source.flowId) return;
  const commissionId = execution.kind === "project"
    ? execution.reference.basis.kind === "commission" ? execution.reference.basis.id : undefined
    : execution.reference.commission?.id;
  if (commissionId) {
    if (source.commissionRevision === undefined) return;
    return source.enterpriseId === enterpriseId
      ? { pageId: "transport-plans-detail", params: { enterpriseId, kind: "commission", recordId: commissionId }, label: "原委托与运单" }
      : { pageId: "transport-plans-received", params: { enterpriseId, recordId: commissionId }, label: "原委托与运单" };
  }
  if (source.enterpriseId !== enterpriseId || source.commissionRevision !== undefined) return;
  return execution.kind === "project"
    ? { pageId: "transport-project-plans", params: { enterpriseId, projectId: execution.reference.projectId }, label: "原项目计划" }
    : { pageId: "transport-reverse-plan-detail", params: { enterpriseId, recordId: reference.planId }, label: "原逆向计划" };
}
