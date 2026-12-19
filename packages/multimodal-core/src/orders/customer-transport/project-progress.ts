/** 货主项目先核原项目归属，再逐合同走原合同读权和原装载运踪；没有项目级签收推断。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { CargoTrackingPage } from "../../handovers/containers/contracts";
import type { ContainerTracking } from "../../handovers/containers/tracking";
import type { MultimodalExecution } from "../../service";
import type { Order } from "../contracts";
import type { TransportProject } from "../project-contracts";
import type { MultimodalOrdersService } from "../service";
import { CUSTOMER_PROJECT_CONTRACT_LIMIT as pageSize, CUSTOMER_PROJECT_PREVIEW_LIMIT as previewSize,
  CustomerProjectTransportProgress, CustomerProjectTransportQuery, CustomerProjectTrackingPoint } from "./project-progress-contracts";
import type { CustomerOrderTransportService } from "./service";

type Context = Parameters<CustomerOrderTransportService["readIn"]>[0] & Parameters<ContainerTracking["in"]>[0];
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

export class CustomerProjectTransportService {
  constructor(private readonly execution: Pick<MultimodalExecution, "run">,
    private readonly orders: Pick<MultimodalOrdersService, "assertReadIn" | "workflow" | "projects">,
    private readonly progress: Pick<CustomerOrderTransportService, "readIn">,
    private readonly tracking: Pick<ContainerTracking, "in" | "authorizeOriginalPointsIn">) {}

  read(principal: CorePrincipal, projectId: string, input: unknown) {
    if (principal.audience !== "client") throw denied();
    return this.execution.run({ principal, permission: "orders:self", purpose: "business", write: false },
      (store, access) => this.readIn({ principal, store, access }, projectId, input));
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

  async readIn(context: Context, id: string, input: unknown) {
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
      rows.push({ order, number: order.internalNumber, state: order.state, progress, tracking: {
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
    return CustomerProjectTransportProgress.parse({ projectId, projectRevision: project.revision, number: project.number, mode: project.mode,
      offset: query.offset, previousOffset: query.offset === 0 ? null : query.offset - pageSize,
      nextOffset: query.offset + pageSize < ids.length ? query.offset + pageSize : null, rows: visible });
  }
}
