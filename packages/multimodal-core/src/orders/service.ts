/** 询价、报价与合同的模块入口；宿主供原身份事务，客户读取逐对象核原成员关系并采用专用字段投影。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { OrderDocumentSchema, OrdersQuery, type OrderDocument, type OrderRecordKind } from "./contracts";
import type { OrdersContext, OrdersDependencies, OrdersExecution, OrdersReadScope } from "./ports";
import { OrdersWorkflow, orderDenied } from "./context";
import { OrdersDemands } from "./demands";
import { OrdersQuotes } from "./quotes";
import { OrdersFulfillment } from "./fulfillment";
import { OrdersRecurring } from "./recurring";
import { OrdersProjects } from "./projects";
import { CustomerOrderDocument, CustomerOrderSchema, customerQuote } from "./projections";
import { payloadForShare, repeatDemandDraft } from "./rules";
import { randomUUID } from "node:crypto";

export class MultimodalOrdersService {
  readonly workflow: OrdersWorkflow;
  readonly demands: OrdersDemands;
  readonly quotes: OrdersQuotes;
  readonly fulfillment: OrdersFulfillment;
  readonly recurring: OrdersRecurring;
  readonly projects: OrdersProjects;
  constructor(execution: OrdersExecution, dependencies: OrdersDependencies, clock: () => Date = () => new Date()) {
    this.workflow = new OrdersWorkflow(execution, dependencies, clock); this.demands = new OrdersDemands(this.workflow);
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
  private async project(context: OrdersContext, document: OrderDocument, customer: boolean) {
    if (!customer) {
      if (document.kind === "order") return { ...document, value: { ...document.value, gateProjection: await this.fulfillment.gatesIn(context, document.value) } };
      return document;
    }
    if (document.kind === "quote") return CustomerOrderDocument.parse({ kind: "quote", value: customerQuote(document.value,
      await this.workflow.get(context, "demand", document.value.demandId), await this.workflow.get(context, "share", document.value.shareId)) });
    if (document.kind === "order") {
      const order = document.value, acceptedQuote = order.acceptedQuote ? customerQuote(order.acceptedQuote,
        await this.workflow.get(context, "demand", order.demandId), await this.workflow.get(context, "share", order.shareId)) : null;
      return CustomerOrderDocument.parse({ kind: "order", value: { ...CustomerOrderSchema.omit({ acceptedQuote: true }).strip().parse(order), acceptedQuote,
        gateProjection: await this.fulfillment.gatesIn(context, order) } });
    }
    return CustomerOrderDocument.parse(document);
  }
  page(principal: CorePrincipal, input: unknown, mode: "customer" | "enterprise" | "pool") {
    const query = OrdersQuery.parse(input), permission = mode === "customer" ? "orders:self" : mode === "pool" ? "inquiries:assign" : "orders:read";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); this.workflow.require(context, permission);
      let scope: OrdersReadScope;
      if (mode === "customer") { this.workflow.customer(context, access.userId); scope = { kind: "customer", userId: access.userId }; }
      else if (mode === "pool") { this.workflow.pool(context); if (query.kind !== "demand") orderDenied("待受理池按需求查询"); scope = { kind: "pool" }; }
      else {
        if (!query.enterpriseId || ["demand", "share", "template"].includes(query.kind)) orderDenied("须选择当前企业的询价、报价或合同");
        await this.workflow.enterprise(context, query.enterpriseId!, "orders:read"); scope = { kind: "enterprise", enterpriseId: query.enterpriseId! };
      }
      const page = await store.orders.page(query, scope);
      const rows = await Promise.all(page.rows.map(async document => { await this.assertReadIn(context, document, mode, query.enterpriseId); return this.project(context, document, mode === "customer"); }));
      return { rows, total: page.total };
    });
  }
  get(principal: CorePrincipal, kind: OrderRecordKind, id: string, mode: "customer" | "enterprise" | "pool", enterpriseId?: string) {
    const permission = mode === "customer" ? "orders:self" : mode === "pool" ? "inquiries:assign" : "orders:read";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), value = await this.workflow.get(context, kind, id), document = OrderDocumentSchema.parse({ kind, value });
      await this.assertReadIn(context, document, mode, enterpriseId); return this.project(context, document, mode === "customer");
    });
  }
  inquiry(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.workflow.execution.run({ principal, permission: "orders:read", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "orders:read");
      const inquiry = await this.workflow.get(context, "inquiry", id);
      if (inquiry.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "询价不存在或不可见");
      const share = await this.workflow.get(context, "share", inquiry.shareId), demand = await this.workflow.get(context, "demand", inquiry.demandId);
      return { inquiry, share, requesterUserId: demand.requesterUserId, payload: payloadForShare(demand.payload, share.allocations) };
    });
  }
  shares(principal: CorePrincipal, demandId: string, pool = false) {
    const permission = pool ? "inquiries:assign" : "orders:self";
    return this.workflow.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), demand = await this.workflow.get(context, "demand", demandId);
      await this.assertReadIn(context, { kind: "demand", value: demand }, pool ? "pool" : "customer"); return store.orders.shares(demandId);
    });
  }
  repeat(principal: CorePrincipal, demandId: string) {
    return this.workflow.execution.run({ principal, permission: "orders:self", purpose: "business" }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }), demand = await this.workflow.get(context, "demand", demandId);
      this.workflow.customer(context, demand.requesterUserId); return repeatDemandDraft(demand, randomUUID);
    });
  }
}
