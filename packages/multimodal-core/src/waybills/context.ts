/** 承运方按真实直接合同或双边委托执行；只读依据不授经营权，监管读权不转成资源调度权。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { qualificationValidity } from "../directory";
import { evaluateContractGates } from "../orders/rules";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { WaybillReceiptSchema, type Waybill, type WaybillPermission, type WaybillReceipt, type WaybillRecord, type WaybillRecordKind, type WaybillRecordOf } from "./contracts";
import type { WaybillsContext, WaybillsDependencies, WaybillsEvent, WaybillsExecution } from "./ports";
import type { Order } from "../orders/contracts";
import type { Commission, PlanSegment, TransportPlan } from "../transport-plans/contracts";
import type { ProjectExecutionScope, ProjectExecutionStage } from "../transport-plans/project-execution-scope";

export const waybillDenied = (message: string): never => { throw new MultimodalError("denied", message); };
export type WaybillExecutionScope = { order: Order; commission: Commission; segment: PlanSegment; plan: TransportPlan; project: null }
  | { order: Order; commission: Commission | null; segment: PlanSegment; plan: ProjectExecutionScope["plan"]; project: ProjectExecutionScope };
export class WaybillsWorkflow {
  constructor(readonly execution: WaybillsExecution, readonly dependencies: WaybillsDependencies, readonly clock: () => Date) {}
  context(principal: CorePrincipal, scope: Omit<WaybillsContext, "principal">): WaybillsContext {
    if (principal.tenantId !== scope.access.tenantId || principal.subjectId !== scope.access.userId || principal.audience !== "operator") waybillDenied("当前原身份或受众不能办理企业运输");
    return { ...scope, principal };
  }
  async enterprise(context: WaybillsContext, id: string, permission: WaybillPermission, write = false, newBusiness = false) {
    this.context(context.principal, context);
    if (write && context.access.supervisionRead) waybillDenied("监管身份不能代企业办理运输执行");
    if (!context.access.waybillPermissions.includes(permission)) waybillDenied("缺少当前运输执行权限");
    const enterprise = await context.store.find(Id.parse(id));
    if (!enterprise || enterprise.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见");
    if (!write && context.access.supervisionRead && context.access.dataScope === "all") return enterprise;
    const scope = context.access.dataScope === "all" || context.access.dataScope === "own" && enterprise.createdBy === context.access.userId
      || context.access.dataScope === "organization" && context.access.organizationId !== null && enterprise.organizationId === context.access.organizationId;
    const member = (await context.store.members(id)).find(value => value.userId === context.access.userId && value.active);
    if (!scope || !member || write && !["administrator", "dispatch", "operations"].includes(member.role)) waybillDenied("当前企业成员岗位或数据范围不能办理运单");
    if (write && !["active", "suspended"].includes(enterprise.state) || newBusiness && enterprise.state !== "active") planConflict("企业已暂停新运输业务");
    return enterprise;
  }
  async get<Kind extends WaybillRecordKind>(context: WaybillsContext, kind: Kind, id: string): Promise<WaybillRecordOf<Kind>> {
    const value = await context.store.waybills.get(kind, Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原运输对象不存在或不可见"); return value;
  }
  async task(context: WaybillsContext, operatorEnterpriseId: string, commissionId: string, orderId: string, execute = true) {
    const commission = await context.store.transportPlans.get("commission", Id.parse(commissionId)), order = await context.store.orders.get("order", Id.parse(orderId));
    if (!commission || !order || commission.tenantId !== context.access.tenantId || order.tenantId !== context.access.tenantId || commission.orderId !== order.id
      || commission.enterpriseId !== order.enterpriseId || (commission.supplierEnterpriseId ?? commission.enterpriseId) !== operatorEnterpriseId) waybillDenied("原任务关系不属于本次受权承运企业");
    if (execute && (commission!.state !== "accepted" || !commission!.respondedAt || order!.state !== "customer_confirmed" || order!.kind !== "transport")) planConflict("原委托尚未接受、已申请取消或合同当前不可执行");
    return { commission: commission!, order: order! };
  }
  projects() {
    const participant = this.dependencies.projects;
    if (!participant) planConflict("原项目执行参加者尚未接入，不能办理项目运单"); return participant;
  }
  async prepareBasis(context: WaybillsContext, enterpriseId: string, input: Pick<Waybill, "orderId" | "flowId" | "commissionId" | "projectExecution">): Promise<WaybillExecutionScope> {
    if (input.projectExecution) {
      const reference = input.projectExecution;
      if (reference.orderId !== input.orderId || reference.flowId !== input.flowId
        || (reference.basis.kind === "commission" ? input.commissionId !== reference.basis.id : input.commissionId !== null)) planConflict("运单草稿须引用准确项目执行依据");
      const project = await this.projects().execution.scopeIn(context, enterpriseId, reference, "reserve");
      return { order: project.order, commission: project.commission, plan: project.plan, segment: project.segment, project };
    }
    if (!input.commissionId) planConflict("历史合同运单仍须原真实委托");
    const task = await this.task(context, enterpriseId, input.commissionId, input.orderId), plan = await context.store.transportPlans.get("plan", task.commission.planId);
    if (task.order.projectScope || !plan || plan.orderId !== task.order.id || plan.enterpriseId !== task.order.enterpriseId || plan.tenantId !== context.access.tenantId
      || !["confirmed", "superseded"].includes(plan.state)) planConflict("运单须沿原合同/项目正确计划，不能把项目合同当历史单合同");
    return { ...task, plan, segment: task.commission.segment, project: null };
  }
  async basis(context: WaybillsContext, waybill: Waybill, stage: ProjectExecutionStage = "read"): Promise<WaybillExecutionScope> {
    this.context(context.principal, context);
    return this.resolveBasis(context, waybill, stage);
  }
  /** 业务参加者先核自身对象读取权；此处仅核原合同/委托关系，不伪造客户的operator权限。 */
  async readBasisIn(context: WaybillsContext, waybill: Waybill): Promise<WaybillExecutionScope> {
    if (context.principal.tenantId !== context.access.tenantId || context.principal.subjectId !== context.access.userId)
      waybillDenied("原身份与运单依据观察范围不符");
    return this.resolveBasis(context, waybill, "read");
  }
  private async resolveBasis(context: WaybillsContext, waybill: Waybill, stage: ProjectExecutionStage): Promise<WaybillExecutionScope> {
    if (waybill.tenantId !== context.access.tenantId) waybillDenied("运单执行依据不属于当前租户");
    if (waybill.projectExecution) {
      const reference = waybill.projectExecution;
      if (reference.orderId !== waybill.orderId || reference.planId !== waybill.planId || reference.flowId !== waybill.flowId
        || (reference.basis.kind === "commission" ? reference.basis.id !== waybill.commissionId || reference.basis.version !== waybill.commissionVersion : waybill.commissionId !== null || waybill.commissionVersion !== null))
        planConflict("项目运单与准确原执行引用不一致");
      const scope = stage === "read" ? await this.projects().execution.readIn(context, waybill.operatorEnterpriseId, reference)
        : await this.projects().execution.scopeIn(context, waybill.operatorEnterpriseId, reference, stage);
      if (scope.order.enterpriseId !== waybill.enterpriseId || scope.segment.id !== waybill.segmentId || scope.segment.mode !== waybill.mode)
        planConflict("项目运单销售方、段或运输方式与原执行依据不符");
      return { order: scope.order, commission: scope.commission, segment: scope.segment, plan: scope.plan, project: scope };
    }
    if (!waybill.commissionId || !waybill.commissionVersion) planConflict("历史运单缺少原双边委托版本");
    const task = await this.task(context, waybill.operatorEnterpriseId, waybill.commissionId, waybill.orderId, !["read", "progress", "release"].includes(stage)),
      plan = await context.store.transportPlans.get("plan", waybill.planId);
    if (task.order.projectScope || task.order.enterpriseId !== waybill.enterpriseId || task.commission.version !== waybill.commissionVersion
      || task.commission.segmentId !== waybill.segmentId || task.commission.planId !== waybill.planId || !plan || plan.tenantId !== waybill.tenantId
      || plan.enterpriseId !== waybill.enterpriseId || plan.orderId !== waybill.orderId || !["confirmed", "superseded"].includes(plan.state))
      planConflict("原运单合同、委托或计划关系不符，项目不得落入旧合同货物账");
    return { ...task, plan, segment: task.commission.segment, project: null };
  }
  async gates(context: WaybillsContext, waybill: Waybill, dispatch: boolean) {
    const task = await this.basis(context, waybill, dispatch ? "depart" : "load");
    const payment = this.dependencies.payments ? await this.dependencies.payments.observeIn(context, task.order) : null;
    const gates = evaluateContractGates(task.order, payment, this.clock());
    if (gates.contract !== "effective" || dispatch && gates.dispatch !== "ready_for_transport_checks") planConflict(`原合同或付款门槛未满足：${gates.reasons.join("；")}`);
    const seller = await context.store.find(waybill.operatorEnterpriseId);
    if (!seller || !["active", "suspended"].includes(seller.state)) planConflict("当前承运主体不可办理");
    return task;
  }
  async qualification(context: WaybillsContext, enterpriseId: string, mode: string, partyId: string | null, dangerous: boolean) {
    const values = (await context.store.directory.qualifications(enterpriseId, partyId)).filter(value => qualificationValidity(value, this.clock()) === "valid");
    if (!values.some(value => value.category === "business-license") || !values.some(value => value.scopes.includes(mode as "road"))
      || dangerous && !values.some(value => value.category === "special-cargo" && value.scopes.includes("dangerous-goods"))) planConflict("实际承运主体缺少当前有效主体、方式或特殊货物资格");
  }
  stamp(context: WaybillsContext, enterpriseId: string, previous?: { id: string; revision: number; createdBy: string; createdAt: string }) {
    expectPlanRevision(previous, previous?.revision ?? 0); const now = this.clock().toISOString();
    return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId, revision: (previous?.revision ?? 0) + 1,
      createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now };
  }
  result(context: WaybillsContext, enterpriseId: string, operationId: string, action: WaybillReceipt["action"], records: WaybillRecord[]) {
    return WaybillReceiptSchema.parse({ operationId, tenantId: context.access.tenantId, enterpriseId, requesterUserId: null, action,
      records: [...new Map(records.map(record => [record.value.id, { kind: record.kind, id: record.value.id, revision: record.value.revision, state: record.value.state }])).values()] });
  }
  async assertReceipt(context: WaybillsContext, receipt: WaybillReceipt, permission: WaybillPermission = "waybills:read") {
    if (receipt.tenantId !== context.access.tenantId) waybillDenied("原运单收据范围不符");
    await this.enterprise(context, receipt.enterpriseId, permission, permission !== "waybills:read");
    for (const reference of receipt.records) {
      const value = await this.get(context, reference.kind, reference.id);
      const actor = "operatorEnterpriseId" in value ? value.operatorEnterpriseId : value.enterpriseId;
      if (actor !== receipt.enterpriseId) waybillDenied("原收据的承运关系不符");
    }
  }
  change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: WaybillPermission, action: WaybillReceipt["action"], target: string | null,
    input: Input, startsNewBusiness: boolean, work: (context: WaybillsContext) => Promise<WaybillReceipt>) {
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, permission, action, target, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness }, async (store, access) => {
      const context = this.context(principal, { store, access }); await this.enterprise(context, enterpriseId, permission, true, startsNewBusiness);
      const previous = await store.waybills.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
        await this.assertReceipt(context, previous.receipt, permission); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return receipt;
      }
      const receipt = await work(context); await store.waybills.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  async event(context: WaybillsContext, operationId: string, waybill: Waybill, type: WaybillsEvent["type"], evidence: string) {
    if (!this.dependencies.events) planConflict("原运输事件参加者尚未接入，本次动作未提交");
    const saved = await this.get(context, "waybill", waybill.id);
    if (saved.revision !== waybill.revision || saved.state !== waybill.state) planConflict("事件运单版本与本次已存结果不符");
    await this.dependencies.events!.appendIn(context, { tenantId: waybill.tenantId, enterpriseId: waybill.enterpriseId, actorEnterpriseId: waybill.operatorEnterpriseId,
      operatorEnterpriseId: waybill.operatorEnterpriseId, orderId: waybill.orderId, operationId, type, record: { kind: "waybill", id: waybill.id, revision: waybill.revision, state: waybill.state }, evidence, occurredAt: saved.updatedAt });
  }
}
