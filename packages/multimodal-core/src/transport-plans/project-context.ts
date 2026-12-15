/** 项目协调和本方合同分别复权；项目锁、原事务及原plans_result共同防跨合同重复首接和重放。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { Id } from "../enterprise-contracts";
import type { Order } from "../orders/contracts";
import { activeOrderAllocations } from "../orders/contract-obligations";
import type { TransportProject } from "../orders/project-contracts";
import { acceptedProjectCoordinator } from "../orders/project-coordination-rules";
import { assertProjectCoordinationReceiptIn } from "../orders/project-coordination-receipts";
import type { OrdersContext } from "../orders/ports";
import { doorDeliveryEndpointIssue, evaluateContractGates } from "../orders/rules";
import { compare, decimal, exact, multiply } from "../billing/decimal";
import type { TransportRecord } from "../transport-resources/contracts";
import { expectPlanRevision, planDenied, type PlansWorkflow } from "./context";
import { ProjectPlansReceiptSchema, type ProjectPlan, type ProjectPlanRecord, type ProjectPlanRecordKind, type ProjectPlansReceipt } from "./project-contracts";
import type { PlansContext } from "./ports";
import { planConflict } from "./rules";
export function projectPlansOperationFingerprint(principal: CorePrincipal, enterpriseId: string, permission: "plans:manage" | "plans:confirm",
  action: ProjectPlansReceipt["action"], target: string, input: unknown) {
  return createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, permission, action, target, input])).digest("hex");
}
export class ProjectPlansWorkflow {
  constructor(readonly original: PlansWorkflow) {}
  get clock() { return this.original.clock; }
  dependencies() { const value = this.original.dependencies.projects; if (!value) planConflict("项目合同与事件参加者尚未接入"); return value; }
  async project(context: PlansContext, projectId: string): Promise<TransportProject> {
    const value = await context.store.orders.project(Id.parse(projectId));
    if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原项目不存在或不可见"); return value;
  }
  async orders(context: PlansContext, project: TransportProject, allowClosed = false) {
    const values = await context.store.orders.projectOrders(project.id), result: Order[] = [];
    for (const value of values.filter(value => project.contractIds.includes(value.id))) {
      // 已核条件解除保留项目历史；原订单份额参加者核收据，有效量为零，不阻断其他独立合同和后继计划。
      const conditionReleased = value.state === "cancelled" && Boolean(value.trunkFailureRelease) && activeOrderAllocations(value).length === 0;
      if (value.tenantId !== project.tenantId || value.kind !== "transport" || !(allowClosed ? ["customer_confirmed", "cancelled"].includes(value.state)
        : value.state === "customer_confirmed" || conditionReleased) || !value.acceptedQuote) planConflict("项目合同事实不完整");
      const authority = await this.dependencies().orders.contractScopeIn(context, value);
      if (authority.source !== "customer_confirmed" || authority.project.id !== project.id) planConflict("合同与原项目关系不符"); result.push(value);
    }
    if (result.length !== project.contractIds.length) planConflict("项目缺少原已成立合同"); return result;
  }
  coordinator(project: TransportProject, enterpriseId: string, orders: readonly Order[], at = this.clock()) {
    const active = orders.filter(value => activeOrderAllocations(value).length > 0);
    return project.mode === "SINGLE_LEAD" ? active.length === 1 && active[0].enterpriseId === enterpriseId : acceptedProjectCoordinator(project, enterpriseId, at);
  }
  async assertAcceptedCoordinatorIn(context: PlansContext, project: TransportProject) {
    const response = project.coordinator?.response;
    if (project.mode !== "MULTI_DIRECT" || response?.decision !== "accept") planDenied("当前缺少企业原协调接受");
    const operation = await context.store.orders.operation(response!.operationId);
    if (operation.status !== "recorded") return planDenied("协调接受缺少本企业原操作收据");
    if (operation.receipt.operationId !== response!.operationId
      || operation.receipt.enterpriseId !== project.coordinator!.enterpriseId) planDenied("协调接受缺少本企业原操作收据");
    await assertProjectCoordinationReceiptIn(context as OrdersContext, operation.receipt);
  }
  async authority(context: PlansContext, enterpriseId: string, projectId: string, coordinate = false, allowClosed = false) {
    const project = await this.project(context, projectId), orders = await this.orders(context, project, allowClosed), coordinates = this.coordinator(project, enterpriseId, orders);
    if (coordinates && project.mode === "MULTI_DIRECT") await this.assertAcceptedCoordinatorIn(context, project);
    if (!(context.access.supervisionRead && context.access.dataScope === "all") && !coordinates && !orders.some(value => value.enterpriseId === enterpriseId)) planDenied("当前企业没有本项目合同或有效协调授权");
    if (coordinate && !coordinates) planDenied("维护共同计划须原主承运或客户明确的当前协调授权，不因承接一段取得其他企业经营权");
    return { project, orders, coordinates };
  }
  async effective(context: PlansContext, order: Order, enterpriseId: string) {
    if (order.enterpriseId !== enterpriseId) planDenied("不能替其他企业确认合同或领取其货物");
    if (!activeOrderAllocations(order).length) planConflict("本合同有效待运义务已全部解除；历史责任保留，新执行须沿重订合同及后继计划");
    const seller = await context.store.find(enterpriseId), customer = await context.store.directory.party(enterpriseId, order.customerId);
    if (!seller || seller.tenantId !== context.access.tenantId || seller.state !== "active" || !customer || customer.kind !== "customer"
      || customer.tenantId !== context.access.tenantId || customer.enterpriseId !== enterpriseId || customer.state !== "active") planConflict("原合同经营主体或客户当前不可履行");
    const payment = this.original.dependencies.payments ? await this.original.dependencies.payments.observeIn(context, order) : null;
    const formation = this.original.dependencies.trunkFormation ? await this.original.dependencies.trunkFormation.observeIn(context, order) : null;
    const gates = evaluateContractGates(order, payment, this.clock(), formation); if (gates.contract !== "effective") planConflict(`本合同尚未生效：${gates.reasons.join("；")}`);
    return gates;
  }
  async get<Kind extends ProjectPlanRecordKind>(context: PlansContext, kind: Kind, id: string) {
    const value = await context.store.transportPlans.projects.get(kind, Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原项目运输对象不存在"); return value;
  }
  stamp(context: PlansContext, projectId: string, previous?: { id: string; revision: number; createdBy: string; createdAt: string }) {
    expectPlanRevision(previous, previous?.revision ?? 0); const now = this.clock().toISOString();
    return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, projectId, revision: (previous?.revision ?? 0) + 1,
      createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now };
  }
  result(context: PlansContext, enterpriseId: string, operationId: string, action: ProjectPlansReceipt["action"], records: ProjectPlanRecord[]) {
    return ProjectPlansReceiptSchema.parse({ tenantId: context.access.tenantId, enterpriseId, operationId, action, projectId: records[0].value.projectId,
      records: records.map(value => ({ kind: value.kind, id: value.value.id, revision: value.value.revision, state: value.value.state })) });
  }
  async assertReceipt(context: PlansContext, receipt: ProjectPlansReceipt) {
    if (receipt.tenantId !== context.access.tenantId) planDenied("项目原收据不属于当前租户");
    await this.original.enterprise(context, receipt.enterpriseId, "plans:read");
    await this.authority(context, receipt.enterpriseId, receipt.projectId);
    for (const reference of receipt.records) {
      const current = await this.get(context, reference.kind, reference.id), version = await context.store.transportPlans.projects.version(reference.kind, reference.id, reference.revision);
      if (current.projectId !== receipt.projectId || !version || version.projectId !== receipt.projectId || version.state !== reference.state) planDenied("原项目收据缺少准确历史及当前关系");
    }
  }
  change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: "plans:manage" | "plans:confirm", action: ProjectPlansReceipt["action"],
    target: string, input: Input, newBusiness: boolean, work: (context: PlansContext) => Promise<ProjectPlansReceipt>) {
    const fingerprint = projectPlansOperationFingerprint(principal, enterpriseId, permission, action, target, input);
    return this.original.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: newBusiness }, async (store, access) => {
      const context = this.original.context(principal, { store, access }); await this.original.enterprise(context, enterpriseId, permission, true, newBusiness);
      const existing = await store.transportPlans.projects.operation(input.operationId);
      if (existing.status !== "absent") {
        if (existing.status !== "recorded" || existing.receipt.actorId !== access.userId || existing.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, existing.receipt); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = existing.receipt; return receipt;
      }
      const receipt = await work(context); await store.transportPlans.projects.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  async event(context: PlansContext, receipt: ProjectPlansReceipt, evidence: string) {
    const value = await this.get(context, "plan", receipt.records[0].id);
    if (value.revision !== receipt.records[0].revision || value.state !== "confirmed") planConflict("项目计划事件与准确结果不符");
    await this.dependencies().events.appendIn(context, { tenantId: receipt.tenantId, projectId: receipt.projectId, enterpriseId: receipt.enterpriseId,
      operationId: receipt.operationId, type: "project_plan_confirmed", record: receipt.records[0], occurredAt: value.updatedAt, evidence });
  }
  async nodes(context: PlansContext, plan: ProjectPlan, orders?: readonly Order[]) {
    const project = await this.project(context, plan.projectId), demand = await context.store.orders.get("demand", project.demandId);
    if (!demand || demand.tenantId !== project.tenantId || demand.requesterUserId !== project.requesterUserId || demand.payload.kind !== "transport") planConflict("项目原需求及货物来源缺失");
    const payload = demand.payload, nodeVersions = new Map<string, TransportRecord>();
    for (const segment of plan.segments) for (const reference of [segment.from, segment.to]) {
      const node = await context.store.transportResources.version(reference), current = await context.store.transportResources.get(reference.id);
      if (!node || node.tenantId !== context.access.tenantId || node.enterpriseId !== null || node.data.kind !== "node" || !node.data.modes.includes(segment.mode)
        || node.state !== "published" || current?.tenantId !== context.access.tenantId || current?.publishedVersion !== reference.version) planConflict("项目计划须引用支持运输方式的当前公共节点版本");
      nodeVersions.set(`${reference.id}:${reference.version}`, node);
      const limits = node.data.limits;
      for (const allocation of plan.flows.filter(value => value.segmentId === segment.id).flatMap(value => value.cargo)) {
        const cargo = payload.cargo.find(value => value.lineId === allocation.lineId);
        if (!cargo || [cargo.dangerousGoods, cargo.coldChain, cargo.oversize].includes("unknown")) planConflict("项目货物特殊要求待核，不能确认可执行计划");
        if (cargo.dangerousGoods === "yes" && limits.dangerousGoods !== "supported" || cargo.coldChain === "yes" && !limits.temperatureRequirements.trim())
          planConflict("项目节点缺少本货物要求的危险品或温控能力依据");
        const weight = allocation.unit === "tonne" ? decimal(allocation.quantity) : allocation.unit === "kg" ? multiply(decimal(allocation.quantity), exact(1n, 1000n)) : null;
        if (weight && limits.maximumWeightTonnes !== null && compare(weight, decimal(limits.maximumWeightTonnes)) > 0
          || allocation.unit === "m3" && limits.maximumVolumeM3 !== null && compare(decimal(allocation.quantity), decimal(limits.maximumVolumeM3)) > 0) planConflict("项目批次超过节点已登记作业限制");
      }
      const address = reference.id === project.segments[0].from.id ? payload.origin : reference.id === project.segments.at(-1)!.to.id ? payload.destination : null;
      if (address && (address.node ? address.node.id !== reference.id || address.node.version !== reference.version : address.address.trim() !== node.data.address.trim()))
        planConflict("项目起讫节点不符合原客户地址快照，须先核原需求或正式变更");
    }
    const projectEnd = project.segments.at(-1)?.to;
    for (const binding of plan.bindings) {
      const order = orders ? orders.find(value => value.id === binding.orderId) : await context.store.orders.get("order", binding.orderId);
      if (!order || order.tenantId !== project.tenantId || order.projectScope?.projectId !== project.id)
        planConflict("计划门点校验缺少同项目原合同");
      if (order.acceptedQuote?.terms.deliveryMethod !== "door_delivery") continue;
      const endpoint = order.projectScope.service.to;
      const issue = doorDeliveryEndpointIssue(order, endpoint, nodeVersions.get(`${endpoint.id}:${endpoint.version}`), projectEnd);
      if (issue) planConflict(issue);
    }
  }
}
