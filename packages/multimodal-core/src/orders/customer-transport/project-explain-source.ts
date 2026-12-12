/** 项目说明复用普通客户服务的同 Native 参加者；历史成果只核当前访问，不重新计算历史金额或实物。 */
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { explainCustomerProject } from "../../ai/transport/customer-project";
import type { MultimodalOrdersService } from "../service";
import type { CustomerOrderTransportService } from "./service";
import { CustomerProjectExplainInput, CustomerProjectExplainTaskArtifact, CustomerProjectPlanRow, CustomerProjectPriceRow } from "./project-explain-contracts";
type Context = Parameters<CustomerOrderTransportService["readIn"]>[0];
const denied = (): never => { throw new MultimodalError("denied", "当前货主不能读取该项目或成果中的原合同"); };
export function createCustomerProjectExplanationSource(orders: MultimodalOrdersService, progress: CustomerOrderTransportService) {
  async function projectIn(context: Context, shareId: string) {
    if (context.principal.audience !== "client") return denied();
    const lookup = await orders.projects.lookupIn(context, shareId);
    if (lookup.status !== "configured" || lookup.project.tenantId !== context.principal.tenantId
      || lookup.project.requesterUserId !== context.principal.subjectId) return denied();
    return lookup.project;
  }
  async function authorizeIn(context: Context, shareId: string, artifact?: z.infer<typeof CustomerProjectExplainTaskArtifact>) {
    const project = await projectIn(context, shareId);
    if (artifact && (artifact.shareId !== shareId || artifact.projectId !== project.id)) return denied();
    const references: { orderId: string }[] = artifact?.section === "prices" ? CustomerProjectPriceRow.array().parse(artifact.page?.rows)
      : artifact?.section === "plans" ? CustomerProjectPlanRow.array().parse(artifact.page?.rows)
      : artifact?.sourceOrderId ? [{ orderId: artifact.sourceOrderId }] : [];
    if (references.length > 50 || new Set(references.map(row => row.orderId)).size !== references.length) return denied();
    for (const reference of references) {
      const order = await context.store.orders.get("order", reference.orderId);
      if (!order || order.id !== reference.orderId || order.tenantId !== project.tenantId || order.customerUserId !== project.requesterUserId
        || !project.contractIds.includes(order.id) || order.projectScope?.projectId !== project.id) return denied();
      if ("enterpriseId" in reference && reference.enterpriseId !== order.enterpriseId) return denied();
      await orders.assertReadIn(context, { kind: "order", value: order }, "customer");
      if ("transportProgress" in reference) {
        const view = CustomerProjectPlanRow.parse(reference).transportProgress, saved = view?.observedWaybill;
        if (saved) {
          const bill = await context.store.waybills.get("waybill", saved.id);
          if (!bill || bill.orderId !== order.id || bill.tenantId !== project.tenantId || bill.enterpriseId !== order.enterpriseId
            || bill.reverseExecution || bill.state === "draft" || bill.state === "deleted"
            || bill.state === "cancelled" && bill.assignedAt === null) return denied();
        }
      }
      const scope = await orders.projects.contractScopeIn(context, order);
      if (scope.source !== "customer_confirmed" || scope.project.id !== project.id) return denied();
    }
    const current = await projectIn(context, shareId);
    if (current.id !== project.id || current.revision !== project.revision) return denied();
    return { projectId: current.id, revision: current.revision };
  }
  async function readIn(context: Context, raw: unknown, maxSourceRows: number, control: { signal: AbortSignal; revalidate(): Promise<void> }) {
    const value = CustomerProjectExplainInput.parse(raw), principal = context.principal;
    await projectIn(context, value.shareId);
    const samePrincipal = (who: typeof principal) => {
      if (who !== principal) return denied();
    };
    return explainCustomerProject(value, { principal, ...control, services: {
      orders: { projects: { lookup: (who, shareId) => { samePrincipal(who); return orders.projects.lookupIn(context, shareId); } },
        get: (who, kind, id, mode, enterpriseId) => {
          samePrincipal(who); if (kind !== "order" || mode !== "customer" || enterpriseId) return denied();
          return orders.getIn(context, kind, id, mode);
        } },
      customerTransport: { read: (who, orderId, query) => { samePrincipal(who); return progress.readIn(context, orderId, query); } }
    } }, maxSourceRows, true);
  }
  return { readIn, authorizeIn };
}
