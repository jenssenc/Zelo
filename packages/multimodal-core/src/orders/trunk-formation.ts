/** 原合同成团条件参加者：同Native核关联干线范围并保存一次原订单确认；不执行解约、释放或资金动作。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { createHash } from "node:crypto";
import { add, compare, decimal, exact } from "../billing/decimal";
import { OrderSchema, type Order, type Quote } from "./contracts";
import { expectedOrderRevision, orderConflict, type OrdersWorkflow } from "./context";
import type { OrdersContext } from "./ports";
import { OrdersProjects } from "./projects";
import type { ContractProjectSnapshot } from "./project-contracts";
import { effectiveOrderAllocations } from "./contract-obligations";
import { evaluateContractGates } from "./rules";
import { ConfirmTrunkFormation, TrunkFormationChoices, TrunkFormationCondition, TrunkFormationPreview, TrunkFormationRecord, type OriginalTrunkFormationFacts } from "./trunk-formation-contracts";

export async function assertTrunkFormationTermsIn(context: OrdersContext, scope: ContractProjectSnapshot | undefined,
  input: TrunkFormationCondition | undefined, at?: Date) {
  if (!input) return null;
  const condition = TrunkFormationCondition.parse(input), reference = condition.trunk;
  if (!scope || scope.mode !== "MULTI_DIRECT" || scope.projectId !== reference.projectId || scope.configurationRevision !== reference.configurationRevision
    || scope.scopeId === reference.scopeId || at && Date.parse(condition.deadline) <= at.getTime())
    return orderConflict("成团条件须关联同一多直接合同项目的另一干线范围及尚未截止的明确期限");
  const project = await context.store.orders.project(reference.projectId), trunk = project?.scopes.find(value => value.id === reference.scopeId),
    own = project?.scopes.find(value => value.id === scope.scopeId), segment = project?.segments.find(value => value.id === trunk?.segmentId),
    ownSegment = project?.segments.find(value => value.id === own?.segmentId);
  if (!project || project.tenantId !== context.access.tenantId || project.mode !== "MULTI_DIRECT" || project.configurationRevision !== reference.configurationRevision
    || !trunk || trunk.revision !== reference.scopeRevision || trunk.includedInScopeId || trunk.category !== "transport_segment"
    || !segment || !["rail", "water", "air"].includes(segment.mode) || !own || own.revision !== scope.scopeRevision
    || own.includedInScopeId || !(own.category === "transport_segment" && ownSegment?.mode === "road" || ["handling", "storage"].includes(own.category)))
    return orderConflict("成团条件只适用于同项目独立短驳／场站范围，关联干线须为原铁路、水运或航空范围");
  return { project, condition };
}

export class OrdersTrunkFormation {
  private readonly projects: OrdersProjects;
  constructor(readonly workflow: OrdersWorkflow) { this.projects = new OrdersProjects(workflow); }

  choices(principal: CorePrincipal, enterpriseId: string, inquiryId: string) {
    return this.workflow.execution.run({ principal, permission: "orders:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "orders:read");
      const inquiry = await this.workflow.get(context, "inquiry", inquiryId);
      if (inquiry.enterpriseId !== enterpriseId) return orderConflict("只能读取本企业原询价的成团选项");
      const share = await this.workflow.get(context, "share", inquiry.shareId), scope = await this.projects.scopeIn(context, share);
      if (!scope || scope.mode !== "MULTI_DIRECT") return TrunkFormationChoices.parse({ choices: [], reasons: ["本询价不属于多直接合同项目"] });
      const project = await store.orders.project(scope.projectId), segment = project?.segments.find(value => value.id === scope.service.segmentId);
      if (!project || !(scope.service.category === "transport_segment" && segment?.mode === "road" || ["handling", "storage"].includes(scope.service.category)))
        return TrunkFormationChoices.parse({ choices: [], reasons: ["成团条件仅供原短驳或独立场站范围使用"] });
      const choices = project.scopes.flatMap(value => {
        const trunk = project.segments.find(candidate => candidate.id === value.segmentId);
        return value.id !== scope.scopeId && value.category === "transport_segment" && !value.includedInScopeId && trunk && ["rail", "water", "air"].includes(trunk.mode)
          ? [{ reference: { projectId: project.id, configurationRevision: project.configurationRevision, scopeId: value.id, scopeRevision: value.revision }, title: value.title, mode: trunk.mode }] : [];
      });
      return TrunkFormationChoices.parse({ choices, reasons: choices.length ? [] : ["原项目尚未配置独立铁路、水运或航空干线范围"] });
    });
  }

  preview(principal: CorePrincipal, enterpriseId: string, orderId: string) {
    return this.workflow.execution.run({ principal, permission: "orders:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "orders:read");
      const order = await this.workflow.get(context, "order", orderId);
      if (order.enterpriseId !== enterpriseId) return orderConflict("只能核对本企业原合同成团条件");
      const source = await this.currentTrunksIn(context, order), facts = await this.observeIn(context, order), evaluatedAt = this.workflow.clock().toISOString(),
        canConfirm = !order.trunkFormation && source.covered && Date.parse(evaluatedAt) < Date.parse(source.condition.deadline);
      return TrunkFormationPreview.parse({ orderId, orderRevision: order.revision, condition: source.condition, evaluatedAt,
        status: facts!.status, canConfirm, reasons: [...facts!.reasons, source.covered ? "当前关联干线有效合同量足够" : "当前关联干线有效合同量不足"] });
    });
  }

  private async sourceIn(context: OrdersContext, order: Order) {
    const scope = await this.projects.contractScopeIn(context, order), condition = order.acceptedQuote?.terms.trunkFormation;
    if (scope.source !== "customer_confirmed" || !condition || order.state !== "customer_confirmed" || !order.acceptedQuote)
      return orderConflict("须沿客户已接受的原多合同成团条件办理");
    const source = await assertTrunkFormationTermsIn(context, order.projectScope, condition);
    if (!source || source.project.requesterUserId !== order.customerUserId) return orderConflict("成团条件与原项目货主不符");
    return source;
  }

  private async currentTrunksIn(context: OrdersContext, order: Order) {
    const source = await this.sourceIn(context, order), at = this.workflow.clock(), contracts: TrunkFormationRecord["contracts"] = [], quantities = new Map<string, ReturnType<typeof decimal>>();
    const rows = await context.store.orders.projectOrders(source.project.id);
    if (new Set(rows.map(value => value.id)).size !== rows.length) return orderConflict("原项目合同集合包含重复结果");
    for (const trunk of rows.filter(value => source.project.contractIds.includes(value.id) && value.projectScope?.scopeId === source.condition.trunk.scopeId)) {
      const original = await this.projects.contractScopeIn(context, trunk);
      if (original.source !== "customer_confirmed" || original.project.id !== source.project.id || trunk.customerUserId !== order.customerUserId)
        return orderConflict("关联干线合同不是同一货主的原项目范围");
      if (trunk.state !== "customer_confirmed" || !trunk.acceptedQuote) continue;
      // 干线本身不能再依赖短驳成团；不递归猜测依赖链或用协调企业代替真实承运合同。
      if (trunk.acceptedQuote.terms.trunkFormation) return orderConflict("关联干线不能通过另一成团条件循环生效");
      const payment = this.workflow.dependencies.payments ? await this.workflow.dependencies.payments.observeIn(context, trunk) : null;
      if (evaluateContractGates(trunk, payment, at).contract !== "effective") continue;
      const lines = effectiveOrderAllocations(trunk).filter(line => compare(decimal(line.quantity), exact(0n)) > 0);
      if (!lines.length) continue;
      contracts.push({ id: trunk.id, revision: trunk.revision, quoteId: trunk.acceptedQuote.id, quoteVersion: trunk.acceptedQuote.version });
      for (const line of lines) { const key = `${line.lineId}:${line.unit}`; quantities.set(key, add(quantities.get(key) ?? exact(0n), decimal(line.quantity))); }
    }
    const cargo = effectiveOrderAllocations(order).filter(line => compare(decimal(line.quantity), exact(0n)) > 0);
    const covered = cargo.length > 0 && cargo.every(line => compare(quantities.get(`${line.lineId}:${line.unit}`) ?? exact(0n), decimal(line.quantity)) >= 0);
    return { ...source, contracts, cargo, covered };
  }

  async observeIn(context: OrdersContext, order: Order): Promise<OriginalTrunkFormationFacts | null> {
    this.workflow.context(context.principal, context);
    if (!order.acceptedQuote?.terms.trunkFormation) return null;
    const base = { tenantId: order.tenantId, enterpriseId: order.enterpriseId, orderId: order.id, orderRevision: order.revision }, record = order.trunkFormation;
    if (order.tenantId !== context.access.tenantId) return orderConflict("成团观察不能跨当前租户");
    // 取消后的原合同仍可读取，原门槛直接显示取消；历史确认不再授予新增履行权。
    if (order.state !== "customer_confirmed") return null;
    if (!record) return { ...base, status: Date.parse(order.acceptedQuote.terms.trunkFormation.deadline) <= this.workflow.clock().getTime() ? "needs_reconciliation" : "pending",
      operationId: null, reasons: ["待干线成团生效；尚无原合同成团确认，截止或超时不代表已经解除或退款"] };
    const original = await context.store.orders.operation(record.operationId), version = await context.store.orders.version("order", order.id, record.orderRevision),
      project = await context.store.orders.projectVersion(record.condition.trunk.projectId, record.projectRevision),
      command = ConfirmTrunkFormation.parse({ operationId: record.operationId, expectedRevision: record.orderRevision - 1, evidence: record.evidence }),
      fingerprint = createHash("sha256").update(JSON.stringify([order.tenantId, record.confirmedBy, "operator", "orders:manage", "confirm_trunk_formation",
        `${order.enterpriseId}:${order.id}`, command])).digest("hex");
    if (original.status !== "recorded" || original.receipt.action !== "confirm_trunk_formation" || original.receipt.tenantId !== order.tenantId
      || original.receipt.operationId !== record.operationId || original.receipt.fingerprint !== fingerprint
      || original.receipt.enterpriseId !== order.enterpriseId || original.receipt.actorId !== record.confirmedBy || original.receipt.requesterUserId !== order.customerUserId
      || original.receipt.records.length !== 1 || original.receipt.records[0].kind !== "order" || original.receipt.records[0].id !== order.id
      || original.receipt.records[0].revision !== record.orderRevision || original.receipt.records[0].state !== "customer_confirmed"
      || record.orderRevision > order.revision || !version || version.state !== "customer_confirmed" || version.tenantId !== order.tenantId || version.enterpriseId !== order.enterpriseId
      || version.customerUserId !== order.customerUserId || version.updatedAt !== record.confirmedAt || version.updatedBy !== record.confirmedBy
      || JSON.stringify(version.trunkFormation) !== JSON.stringify(record) || JSON.stringify(record.condition) !== JSON.stringify(order.acceptedQuote.terms.trunkFormation)
      || JSON.stringify(version.acceptedQuote?.terms.trunkFormation) !== JSON.stringify(record.condition)
      || JSON.stringify(effectiveOrderAllocations(version).filter(line => compare(decimal(line.quantity), exact(0n)) > 0)) !== JSON.stringify(record.cargo)
      || !project || project.tenantId !== order.tenantId || project.requesterUserId !== order.customerUserId || project.mode !== "MULTI_DIRECT"
      || project.configurationRevision !== record.condition.trunk.configurationRevision || !project.contractIds.includes(order.id)
      || new Set(record.contracts.map(reference => reference.id)).size !== record.contracts.length || record.contracts.some(reference => !project.contractIds.includes(reference.id))
      || Date.parse(record.confirmedAt) > this.workflow.clock().getTime() || Date.parse(record.confirmedAt) >= Date.parse(record.condition.deadline))
      return orderConflict("成团确认缺少原订单收据、准确历史或截止前的同源依据");
    for (const reference of record.contracts) {
      const historical = await context.store.orders.version("order", reference.id, reference.revision);
      if (!historical || historical.state !== "customer_confirmed" || historical.tenantId !== order.tenantId || historical.customerUserId !== order.customerUserId
        || historical.projectScope?.projectId !== record.condition.trunk.projectId || historical.projectScope.scopeId !== record.condition.trunk.scopeId
        || historical.projectScope.configurationRevision !== record.condition.trunk.configurationRevision || historical.projectScope.scopeRevision !== record.condition.trunk.scopeRevision
        || historical.quoteId !== reference.quoteId || historical.quoteVersion !== reference.quoteVersion)
        return orderConflict("成团确认缺少当时真实干线合同版本");
    }
    const current = await this.currentTrunksIn(context, order);
    return current.covered ? { ...base, status: "formed", operationId: record.operationId, reasons: ["原截止前成团确认及当前关联干线有效合同量已核；配车、承接和发运仍走原门槛"] }
      : { ...base, status: "needs_reconciliation", operationId: record.operationId, reasons: ["关联干线当前有效合同量未覆盖本合同；须核原处置及接手安排，不能继续放行"] };
  }

  confirm(principal: CorePrincipal, enterpriseId: string, orderId: string, input: unknown) {
    const command = ConfirmTrunkFormation.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:manage", "confirm_trunk_formation", `${enterpriseId}:${orderId}`, command, false, async context => {
      await workflow.enterprise(context, enterpriseId, "orders:manage", true);
      const before = await workflow.get(context, "order", orderId);
      if (before.enterpriseId !== enterpriseId || !before.projectScope) return orderConflict("须选择本企业原项目合同");
      await context.store.orders.lockProject(before.projectScope.projectId);
      const order = await workflow.get(context, "order", orderId); expectedOrderRevision(order, command.expectedRevision);
      if (order.trunkFormation) return orderConflict("本合同已有原成团确认，请核原号，不能覆盖原确认依据");
      const source = await this.currentTrunksIn(context, order), stamp = workflow.stamp(context, order);
      if (!source.covered || Date.parse(stamp.updatedAt) >= Date.parse(source.condition.deadline))
        return orderConflict("尚未在原截止前落实足量有效干线合同；须核流标、拒绝或订舱等原事实，不能补记成功");
      const value = OrderSchema.parse({ ...order, ...stamp, gateProjection: null, trunkFormation: TrunkFormationRecord.parse({
        operationId: command.operationId, orderRevision: stamp.revision, projectRevision: source.project.revision, condition: source.condition,
        confirmedAt: stamp.updatedAt, confirmedBy: context.access.userId, evidence: command.evidence, cargo: source.cargo, contracts: source.contracts }) });
      await context.store.orders.save({ kind: "order", value }, order.revision);
      return workflow.result(context, command.operationId, "confirm_trunk_formation", enterpriseId, order.customerUserId, [{ kind: "order", value }]);
    });
  }
}

export async function assertQuoteTrunkFormationIn(context: OrdersContext, quote: Pick<Quote, "projectScope" | "terms" | "customerUserId">, at: Date) {
  const source = await assertTrunkFormationTermsIn(context, quote.projectScope, quote.terms.trunkFormation, at);
  if (source && source.project.requesterUserId !== quote.customerUserId) orderConflict("成团条款必须由原项目货主随准确报价接受");
}
