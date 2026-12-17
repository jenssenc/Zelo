/** 运输执行应用入口；整单方只读本单运单，受托方只取得原委托必要货物，拼载趟次不扩散其他客户资料。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { compare, decimal, exact } from "../billing/decimal";
import { cargoBalances, planConflict, positionAvailability, quantity, sumQuantity } from "../transport-plans/rules";
import { DispatchSummary, WaybillCargoOptions, WaybillDocumentsProjection, WaybillRecordSchema, WaybillTaskSchema, WaybillTasksPage, WaybillTasksQuery, DirectContractTaskQuery, DirectContractTaskSchema, ReverseWaybillTaskQuery, ReverseWaybillTaskSchema,
  TripCapacityOptions, WaybillsQuery, type WaybillRecord, type WaybillRecordKind } from "./contracts";
import { cargoCapacityTargets, overlaps, tripTargets } from "./rules";
import { boxCapacityDraftOptionsIn } from "./box-capacity-source";
import { arrivalRoute, WaybillsWorkflow, waybillDenied } from "./context";
import { WaybillResources } from "./resources";
import { WaybillLifecycle } from "./lifecycle";
import { WaybillTrips } from "./trips";
import { WaybillDocuments } from "./documents";
import { WaybillBookings } from "./bookings";
import { RailwayBookingRequests } from "./rail-requests/service";
import type { WaybillsContext, WaybillsDependencies, WaybillsExecution } from "./ports";
import { contractFlowIds, contractSegmentCargo, projectCargoBalances } from "../transport-plans/project-rules";
import { projectCommissionPlanIn } from "../transport-plans/project-commission";
import { reverseCommissionExecutionReference, reverseExecutionReference } from "../transport-plans/reverse-execution-scope";

function publicExecutionRecord(record: WaybillRecord): WaybillRecord {
  if (record.kind !== "capacity" || !record.value.boxShares) return record;
  const { boxShares: _tripMembership, ...value } = record.value;
  return { kind: "capacity", value };
}

export class MultimodalWaybillsService {
  readonly workflow: WaybillsWorkflow;
  readonly resources: WaybillResources;
  readonly lifecycle: WaybillLifecycle;
  readonly trips: WaybillTrips;
  readonly documents: WaybillDocuments;
  readonly bookings: WaybillBookings;
  readonly railwayRequests: RailwayBookingRequests;
  constructor(execution: WaybillsExecution, dependencies: WaybillsDependencies, clock: () => Date = () => new Date()) {
    this.workflow = new WaybillsWorkflow(execution, dependencies, clock); this.resources = new WaybillResources(this.workflow);
    this.lifecycle = new WaybillLifecycle(this.workflow, this.resources); this.trips = new WaybillTrips(this.workflow, this.resources, this.lifecycle);
    this.documents = new WaybillDocuments(this.workflow); this.bookings = new WaybillBookings(this.workflow);
    this.railwayRequests = new RailwayBookingRequests(this.workflow, this.lifecycle);
  }
  assertReceipt(context: WaybillsContext, receipt: Parameters<WaybillsWorkflow["assertReceipt"]>[1]) { return this.workflow.assertReceipt(context, receipt); }
  async assertReadIn(context: WaybillsContext, enterpriseId: string, record: WaybillRecord) {
    await this.readBasis(context, enterpriseId, record);
  }
  private async readBasis(context: WaybillsContext, enterpriseId: string, record: WaybillRecord) {
    await this.workflow.enterprise(context, enterpriseId, "waybills:read");
    const { value, kind } = record, operator = "operatorEnterpriseId" in value ? value.operatorEnterpriseId : value.enterpriseId;
    if (value.tenantId !== context.access.tenantId || operator !== enterpriseId && !(kind === "waybill" && value.enterpriseId === enterpriseId && value.state !== "draft")) waybillDenied("运输对象不属于当前受权企业");
    if (record.kind === "waybill") return this.workflow.basis(context, record.value, "read");
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: WaybillsContext) => Promise<Result>) {
    return this.workflow.execution.run({ principal, permission: "waybills:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "waybills:read"); return work(context);
    });
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = WaybillsQuery.parse(input);
    if (query.summary && query.kind !== "waybill") planConflict("仅运单可查询调度摘要");
    if (query.from && query.until && Date.parse(query.from) >= Date.parse(query.until)) planConflict("查询时间范围无效");
    return this.read(principal, enterpriseId, async context => {
      const page = await context.store.waybills.page(enterpriseId, query);
      const dispatch = [];
      for (const record of page.rows) {
        const basis = await this.readBasis(context, enterpriseId, record);
        if (!query.summary || !basis || record.kind !== "waybill") continue;
        // 只摘取本次核权所用的原段与执行方，不能把卖方当作受托承运企业。
        const bill = record.value, { order, commission, segment } = basis;
        if (order.id !== bill.orderId || order.tenantId !== bill.tenantId || segment.id !== bill.segmentId || segment.mode !== bill.mode)
          planConflict("运单与原运输段不一致");
        const seller = order.acceptedQuote?.seller, supplier = commission?.supplier;
        const operatorName = commission?.arrangement === "delegated"
          ? supplier?.linkedEnterpriseId === bill.operatorEnterpriseId ? supplier.legalName : undefined
          : seller?.id === bill.operatorEnterpriseId && seller.tenantId === bill.tenantId ? seller.legalName : undefined;
        dispatch.push(DispatchSummary.parse({ waybillId: bill.id, revision: bill.revision, segmentId: segment.id,
          segmentTitle: segment.title, contractMode: order.projectScope?.mode, operatorName, arrivalRoute: arrivalRoute(basis, bill) }));
      }
      return { ...page, rows: page.rows.map(publicExecutionRecord), ...(query.summary ? { dispatch } : {}) };
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, kind: WaybillRecordKind, id: string, arrival = false) {
    if (arrival && kind !== "waybill") planConflict("仅运单可查询到达后的办理方向");
    return this.read(principal, enterpriseId, async context => {
      const record = WaybillRecordSchema.parse({ kind, value: await this.workflow.get(context, kind, id) });
      const basis = await this.readBasis(context, enterpriseId, record);
      if (arrival && basis && record.kind === "waybill") record.arrivalRoute = arrivalRoute(basis, record.value);
      return publicExecutionRecord(record);
    });
  }
  async taskIn(context: WaybillsContext, enterpriseId: string, commissionId: string) {
    const original = await context.store.transportPlans.get("commission", Id.parse(commissionId));
    if (!original) throw new MultimodalError("not_found", "原受托任务不存在");
    const { order, commission } = await this.workflow.task(context, enterpriseId, commissionId, original.orderId);
    const plan = order.projectScope
      ? (await projectCommissionPlanIn(this.workflow.projects().workflow, context, order, commission.planId, commission.segmentId, commission)).plan
      : await context.store.transportPlans.get("plan", commission.planId);
    if (!plan || plan.tenantId !== order.tenantId || !("projectId" in plan ? order.projectScope?.projectId === plan.projectId : plan.orderId === order.id && plan.enterpriseId === order.enterpriseId)
      || !["confirmed", "superseded"].includes(plan.state) || order.payload.kind !== "transport") planConflict("原委托执行计划不符");
    const flows = plan.flows.filter(value => value.segmentId === commission.segmentId && (!("projectId" in plan) || contractFlowIds(plan, order.id).includes(value.id)));
    return WaybillTaskSchema.parse({ tenantId: order.tenantId, enterpriseId, ownerEnterpriseId: order.enterpriseId, orderId: order.id, orderNumber: order.internalNumber,
      orderRevision: order.revision, planVersion: plan.version,
      commissionId: commission.id, commissionRevision: commission.revision, commissionVersion: commission.version, planId: plan.id, segment: commission.segment,
      flows: flows.map(({ id, title, cargo }) => ({ id, title, ...("projectId" in plan ? { projectExecution: { projectId: plan.projectId, orderId: order.id,
        planId: plan.id, planVersion: plan.version, flowId: id, basis: { kind: "commission", id: commission.id, version: commission.version } } } : {}),
        cargo: cargo.flatMap(line => { const assigned = commission.cargo.find(assigned => assigned.lineId === line.lineId && assigned.unit === line.unit);
          return assigned ? [{ ...line, quantity: compare(decimal(line.quantity), decimal(assigned.quantity)) > 0 ? assigned.quantity : line.quantity }] : []; }) })).filter(value => value.cargo.length),
      cargo: commission.cargo.map(line => {
        const cargo = order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit) : undefined;
        if (!cargo) planConflict("委托货物与原合同不符");
        return { ...line, title: cargo.title, category: cargo.category, dangerousGoods: cargo.dangerousGoods, coldChain: cargo.coldChain, oversize: cargo.oversize, specialRequirements: cargo.specialRequirements };
      }), evidenceRequirements: commission.evidenceRequirements, responsibility: commission.responsibility });
  }
  task(principal: CorePrincipal, enterpriseId: string, commissionId: string) {
    return this.read(principal, enterpriseId, context => this.taskIn(context, enterpriseId, commissionId));
  }
  directTask(principal: CorePrincipal, enterpriseId: string, orderId: string, input: unknown) {
    const query = DirectContractTaskQuery.parse(input);
    return this.read(principal, enterpriseId, async context => {
      const order = await context.store.orders.get("order", Id.parse(orderId)), plan = await context.store.transportPlans.projects.get("plan", query.planId);
      if (!order || order.tenantId !== context.access.tenantId || order.enterpriseId !== enterpriseId || !order.projectScope || !plan
        || plan.projectId !== order.projectScope.projectId || order.payload.kind !== "transport") waybillDenied("只可读取本企业真实项目合同的直接执行范围");
      const flows = plan!.flows.filter(flow => flow.segmentId === query.segmentId && contractFlowIds(plan!, order!.id).includes(flow.id));
      if (!flows.length) planConflict("该合同不承接此共同计划段");
      const references = flows.map(flow => ({ projectId: plan!.projectId, orderId: order!.id, planId: plan!.id, planVersion: plan!.version, flowId: flow.id, basis: { kind: "direct_contract" as const } }));
      for (const reference of references) await this.workflow.projects().execution.scopeIn(context, enterpriseId, reference, "read");
      const segment = plan!.segments.find(segment => segment.id === query.segmentId)!;
      return DirectContractTaskSchema.parse({ tenantId: context.access.tenantId, enterpriseId, ownerEnterpriseId: order!.enterpriseId, orderId: order!.id, orderNumber: order!.internalNumber,
        orderRevision: order!.revision, planVersion: plan!.version,
        commissionId: null, commissionRevision: null, commissionVersion: null, planId: plan!.id, segment,
        flows: flows.map((flow, index) => ({ id: flow.id, title: flow.title, cargo: flow.cargo, projectExecution: references[index] })),
        cargo: contractSegmentCargo(plan!, order!.id, segment.id).map(line => {
          const cargo = order!.payload.kind === "transport" ? order!.payload.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit) : undefined;
          if (!cargo) planConflict("本合同货物与共同计划不符");
          return { ...line, title: cargo.title, category: cargo.category, dangerousGoods: cargo.dangerousGoods,
            coldChain: cargo.coldChain, oversize: cargo.oversize, specialRequirements: cargo.specialRequirements };
        }), evidenceRequirements: order!.projectScope!.service.boundaryEvidence, responsibility: order!.projectScope!.service.boundaryEvidence });
    });
  }
  reverseTask(principal: CorePrincipal, enterpriseId: string, planId: string, input: unknown) {
    const query = ReverseWaybillTaskQuery.parse(input);
    return this.read(principal, enterpriseId, async context => {
      const plan = await context.store.transportPlans.get("reverse_plan", Id.parse(planId));
      if (!plan) throw new MultimodalError("not_found", "原逆向计划不存在或不可见");
      if (plan.tenantId !== context.access.tenantId || !query.commissionId && plan.enterpriseId !== enterpriseId || plan.state !== "confirmed")
        waybillDenied("仅可读取本企业已确认原逆向计划的执行任务");
      const commission = query.commissionId ? await context.store.transportPlans.get("commission", query.commissionId) : undefined;
      if (query.commissionId && (!commission || commission.supplierEnterpriseId !== enterpriseId || commission.state !== "accepted"
        || commission.planId !== plan.id || commission.segmentId !== query.segmentId)) waybillDenied("须选择本企业原已接受逆向委托");
      const flows = plan.flows.filter(flow => flow.segmentId === query.segmentId && (!commission || commission.reverseExecution?.flowId === flow.id));
      if (!flows.length) planConflict("本逆向计划没有该运输段");
      const references = flows.map(flow => commission ? reverseCommissionExecutionReference(commission) : reverseExecutionReference(plan, flow.id)), scopes = [];
      for (const reference of references) scopes.push(await this.workflow.reverses().reverseExecution.readIn(context, enterpriseId, reference));
      const { order, segment } = scopes[0];
      return ReverseWaybillTaskSchema.parse({ tenantId: plan.tenantId, enterpriseId, ownerEnterpriseId: plan.enterpriseId, orderId: order.id,
        orderRevision: order.revision, planVersion: plan.version,
        orderNumber: order.internalNumber, commissionId: commission?.id ?? null, commissionRevision: commission?.revision ?? null, commissionVersion: commission?.version ?? null, planId: plan.id,
        direction: "reverse", pickupId: plan.source.pickupId, segment, receiver: plan.source.receiver,
        flows: flows.map((flow, index) => ({ id: flow.id, title: flow.title, cargo: commission?.cargo ?? flow.cargo, reverseExecution: references[index] })),
        cargo: [...new Set((commission?.cargo ?? flows.flatMap(flow => flow.cargo)).map(line => line.lineId))].map(lineId => {
          const original = order.payload.kind === "transport" ? order.payload.cargo.find(line => line.lineId === lineId) : undefined;
          if (!original) planConflict("逆向任务货物与原合同不符");
          return { lineId: original.lineId, title: original.title, category: original.category,
            quantity: quantity(sumQuantity((commission?.cargo ?? flows.flatMap(flow => flow.cargo)).filter(line => line.lineId === lineId), line => line.quantity)),
            unit: original.unit, dangerousGoods: original.dangerousGoods, coldChain: original.coldChain,
            oversize: original.oversize, specialRequirements: original.specialRequirements };
        }), evidenceRequirements: commission?.evidenceRequirements ?? plan.source.receiver.authorityEvidence, responsibility: commission?.responsibility ?? plan.source.fees.basis });
    });
  }
  tasks(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = WaybillTasksQuery.parse(input);
    return this.read(principal, enterpriseId, async context => {
      const page = await context.store.transportPlans.page(enterpriseId, { kind: "commission", state: "accepted", offset: query.offset, limit: query.limit }, query.side, true);
      return WaybillTasksPage.parse({ rows: await Promise.all(page.rows.map(record => this.taskIn(context, enterpriseId, record.value.id))), total: page.total });
    });
  }
  cargoOptions(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.read(principal, enterpriseId, async context => {
      const bill = await this.workflow.get(context, "waybill", id); await this.assertReadIn(context, enterpriseId, { kind: "waybill", value: bill });
      if (bill.operatorEnterpriseId !== enterpriseId || bill.state !== "draft") waybillDenied("货物领用选择只向本任务当前承运方开放");
      const scope = await this.workflow.basis(context, bill, "read"), { order, segment } = scope, repository = context.store.transportPlans;
      if (scope.reverse) {
        const options = await this.workflow.reverses().reverseExecution.nodeOptionsIn(context, scope.reverse);
        return WaybillCargoOptions.parse({ waybillId: bill.id, revision: bill.revision, rows: options.positions.flatMap(value => {
          const line = bill.cargo.find(line => line.lineId === value.lineId && line.unit === value.unit);
          if (!line || value.location.kind !== "node") return [];
          const free = positionAvailability(value, options.reservations, options.holds).free;
          return compare(free, exact(0n)) > 0 ? [{ positionId: value.id, revision: value.revision, batchId: value.batchId, lineId: value.lineId,
            title: line.title, unit: line.unit, available: quantity(free), node: value.location.node }] : [];
        }) });
      }
      if (scope.project) {
        const id = scope.project.project.id, store = repository.projects, [positions, reservations, holds, movements] = await Promise.all([
          store.records(id, "position"), store.records(id, "reservation"), store.records(id, "hold"), store.records(id, "movement")]);
        projectCargoBalances(scope.project.project, positions, movements, reservations, holds);
        return WaybillCargoOptions.parse({ waybillId: bill.id, revision: bill.revision, rows: positions.flatMap(value => {
          const line = bill.cargo.find(line => line.lineId === value.lineId && line.unit === value.unit), flow = scope.project!.flow;
          if (!line || value.uncollectedReturnId || value.contractId !== order.id || value.custodianEnterpriseId !== enterpriseId || value.location.kind !== "node"
            || value.location.node.id !== segment.from.id || value.location.node.version !== segment.from.version || value.receivingFlowId && value.receivingFlowId !== flow.id
            || value.receivingCommissionId && value.receivingCommissionId !== scope.commission?.id
            || (flow.sources.length ? !flow.sources.some(source => source.flowId === value.sourceFlowId) : value.sourceFlowId !== null)) return [];
          const free = positionAvailability(value, reservations, holds).free;
          return compare(free, exact(0n)) > 0 ? [{ positionId: value.id, revision: value.revision, batchId: value.batchId, lineId: value.lineId,
            title: line.title, unit: line.unit, available: quantity(free), node: value.location.node }] : [];
        }) });
      }
      const [positions, reservations, holds, movements] = await Promise.all([repository.records(order.id, "position"), repository.records(order.id, "reservation"), repository.records(order.id, "hold"), repository.records(order.id, "movement")]);
      cargoBalances(order, positions, movements, reservations, holds);
      const boxes = await boxCapacityDraftOptionsIn(context, bill);
      return WaybillCargoOptions.parse({ waybillId: bill.id, revision: bill.revision, ...(boxes && { boxes }), rows: positions.flatMap(value => {
        const line = bill.cargo.find(line => line.lineId === value.lineId && line.unit === value.unit);
        if (!line || value.uncollectedReturnId || value.reverseCustody || value.location.kind !== "node" || value.location.node.id !== segment.from.id || value.location.node.version !== segment.from.version) return [];
        const free = positionAvailability(value, reservations, holds).free;
        return compare(free, exact(0n)) > 0 ? [{ positionId: value.id, revision: value.revision, batchId: value.batchId, lineId: value.lineId,
          title: line.title, unit: line.unit, available: quantity(free), node: value.location.node }] : [];
      }) });
    });
  }
  carrierDocuments(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.read(principal, enterpriseId, async context => {
      const bill = await this.workflow.get(context, "waybill", id); await this.assertReadIn(context, enterpriseId, { kind: "waybill", value: bill });
      const rows = await context.store.waybills.documents({ waybillId: bill.id });
      if (rows.some(value => value.tenantId !== bill.tenantId || value.operatorEnterpriseId !== bill.operatorEnterpriseId)) waybillDenied("原承运单据关系不符");
      return WaybillDocumentsProjection.parse({ waybillId: bill.id, rows: rows.map(value => ({ ...value, allocations: value.allocations.filter(allocation => allocation.waybillId === bill.id) })) });
    });
  }
  tripCapacities(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.read(principal, enterpriseId, async context => {
      const trip = await this.workflow.get(context, "trip", id); await this.assertReadIn(context, enterpriseId, { kind: "trip", value: trip });
      const resources = await this.resources.checkTripIn(context, trip, false);
      const physical = cargoCapacityTargets(trip).map(value => value.id);
      const capacities = await context.store.waybills.capacities({ targetIds: tripTargets(trip).map(value => value.id) });
      return TripCapacityOptions.parse({ tripId: trip.id, revision: trip.revision, rows: resources.filter(value => physical.includes(value.id) || value.kind === "schedule").map(value => ({
        target: { id: value.id, version: value.revision }, title: value.title,
        dimensions: value.data.kind === "resource" || value.data.kind === "schedule" ? value.data.capacities.filter(dimension => dimension.unit !== "wagon").map(dimension => ({ ...dimension,
          occupied: quantity(sumQuantity(capacities.filter(capacity => capacity.target.id === value.id && capacity.unit === dimension.unit && overlaps(capacity, trip.loadFrom, trip.releaseUntil)), capacity => capacity.quantity))
        })).map(({ unit, confirmed, occupied }) => ({ unit, confirmed, occupied })) : []
      })) });
    });
  }
}
