/** MM22只消费原运输服务及其字段投影；Task身份、发布、累计限额与批准仍由MM21/底座拥有。 */
import { z } from "zod";
import type { TaskRegisteredExecutor } from "@rental-os/ai-native-server/task-measured-effects";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import { MultimodalError } from "../../contracts";
import { quoteAcceptedTotals } from "../../orders/rules";
import { assignmentResources } from "../../waybills/rules";
import { transportTrackingInput, orderExplanationInput, ExtendedOrderExplainInput, CapacityCheckInput, TripCapacityCheckInput, ChangePreviewInput, DemandDraftInput, IncidentDraftInput, OrderSearchInput, OrderSearchResult, OrderSummary,
  PlanProposalInput, PolicyDraftInput, PolicyPreviewInput, PolicyReadInput, QuoteDraftInput, TransportDraftResult, ExtendedTransportTrackInput,
  TRANSPORT_TOOL_DEFINITIONS, TRANSPORT_TOOL_GAPS, type TransportConfirmedToolCode, type TransportToolCode } from "./contracts";
import type { TransportToolCall, TransportToolIntegration } from "./ports";
import { QuotePreviewInput, RouteCompareInput, TransportEventDraftInput } from "./contracts";
import { RouteSearchPreview } from "../../optimization/route-contracts";
import { PlanEtaObservation } from "../../optimization/eta-contracts";
import { CapacityObservation } from "../../optimization/capacity-contracts";
import { CustomerTransportProgress } from "../../orders/customer-transport/contracts";
import { transportManualEntry } from "./navigation";
import { explainCustomerProject } from "./customer-project";
import { previewTransportQuote } from "./quote-preview";
import { explainProjectPhysicalCargo } from "./project-cargo";
import { OrderAcceptanceView } from "../../orders/acceptance-contracts";

const deny = (message: string): never => { throw new MultimodalError("denied", message); };
const coreScope = z.object({ tenantId: z.string().min(1).max(191), userId: z.string().min(1).max(191),
  dataScope: z.enum(["all", "organization", "own"]), organizationId: z.string().min(1).max(191).nullable() }).strict();
export function transportSourcePage<Value>(rows: readonly Value[], offset: number, limit: number) {
  return { rows: rows.slice(offset, offset + limit), total: rows.length, offset, limit, hasMore: offset + limit < rows.length };
}
type DraftReceipt = { operationId: string; tenantId: string; enterpriseId: string | null;
  records: readonly { kind: string; id: string; revision: number; state: string }[] };
function draftResult(receipt: DraftReceipt, call: TransportToolCall, operationId: string, enterpriseId: string | null, kind: string) {
  const record = receipt.records.find(item => item.kind === kind);
  if (receipt.operationId !== operationId || receipt.tenantId !== call.principal.tenantId || receipt.enterpriseId !== enterpriseId || !record || record.state !== "draft")
    return deny("原运输草稿收据范围、类型或状态不一致");
  return TransportDraftResult.parse({ operationId, tenantId: receipt.tenantId, enterpriseId, recordId: record.id, revision: record.revision,
    state: "draft", receiptReference: `multimodal:operation:${operationId}`, businessEffect: "draft_only" });
}
function operator(call: TransportToolCall, enterpriseId: string | null): asserts enterpriseId is string {
  if (call.principal.audience !== "operator" || !enterpriseId) deny("企业工具须选择当前获权企业，不能用客户身份代办");
}
export class MultimodalTransportTools {
  constructor(private readonly integration: TransportToolIntegration) {
    if (!integration.authority || typeof integration.authority.withCall !== "function" || !Number.isSafeInteger(integration.limits.maxSourceRows)
      || integration.limits.maxSourceRows < 1 || integration.limits.maxSourceRows > 50 || !Number.isSafeInteger(integration.limits.timeoutMs) || integration.limits.timeoutMs < 1)
      throw new Error("运输工具缺少原任务权威或已发布限额");
  }
  catalogue() {
    return { tools: TRANSPORT_TOOL_DEFINITIONS.map(({ input: _input, ...tool }) => ({ ...tool, limits: this.integration.limits,
      publication: "requires_current_owner_publication" as const, executor: tool.code === "multimodal.route.compare" && !this.integration.routeComparison
        || tool.code === "multimodal.quote.preview" && !this.integration.quotePreview
        || tool.code === "multimodal.transport.event.draft.save" && !this.integration.eventDrafts ? "dependency_missing" as const : tool.risk === "R2"
        ? this.integration.confirmations?.[tool.code] ? "owner_participant" as const : "dependency_missing" as const : "core_adapter" as const })),
      gaps: TRANSPORT_TOOL_GAPS };
  }
  private assertContext(call: TransportToolCall) {
    const context = call.context;
    if (!validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, context, AI_EXECUTION_CONTEXT_SCHEMAS)
      || context.audience !== call.principal.audience || context.scope.kind !== "tenant" || context.scope.tenantId !== call.principal.tenantId
      || !["operator", "client"].includes(context.audience) || context.actor.kind !== "user" || context.actor.userId !== call.principal.subjectId)
      deny("原任务与Core当前用户、租户或受众不一致");
    if (context.audience === "operator" && "access" in context) {
      const access = context.access;
      // 原Task的空selected不授地点；只有同Native原Core范围与当前主体和范围一致时才继续由业务服务复权。
      const original = coreScope.safeParse(call.coreScope), emptyTaskLocation = access.locationScope.mode === "selected" && access.locationScope.locationIds.length === 0;
      const matchedCore = emptyTaskLocation && original.success && original.data.tenantId === call.principal.tenantId
        && original.data.userId === call.principal.subjectId && original.data.dataScope === access.dataScope
        && original.data.organizationId === (access.organizationId ?? null);
      if (access.locationScope.mode !== "all" && !matchedCore || access.dataScope === "store"
        || access.dataScope === "organization" && !access.organizationId) deny("原任务空间、地点或组织限制不能提升为多式联运范围");
    }
  }
  private call<Input>(code: TransportToolCode, schema: z.ZodType<Input, z.ZodTypeDef, unknown>, raw: unknown, work: (input: Input, call: TransportToolCall) => Promise<unknown>) {
    const input = schema.parse(raw);
    return this.integration.authority.withCall({ tool: code, version: "1", input, limits: this.integration.limits }, async call => {
      call.signal.throwIfAborted(); this.assertContext(call); await call.revalidate(); this.assertContext(call);
      const result = await work(input, call); call.signal.throwIfAborted(); await call.revalidate(); this.assertContext(call);
      if (!result || typeof result !== "object" || Array.isArray(result)) return deny("原运输结果格式不一致");
      const released = await call.release({ ...result, manualEntry: transportManualEntry(code, call.principal, input, result) });
      call.signal.throwIfAborted(); await call.revalidate(); this.assertContext(call); return released;
    });
  }
  searchOrders(input: unknown) {
    return this.call("multimodal.order.search", OrderSearchInput, input, async (value, call) => {
      const mode = call.principal.audience === "client" ? "customer" : "enterprise";
      if (mode === "enterprise") operator(call, value.query.enterpriseId ?? null);
      const query = { ...value.query, limit: Math.min(value.query.limit, this.integration.limits.maxSourceRows) };
      const result = await call.services.orders.page(call.principal, query, mode);
      return OrderSearchResult.parse({ rows: result.rows.map(({ kind, value: record }) => OrderSummary.parse({ kind, id: record.id,
        revision: record.revision, state: record.state, number: "internalNumber" in record ? record.internalNumber : null,
        enterpriseId: "enterpriseId" in record ? record.enterpriseId : null,
        projectId: "projectScope" in record ? record.projectScope?.projectId ?? null : null,
        mode: "projectScope" in record && record.projectScope && "mode" in record.projectScope ? record.projectScope.mode : null,
        sourceUpdatedAt: "updatedAt" in record ? record.updatedAt : null })), total: result.total, offset: query.offset, limit: query.limit,
        scope: mode, observed: "original_core" });
    });
  }
  compareRoutes(input: unknown) {
    if (this.integration.routeComparison !== "operator_confirmed_contract") throw new MultimodalError("state_conflict", "原任务尚未装配企业线路观察参加者");
    return this.call("multimodal.route.compare", RouteCompareInput, input, async (value, call) => {
      operator(call, value.enterpriseId);
      if (!call.services.routes) throw new MultimodalError("state_conflict", "当前同Native线路服务未接");
      const source = RouteSearchPreview.parse(await call.services.routes.preview(call.principal, value.enterpriseId, value.query));
      if (source.tenantId !== call.principal.tenantId || source.enterpriseId !== value.enterpriseId || source.orderId !== value.query.orderId
        || source.orderRevision !== value.query.expectedOrderRevision || JSON.stringify(source.request) !== JSON.stringify(value.query)) deny("线路来源与原请求范围不符");
      const rows = source.candidates.map(row => ({ key: row.key, state: row.state, rank: row.rank, arrivalAt: row.arrivalAt, transfers: row.transfers,
        cost: row.cost, score: row.score, issues: [...new Set([...row.issues, ...row.legs.flatMap(leg => leg.issues)])],
        legs: row.legs.map(leg => ({ route: leg.route, legIndex: leg.legIndex, mode: leg.mode, from: leg.from, to: leg.to, fromTitle: leg.fromTitle, toTitle: leg.toTitle,
          departureAt: leg.departureAt, arrivalAt: leg.arrivalAt, readyAt: leg.readyAt, schedule: leg.schedule, trip: leg.trip, state: leg.state })) }));
      return { orderId: source.orderId, orderRevision: source.orderRevision, enterpriseId: source.enterpriseId, projectId: source.projectId,
        promisedArrivalAt: source.promisedArrivalAt, evaluatedAt: source.evaluatedAt, basisHash: source.basisHash, coverage: source.coverage, issues: source.issues,
        ranking: { sort: source.request.sort, weights: source.request.weights, preference: source.request.preference ?? null },
        page: transportSourcePage(rows, value.offset, Math.min(value.limit, this.integration.limits.maxSourceRows)),
        businessEffect: "none", scope: "operator_confirmed_contract", customerSalesProjection: "not_connected" };
    });
  }
  explainOrder(input: unknown) {
    orderExplanationInput(this.integration.customerProjects === "customer_owned_project", this.integration.projectCargo === "operator_original_ledger").parse(input);
    return this.call("multimodal.order.explain", ExtendedOrderExplainInput, input, async (value, call) => {
      if (value.kind === "customer_project") return explainCustomerProject(value, call, this.integration.limits.maxSourceRows,
        this.integration.customerProjectCargo === "customer_original_project");
      const page = <Value>(rows: readonly Value[]) => transportSourcePage(rows, value.offset, Math.min(value.limit, this.integration.limits.maxSourceRows));
      if (value.kind === "project") {
        operator(call, value.enterpriseId);
        const source = await call.services.plans.projects.overview(call.principal, value.enterpriseId, value.id);
        if ("physicalCargo" in value && value.physicalCargo)
          return explainProjectPhysicalCargo(value, call, source, this.integration.limits.maxSourceRows);
        const summary = { kind: "project", projectId: source.projectId, revision: source.projectRevision, mode: source.mode,
          visibility: source.visibility, contractCount: source.contracts.length, planCount: source.plans.length };
        if (value.section === "summary") return summary;
        if (value.section === "plans") return { ...summary, page: page(source.plans.map(plan => ({ id: plan.id, revision: plan.revision, version: plan.version,
          state: plan.state, segmentCount: plan.segments.length, flowCount: plan.flows.length, bindingCount: plan.bindings.length, approvalCount: plan.approvals.length }))) };
        if (value.section === "cargo") return { ...summary, quantityBasis: "contract_allocations_not_physical_ledger", page: page(source.contracts.flatMap(contract => contract.cargo.map(line => ({ ...line,
          orderId: contract.orderId, orderRevision: contract.orderRevision, scopeId: contract.scopeId, own: contract.own })))) };
        return deny("共同项目不开放他企合同价格；请读取本方合同或受托任务");
      }
      if (value.kind === "commission") {
        operator(call, value.enterpriseId);
        const source = await call.services.plans.receivedCommission(call.principal, value.enterpriseId, value.id);
        const summary = { kind: "commission", id: source.id, revision: source.revision, state: source.state, orderId: source.orderId,
          enterpriseId: source.enterpriseId, supplierEnterpriseId: source.supplierEnterpriseId, projectScope: source.projectScope ?? null,
          totals: source.agreedPrice?.totals ?? null, sourceUpdatedAt: source.updatedAt };
        if (value.section === "summary") return summary;
        if (value.section === "cargo") return { ...summary, page: page(source.cargo) };
        if (value.section === "prices") return { ...summary, page: source.agreedPrice ? page(source.agreedPrice.lines) : null };
        return deny("受托企业只读原双边任务范围，完整计划请回原获权入口");
      }
      const customer = call.principal.audience === "client";
      if (customer && value.enterpriseId !== null) deny("客户入口不接受企业操作范围");
      if (!customer) operator(call, value.enterpriseId);
      const document = await call.services.orders.get(call.principal, "order", value.id, customer ? "customer" : "enterprise", value.enterpriseId ?? undefined);
      if (document.kind !== "order") return deny("原订单类型不一致");
      const order = document.value, quote = order.acceptedQuote;
      const totals = quote ? "totals" in quote ? quote.totals : quoteAcceptedTotals(quote) : null;
      let acceptance: OrderAcceptanceView | undefined;
      if (!customer && order.kind === "transport" && this.integration.orderAcceptance === "operator_original_receipt") {
        if (!call.services.orders.acceptance) throw new MultimodalError("state_conflict", "当前Task的原订单受理读取尚未装配");
        acceptance = OrderAcceptanceView.parse(await call.services.orders.acceptance.read(call.principal, value.enterpriseId ?? "", order.id,
          { expectedOrderRevision: order.revision }));
        if (acceptance.orderId !== order.id || acceptance.orderRevision !== order.revision || acceptance.enterpriseId !== value.enterpriseId)
          throw new MultimodalError("state_conflict", "原受理来源与当前合同或企业不一致");
      }
      const summary = { kind: "order", id: order.id, revision: order.revision, number: order.internalNumber, state: order.state, enterpriseId: order.enterpriseId,
        projectScope: order.projectScope ?? null, contractGates: order.gateProjection, totals, sourceUpdatedAt: order.updatedAt,
        ...(acceptance ? { acceptance } : {}),
        fulfillmentBoundary: "合同成立与实际履约分别记录；中段完成不代表整个项目交付" };
      if (value.section === "summary") return summary;
      if (value.section === "cargo") return { ...summary, page: order.payload.kind === "transport" ? page(order.payload.cargo) : page(order.payload.services) };
      if (value.section === "prices") return { ...summary, quoteId: quote?.id ?? null, quoteVersion: quote?.version ?? null,
        promisedArrivalAt: quote?.promisedArrivalAt ?? null, terms: quote?.terms ?? null };
      return deny("请从原计划入口读取当前授权的项目或合同计划");
    });
  }
  previewQuote(input: unknown) {
    if (this.integration.quotePreview !== "operator_original_sources") return deny("当前 Task 尚未装配原询价、计价及权益预览来源");
    return this.call("multimodal.quote.preview", QuotePreviewInput, input, async (value, call) => {
      operator(call, value.enterpriseId); return previewTransportQuote(value, call, this.integration.limits.maxSourceRows);
    });
  }
  track(input: unknown) {
    transportTrackingInput({ customer: this.integration.customerTracking === "customer_order_progress", eta: this.integration.etaTracking === "operator_saved_observation" }).parse(input);
    return this.call("multimodal.transport.track", ExtendedTransportTrackInput, input, async (value, call) => {
      if ("kind" in value) {
        if (call.principal.audience !== "client") deny("本人合同进度须由原客户Task读取");
        if (!call.services.customerTransport) throw new MultimodalError("state_conflict", "当前Task的原本人合同进度服务尚未装配");
        const query = { ...value.query, limit: Math.min(value.query.limit, this.integration.limits.maxSourceRows) };
        const progress = CustomerTransportProgress.parse(await call.services.customerTransport.read(call.principal, value.orderId, query));
        if (progress.orderId !== value.orderId || progress.orderRevision !== query.expectedOrderRevision
          || progress.waybills.length !== Math.min(query.limit, Math.max(0, progress.totalWaybills - query.offset))
          || new Set(progress.waybills.map(row => row.id)).size !== progress.waybills.length) deny("原客户合同进度与本次版本或分页不符");
        return { kind: value.kind, orderId: progress.orderId, orderRevision: progress.orderRevision,
          currentPlan: progress.currentPlan ? { id: progress.currentPlan.id, version: progress.currentPlan.version,
            segments: transportSourcePage(progress.currentPlan.segments, 0, query.limit) } : null,
          page: { rows: progress.waybills, total: progress.totalWaybills, offset: query.offset, limit: query.limit,
            hasMore: query.offset + query.limit < progress.totalWaybills }, observed: "original_core", coverage: "customer_contract_progress",
          limitation: "仅本合同的原计划、运单状态和实际装发到时间；未提供GPS、ETA或签收证明，分段完成不代表整个项目交付" };
      }
      if (call.principal.audience === "client") { if (value.enterpriseId !== null) deny("客户运踪不能指定企业读取范围"); }
      else operator(call, value.enterpriseId);
      if (value.eta && (call.principal.audience !== "operator" || !value.enterpriseId || value.query.waybillId || value.query.target || value.query.from || value.query.until))
        deny("企业整份合同才能附原计划ETA；客户、局部运单/资源及期间轨迹须沿各自原投影");
      const tracking = await call.services.containers.track(call.principal, { ...value.query, limit: Math.min(value.query.limit, this.integration.limits.maxSourceRows) }, value.enterpriseId ?? undefined);
      if (!value.eta) return tracking;
      if (!call.services.etas) throw new MultimodalError("state_conflict", "当前同Native的原计划ETA读取尚未装配");
      const observation = PlanEtaObservation.parse(await call.services.etas.get(call.principal, value.enterpriseId!, value.eta.observationId)), source = observation.preview;
      if (observation.id !== value.eta.observationId || observation.tenantId !== call.principal.tenantId || observation.enterpriseId !== value.enterpriseId
        || source.tenantId !== observation.tenantId || source.enterpriseId !== value.enterpriseId || source.orderId !== value.query.orderId) deny("ETA观察与本次原合同运踪范围不符");
      return { ...tracking, eta: { observationId: observation.id, orderId: source.orderId, projectId: source.projectId, planId: source.planId, planVersion: source.planVersion,
        planRevision: source.request.expectedPlanRevision, evaluatedAt: source.evaluatedAt, savedAt: observation.createdAt, freshness: "saved_observation_not_recomputed",
        visibility: source.visibility, coverage: source.coverage, status: source.status, promisedArrivalAt: source.promisedArrivalAt, plannedArrivalAt: source.plannedArrivalAt,
        latestEstimatedArrivalAt: source.latestEstimatedArrivalAt, late: source.late, issues: source.issues, basisHash: source.basisHash,
        page: transportSourcePage(source.flows.map(flow => ({ flowId: flow.flowId, segmentId: flow.segmentId, title: flow.title, segmentTitle: flow.segmentTitle,
          fromTitle: flow.fromTitle, toTitle: flow.toTitle, mode: flow.mode, readyAt: flow.readyAt, departureAt: flow.departureAt, arrivalAt: flow.arrivalAt,
          plannedArrivalAt: flow.plannedArrivalAt, status: flow.status, basis: flow.basis, late: flow.late, hasHiddenSources: flow.hasHiddenSources,
          cargoLineCount: flow.cargo.length, sourceFlowCount: flow.sourceFlowIds.length, issues: flow.issues })), value.eta.offset, Math.min(value.eta.limit, this.integration.limits.maxSourceRows)) } };
    });
  }
  capacity(input: unknown) {
    if (this.integration.capacityObservation !== "operator_resource_window") TripCapacityCheckInput.parse(input);
    return this.call("multimodal.capacity.check", CapacityCheckInput, input, async (value, call) => {
      operator(call, value.enterpriseId);
      if ("query" in value) {
        if (!call.services.capacities) throw new MultimodalError("state_conflict", "当前同Native原容量观察服务尚未装配");
        const source = CapacityObservation.parse(await call.services.capacities.observe(call.principal, value.enterpriseId, value.query));
        if (source.tenantId !== call.principal.tenantId || source.enterpriseId !== value.enterpriseId || JSON.stringify(source.request) !== JSON.stringify(value.query)) deny("原容量来源与本次查询范围不符");
        const limit = Math.min(value.limit, this.integration.limits.maxSourceRows);
        return { enterpriseId: source.enterpriseId, target: source.target, title: source.title, kind: source.kind, mode: source.mode,
          from: source.request.from, until: source.request.until, unit: source.request.unit, state: source.state,
          confirmed: source.confirmed, occupied: source.occupied, remaining: source.remaining, available: source.available, exclusiveOccupied: source.exclusiveOccupied,
          safety: source.safety, limits: { cargoDescription: source.limits.cargoDescription, maximumWeightTonnes: source.limits.maximumWeightTonnes,
            maximumVolumeM3: source.limits.maximumVolumeM3, dangerousGoods: source.limits.dangerousGoods, temperatureRequirements: source.limits.temperatureRequirements },
          issues: { ...transportSourcePage(source.issues, value.offset, limit), total: source.issueCount, hasMore: value.offset + limit < source.issueCount,
            sourceTruncated: source.issueCount > source.issues.length }, evaluatedAt: source.evaluatedAt, sourceObservedAt: source.sourceObservedAt,
          occupancyBasis: source.occupancyBasis, reservation: source.reservation, scope: source.scope, basisHash: source.basisHash,
          limitation: "当前资源观察不代表已配载；实际安排仍核原合同、货物、资格及同事务容量" };
      }
      const record = await call.services.waybills.get(call.principal, value.enterpriseId, "trip", value.id);
      if (record.kind !== "trip") return deny("须读取原趟次资源方案");
      const trip = record.value, capacity = await call.services.waybills.tripCapacities(call.principal, value.enterpriseId, value.id);
      if (capacity.revision !== trip.revision) return deny("趟次版本已变化，请重读容量");
      const limit = Math.min(value.limit, this.integration.limits.maxSourceRows), resources = assignmentResources(trip.assignment);
      const safety = [];
      for (const target of resources.slice(value.offset, value.offset + limit)) {
        call.signal.throwIfAborted(); await call.revalidate(); this.assertContext(call);
        const driver = trip.assignment.mode === "road" ? trip.assignment.drivers.find(item => item.resource.id === target.reference.id) : undefined;
        safety.push({ resource: target.reference, type: target.type, gate: await call.services.safety.readiness(call.principal, target.reference.id,
          { from: trip.loadFrom, until: trip.releaseUntil, ...(driver ? { driverPolicy: driver.policy, activity: "driving" } : {}) }) });
      }
      return { tripId: trip.id, revision: trip.revision, mode: trip.assignment.mode, from: trip.loadFrom, until: trip.releaseUntil,
        capacity: transportSourcePage(capacity.rows, value.offset, limit), safety: { rows: safety, total: resources.length, offset: value.offset, limit },
        sourceUpdatedAt: trip.updatedAt, externalConnection: trip.externalConnection, reservation: "none", observation: "current_snapshots",
        limitation: "各原来源当前只读结果；容量与安全不代替实际派单时同事务重核" };
    });
  }
  saveDemand(input: unknown) {
    return this.call("multimodal.demand.draft.save", DemandDraftInput, input, async (value, call) => {
      if (call.principal.audience !== "client") deny("当前需求草稿须经本人客户身份；业务员代录参加者尚未接入");
      return draftResult(await call.services.orders.demands.save(call.principal, value), call, value.operationId, null, "demand");
    });
  }
  saveQuote(input: unknown) {
    return this.call("multimodal.quote.draft.save", QuoteDraftInput, input, async (value, call) => {
      operator(call, value.enterpriseId);
      return draftResult(await call.services.orders.quotes.save(call.principal, value.enterpriseId, value.command), call, value.command.operationId, value.enterpriseId, "quote");
    });
  }
  proposePlan(input: unknown) {
    return this.call("multimodal.transport.plan.propose", PlanProposalInput, input, async (value, call) => {
      operator(call, value.enterpriseId);
      const receipt = value.kind === "project" ? await call.services.plans.projects.plans.save(call.principal, value.enterpriseId, value.command)
        : await call.services.plans.plans.save(call.principal, value.enterpriseId, value.command);
      return draftResult(receipt, call, value.command.operationId, value.enterpriseId, "plan");
    });
  }
  previewChange(input: unknown) {
    return this.call("multimodal.change.preview", ChangePreviewInput, input, async (value, call) => {
      if (call.principal.audience === "client") { if (value.enterpriseId !== null) deny("货主只能读取本人变更申请影响"); }
      else operator(call, value.enterpriseId);
      return call.services.exceptions.changes.preview(call.principal, value.enterpriseId, value.command);
    });
  }
  saveIncidentDraft(input: unknown) {
    return this.call("multimodal.exception.draft.save", IncidentDraftInput, input, async (value, call) => {
      if (call.principal.audience === "client") { if (value.enterpriseId !== null) deny("客户仅保存本人异常材料"); }
      else operator(call, value.enterpriseId);
      const receipt = await call.services.exceptions.incidentDrafts.save(call.principal, value.enterpriseId, value.command);
      if (receipt.actorEnterpriseId !== value.enterpriseId || receipt.action !== "save_incident_draft" || receipt.orderId !== value.command.orderId
        || call.principal.audience === "client" && receipt.requesterUserId !== call.principal.subjectId) return deny("异常草稿收据入口、原合同或本人范围不符");
      // 异常原收据的enterpriseId是责任合同方；工具返回当前办理方，不把客户误作企业。
      return draftResult({ ...receipt, enterpriseId: receipt.actorEnterpriseId }, call, value.command.operationId, value.enterpriseId, "incident_draft");
    });
  }
  saveTransportEventDraft(input: unknown) {
    if (this.integration.eventDrafts !== "operator_original_draft") throw new MultimodalError("state_conflict", "原任务尚未装配物流材料服务");
    return this.call("multimodal.transport.event.draft.save", TransportEventDraftInput, input, async (value, call) => {
      operator(call, value.enterpriseId);
      if (!call.services.eventDrafts) throw new MultimodalError("state_conflict", "缺少同事务物流草稿参加者");
      const receipt = await call.services.eventDrafts.save(call.principal, value.enterpriseId, value.command);
      if (receipt.domain !== "transport_event_draft" || receipt.action !== "save" || receipt.requesterUserId !== call.principal.subjectId)
        return deny("物流草稿收据不属于本次原作者保存");
      return draftResult(receipt, call, value.command.operationId, value.enterpriseId, "transport_event_draft");
    });
  }
  previewPolicy(input: unknown) {
    return this.call("multimodal.automation.policy.preview", PolicyPreviewInput, input, async (value, call) => {
      operator(call, value.enterpriseId);
      if (!call.services.policies) throw new MultimodalError("state_conflict", "当前同Native原政策服务未接");
      const result = await call.services.policies.preview(call.principal, value.enterpriseId, value.id, value.sample), facts = result.facts;
      return { ...result, issues: transportSourcePage(result.issues, 0, this.integration.limits.maxSourceRows), facts: facts ? { locator: facts.locator,
        observedAt: facts.observedAt, event: facts.event, businessKey: facts.businessKey, intentKey: facts.intentKey, inputHash: facts.inputHash,
        quantityUnit: facts.quantityUnit, quantity: facts.quantity, amount: facts.amount, cost: facts.cost, from: facts.from, until: facts.until,
        gates: facts.gates, hosting: facts.hosting, evidence: facts.evidence } : null, businessEffect: "none" };
    });
  }
  savePolicy(input: unknown) {
    return this.call("multimodal.automation.policy.draft.save", PolicyDraftInput, input, async (value, call) => {
      operator(call, value.enterpriseId);
      if (!call.services.policies) throw new MultimodalError("state_conflict", "当前同Native原政策服务未接");
      const receipt = await call.services.policies.save(call.principal, value.enterpriseId, value.command);
      return draftResult({ ...receipt, records: [{ kind: "policy", id: receipt.policyId, revision: receipt.revision, state: receipt.state }] },
        call, value.command.operationId, value.enterpriseId, "policy");
    });
  }
  policyStatus(input: unknown) {
    return this.call("multimodal.automation.status.read", PolicyReadInput, input, async (value, call) => {
      operator(call, value.enterpriseId);
      if (!call.services.policies) throw new MultimodalError("state_conflict", "当前同Native原政策服务未接");
      const result = await call.services.policies.get(call.principal, value.enterpriseId, value.id), policy = result.policy;
      const summary = { policyId: policy.id, enterpriseId: policy.enterpriseId, revision: policy.revision, version: policy.version, state: result.effectiveState,
        automation: result.automation, detailsAccess: result.detailsAccess, name: policy.definition.name, actions: policy.definition.actions,
        validFrom: policy.definition.validFrom, validUntil: policy.definition.validUntil, hosting: policy.definition.hosting,
        sourceUpdatedAt: policy.updatedAt, simulationId: result.simulation?.id ?? null, usageCount: result.usage?.length ?? null };
      const page = <Value>(rows: readonly Value[]) => transportSourcePage(rows, value.offset, Math.min(value.limit, this.integration.limits.maxSourceRows));
      if (value.section === "summary") return summary;
      if (value.section === "usage") return { ...summary, page: result.usage ? page(result.usage) : null };
      return { ...summary, page: result.simulation ? page(result.simulation.samples.map(item => ({ locator: item.locator, eligible: item.eligible,
        evaluatedAt: item.evaluatedAt, inputHash: item.inputHash, issues: transportSourcePage(item.issues, 0, this.integration.limits.maxSourceRows) }))) : null };
    });
  }
  confirmationExecutor(code: TransportConfirmedToolCode): TaskRegisteredExecutor | undefined {
    const owner = this.integration.confirmations?.[code]; if (!owner) return;
    return { async resolve(requestedCode, version) {
      if (requestedCode !== code || version !== "1") return null;
      const executor = await owner.resolve(code, version);
      if (executor && executor.phase !== "confirmation") deny("运输R2须沿原逐项批准参加者执行");
      return executor;
    } };
  }
}
