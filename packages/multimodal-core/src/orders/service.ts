/** 询价、报价与合同的模块入口；宿主供原身份事务，客户读取逐对象核原成员关系并采用专用字段投影。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { InquirySummary, OrderDocumentSchema, OrdersQuery, QuoteCollectionChoices, type DemandPayload, type OrderDocument, type OrderRecordKind } from "./contracts";
import type { OrdersContext, OrdersDependencies, OrdersExecution, OrdersReadScope } from "./ports";
import { OrdersWorkflow, orderDenied } from "./context";
import { OrdersDemands } from "./demands";
import { OrdersQuotes } from "./quotes";
import { OrdersAcceptance } from "./acceptance";
import { OrdersFulfillment } from "./fulfillment";
import { OrdersRecurring } from "./recurring";
import { OrdersProjects } from "./projects";
import { projectSnapshot } from "./project-rules";
import type { TransportProject } from "./project-contracts";
import { OrdersContractAdjustments } from "./contract-adjustments";
import { OrdersTrunkFormation } from "./trunk-formation";
import { OrdersTrunkFailureRelease } from "./trunk-failure-release";
import { CustomerOrderDocument, CustomerOrderSchema, customerQuote, customerConditionalRelease, customerPreviousPublishedQuote } from "./projections";
import { payloadForShare, repeatDemandDraft, validateShareAllocations } from "./rules";
import { randomUUID } from "node:crypto";

// 受理和内部报价都不构成成交。保留计价所需区域与节点，不改原合同使用的需求与地址快照。
const concealedContact = { address: "成交后可见", contactName: "成交后可见", contactPhone: "成交后可见" };
function inquiryPayload(value: DemandPayload): DemandPayload {
  if (value.kind === "service") return { ...value, contact: { ...value.contact, ...concealedContact }, documents: [] };
  return { ...value, origin: { ...value.origin, ...concealedContact }, destination: { ...value.destination, ...concealedContact } };
}

export class MultimodalOrdersService {
  readonly workflow: OrdersWorkflow;
  readonly demands: OrdersDemands;
  readonly quotes: OrdersQuotes;
  readonly acceptance: OrdersAcceptance;
  readonly fulfillment: OrdersFulfillment;
  readonly recurring: OrdersRecurring;
  readonly projects: OrdersProjects;
  readonly contractAdjustments: OrdersContractAdjustments;
  readonly trunkFormation: OrdersTrunkFormation;
  readonly trunkFailureRelease: OrdersTrunkFailureRelease;
  constructor(execution: OrdersExecution, dependencies: OrdersDependencies, clock: () => Date = () => new Date()) {
    this.workflow = new OrdersWorkflow(execution, dependencies, clock); this.demands = new OrdersDemands(this.workflow);
    this.acceptance = new OrdersAcceptance(this.workflow);
    this.contractAdjustments = new OrdersContractAdjustments(this.workflow);
    this.trunkFormation = new OrdersTrunkFormation(this.workflow);
    this.trunkFailureRelease = new OrdersTrunkFailureRelease(this.workflow);
    this.projects = new OrdersProjects(this.workflow); this.quotes = new OrdersQuotes(this.workflow, this.projects); this.fulfillment = new OrdersFulfillment(this.workflow); this.recurring = new OrdersRecurring(this.workflow);
  }
  async assertReceipt(context: OrdersContext, receipt: Parameters<OrdersWorkflow["assertReceipt"]>[1]) { return this.workflow.assertReceipt(context, receipt); }
  async assertReadIn(context: OrdersContext, document: OrderDocument, mode: "customer" | "enterprise" | "pool", enterpriseId?: string) {
    const { workflow } = this;
    workflow.context(context.principal, context);
    if (document.value.tenantId !== context.access.tenantId) orderDenied("原订单对象不属于当前租户");
    if (mode === "pool") {
      workflow.pool(context);
      const demand = document.kind === "demand" ? document.value : document.kind === "share" ? await workflow.get(context, "demand", document.value.demandId) : null;
      if (!demand || !["submitted", "assigned", "partially_accepted"].includes(demand.state)) orderDenied("待受理池只提供当前可分派需求及份额");
      return;
    }
    if (mode === "enterprise") {
      if (!enterpriseId || !("enterpriseId" in document.value) || document.value.enterpriseId !== enterpriseId) orderDenied("企业入口不能读取公共需求或其他企业报价");
      await workflow.enterprise(context, enterpriseId!, "orders:read"); return;
    }
    const value = document.value;
    if (document.kind === "inquiry") orderDenied("客户报价查询不提供企业内部受理资料");
    const userId = "requesterUserId" in value ? value.requesterUserId : "customerUserId" in value ? value.customerUserId
      : document.kind === "share" ? (await workflow.get(context, "demand", document.value.demandId)).requesterUserId
        : document.kind === "delivery" ? (await workflow.get(context, "order", document.value.orderId)).customerUserId : null;
    if (!userId) orderDenied("缺少原需求拥有者"); workflow.customer(context, userId!);
    if ("customerId" in value && "enterpriseId" in value) await workflow.customerParty(context, value.enterpriseId, value.customerId, context.access.userId);
    if (document.kind === "quote" && (!document.value.releasedAt || !["approved", "accepted", "expired", "superseded"].includes(value.state))) orderDenied("该报价未向客户发布");
  }
  private async project(context: OrdersContext, document: OrderDocument, customer: boolean, detail = false) {
    if (!customer) {
      if (document.kind === "order" && !document.value.acceptedQuote) {
        const { addressSnapshots: _snapshots, ...order } = document.value;
        return { kind: document.kind, value: { ...order, payload: inquiryPayload(order.payload),
          gateProjection: await this.fulfillment.gatesIn(context, document.value) } };
      }
      if (document.kind === "quote" && document.value.state !== "accepted") {
        // 报价另存地址簿原快照，包含门牌、联系人和电话，不能只遮盖客户档案。
        const { addressSnapshots: _snapshots, ...quote } = document.value;
        return { kind: document.kind, value: { ...quote, customer: { ...quote.customer, ...concealedContact } } };
      }
      if (document.kind === "order") return { ...document, value: { ...document.value, gateProjection: await this.fulfillment.gatesIn(context, document.value) } };
      return document;
    }
    if (document.kind === "quote") {
      const current = document.value, value = customerQuote(current, await this.workflow.get(context, "demand", current.demandId),
        await this.workflow.get(context, "share", current.shareId));
      const previous = detail && current.version > 1 && await context.store.orders.previousPublishedQuote(current.inquiryId, current.version);
      if (previous) {
        if (previous.id === current.id || previous.version >= current.version || previous.inquiryId !== current.inquiryId
          || previous.enterpriseId !== current.enterpriseId || previous.customerId !== current.customerId || previous.customerUserId !== current.customerUserId
          || previous.demandId !== current.demandId || previous.shareId !== current.shareId) orderDenied("上一正式报价不属于本次询价及客户");
        await this.assertReadIn(context, { kind: "quote", value: previous }, "customer");
        return CustomerOrderDocument.parse({ kind: "quote", value: { ...value, previousPublished: customerPreviousPublishedQuote(previous) } });
      }
      return CustomerOrderDocument.parse({ kind: "quote", value });
    }
    if (document.kind === "order") {
      const order = document.value, acceptedQuote = order.acceptedQuote ? customerQuote(order.acceptedQuote,
        await this.workflow.get(context, "demand", order.demandId), await this.workflow.get(context, "share", order.shareId)) : null;
      return CustomerOrderDocument.parse({ kind: "order", value: { ...CustomerOrderSchema.omit({ acceptedQuote: true, benefitReservationId: true }).strip().parse(order), acceptedQuote, benefitReservationId: order.benefitReservation?.id ?? null,
        ...(order.trunkFailureRelease ? { conditionalRelease: customerConditionalRelease(order.trunkFailureRelease) } : {}),
        gateProjection: await this.fulfillment.gatesIn(context, order) } });
    }
    return CustomerOrderDocument.parse(document);
  }
  page(principal: CorePrincipal, input: unknown, mode: "customer" | "enterprise" | "pool") {
    const query = OrdersQuery.parse(input), permission = mode === "customer" ? "orders:self" : mode === "pool" ? "inquiries:assign" : "orders:read";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); this.workflow.require(context, permission);
      if (query.recurringTemplateId) {
        if (mode !== "customer" || query.kind !== "demand") orderDenied("只能读取本人模板已经生成的需求");
        const template = await this.workflow.get(context, "template", query.recurringTemplateId);
        this.workflow.customer(context, template.requesterUserId);
      }
      let scope: OrdersReadScope;
      if (mode === "customer") { this.workflow.customer(context, access.userId); scope = { kind: "customer", userId: access.userId }; }
      else if (mode === "pool") { this.workflow.pool(context); if (query.kind !== "demand") orderDenied("待受理池按需求查询"); scope = { kind: "pool" }; }
      else {
        if (!query.enterpriseId || ["demand", "share", "template"].includes(query.kind)) orderDenied("须选择当前企业的询价、报价或合同");
        await this.workflow.enterprise(context, query.enterpriseId!, "orders:read"); scope = { kind: "enterprise", enterpriseId: query.enterpriseId! };
      }
      const page = await store.orders.page(query, scope);
      if (query.recurringTemplateId && page.rows.some(row => row.kind !== "demand" || row.value.recurringTemplateId !== query.recurringTemplateId))
        orderDenied("需求批次不属于当前模板");
      // 同一企业分页只复核一次当前岗位。逐条核对隔离键，避免每行另开详情查询。
      if (scope.kind === "enterprise" && query.kind === "inquiry" && store.orders.inquirySources) {
        const { enterpriseId } = scope, { tenantId } = access;
        const invited = page.rows.flatMap(row => {
          if (row.kind !== "inquiry" || row.value.tenantId !== tenantId || row.value.enterpriseId !== enterpriseId
            || query.shareId && row.value.shareId !== query.shareId || query.demandId && row.value.demandId !== query.demandId
            || query.state && row.value.state !== query.state) return orderDenied("询价与本企业查询范围不符");
          return row.value.state === "invited" ? [row.value] : [];
        });
        const sources = await store.orders.inquirySources(invited);
        const demands = new Map(sources.demands.map(row => [row.id, row]));
        const shares = new Map(sources.shares.map(row => [row.id, row]));
        const projects = new Map(sources.projects.map(row => [row.id, row]));
        const inquirySummaries = invited.map(row => {
          const demand = demands.get(row.demandId), share = shares.get(row.shareId);
          if (!demand || !share || demand.tenantId !== tenantId || share.tenantId !== tenantId || share.demandId !== demand.id)
            return orderDenied("本企业询价与原份额不一致");
          const { payload } = demand;
          validateShareAllocations(payload, share.allocations);
          const titles = new Map((payload.kind === "transport" ? payload.cargo : payload.services).map(line => [line.lineId, line.title]));
          const lines = share.allocations.map(({ lineId, quantity, unit }) => ({ lineId, title: titles.get(lineId), quantity, unit }));
          const base = { inquiryId: row.id, enterpriseId, demandId: demand.id, shareId: share.id, shareState: share.state, kind: payload.kind, lines };
          if (payload.kind === "service") return InquirySummary.parse({ ...base,
            serviceTime: { serviceFrom: payload.serviceFrom, serviceUntil: payload.serviceUntil } });
          if (!share.projectScope || share.state !== "open") return InquirySummary.parse(base);
          const project = projects.get(share.projectScope.projectId);
          if (!project || project.tenantId !== tenantId || project.requesterUserId !== demand.requesterUserId || project.demandId !== demand.id)
            return orderDenied("询价份额与原项目不一致");
          const { mode, service, legs } = this.projects.inquiryLegs(project, share);
          return InquirySummary.parse({ ...base, serviceWindow: { title: service.title, mode, fromAt: service.fromAt,
            untilAt: service.untilAt, modes: legs.map(leg => leg.mode) } });
        });
        await this.workflow.enterprise(context, enterpriseId, "orders:read");
        return { rows: page.rows, total: page.total, inquirySummaries };
      }
      const rows = await Promise.all(page.rows.map(async document => { await this.assertReadIn(context, document, mode, query.enterpriseId); return this.project(context, document, mode === "customer"); }));
      return { rows, total: page.total };
    });
  }
  get(principal: CorePrincipal, kind: OrderRecordKind, id: string, mode: "customer" | "enterprise" | "pool", enterpriseId?: string) {
    const permission = mode === "customer" ? "orders:self" : mode === "pool" ? "inquiries:assign" : "orders:read";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      return this.getIn(this.workflow.context(principal, { store, access }), kind, id, mode, enterpriseId);
    });
  }
  /** 同 Native 消费原读取和字段投影，仍由本领域核当前对象权限。 */
  async getIn(context: OrdersContext, kind: OrderRecordKind, id: string, mode: "customer" | "enterprise" | "pool", enterpriseId?: string) {
    this.workflow.require(context, mode === "customer" ? "orders:self" : mode === "pool" ? "inquiries:assign" : "orders:read");
    const value = await this.workflow.get(context, kind, id), document = OrderDocumentSchema.parse({ kind, value });
    await this.assertReadIn(context, document, mode, enterpriseId); return this.project(context, document, mode === "customer", true);
  }
  /** 原销售方在可报价份额内选择已核准账户。沿报价办理岗位核权，不开放财务目录。 */
  quoteCollectionChoices(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "orders:manage", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access });
      this.workflow.require(context, "orders:read");
      const seller = await this.workflow.enterprise(context, enterpriseId, "orders:manage", true, true);
      const inquiry = await this.workflow.get(context, "inquiry", id);
      if (inquiry.tenantId !== access.tenantId || inquiry.enterpriseId !== enterpriseId || inquiry.state !== "invited" || !inquiry.customerPartyId)
        throw new MultimodalError("denied", "当前询价未受理或不属于本企业");
      const share = await this.workflow.get(context, "share", inquiry.shareId);
      const demand = await this.workflow.get(context, "demand", inquiry.demandId);
      if (demand.tenantId !== access.tenantId || ["draft", "accepted", "withdrawn"].includes(demand.state)
        || await store.orders.acceptedOrder(share.id) || share.tenantId !== access.tenantId || share.demandId !== inquiry.demandId || share.state !== "open")
        throw new MultimodalError("state_conflict", "该询价份额已停止报价");
      await this.projects.scopeIn(context, share);
      await this.workflow.customerParty(context, enterpriseId, inquiry.customerPartyId, demand.requesterUserId, false, true);
      const accounts = (await store.directory.accounts(enterpriseId, null))
        .filter(row => row.tenantId === access.tenantId && row.enterpriseId === enterpriseId && row.partyId === null
          && row.state === "verified" && row.accountName === seller.legalName && row.currency === "CNY")
        .map(row => ({ id: row.id, bankName: row.bankName, lastFour: row.accountNumber.slice(-4) }));
      await this.workflow.enterprise(context, enterpriseId, "orders:manage", true, true);
      return QuoteCollectionChoices.parse({ enterpriseId, inquiryId: id, accounts });
    });
  }
  inquiry(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "orders:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "orders:read");
      const inquiry = await this.workflow.get(context, "inquiry", id);
      if (inquiry.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "询价不存在或不可见");
      const share = await this.workflow.get(context, "share", inquiry.shareId), demand = await this.workflow.get(context, "demand", inquiry.demandId);
      if (inquiry.id !== id || share.id !== inquiry.shareId || demand.id !== inquiry.demandId || share.demandId !== demand.id
        || inquiry.tenantId !== access.tenantId || demand.tenantId !== access.tenantId || share.tenantId !== access.tenantId)
        orderDenied("询价未关联当前租户的原需求份额");
      const range = inquiry.state === "invited" ? await this.projects.inquiryRangeIn(context, share, demand.requesterUserId) : undefined;
      const order = inquiry.customerPartyId ? await store.orders.orderForShare(enterpriseId, share.id) : undefined;
      if (order && (order.enterpriseId !== enterpriseId || order.shareId !== share.id || order.demandId !== demand.id
        || order.tenantId !== access.tenantId || order.customerId !== inquiry.customerPartyId || order.customerUserId !== demand.requesterUserId))
        orderDenied("询价与原受理单关系不符");
      await this.workflow.enterprise(context, enterpriseId, "orders:read");
      return { inquiry, share, requesterUserId: demand.requesterUserId, payload: inquiryPayload(payloadForShare(demand.payload, share.allocations)),
        ...(range ? { range } : {}), ...(order ? { receivedOrder: { id: order.id, internalNumber: order.internalNumber,
          state: order.state, revision: order.revision } } : {}) };
    });
  }
  shares(principal: CorePrincipal, demandId: string, pool = false) {
    const permission = pool ? "inquiries:assign" : "orders:self";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), demand = await this.workflow.get(context, "demand", demandId);
      await this.assertReadIn(context, { kind: "demand", value: demand }, pool ? "pool" : "customer");
      const rows = await store.orders.shares(demandId);
      if (!pool) return rows;
      // 同一次获权需求读取中汇总历史受邀企业，撤回的邀请也不得换号重复分派。
      const invited = new Map<string, string[]>();
      const targets = await store.orders.demandInquiries?.(demandId);
      for (const target of targets ?? []) {
        if (target.demandId !== demandId || target.tenantId !== access.tenantId)
          throw new MultimodalError("state_conflict", "原询价与当前需求不符");
        if (!access.operationsEnterpriseIds?.includes(target.enterpriseId)) continue;
        const ids = invited.get(target.shareId) ?? [];
        ids.push(target.enterpriseId);
        invited.set(target.shareId, ids);
      }
      const projects = new Map<string, TransportProject>();
      for (const share of rows) {
        const id = share.projectScope?.projectId;
        if (share.state !== "open" || !id || projects.has(id)) continue;
        const project = await store.orders.project(id);
        if (!project || project.id !== id || project.tenantId !== access.tenantId || project.demandId !== demand.id)
          throw new MultimodalError("state_conflict", "分派项目与需求不一致");
        projects.set(id, project);
      }
      return rows.map(share => {
        if (share.state !== "open") return share;
        const row = targets ? { ...share, invitedEnterpriseIds: invited.get(share.id) ?? [] } : share;
        if (!share.projectScope) return row;
        const { mode, service } = projectSnapshot(projects.get(share.projectScope.projectId)!, share);
        return { ...row, serviceWindow: { mode, title: service.title, fromAt: service.fromAt, untilAt: service.untilAt } };
      });
    });
  }
  repeat(principal: CorePrincipal, demandId: string) {
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), demand = await this.workflow.get(context, "demand", demandId);
      this.workflow.customer(context, demand.requesterUserId); return repeatDemandDraft(demand, randomUUID);
    });
  }
}
