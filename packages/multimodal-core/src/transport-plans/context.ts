/** 原事务内的计划授权与收据恢复；受托方只取得原委托对象范围，不取得整单企业成员权。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { qualificationValidity } from "../directory";
import { compare, decimal } from "../billing/decimal";
import { doorDeliveryEndpointIssue, evaluateContractGates } from "../orders/rules";
import { PlansReceiptSchema, ReversePlanSourceSchema, type Commission, type PlanPermission, type PlanRecord, type PlanRecordKind, type PlanRecordOf, type PlansReceipt, type TransportPlan } from "./contracts";
import type { PlansContext, PlansDependencies, PlansEvent, PlansExecution } from "./ports";
import { planConflict } from "./rules";
import { acceptedReverseCommissionIn, reverseCommissionBasisIn } from "./reverse-commissions";
import { assertReverseCommissionCustodyIn } from "./reverse-commission-custody";

export const planDenied = (message: string): never => { throw new MultimodalError("denied", message); };
export function expectPlanRevision(value: { revision: number } | undefined, revision: number) {
  if ((value?.revision ?? 0) !== revision) throw new MultimodalError("revision_conflict", "运输对象已变化，请重新读取");
  if (revision >= Number.MAX_SAFE_INTEGER - 1) planConflict("运输对象修订已到上限");
}
export function plansOperationFingerprint(principal: CorePrincipal, enterpriseId: string, permission: PlanPermission,
  action: PlansReceipt["action"], targetId: string | null, input: unknown) {
  return createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, permission, action, targetId, input])).digest("hex");
}
export class PlansWorkflow {
  constructor(readonly execution: PlansExecution, readonly dependencies: PlansDependencies, readonly clock: () => Date) {}
  context(principal: CorePrincipal, context: Omit<PlansContext, "principal">): PlansContext {
    if (principal.tenantId !== context.access.tenantId || principal.subjectId !== context.access.userId || principal.audience !== "operator") planDenied("原身份、受众和当前运输范围不符");
    return { ...context, principal };
  }
  async enterprise(context: PlansContext, enterpriseId: string, permission: PlanPermission, write = false, newBusiness = false) {
    this.context(context.principal, context);
    if (write && (context.access.supervisionRead || context.access.operationsRead || context.access.globalRead))
      planDenied("平台及监管人员不能代物流企业办理运输计划");
    if (!context.access.planPermissions.includes(permission)) planDenied("缺少当前运输办理权限");
    const enterprise = await context.store.find(Id.parse(enterpriseId));
    if (!enterprise || enterprise.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见");
    const scope = context.access.dataScope === "all" || context.access.dataScope === "own" && enterprise.createdBy === context.access.userId
      || context.access.dataScope === "organization" && context.access.organizationId !== null && enterprise.organizationId === context.access.organizationId;
    if (!write && context.access.supervisionRead && context.access.dataScope === "all") return enterprise;
    const member = (await context.store.members(enterpriseId)).find(value => value.userId === context.access.userId && value.active);
    if (!scope || !member || write && !["administrator", "business", "dispatch", "operations"].includes(member.role)) planDenied("当前成员岗位或范围不能办理该企业运输");
    if (write && !["active", "suspended"].includes(enterprise.state) || newBusiness && enterprise.state !== "active") planConflict("企业不能新增运输业务或办理本动作");
    return enterprise;
  }
  async contract(context: PlansContext, enterpriseId: string, orderId: string) {
    const order = await context.store.orders.get("order", Id.parse(orderId));
    if (!order || order.tenantId !== context.access.tenantId || order.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原运输合同不存在或不可见");
    if (order.kind !== "transport" || order.payload.kind !== "transport" || order.state !== "customer_confirmed" || !order.acceptedQuote) planConflict("须先完成原运输报价接受，独立服务不能生成运输主单");
    return order;
  }
  async order(context: PlansContext, enterpriseId: string, orderId: string) {
    const order = await this.contract(context, enterpriseId, orderId);
    if (order.projectScope) planConflict("该合同属于共用项目，请使用项目计划与唯一货物入口，不能另建合同级库存");
    return order;
  }
  async effective(context: PlansContext, enterpriseId: string, orderId: string) {
    const order = await this.order(context, enterpriseId, orderId), payment = this.dependencies.payments ? await this.dependencies.payments.observeIn(context, order) : null;
    const formation = this.dependencies.trunkFormation ? await this.dependencies.trunkFormation.observeIn(context, order) : null;
    const gate = evaluateContractGates(order, payment, this.clock(), formation);
    if (gate.contract !== "effective") planConflict(`原运输合同尚未生效：${gate.reasons.join("；")}`);
    return order;
  }
  async get<Kind extends PlanRecordKind>(context: PlansContext, kind: Kind, id: string): Promise<PlanRecordOf<Kind>> {
    const record = await context.store.transportPlans.get(kind, Id.parse(id));
    if (!record || record.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "运输对象不存在或不可见");
    return record;
  }
  stamp(context: PlansContext, enterpriseId: string, orderId: string, previous?: { id: string; revision: number; createdBy: string; createdAt: string }) {
    expectPlanRevision(previous, previous?.revision ?? 0); const now = this.clock().toISOString();
    return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId, orderId, revision: (previous?.revision ?? 0) + 1,
      createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now };
  }
  result(context: PlansContext, operationId: string, action: PlansReceipt["action"], enterpriseId: string, records: PlanRecord[]) {
    return PlansReceiptSchema.parse({ operationId, action, tenantId: context.access.tenantId, enterpriseId, orderId: records[0].value.orderId,
      records: [...new Map(records.map(record => [record.value.id, { kind: record.kind, id: record.value.id, revision: record.value.revision, state: record.value.state }])).values()] });
  }
  async assertReceipt(context: PlansContext, receipt: PlansReceipt, permission: PlanPermission = "plans:read") {
    if (receipt.tenantId !== context.access.tenantId) planDenied("原运输收据范围不符");
    await this.enterprise(context, receipt.enterpriseId, permission, permission !== "plans:read");
    for (const reference of receipt.records) {
      const value = await this.get(context, reference.kind, reference.id);
      if (value.orderId !== receipt.orderId || value.enterpriseId !== receipt.enterpriseId && !(reference.kind === "commission"
        && (value as Commission).supplierEnterpriseId === receipt.enterpriseId && (value as Commission).issuedAt)) planDenied("原收据不属于当前企业的合法运输关系");
      if (reference.kind === "commission" && (value as Commission).reverseExecution) {
        const commission = value as Commission;
        await reverseCommissionBasisIn(context, commission, false);
        if (commission.reverseAcceptance) await acceptedReverseCommissionIn(context, commission, false);
        await assertReverseCommissionCustodyIn(this, context, commission, false);
      }
      if (reference.kind === "reverse_plan") {
        if (!this.dependencies.reverseTransport) planConflict("原逆向计划历史来源或读取参加者尚未接通");
        const reverse = await this.get(context, "reverse_plan", reference.id);
        const source = ReversePlanSourceSchema.parse(await this.dependencies.reverseTransport!.sourceIn(context, reverse.source.pickupId));
        if (JSON.stringify(source) !== JSON.stringify(reverse.source)) planDenied("当前原接回范围不能读取此逆向计划收据");
      }
    }
  }
  change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: PlanPermission, action: PlansReceipt["action"],
    targetId: string | null, input: Input, startsNewBusiness: boolean, work: (context: PlansContext) => Promise<PlansReceipt>) {
    const fingerprint = plansOperationFingerprint(principal, enterpriseId, permission, action, targetId, input);
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness }, async (store, access) => {
      const context = this.context(principal, { store, access }); await this.enterprise(context, enterpriseId, permission, true, startsNewBusiness);
      const existing = await store.transportPlans.operation(input.operationId);
      if (existing.status !== "absent") {
        if (existing.status !== "recorded" || existing.receipt.actorId !== access.userId || existing.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, existing.receipt, permission);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = existing.receipt; return receipt;
      }
      const receipt = await work(context); await store.transportPlans.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  async event(context: PlansContext, receipt: PlansReceipt, type: PlansEvent["type"], evidence: string, supplierEnterpriseId: string | null = null) {
    if (!this.dependencies.events) planConflict("原运输事件与消息参加者尚未接入，本次动作未提交");
    const record = await this.get(context, receipt.records[0].kind, receipt.records[0].id);
    if (record.revision !== receipt.records[0].revision || record.state !== receipt.records[0].state || record.orderId !== receipt.orderId) planConflict("事件原对象版本与本次已存结果不符，不能替换为后来的状态");
    await this.dependencies.events!.appendIn(context, { tenantId: receipt.tenantId, enterpriseId: record.enterpriseId, actorEnterpriseId: receipt.enterpriseId, supplierEnterpriseId,
      orderId: receipt.orderId, operationId: receipt.operationId, type, record: receipt.records[0], evidence, occurredAt: record.updatedAt });
  }
  async qualifications(context: PlansContext, enterpriseId: string, modes: readonly string[], partyId: string | null = null) {
    const values = (await context.store.directory.qualifications(enterpriseId, partyId)).filter(value => qualificationValidity(value, this.clock()) === "valid");
    if (!values.some(value => value.category === "business-license") || modes.some(mode => !values.some(value => value.scopes.includes(mode as "road")))) planConflict("原经营主体缺少当前有效主体或运输资格");
  }
  async nodes(context: PlansContext, plan: TransportPlan, preserved: readonly string[] = []) {
    const order = await this.order(context, plan.enterpriseId, plan.orderId);
    if (order.payload.kind !== "transport") planConflict("原合同不是运输合同");
    for (const segment of plan.segments) {
      for (const reference of [segment.from, segment.to]) {
        const node = await context.store.transportResources.version(reference), current = await context.store.transportResources.get(reference.id);
        if (!node || node.tenantId !== context.access.tenantId || node.enterpriseId !== null || node.data.kind !== "node" || !node.data.modes.includes(segment.mode)) planConflict("运输段须引用本租户支持该方式的公共节点版本");
        if (!preserved.includes(segment.id) && (!current || current.publishedVersion !== reference.version || !["published", "draft", "in_review"].includes(current.state))) planConflict("未来运输段引用的公共节点版本当前不可用");
        if (!preserved.includes(segment.id) && order.payload.kind === "transport") {
          const flows = plan.flows.filter(flow => flow.segmentId === segment.id);
          for (const allocation of flows.flatMap(flow => flow.cargo)) {
            const cargo = order.payload.cargo.find(value => value.lineId === allocation.lineId);
            if (!cargo || [cargo.dangerousGoods, cargo.coldChain, cargo.oversize].includes("unknown")) planConflict("原货物特殊要求待核，不能确认为可执行计划");
            if (cargo.dangerousGoods === "yes" && node.data.limits.dangerousGoods !== "supported") planConflict("节点未提供所需危险品能力凭证");
            if (cargo.coldChain === "yes" && !node.data.limits.temperatureRequirements.trim()) planConflict("节点缺少对应温控条件");
            if (allocation.unit === "tonne" && node.data.limits.maximumWeightTonnes !== null && compare(decimal(allocation.quantity), decimal(node.data.limits.maximumWeightTonnes)) > 0
              || allocation.unit === "m3" && node.data.limits.maximumVolumeM3 !== null && compare(decimal(allocation.quantity), decimal(node.data.limits.maximumVolumeM3)) > 0) planConflict("计划批次超出节点已登记作业限制");
          }
        }
      }
    }
    for (const flow of plan.flows) {
      const segment = plan.segments.find(value => value.id === flow.segmentId)!;
      const endpoints = [!flow.sources.length ? { side: "origin", reference: segment.from, address: order.payload.kind === "transport" ? order.payload.origin : null } : null,
        !plan.flows.some(candidate => candidate.sources.some(source => source.flowId === flow.id)) ? { side: "destination", reference: segment.to, address: order.payload.kind === "transport" ? order.payload.destination : null } : null];
      for (const endpoint of endpoints) {
        if (!endpoint) continue;
        const { reference, address } = endpoint;
        const node = await context.store.transportResources.version(reference);
        if (endpoint.side === "destination") {
          const issue = doorDeliveryEndpointIssue(order, reference, node);
          if (issue) planConflict(issue);
        }
        if (!address || (address.node ? address.node.id !== reference.id : node?.data.kind !== "node" || node.data.address.trim() !== address.address.trim())) planConflict("计划起讫节点不符合原合同地点，须先核原客户变更确认");
      }
    }
  }
}
