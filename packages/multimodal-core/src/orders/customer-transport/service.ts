/** 在一次原只读执行内复用客户合同权、正向运单及可选唯一项目账；单据与保管状态不等于最终签收。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { PlanSegment } from "../../transport-plans/contracts";
import { contractFlowIds } from "../../transport-plans/project-rules";
import type { MultimodalWaybillsService } from "../../waybills/service";
import type { Waybill } from "../../waybills/contracts";
import type { Order } from "../contracts";
import { expectedOrderRevision } from "../context";
import type { OrdersContext } from "../ports";
import type { MultimodalOrdersService } from "../service";
import { CustomerTransportOrderParams, CustomerTransportProgress, CustomerTransportQuery } from "./contracts";
import { CustomerProjectCargo } from "./contracts";
import { ProjectCargoLedger } from "../../transport-plans/project-contracts";
import type { ProjectPlansCargo } from "../../transport-plans/project-cargo";

type Store = Pick<MultimodalRepository, "orders" | "transportPlans">;
type TransportReadContext = OrdersContext & Parameters<MultimodalWaybillsService["workflow"]["readBasisIn"]>[0];
const unavailable = (): never => { throw new MultimodalError("state_conflict", "本合同的原运输进度暂无法核对"); };
const denied = (): never => { throw new MultimodalError("denied", "仅当前获权货主可读取本运输合同进度"); };
const segmentView = ({ id, title, mode, departureFrom, departureUntil, arrivalUntil }: PlanSegment) => ({ id, title, mode, departureFrom, departureUntil, arrivalUntil });
const visible = (bill: Waybill) => !bill.reverseExecution && bill.state !== "draft" && bill.state !== "deleted"
  && (bill.state !== "cancelled" || bill.assignedAt !== null);

/** 正向合同计划和项目共同计划各有原当前指针。项目段只取本合同绑定的原批次。 */
async function currentPlan(store: Store, order: Order): Promise<CustomerTransportProgress["currentPlan"]> {
  if (!order.projectScope) {
    const plans = (await store.transportPlans.records(order.id, "plan")).filter(value => value.state === "confirmed");
    if (plans.length > 1) return unavailable();
    const plan = plans[0];
    if (!plan) return null;
    if (plan.tenantId !== order.tenantId || plan.orderId !== order.id || plan.enterpriseId !== order.enterpriseId || !plan.confirmedAt
      || plan.quoteId !== order.quoteId || plan.quoteVersion !== order.quoteVersion || plan.orderRevision > order.revision
      || new Set(plan.segments.map(value => value.id)).size !== plan.segments.length) return unavailable();
    return { id: plan.id, version: plan.version, segments: plan.segments.map(segmentView) };
  }
  const scope = order.projectScope, project = await store.orders.project(scope.projectId);
  if (!project || project.id !== scope.projectId || project.tenantId !== order.tenantId || project.requesterUserId !== order.customerUserId
    || !project.contractIds.includes(order.id) || project.mode !== scope.mode) return unavailable();
  const plans = (await store.transportPlans.projects.records(project.id, "plan")).filter(value => value.state === "confirmed");
  if (plans.length > 1) return unavailable();
  const plan = plans[0];
  if (!plan) return null;
  if (plan.projectId !== project.id || plan.tenantId !== order.tenantId || plan.configurationRevision !== project.configurationRevision
    || !project.modeLockedAt || !plan.confirmedAt) return unavailable();
  const bindings = plan.bindings.filter(value => value.orderId === order.id), binding = bindings[0];
  if (!binding) return null;
  if (bindings.length !== 1 || binding.scopeId !== scope.scopeId || binding.scopeRevision !== scope.scopeRevision
    || binding.quoteId !== order.quoteId || binding.quoteVersion !== order.quoteVersion || binding.orderRevision > order.revision) return unavailable();
  const ids = new Set(contractFlowIds(plan, order.id));
  const flows = plan.flows.filter(value => ids.has(value.id));
  const segmentIds = new Set(flows.map(value => value.segmentId)), segments = plan.segments.filter(value => segmentIds.has(value.id));
  if (ids.size !== binding.flowIds.length || flows.length !== ids.size || !segments.length || segments.length !== segmentIds.size
    || plan.bindings.some(value => value.orderId !== order.id && value.flowIds.some(id => ids.has(id)))
    || scope.service.category !== "full_transport" && segments.some(segment => segment.id !== scope.service.segmentId)) return unavailable();
  return { id: plan.id, version: plan.version, segments: segments.map(segmentView) };
}

export class CustomerOrderTransportService {
  constructor(private readonly execution: Pick<MultimodalExecution, "run">, private readonly orders: Pick<MultimodalOrdersService, "assertReadIn">,
    private readonly waybills: Pick<MultimodalWaybillsService["workflow"], "readBasisIn">,
    private readonly projectCargo?: Pick<ProjectPlansCargo, "ledgerIn">) {}

  read(principal: CorePrincipal, orderId: string, input: unknown): Promise<CustomerTransportProgress> {
    const { id } = CustomerTransportOrderParams.parse({ id: orderId }), query = CustomerTransportQuery.parse(input);
    if (principal.audience !== "client") return denied();
    return this.execution.run({ principal, permission: "orders:self", purpose: "business", write: false },
      (store, access) => this.readIn({ principal, store, access }, id, query));
  }

  /** 任务已持有原事务时参加同一次读取，不二次进入执行器或重新取得主体。 */
  async readIn(context: TransportReadContext, orderId: string, input: unknown): Promise<CustomerTransportProgress> {
    const { id } = CustomerTransportOrderParams.parse({ id: orderId }), query = CustomerTransportQuery.parse(input);
    const { principal, store, access } = context;
    if (principal.audience !== "client" || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId) return denied();
    const order = await store.orders.get("order", id);
    if (!order || order.id !== id || order.tenantId !== principal.tenantId || order.kind !== "transport")
      throw new MultimodalError("not_found", "原运输合同不存在或不可见");
    await this.orders.assertReadIn(context, { kind: "order", value: order }, "customer");
    expectedOrderRevision(order, query.expectedOrderRevision);
    const plan = await currentPlan(store, order), bills = await store.waybills.waybills({ orderId: order.id });
    if (bills.some(value => value.orderId !== order.id || value.tenantId !== order.tenantId || value.enterpriseId !== order.enterpriseId)
      || new Set(bills.map(value => value.id)).size !== bills.length) return unavailable();
    // 原查询只选本合同，过滤后再计数分页；隐藏草稿和逆向单不会泄露在总数里。
    const selected = bills.filter(visible).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
    const rows = [];
    for (const bill of selected.slice(query.offset, query.offset + query.limit)) {
      // 旧运单留在其保存时的准确段。换当前计划不把旧运单嫁接到新段。
      const basis = await this.waybills.readBasisIn(context, bill).catch(error => {
        if (error instanceof MultimodalError) return unavailable();
        throw error;
      });
      if (basis.reverse || basis.order.id !== order.id || basis.order.tenantId !== order.tenantId || basis.order.enterpriseId !== order.enterpriseId
        || basis.order.customerId !== order.customerId || basis.order.customerUserId !== order.customerUserId || basis.order.revision !== order.revision
        || basis.plan.id !== bill.planId || basis.segment.id !== bill.segmentId || basis.segment.mode !== bill.mode
        || !basis.plan.flows.some(flow => flow.id === bill.flowId && flow.segmentId === basis.segment.id)) return unavailable();
      rows.push({ id: bill.id, number: bill.number, state: bill.state, planId: basis.plan.id, planVersion: basis.plan.version,
        segmentId: basis.segment.id, segmentTitle: basis.segment.title, mode: bill.mode,
        loadedAt: bill.loadedAt, departedAt: bill.departedAt, arrivedAt: bill.arrivedAt });
    }
    let projectCargo: CustomerProjectCargo | undefined;
    if (query.expectedProjectRevision !== undefined) {
      // 先有原本人合同读取权，才在同一Native消费唯一项目账，不能借企业账读取方法提升客户权限。
      const scope = order.projectScope, project = scope ? await store.orders.project(scope.projectId) : undefined;
      if (!this.projectCargo || !scope || !project || project.id !== scope.projectId || project.tenantId !== principal.tenantId
        || project.requesterUserId !== principal.subjectId || !project.contractIds.includes(order.id) || project.mode !== scope.mode
        || project.configurationRevision !== scope.configurationRevision) return unavailable();
      if (project.revision !== query.expectedProjectRevision)
        throw new MultimodalError("revision_conflict", "原货主项目修订已变化，请重新读取");
      const ledger = ProjectCargoLedger.parse(await this.projectCargo.ledgerIn(context, project.id));
      if (ledger.projectId !== project.id || ledger.projectRevision !== project.revision || ledger.balances.length !== project.cargo.length
        || new Set(ledger.balances.map(value => value.lineId)).size !== ledger.balances.length
        || ledger.balances.some(value => !project.cargo.some(line => line.lineId === value.lineId && line.unit === value.unit))) return unavailable();
      const currentProject = await store.orders.project(project.id);
      if (!currentProject || currentProject.tenantId !== project.tenantId || currentProject.requesterUserId !== principal.subjectId
        || currentProject.configurationRevision !== project.configurationRevision || currentProject.mode !== project.mode
        || JSON.stringify(currentProject.contractIds) !== JSON.stringify(project.contractIds)) return unavailable();
      if (currentProject.revision !== project.revision)
        throw new MultimodalError("revision_conflict", "原货主项目修订已变化，请重新读取");
      projectCargo = CustomerProjectCargo.parse({ projectId: project.id, projectRevision: project.revision, balances: ledger.balances,
        quantityBasis: "original_project_physical_ledger" });
    }
    const current = await store.orders.get("order", id);
    if (!current || current.id !== order.id || current.enterpriseId !== order.enterpriseId || current.customerId !== order.customerId
      || current.customerUserId !== order.customerUserId || current.kind !== "transport") return denied();
    await this.orders.assertReadIn(context, { kind: "order", value: current }, "customer");
    expectedOrderRevision(current, order.revision);
    return CustomerTransportProgress.parse({ orderId: id, orderRevision: order.revision, currentPlan: plan, waybills: rows,
      totalWaybills: selected.length, ...(projectCargo ? { projectCargo } : {}) });
  }
}
