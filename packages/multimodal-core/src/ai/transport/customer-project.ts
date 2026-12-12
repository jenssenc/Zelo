/** 复用原本人项目和逐合同客户投影；不读取企业采购账，不合计跨币种金额，不把配置或计划当作实际交付。 */
import type { z } from "zod";
import { MultimodalError } from "../../contracts";
import { ProjectLookup } from "../../orders/project-contracts";
import { CustomerOrderDocument } from "../../orders/projections";
import { CustomerTransportProgress } from "../../orders/customer-transport/contracts";
import type { CustomerProjectExplainInput } from "./contracts";
import type { TransportToolCall } from "./ports";

const denied = (message: string): never => { throw new MultimodalError("denied", message); };
const unavailable = (message: string): never => { throw new MultimodalError("state_conflict", message); };

type CustomerProjectReadCall = Pick<TransportToolCall, "principal" | "signal" | "revalidate"> & { services: {
  orders: { projects: Pick<TransportToolCall["services"]["orders"]["projects"], "lookup">; get: TransportToolCall["services"]["orders"]["get"] };
  customerTransport?: TransportToolCall["services"]["customerTransport"];
} };
export async function explainCustomerProject(input: z.infer<typeof CustomerProjectExplainInput>, call: CustomerProjectReadCall,
  maxSourceRows: number, physicalCargo = false) {
  if (call.principal.audience !== "client") return denied("本人项目说明须由原客户Task读取");
  const readProject = async () => {
    const lookup = ProjectLookup.parse(await call.services.orders.projects.lookup(call.principal, input.shareId));
    if (lookup.status !== "configured") return unavailable("原份额尚无已确认项目；历史单主承运沿原合同说明读取");
    const project = lookup.project;
    if (project.tenantId !== call.principal.tenantId || project.requesterUserId !== call.principal.subjectId)
      return denied("原项目与当前本人客户范围不符");
    if (project.revision !== input.expectedProjectRevision)
      throw new MultimodalError("revision_conflict", "原项目修订已变化，请重新读取");
    if (new Set(project.contractIds).size !== project.contractIds.length) return unavailable("原项目合同引用重复，不能生成错误分页");
    return project;
  };
  const project = await readProject(), limit = Math.min(input.limit, maxSourceRows);
  const summary = { kind: input.kind, shareId: input.shareId, projectId: project.id, revision: project.revision,
    configurationRevision: project.configurationRevision, number: project.number, mode: project.mode, state: project.state,
    cargoLineCount: project.cargo.length, segmentCount: project.segments.length, scopeCount: project.scopes.length,
    contractCount: project.contractIds.length, sourceUpdatedAt: project.updatedAt,
    coordinator: project.coordinator ? { enterpriseId: project.coordinator.enterpriseId, scope: project.coordinator.scope,
      validFrom: project.coordinator.validFrom, validUntil: project.coordinator.validUntil,
      response: project.coordinator.response ? { decision: project.coordinator.response.decision,
        projectRevision: project.coordinator.response.projectRevision, respondedAt: project.coordinator.response.respondedAt } : null } : null,
    observed: "original_core", scope: "customer_owned_project",
    fulfillmentBoundary: "项目配置、合同与实际履约分别记录；不合计跨币种金额，分段完成不代表整个项目交付" };
  let detail;
  if (input.section === "summary") detail = {};
  else if (input.section === "cargo" && physicalCargo) {
    const orderId = project.contractIds[0];
    if (!orderId || !call.services.customerTransport) return unavailable("当前Task的原本人项目货物参加者尚未装配");
    call.signal.throwIfAborted(); await call.revalidate();
    const document = CustomerOrderDocument.parse(await call.services.orders.get(call.principal, "order", orderId, "customer"));
    if (document.kind !== "order" || document.value.kind !== "transport" || document.value.customerUserId !== project.requesterUserId
      || document.value.tenantId !== project.tenantId || document.value.projectScope?.projectId !== project.id)
      return denied("原合同不是本次货主项目的运输来源");
    const order = document.value;
    call.signal.throwIfAborted(); await call.revalidate();
    const progress = CustomerTransportProgress.parse(await call.services.customerTransport.read(call.principal, order.id,
      { expectedOrderRevision: order.revision, expectedProjectRevision: project.revision, offset: 0, limit: 1 }));
    const cargo = progress.projectCargo;
    if (progress.orderId !== order.id || progress.orderRevision !== order.revision || !cargo || cargo.projectId !== project.id
      || cargo.projectRevision !== project.revision || cargo.balances.length !== project.cargo.length
      || cargo.balances.some(value => !project.cargo.some(line => line.lineId === value.lineId && line.unit === value.unit)))
      return unavailable("原本人项目物理余额缺失或与当前来源不符");
    detail = { quantityBasis: cargo.quantityBasis, sourceOrderId: order.id, sourceOrderRevision: order.revision,
      page: { rows: cargo.balances.slice(input.offset, input.offset + limit), total: cargo.balances.length,
        offset: input.offset, limit, hasMore: input.offset + limit < cargo.balances.length } };
  }
  else if (input.section === "cargo") detail = { quantityBasis: "project_configuration_not_physical_ledger",
    page: { rows: project.cargo.slice(input.offset, input.offset + limit), total: project.cargo.length,
      offset: input.offset, limit, hasMore: input.offset + limit < project.cargo.length } };
  else {
    if (input.section === "plans" && !call.services.customerTransport) return unavailable("当前Task的原本人合同进度服务尚未装配");
    const rows = [];
    for (const orderId of project.contractIds.slice(input.offset, input.offset + limit)) {
      call.signal.throwIfAborted(); await call.revalidate();
      const document = CustomerOrderDocument.parse(await call.services.orders.get(call.principal, "order", orderId, "customer"));
      if (document.kind !== "order") return unavailable("原项目合同读取返回其他类型");
      const order = document.value;
      if (order.id !== orderId || order.tenantId !== project.tenantId || order.customerUserId !== project.requesterUserId
        || order.projectScope && (order.projectScope.projectId !== project.id || order.projectScope.mode !== project.mode)
        || order.kind === "transport" && !order.projectScope) return denied("原合同不属于本次本人项目范围");
      const row = { orderId: order.id, revision: order.revision, number: order.internalNumber, state: order.state,
        enterpriseId: order.enterpriseId, currency: order.currency, scopeId: order.projectScope?.scopeId ?? null, sourceUpdatedAt: order.updatedAt };
      if (input.section === "prices") {
        const quote = order.acceptedQuote;
        rows.push({ ...row, quoteId: quote?.id ?? null, quoteVersion: quote?.version ?? null, totals: quote?.totals ?? null,
          promisedArrivalAt: quote?.promisedArrivalAt ?? null });
      } else if (order.kind !== "transport") rows.push({ ...row, transportProgress: null, boundary: "independent_service_contract" });
      else {
        const progress = CustomerTransportProgress.parse(await call.services.customerTransport!.read(call.principal, order.id,
          { expectedOrderRevision: order.revision, offset: 0, limit: 1 }));
        if (progress.orderId !== order.id || progress.orderRevision !== order.revision
          || progress.waybills.length !== Math.min(1, progress.totalWaybills)) return unavailable("原合同计划进度与本次版本或分页不符");
        rows.push({ ...row, transportProgress: { currentPlan: progress.currentPlan ? { id: progress.currentPlan.id,
          version: progress.currentPlan.version, segmentCount: progress.currentPlan.segments.length } : null,
          totalWaybills: progress.totalWaybills, observedWaybill: progress.waybills[0] ?? null,
          waybillLimit: 1, hasMoreWaybills: progress.totalWaybills > 1 } });
      }
    }
    detail = { page: { rows, total: project.contractIds.length, offset: input.offset, limit,
      hasMore: input.offset + limit < project.contractIds.length } };
  }
  const current = await readProject();
  if (current.id !== project.id || current.configurationRevision !== project.configurationRevision
    || JSON.stringify(current.contractIds) !== JSON.stringify(project.contractIds)) return unavailable("本人项目来源已变化，请重新读取");
  return { ...summary, ...detail };
}
