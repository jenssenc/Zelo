/** 货主项目按原项目及合同复权；普通总览可复用原交付与用箱，任务仍只读原运踪。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { CargoTrackingPage } from "../../handovers/containers/contracts";
import type { ContainerTracking } from "../../handovers/containers/tracking";
import { CustomerContainerUsage } from "../../handovers/container-usage/customer-contracts";
import type { MultimodalExecution } from "../../service";
import type { Order } from "../contracts";
import type { TransportProject } from "../project-contracts";
import type { MultimodalOrdersService } from "../service";
import { CUSTOMER_PROJECT_CONTRACT_LIMIT as pageSize, CUSTOMER_PROJECT_PREVIEW_LIMIT as previewSize,
  CustomerProjectTransportProgress, CustomerProjectTransportOverview, CustomerProjectTransportQuery, CustomerProjectTrackingPoint,
  type CustomerProjectContractUsage } from "./project-progress-contracts";
import type { CustomerOrderTransportService } from "./service";

export type CustomerProjectTransportContext = Parameters<CustomerOrderTransportService["readIn"]>[0] & Parameters<ContainerTracking["in"]>[0];
type Context = CustomerProjectTransportContext;
export interface CustomerProjectUsageSource {
  readIn(context: CustomerProjectTransportContext, orderId: string): Promise<CustomerContainerUsage>;
}
const denied = () => new MultimodalError("not_found", "原运输项目不存在或不可见");
const incomplete = () => new MultimodalError("state_conflict", "项目原合同或运踪记录暂无法核对");
const stale = () => new MultimodalError("revision_conflict", "项目合同已有变化，请重新打开项目运踪");
const checkedContract = (order: Order | null | undefined, project: TransportProject, id: string) => {
  if (!order || order.id !== id || order.tenantId !== project.tenantId || order.customerUserId !== project.requesterUserId
    || order.kind !== "transport" || !order.acceptedQuote || order.projectScope?.projectId !== project.id
    || order.projectScope.configurationRevision !== project.configurationRevision || order.projectScope.mode !== project.mode
    || order.state !== "customer_confirmed" && order.state !== "cancelled") throw incomplete();
  return order as Order & { state: "customer_confirmed" | "cancelled" };
};
const usageRank = { return_rejected: 0, awaiting_receipt: 1, in_use: 2, returned: 3 };

export class CustomerProjectTransportService {
  constructor(private readonly execution: Pick<MultimodalExecution, "run">,
    private readonly orders: Pick<MultimodalOrdersService, "assertReadIn" | "workflow" | "projects">,
    private readonly progress: Pick<CustomerOrderTransportService, "readIn">,
    private readonly tracking: Pick<ContainerTracking, "in" | "authorizeOriginalPointsIn">,
    private readonly usage?: CustomerProjectUsageSource) {}

  read(principal: CorePrincipal, projectId: string, input: unknown): Promise<CustomerProjectTransportOverview> {
    if (principal.audience !== "client") throw denied();
    return this.execution.run({ principal, permission: "orders:self", purpose: "business", write: false }, async (store, access) =>
      CustomerProjectTransportOverview.parse(await this.collectIn({ principal, store, access }, projectId, input, this.usage)));
  }

  private async projectIn(context: Context, id: string) {
    const project = await context.store.orders.project(id);
    if (!project || project.id !== id || project.tenantId !== context.principal.tenantId
      || project.requesterUserId !== context.principal.subjectId) throw denied();
    this.orders.workflow.customer(context, project.requesterUserId);
    return project;
  }

  private async readable(context: Context, order: Order) {
    try { await this.orders.assertReadIn(context, { kind: "order", value: order }, "customer"); return true; }
    catch (error) {
      if (error instanceof MultimodalError && (error.code === "denied" || error.code === "not_found")) return false;
      throw error;
    }
  }

  /** 只核当前项目及原结果各合同的读权；历史成果不要求今天的业务修订等于执行时修订。 */
  async authorizeIn(context: Context, id: string, contracts: readonly { orderId: string; pointIds: readonly string[] }[] = []) {
    if (context.principal.audience !== "client") throw denied();
    const project = await this.projectIn(context, Id.parse(id));
    if (contracts.length > pageSize || new Set(contracts.map(row => row.orderId)).size !== contracts.length) throw denied();
    for (const { orderId, pointIds } of contracts) {
      if (!project.contractIds.includes(orderId)) throw denied();
      const order = checkedContract(await context.store.orders.get("order", orderId), project, orderId);
      if (!await this.readable(context, order)) throw denied();
      const scope = await this.orders.projects.contractScopeIn(context, order);
      if (scope.source !== "customer_confirmed" || scope.project.id !== project.id) throw denied();
      await this.tracking.authorizeOriginalPointsIn(context, orderId, pointIds);
    }
    const current = await this.projectIn(context, project.id);
    if (current.revision !== project.revision) throw stale();
    return { projectId: current.id, revision: current.revision };
  }

  /** T05 项目运行与原结果继续限于原运踪，不读取箱归还或合同费用。 */
  async readIn(context: Context, id: string, input: unknown): Promise<CustomerProjectTransportProgress> {
    return CustomerProjectTransportProgress.parse(await this.collectIn(context, id, input));
  }

  private async usageIn(context: Context, order: Order, source: CustomerProjectUsageSource): Promise<CustomerProjectContractUsage> {
    let candidate: unknown;
    try { candidate = await source.readIn(context, order.id); }
    catch (error) {
      if (error instanceof MultimodalError && error.code === "state_conflict") return { status: "unavailable" };
      throw error;
    }
    const result = CustomerContainerUsage.safeParse(candidate);
    if (!result.success || result.data.orderId !== order.id) return { status: "unavailable" };
    const observed = result.data;
    if (observed.orderRevision !== order.revision) throw stale();
    const { status, delivery, rows } = observed;
    if (status === "available" ? !rows.length || new Set(rows.map(row => row.id)).size !== rows.length : rows.length > 0)
      return { status: "unavailable" };
    if (status === "not_agreed") return { status, delivery };
    const agreedUseCharges = order.acceptedQuote?.terms.containerReturnTerms?.some(term => term.responsibility !== "return") ?? false;
    if (status === "awaiting_original_records") return { status, delivery, agreedUseCharges };
    const counts = { in_use: 0, awaiting_receipt: 0, return_rejected: 0, returned: 0 };
    for (const row of rows) counts[row.state]++;
    const boxes = [...rows].sort((a, b) => usageRank[a.state] - usageRank[b.state] || a.dueAt.localeCompare(b.dueAt) || a.id.localeCompare(b.id))
      .slice(0, previewSize).map(({ id, box, state, dueAt, returnStation }) => ({ id, box, state, dueAt, returnStation }));
    return { status, delivery, agreedUseCharges, observed: counts, boxes };
  }

  private async collectIn(context: Context, id: string, input: unknown, usage?: CustomerProjectUsageSource) {
    const projectId = Id.parse(id), query = CustomerProjectTransportQuery.parse(input);
    const project = await this.projectIn(context, projectId), ids = project.contractIds;
    if (query.expectedProjectRevision !== undefined && query.expectedProjectRevision !== project.revision) throw stale();
    if (new Set(ids).size !== ids.length || ids.length && !project.modeLockedAt) throw incomplete();
    const rows = [];
    for (const orderId of ids.slice(query.offset, query.offset + pageSize)) {
      const order = checkedContract(await context.store.orders.get("order", orderId), project, orderId);
      if (!await this.readable(context, order)) continue;
      const scope = await this.orders.projects.contractScopeIn(context, order);
      if (scope.source !== "customer_confirmed" || scope.project.id !== projectId || scope.project.revision !== project.revision) throw stale();
      const progress = await this.progress.readIn(context, orderId, { expectedOrderRevision: order.revision, offset: 0, limit: previewSize });
      const tracking = CargoTrackingPage.parse(await this.tracking.in(context, { orderId, offset: 0, limit: previewSize }, undefined, "latest"));
      if (progress.orderId !== orderId || progress.orderRevision !== order.revision || tracking.orderId !== orderId
        || progress.waybills.length !== Math.min(progress.totalWaybills, previewSize)
        || tracking.points.length !== Math.min(tracking.total, previewSize)) throw incomplete();
      let containerUsage: CustomerProjectContractUsage | undefined;
      if (usage) try { containerUsage = await this.usageIn(context, order, usage); }
      catch (error) {
        // 源读取发现本合同撤权，不返回已经读取到的履约或运踪。
        if (error instanceof MultimodalError && (error.code === "denied" || error.code === "not_found")) continue;
        throw error;
      }
      rows.push({ order, number: order.internalNumber, state: order.state, progress, ...(containerUsage ? { containerUsage } : {}), tracking: {
        connectionStatus: tracking.connectionStatus, total: tracking.total,
        points: tracking.points.map(({ authorizedSourceIds: _sources, coordinates: _raw, target: _target, revision: _revision, ...point }) =>
          CustomerProjectTrackingPoint.parse(point))
      } });
    }
    // 翻页定位绑定原项目修订；每行返回前再验本合同，撤权后不返回先前读到的资料。
    const current = await this.projectIn(context, projectId);
    if (current.revision !== project.revision || current.contractIds.length !== ids.length
      || current.contractIds.some((value, index) => value !== ids[index])) throw stale();
    const visible = [];
    for (const { order, ...row } of rows) {
      const fresh = checkedContract(await context.store.orders.get("order", order.id), current, order.id);
      if (!await this.readable(context, fresh)) continue;
      if (fresh.revision !== order.revision || fresh.enterpriseId !== order.enterpriseId || fresh.customerId !== order.customerId) throw stale();
      visible.push(row);
    }
    return { projectId, projectRevision: project.revision, number: project.number, mode: project.mode,
      offset: query.offset, previousOffset: query.offset === 0 ? null : query.offset - pageSize,
      nextOffset: query.offset + pageSize < ids.length ? query.offset + pageSize : null, rows: visible };
  }
}
