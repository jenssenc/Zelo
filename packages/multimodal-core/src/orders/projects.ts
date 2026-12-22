/** 原客户确认项目模式和结构化范围；每个未包含范围沿原需求份额成交，协调企业无跨企业签约权限。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { Id } from "../enterprise-contracts";
import type { TransportReference } from "../transport-resources/contracts";
import { DemandSchema, DemandShareSchema, type DemandShare, type Order, type OrderDocument, type Quote } from "./contracts";
import { AuthorizeProjectCoordinator, ConfigureTransportProject, ProjectLookup, ProjectPreparation, ProjectPreparationQuery, ProjectRebookings, ProjectRouteChoices, ProjectRouteQuery, TransportProjectSchema, type TransportProject } from "./project-contracts";
import type { OrdersContext } from "./ports";
import { expectedOrderRevision, orderConflict, orderDenied, type OrdersWorkflow } from "./context";
import { activeOrderAllocations } from "./contract-obligations";
import { assertTrunkFailureReleaseIn } from "./trunk-failure-receipts";
import { legacyProject, projectSnapshot, validateProjectDefinition, validateProjectShareTree } from "./project-rules";
import { retireShareQuotesIn } from "./quote-retirement";
import { OrdersProjectCoordination } from "./project-coordination";

// 选线预检和最终提交使用同一份节点或地址规则。起点与终点相同时仍分别核对。
function matchesEndpoint(address: { node: TransportReference | null; address: string }, ref: TransportReference, nodeAddress: string) {
  return address.node ? address.node.id === ref.id && address.node.version === ref.version : address.address.trim() === nodeAddress.trim();
}

export class OrdersProjects {
  readonly coordination: OrdersProjectCoordination;
  constructor(readonly workflow: OrdersWorkflow) { this.coordination = new OrdersProjectCoordination(workflow); }
  authorizeCoordinator(principal: CorePrincipal, input: unknown) {
    const command = AuthorizeProjectCoordinator.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "authorize_project_coordinator", command.projectId, command, false, async context => {
      await context.store.orders.lockProject(command.projectId);
      const previous = await context.store.orders.project(command.projectId); expectedOrderRevision(previous, command.expectedRevision);
      if (!previous || previous.tenantId !== context.access.tenantId) orderDenied("原项目不存在或不可见");
      workflow.customer(context, previous!.requesterUserId);
      if (previous!.mode !== "MULTI_DIRECT") orderConflict("单主承运的协调责任由原主合同企业承担");
      if (command.coordinator) {
        const enterprise = await context.store.find(command.coordinator.enterpriseId);
        if (!enterprise || enterprise.tenantId !== context.access.tenantId || enterprise.state !== "active" || Date.parse(command.coordinator.validFrom) >= Date.parse(command.coordinator.validUntil)
          || Date.parse(command.coordinator.validUntil) <= workflow.clock().getTime()) orderConflict("协调授权须指向真实可经营企业和有效期间");
      }
      const stamp = workflow.stamp(context, previous), project = TransportProjectSchema.parse({ ...previous, ...stamp, coordinator: command.coordinator
        ? { ...command.coordinator, authorizedBy: context.access.userId, authorizedAt: stamp.updatedAt,
          authorization: { operationId: command.operationId, projectRevision: stamp.revision }, response: null } : null, evidence: command.evidence });
      await context.store.orders.saveProject(project, previous!.revision);
      const source = await workflow.get(context, "share", project.sourceShareId);
      return workflow.result(context, command.operationId, "authorize_project_coordinator", null, project.requesterUserId, [{ kind: "share", value: source }], [{ id: project.id, revision: project.revision }]);
    });
  }
  configure(principal: CorePrincipal, input: unknown) {
    const command = ConfigureTransportProject.parse(input), workflow = this.workflow;
    return workflow.change(principal, "orders:self", "configure_project", command.sourceShareId, command, true, async context => {
      let previous = await context.store.orders.projectForSource(command.sourceShareId);
      if (previous) { await context.store.orders.lockProject(previous.id); previous = await context.store.orders.project(previous.id); }
      await context.store.orders.lockShare(command.sourceShareId);
      const demand = await workflow.get(context, "demand", command.demandId), source = await workflow.get(context, "share", command.sourceShareId);
      workflow.customer(context, demand.requesterUserId); expectedOrderRevision(demand, command.expectedDemandRevision); expectedOrderRevision(source, command.expectedShareRevision); expectedOrderRevision(previous, command.expectedProjectRevision);
      if (source.projectScope || source.demandId !== demand.id || ["draft", "accepted", "withdrawn"].includes(demand.state)
        || previous?.modeLockedAt || previous?.contractIds.length || await context.store.orders.acceptedOrder(source.id)) orderConflict("本份额已有合同或属于另一范围，不能原地改项目模式");
      if (!previous && source.state !== "open") orderConflict("只能从尚未拆分/成交的明确货物份额建立项目");
      validateProjectDefinition(demand, source, command.mode, command.segments, command.services);
      if (command.services.some(value => !value.includedInScopeId && !["full_transport", "transport_segment"].includes(value.category)))
        orderConflict("独立服务须沿原服务需求/委托关联，不得用运输需求生成虚构运输合同；该项目关联入口尚待补齐");
      const references = new Map(command.segments.flatMap(value => [value.from, value.to]).map(value => [`${value.id}:${value.version}`, value]));
      for (const reference of references.values()) {
        const version = await context.store.transportResources.version(reference), current = await context.store.transportResources.get(reference.id);
        if (!version || !current || version.tenantId !== context.access.tenantId || current.tenantId !== context.access.tenantId || version.kind !== "node"
          || version.state !== "published" || current.publishedVersion !== reference.version) return orderConflict("项目节点须来自当前发布的准确原公共节点版本");
        if (demand.payload.kind === "transport") {
          const start = command.segments[0].from, end = command.segments.at(-1)!.to;
          if (version.data.kind !== "node"
            || reference.id === start.id && !matchesEndpoint(demand.payload.origin, reference, version.data.address)
            || reference.id === end.id && !matchesEndpoint(demand.payload.destination, reference, version.data.address))
            orderConflict("所选项目起讫须符合原客户地址；缺少首末接驳段时请先补齐原线路");
        }
      }
      if (command.coordinator) {
        const enterprise = await context.store.find(command.coordinator.enterpriseId);
        if (command.mode === "SINGLE_LEAD") orderConflict("单主承运协调方随真实主合同确定，不能预先指定另一企业");
        if (!enterprise || enterprise.tenantId !== context.access.tenantId || enterprise.state !== "active" || Date.parse(command.coordinator.validFrom) >= Date.parse(command.coordinator.validUntil)
          || Date.parse(command.coordinator.validUntil) <= workflow.clock().getTime()) orderConflict("协调授权须是当前真实企业及明确有效时段");
      }
      const records: OrderDocument[] = [], oldShares = previous ? await context.store.orders.projectShares(previous.id) : [];
      for (const share of [...oldShares].sort((left, right) => left.id.localeCompare(right.id))) {
        await context.store.orders.lockShare(share.id);
        if (share.state === "accepted" || await context.store.orders.acceptedOrder(share.id)) orderConflict("已有合同成立，须沿原合同变更或终止重组");
        if (share.state === "open") {
          const value = { ...share, ...workflow.stamp(context, share), state: "withdrawn" as const, confirmationEvidence: command.evidence };
          await context.store.orders.save({ kind: "share", value }, share.revision);
          await retireShareQuotesIn(workflow, context, share.id, command.evidence);
        }
      }
      const stamp = workflow.stamp(context, previous), configurationRevision = (previous?.configurationRevision ?? 0) + 1;
      const project = TransportProjectSchema.parse({ ...stamp, demandId: demand.id, sourceShareId: source.id, requesterUserId: demand.requesterUserId,
        number: previous?.number ?? `MMP-${stamp.id}`, mode: command.mode, configurationRevision, state: "inquiring", coordinator: command.coordinator
          ? { ...command.coordinator, authorizedBy: context.access.userId, authorizedAt: stamp.updatedAt,
            authorization: { operationId: command.operationId, projectRevision: stamp.revision }, response: null } : null,
        cargo: source.allocations, segments: command.segments, scopes: command.services.map(service => ({ ...service, revision: configurationRevision,
          rootShareId: service.includedInScopeId ? null : randomUUID(), sourceShareId: source.id, cargo: source.allocations })),
        contractIds: [], modeLockedAt: null, modeLockedBy: null, source: "customer_confirmed", evidence: command.evidence });
      await context.store.orders.saveProject(project, previous?.revision ?? 0);
      const updatedSource = DemandShareSchema.parse({ ...source, ...workflow.stamp(context, source), state: "split", confirmationEvidence: command.evidence });
      await context.store.orders.save({ kind: "share", value: updatedSource }, source.revision); records.unshift({ kind: "share", value: updatedSource });
      await retireShareQuotesIn(workflow, context, source.id, command.evidence);
      for (const scope of project.scopes.filter(value => value.rootShareId)) {
        const share = DemandShareSchema.parse({ ...workflow.stamp(context), id: scope.rootShareId, demandId: demand.id, parentShareId: source.id,
          projectScope: { projectId: project.id, configurationRevision, scopeId: scope.id, scopeRevision: scope.revision }, allocations: source.allocations,
          state: "open", acceptedQuoteId: null, orderId: null, confirmedBy: context.access.userId, confirmationEvidence: command.evidence });
        await context.store.orders.save({ kind: "share", value: share }, 0); records.push({ kind: "share", value: share });
      }
      const updatedDemand = DemandSchema.parse({ ...demand, ...workflow.stamp(context, demand), state: demand.state === "partially_accepted" ? "partially_accepted" : "submitted", evidence: command.evidence });
      await context.store.orders.save({ kind: "demand", value: updatedDemand }, demand.revision); records.push({ kind: "demand", value: updatedDemand });
      // 收据定位来源、当前份额和准确项目版本；旧范围失效是同事务级联，不将所有历史修订塞入回执。
      return workflow.result(context, command.operationId, "configure_project", null, demand.requesterUserId, records, [{ id: project.id, revision: project.revision }]);
    });
  }
  private async sourceIn(context: OrdersContext, id: string) {
    const share = await this.workflow.get(context, "share", Id.parse(id)), demand = await this.workflow.get(context, "demand", share.demandId);
    this.workflow.customer(context, demand.requesterUserId);
    const project = await context.store.orders.projectForSource(share.id);
    if (demand.payload.kind !== "transport" || share.projectScope || !["open", "split"].includes(share.state) || project?.modeLockedAt
      || share.state === "split" && !project) orderConflict("此份额不是可确认或重配模式的项目来源");
    return { share, demand, project };
  }
  routes(principal: CorePrincipal, sourceShareId: string, input: unknown) {
    const query = ProjectRouteQuery.parse(input);
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.sourceIn(context, sourceShareId);
      const page = await store.transportResources.page({ ...query, kind: "reference_route", sort: "title_asc" }, "published");
      return ProjectRouteChoices.parse({ total: page.total, rows: page.rows.map(value => {
        if (value.tenantId !== access.tenantId || value.enterpriseId !== null || value.state !== "published" || value.data.kind !== "reference_route") orderDenied("公共线路范围不符");
        return { id: value.id, version: value.revision, title: value.title, segmentCount: value.data.kind === "reference_route" ? value.data.legs.length : 0 };
      }) });
    });
  }
  prepare(principal: CorePrincipal, sourceShareId: string, input: unknown) {
    const query = ProjectPreparationQuery.parse(input);
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), { share, demand, project } = await this.sourceIn(context, sourceShareId);
      const route = await store.transportResources.version({ id: query.routeId, version: query.routeVersion }), current = await store.transportResources.get(query.routeId);
      if (!route || !current || route.tenantId !== access.tenantId || route.enterpriseId !== null || route.state !== "published" || current.publishedVersion !== route.revision
        || route.data.kind !== "reference_route" || demand.payload.kind !== "transport") orderConflict("须选择当前发布的原公共参考线路");
      if (!route || route.data.kind !== "reference_route" || demand.payload.kind !== "transport") throw new Error("线路范围未收窄");
      const { origin, destination } = demand.payload, legs = route.data.legs;
      const endpointMatch = { origin: false, destination: false };
      const segments = await Promise.all(legs.map(async (leg, index) => {
        const from = await store.transportResources.version(leg.from), to = await store.transportResources.version(leg.to);
        if (!from || !to || from.tenantId !== access.tenantId || to.tenantId !== access.tenantId || from.kind !== "node" || to.kind !== "node") orderConflict("线路原节点版本缺失");
        if (index === 0 && from?.data.kind === "node") endpointMatch.origin = matchesEndpoint(origin, leg.from, from.data.address);
        if (index === legs.length - 1 && to?.data.kind === "node") endpointMatch.destination = matchesEndpoint(destination, leg.to, to.data.address);
        const hash = createHash("sha256").update(JSON.stringify([share.id, route.id, route.revision, index])).digest("hex");
        const id = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
        return { id, title: `${index + 1}. ${from!.title} → ${to!.title}`.slice(0, 160), from: leg.from, to: leg.to, mode: leg.mode,
          fromTitle: from!.title, toTitle: to!.title, travelMinutes: leg.travelMinutes, handlingMinutes: leg.handlingMinutes };
      }));
      return ProjectPreparation.parse({ endpointMatch, demandId: demand.id, sourceShareId: share.id, expectedDemandRevision: demand.revision, expectedShareRevision: share.revision,
        expectedProjectRevision: project?.revision ?? 0, routeId: route.id, routeVersion: route.revision, routeTitle: route.title,
        readyFrom: demand.payload.readyFrom, requestedArrivalAt: demand.payload.requestedArrivalAt, cargo: share.allocations, segments });
    });
  }
  async inquiryRangeIn(context: OrdersContext, share: DemandShare, requesterUserId: string) {
    const ref = share.projectScope;
    if (!ref || share.state !== "open") return undefined;
    const project = await context.store.orders.project(ref.projectId);
    if (!project || project.id !== ref.projectId || project.tenantId !== context.access.tenantId
      || project.requesterUserId !== requesterUserId || project.demandId !== share.demandId)
      return orderConflict("询价与原项目不一致");
    await this.assertShareTreeIn(context, project, share);
    const { service, mode, legs } = this.inquiryLegs(project, share);
    // 只按原发布版本取节点名称，既不套用当前改名后的线路，也不透出门牌及联系人。
    const station = async (reference: TransportReference) => {
      const node = await context.store.transportResources.version(reference);
      if (!node || node.id !== reference.id || node.revision !== reference.version || node.kind !== "node"
        || node.tenantId !== context.access.tenantId || node.enterpriseId !== null || node.state !== "published")
        return orderConflict("原项目节点不可用");
      return node.title;
    };
    return { ...ref, mode, projectNumber: project.number, from: await station(service.from), to: await station(service.to),
      fromAt: service.fromAt, untilAt: service.untilAt, modes: legs.map(leg => leg.mode) };
  }
  inquiryLegs(project: TransportProject, share: DemandShare) {
    const { service, mode } = projectSnapshot(project, share);
    const legs = service.category === "full_transport" ? project.segments
      : project.segments.filter(leg => leg.id === service.segmentId);
    if (service.category === "transport_segment" && (legs.length !== 1
      || legs[0].from.id !== service.from.id || legs[0].from.version !== service.from.version
      || legs[0].to.id !== service.to.id || legs[0].to.version !== service.to.version
      || legs[0].fromAt !== service.fromAt || legs[0].untilAt !== service.untilAt))
      return orderConflict("原运输段与本次服务范围不符");
    return { service, mode, legs };
  }
  async scopeIn(context: OrdersContext, share: DemandShare) {
    if (!share.projectScope) return undefined;
    const project = await context.store.orders.project(share.projectScope.projectId);
    if (!project || project.tenantId !== context.access.tenantId) orderConflict("原项目关系不存在");
    await this.assertShareTreeIn(context, project!, share);
    return projectSnapshot(project!, share);
  }
  private async assertShareTreeIn(context: OrdersContext, project: TransportProject, share: DemandShare) {
    const shares = await context.store.orders.projectShares(project.id);
    await this.verifyShareTreeIn(context, project, shares);
    if (!shares.some(value => value.id === share.id && value.revision === share.revision)) orderConflict("原项目份额不是当前持久版本");
    return shares;
  }
  private async verifyShareTreeIn(context: OrdersContext, project: TransportProject, shares: readonly DemandShare[]) {
    const released = shares.filter(value => value.releasedContract);
    if (released.length && !this.workflow.dependencies.contractChanges?.assertReleaseIn) orderConflict("原解除收据参加者未接，不能使用重订份额");
    for (const child of released) await this.workflow.dependencies.contractChanges!.assertReleaseIn!(context, child.releasedContract!);
    const conditional = shares.filter(value => value.releasedTrunkCondition);
    for (const child of conditional) await assertTrunkFailureReleaseIn(context, child.releasedTrunkCondition!, undefined, this.workflow.dependencies.trunkFailures);
    const orders = released.length || conditional.length ? await context.store.orders.projectOrders(project.id) : [];
    validateProjectShareTree(project, shares, orders);
    return orders;
  }
  async lockForAcceptanceIn(context: OrdersContext, quote: Quote, share: DemandShare, order: Order) {
    if (order.kind !== "transport") return undefined;
    if (!share.projectScope || !quote.projectScope) orderConflict("首次接受运输报价前须由客户明确项目模式和结构化服务范围，并重新确认本范围报价");
    await context.store.orders.lockProject(share.projectScope!.projectId);
    const project = await context.store.orders.project(share.projectScope!.projectId);
    if (!project || project.tenantId !== context.access.tenantId || project.requesterUserId !== quote.customerUserId) orderConflict("原项目当前客户或范围不符");
    await this.assertShareTreeIn(context, project!, share);
    const snapshot = projectSnapshot(project!, share);
    if (JSON.stringify(snapshot) !== JSON.stringify(quote.projectScope) || order.projectScope && JSON.stringify(order.projectScope) !== JSON.stringify(snapshot)) orderConflict("报价、受理订单与当前项目服务范围不符，须重新核对明确版本");
    // 份额锁继续防同范围双成交，项目锁使首次接受与模式变更互斥。
    return { project: project!, snapshot };
  }
  async acceptedIn(context: OrdersContext, previous: TransportProject, order: Order, evidence: string) {
    const shares = await context.store.orders.projectShares(previous.id), pending = shares.some(value => value.state === "open"), now = this.workflow.clock().toISOString();
    const value = TransportProjectSchema.parse({ ...previous, ...this.workflow.stamp(context, previous), state: pending ? "partially_contracted" : "contracted",
      modeLockedAt: previous.modeLockedAt ?? now, modeLockedBy: previous.modeLockedBy ?? context.access.userId,
      contractIds: [...new Set([...previous.contractIds, order.id])], evidence });
    await context.store.orders.saveProject(value, previous.revision); return value;
  }
  lookup(principal: CorePrincipal, sourceShareId: string): Promise<ProjectLookup> {
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "business" },
      async (store, access) => {
        const context = this.workflow.context(principal, { store, access }), lookup = await this.lookupIn(context, sourceShareId);
        if (lookup.status !== "configured" || !lookup.project.modeLockedAt) return lookup;
        try {
          const rebookings = await this.rebookingsIn(context, lookup.project);
          return rebookings ? { ...lookup, rebookings } : lookup;
        } catch (error) {
          // 补充视图无可靠来源时不展示合同链接；原项目与独立合同仍可按原入口读取。
          if (!(error instanceof MultimodalError)) throw error;
          return { ...lookup, rebookings: { status: "unavailable" } };
        }
      });
  }
  /** 原本人项目读取可参加已有 Task 事务；来源份额和客户归属沿普通入口。 */
  async lookupIn(context: OrdersContext, sourceShareId: string) {
    this.workflow.context(context.principal, context);
    const share = await this.workflow.get(context, "share", Id.parse(sourceShareId)), demand = await this.workflow.get(context, "demand", share.demandId);
    this.workflow.customer(context, demand.requesterUserId);
    const project = share.projectScope ? await context.store.orders.project(share.projectScope.projectId) : await context.store.orders.projectForSource(share.id);
    if (project) {
      if (project.tenantId !== context.access.tenantId || project.requesterUserId !== demand.requesterUserId
        || project.demandId !== demand.id || (share.projectScope ? project.id !== share.projectScope.projectId : project.sourceShareId !== share.id))
        orderDenied("原项目与本人来源份额不符");
      return ProjectLookup.parse({ status: "configured", project });
    }
    const order = await context.store.orders.acceptedOrder(share.id);
    return ProjectLookup.parse(order?.kind === "transport" ? { status: "legacy", project: legacyProject(order) } : { status: "unconfigured" });
  }
  /** 只读取原解除造成的重订份额；拆分沿现行叶份额读，已成交后再次解除另有自己的记录。 */
  private async rebookingsIn(context: OrdersContext, project: TransportProject) {
    const shares = (await context.store.orders.projectShares(project.id)).filter(value => value.projectScope?.configurationRevision === project.configurationRevision);
    const released = shares.filter(value => value.releasedContract || value.releasedTrunkCondition);
    if (!released.length) return;
    const orders = await this.verifyShareTreeIn(context, project, shares), byOrder = new Map(orders.map(value => [value.id, value]));
    const byShare = new Map(shares.map(value => [value.id, value])), children = new Map<string, DemandShare[]>();
    for (const share of shares) if (share.parentShareId) {
      const siblings = children.get(share.parentShareId) ?? [];
      siblings.push(share); children.set(share.parentShareId, siblings);
    }
    const readableTrade = async (share: DemandShare | undefined) => {
      const order = share?.orderId ? byOrder.get(share.orderId) : undefined, quote = order?.acceptedQuote;
      if (!share || share.state !== "accepted" || !order || !quote || order.kind !== "transport" || order.state === "received"
        || order.tenantId !== project.tenantId || order.demandId !== project.demandId || order.shareId !== share.id || !project.contractIds.includes(order.id)
        || order.customerUserId !== project.requesterUserId || !order.acceptedAt || quote.id !== order.quoteId || quote.id !== share.acceptedQuoteId
        || quote.version !== order.quoteVersion || quote.state !== "accepted" || !quote.releasedAt || quote.acceptedAt !== order.acceptedAt
        || quote.tenantId !== order.tenantId || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId
        || quote.customerUserId !== order.customerUserId || quote.demandId !== order.demandId || quote.shareId !== share.id
        || JSON.stringify(order.projectScope) !== JSON.stringify(projectSnapshot(project, share))
        || JSON.stringify(quote.projectScope) !== JSON.stringify(order.projectScope)) return orderConflict("原重订成交合同与报价、份额或项目版本不一致");
      await this.workflow.customerParty(context, order.enterpriseId, order.customerId, order.customerUserId);
      return { order, quoteId: quote.id };
    };
    const rows = [];
    for (const share of released) {
      const source = share.releasedContract ?? share.releasedTrunkCondition!;
      const { order, quoteId } = await readableTrade(share.parentShareId ? byShare.get(share.parentShareId) : undefined);
      const at = share.releasedContract ? order.contractAdjustments?.find(value => value.id === share.releasedContract?.adjustmentId)?.appliedAt : order.trunkFailureRelease?.appliedAt;
      if (order.id !== source.orderId || !at || !share.projectScope) return orderConflict("重订份额缺少原合同解除时间及范围");
      const pending = [share], currentShares = [];
      while (pending.length) {
        const value = pending.pop()!;
        if (value.state === "split") { pending.push(...children.get(value.id)!); continue; }
        if (value.state !== "accepted" && (value.orderId || value.acceptedQuoteId)) return orderConflict("未成交的重订份额夹带成交引用");
        const trade = value.state === "accepted" ? await readableTrade(value) : null;
        currentShares.push({ id: value.id, revision: value.revision, state: value.state, cargo: value.allocations,
          trade: trade ? { orderId: trade.order.id, quoteId: trade.quoteId } : null });
      }
      rows.push({ shareId: share.id, scopeId: share.projectScope.scopeId, currentShares,
        release: { orderId: order.id, quoteId, orderRevision: source.orderRevision, at, kind: share.releasedContract ? "contract_adjustment" : "trunk_failure" } });
    }
    return ProjectRebookings.parse({ status: "available", rows });
  }
  async contractScopeIn(context: OrdersContext, order: Order) {
    if (order.tenantId !== context.access.tenantId) orderDenied("原合同不属于当前租户");
    if (!order.projectScope) return { mode: "SINGLE_LEAD" as const, source: "legacy_contract" as const, project: legacyProject(order), scope: null, release: null, releasedContracts: [] };
    const project = await context.store.orders.project(order.projectScope.projectId);
    if (!project || project.tenantId !== order.tenantId || project.requesterUserId !== order.customerUserId || !project.contractIds.includes(order.id)
      || project.mode !== order.projectScope.mode || project.configurationRevision !== order.projectScope.configurationRevision) orderConflict("合同的原项目及范围关联不完整");
    const share = await this.workflow.get(context, "share", order.shareId);
    const shares = await this.assertShareTreeIn(context, project!, share);
    if (share.orderId !== order.id || share.state !== "accepted" || JSON.stringify(projectSnapshot(project!, share)) !== JSON.stringify(order.projectScope)
      || JSON.stringify(order.acceptedQuote?.projectScope) !== JSON.stringify(order.projectScope)) orderConflict("合同的当前货物份额和已接受范围不一致");
    const successors = shares.filter(value => value.parentShareId === share.id && value.projectScope?.configurationRevision === project!.configurationRevision);
    const releasedContracts = successors.flatMap(value => value.releasedContract ? [value.releasedContract] : []);
    if ((order.contractAdjustments ?? []).some(adjustment => adjustment.releasedShare
      && !releasedContracts.some(reference => reference.adjustmentId === adjustment.id && reference.operationId === adjustment.operationId)))
      orderConflict("原合同调整缺少对应的重订份额，不能据此继续运输或结清");
    // 部分减量仍是一份有效承运合同；仅全部有效量归零时沿最后一次核实的原结果解除。
    const complete = !activeOrderAllocations(order).length;
    const finalAdjustment = complete ? [...releasedContracts].sort((a, b) => b.orderRevision - a.orderRevision)[0] : undefined;
    const trunk = complete ? successors.find(value => value.releasedTrunkCondition)?.releasedTrunkCondition : undefined;
    const release = finalAdjustment ? { kind: "contract_adjustment" as const, reference: finalAdjustment }
      : trunk ? { kind: "trunk_failure" as const, reference: trunk } : null;
    return { mode: project!.mode, source: "customer_confirmed" as const, project: project!, scope: order.projectScope, release, releasedContracts };
  }
}
