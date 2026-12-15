/** 供原Guard/Nest与HTTP合同注册；普通客户、平台需求分派、企业报价各有显式权限，所有写入返回唯一原收据。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AcceptQuote, AssignInquiry, ConfirmServiceDelivery, DecideRecurringDemand, DemandShareSchema, GenerateRecurringDemands, InquiryView,
  OrderDocumentSchema, OrderRecordKind, OrdersPage, OrdersQuery, OrdersReceiptSchema, ReceiveInquiry, RegisterSignature, RepeatDemandDraft, ReviewQuote,
  SaveDemand, SaveQuote, SaveRecurringDemand, SplitDemandShare, SubmitDemand, SubmitQuote, SubmitServiceDelivery, WithdrawDemand, type OrderPermission, type OrdersReceipt } from "./contracts";
import { CustomerOrderDocument, CustomerOrdersPage } from "./projections";
import { AuthorizeProjectCoordinator, ConfigureTransportProject, ProjectLookup, ProjectPreparation, ProjectPreparationQuery, ProjectRouteChoices, ProjectRouteQuery } from "./project-contracts";
import type { MultimodalOrdersService } from "./service";

const id = z.object({ id: z.string().uuid() }).strict(), enterprise = z.object({ enterpriseId: z.string().uuid() }).strict();
const owned = enterprise.extend(id.shape), record = id.extend({ kind: OrderRecordKind });
const ownedRecord = enterprise.extend(record.shape), enterpriseQuery = OrdersQuery.omit({ enterpriseId: true });
const poolQuery = enterpriseQuery.extend({ kind: z.literal("demand") }), shares = z.array(DemandShareSchema), customerSignature = RegisterSignature.extend({ party: z.literal("customer") });
const business = { purpose: "business", startsNewBusiness: false } as const, write = { ...business, method: "POST", response: OrdersReceiptSchema } as const;
const clientRead = { ...business, audience: "client" } as const, clientWrite = { ...write, audience: "client" } as const;
const semantic = "原身份和事务逐对象复权，份额锁与唯一成交约束共同防重，原计价、权益及当前客户关系不可由输入替代；缺原业务事件时拒绝提交。";
type Endpoint<Response extends z.ZodTypeAny> = { readonly method: "GET" | "POST"; readonly path: string; readonly permission: OrderPermission;
  readonly purpose: "business"; readonly startsNewBusiness: boolean; readonly summary: string; readonly response: Response };
type Write<Body extends z.ZodTypeAny> = Endpoint<typeof OrdersReceiptSchema> & { readonly body: Body };
type Client = { readonly audience: "client" };
type OrdersHttp = {
  ordersPage: Endpoint<typeof OrdersPage> & { params: typeof enterprise; query: typeof enterpriseQuery };
  ordersGet: Endpoint<typeof OrderDocumentSchema> & { params: typeof ownedRecord };
  ordersInquiry: Endpoint<typeof InquiryView> & { params: typeof owned };
  ordersReceive: Write<typeof ReceiveInquiry> & { params: typeof owned };
  ordersQuoteSave: Write<typeof SaveQuote> & { params: typeof enterprise };
  ordersQuoteSubmit: Write<typeof SubmitQuote> & { params: typeof owned };
  ordersQuoteReview: Write<typeof ReviewQuote> & { params: typeof owned };
  ordersSignature: Write<typeof RegisterSignature> & { params: typeof id };
  ordersDelivery: Write<typeof SubmitServiceDelivery> & { params: typeof owned };
  ordersPool: Endpoint<typeof OrdersPage> & { query: typeof poolQuery };
  ordersPoolGet: Endpoint<typeof OrderDocumentSchema> & { params: typeof id };
  ordersPoolShares: Endpoint<typeof shares> & { params: typeof id };
  ordersAssign: Write<typeof AssignInquiry> & { params: typeof id };
  customerOrdersPage: Client & Endpoint<typeof CustomerOrdersPage> & { query: typeof OrdersQuery };
  customerOrdersGet: Client & Endpoint<typeof CustomerOrderDocument> & { params: typeof record };
  customerDemandSave: Client & Write<typeof SaveDemand>;
  customerDemandSubmit: Client & Write<typeof SubmitDemand> & { params: typeof id };
  customerDemandWithdraw: Client & Write<typeof WithdrawDemand> & { params: typeof id };
  customerDemandShares: Client & Endpoint<typeof shares> & { params: typeof id };
  customerDemandSplit: Client & Write<typeof SplitDemandShare> & { params: typeof id };
  customerDemandRepeat: Client & Endpoint<typeof RepeatDemandDraft> & { params: typeof id };
  customerProject: Client & Endpoint<typeof ProjectLookup> & { params: typeof id };
  customerProjectRoutes: Client & Endpoint<typeof ProjectRouteChoices> & { params: typeof id; query: typeof ProjectRouteQuery };
  customerProjectPrepare: Client & Endpoint<typeof ProjectPreparation> & { params: typeof id; query: typeof ProjectPreparationQuery };
  customerProjectConfigure: Client & Write<typeof ConfigureTransportProject>;
  customerProjectCoordinator: Client & Write<typeof AuthorizeProjectCoordinator>;
  customerQuoteAccept: Client & Write<typeof AcceptQuote> & { params: typeof id };
  customerOrderSignature: Client & Write<typeof customerSignature> & { params: typeof id };
  customerServiceConfirm: Client & Write<typeof ConfirmServiceDelivery> & { params: typeof id };
  customerTemplateSave: Client & Write<typeof SaveRecurringDemand>;
  customerTemplateDecide: Client & Write<typeof DecideRecurringDemand> & { params: typeof id };
  customerTemplateGenerate: Client & Write<typeof GenerateRecurringDemands> & { params: typeof id };
};
export const MULTIMODAL_ORDERS_HTTP: OrdersHttp = {
  ordersPage: { ...business, method: "GET", path: "enterprises/:enterpriseId/orders", permission: "orders:read", summary: "查询本企业询价、报价和合同", params: enterprise, query: enterpriseQuery, response: OrdersPage },
  ordersGet: { ...business, method: "GET", path: "enterprises/:enterpriseId/orders/:kind/:id", permission: "orders:read", summary: "读取本企业当前合同事实", params: ownedRecord, response: OrderDocumentSchema },
  ordersInquiry: { ...business, method: "GET", path: "enterprises/:enterpriseId/inquiries/:id", permission: "orders:read", summary: "读取获邀份额及本企业受理信息", params: owned, response: InquiryView },
  ordersReceive: { ...write, startsNewBusiness: true, path: "enterprises/:enterpriseId/inquiries/:id/receive", permission: "orders:manage", summary: "受理询价并生成未成交内部订单号", params: owned, body: ReceiveInquiry },
  ordersQuoteSave: { ...write, startsNewBusiness: true, path: "enterprises/:enterpriseId/quotes", permission: "orders:manage", summary: "保存本企业明确报价版本", params: enterprise, body: SaveQuote.describe(semantic) },
  ordersQuoteSubmit: { ...write, startsNewBusiness: true, path: "enterprises/:enterpriseId/quotes/:id/submit", permission: "orders:manage", summary: "沿原计价和权益提交报价审核", params: owned, body: SubmitQuote.describe(semantic) },
  ordersQuoteReview: { ...write, path: "enterprises/:enterpriseId/quotes/:id/review", permission: "orders:review", summary: "审核并向原客户发布报价或退回", params: owned, body: ReviewQuote.describe(semantic) },
  ordersSignature: { ...write, path: "orders/:id/signatures", permission: "orders:manage", summary: "登记原合同真实纸签或外部签署依据", params: id, body: RegisterSignature },
  ordersDelivery: { ...write, path: "enterprises/:enterpriseId/service-orders/:id/deliveries", permission: "orders:manage", summary: "提交独立服务完成事实", params: owned, body: SubmitServiceDelivery },
  ordersPool: { ...business, method: "GET", path: "inquiry-pool", permission: "inquiries:assign", summary: "获权平台人员查询待受理需求", query: poolQuery, response: OrdersPage },
  ordersPoolGet: { ...business, method: "GET", path: "inquiry-pool/:id", permission: "inquiries:assign", summary: "读取当前可分派需求", params: id, response: OrderDocumentSchema },
  ordersPoolShares: { ...business, method: "GET", path: "inquiry-pool/:id/shares", permission: "inquiries:assign", summary: "读取待分派需求份额", params: id, response: shares },
  ordersAssign: { ...write, startsNewBusiness: true, path: "inquiry-shares/:id/assign", permission: "inquiries:assign", summary: "登记需求份额的询价企业", params: id, body: AssignInquiry },
  customerOrdersPage: { ...clientRead, method: "GET", path: "my/transport/records", permission: "orders:self", summary: "查询本人需求、已发布报价和合同", query: OrdersQuery, response: CustomerOrdersPage },
  customerOrdersGet: { ...clientRead, method: "GET", path: "my/transport/records/:kind/:id", permission: "orders:self", summary: "读取本人合同的允许字段", params: record, response: CustomerOrderDocument },
  customerDemandSave: { ...clientWrite, startsNewBusiness: true, path: "my/transport/demands", permission: "orders:self", summary: "保存本人的运输或独立服务需求草稿", body: SaveDemand },
  customerDemandSubmit: { ...clientWrite, startsNewBusiness: true, path: "my/transport/demands/:id/submit", permission: "orders:self", summary: "提交指定企业询价或进入待受理池", params: id, body: SubmitDemand },
  customerDemandWithdraw: { ...clientWrite, path: "my/transport/demands/:id/withdraw", permission: "orders:self", summary: "撤回尚未成交需求，保留原询价历史", params: id, body: WithdrawDemand },
  customerDemandShares: { ...clientRead, method: "GET", path: "my/transport/demands/:id/shares", permission: "orders:self", summary: "读取本人的份额与成交关系", params: id, response: shares },
  customerDemandSplit: { ...clientWrite, startsNewBusiness: true, path: "my/transport/shares/:id/split", permission: "orders:self", summary: "客户确认互不重叠的完整需求份额", params: id, body: SplitDemandShare },
  customerDemandRepeat: { ...clientRead, method: "GET", path: "my/transport/demands/:id/repeat", permission: "orders:self", summary: "准备重新填写时间的需求草稿", params: id, response: RepeatDemandDraft },
  customerProject: { ...clientRead, method: "GET", path: "my/transport/shares/:id/project", permission: "orders:self", summary: "读取本人项目模式或历史单主承运映射", params: id, response: ProjectLookup },
  customerProjectRoutes: { ...clientRead, method: "GET", path: "my/transport/shares/:id/project-routes", permission: "orders:self", summary: "选择项目的当前公共参考线路", params: id, query: ProjectRouteQuery, response: ProjectRouteChoices },
  customerProjectPrepare: { ...clientRead, method: "GET", path: "my/transport/shares/:id/project-preparation", permission: "orders:self", summary: "准备原节点及货物范围供客户确认项目模式", params: id, query: ProjectPreparationQuery, response: ProjectPreparation },
  customerProjectConfigure: { ...clientWrite, startsNewBusiness: true, path: "my/transport/projects", permission: "orders:self", summary: "客户明确单主承运或多直接合同模式与服务范围", body: ConfigureTransportProject },
  customerProjectCoordinator: { ...clientWrite, path: "my/transport/project-coordinator", permission: "orders:self", summary: "客户授予或撤销项目计划协调权，不授签约财务权", body: AuthorizeProjectCoordinator },
  customerQuoteAccept: { ...clientWrite, startsNewBusiness: true, path: "my/transport/quotes/:id/accept", permission: "orders:self", summary: "接受明确报价版本并原子成交需求份额", params: id, body: AcceptQuote.describe(semantic) },
  customerOrderSignature: { ...clientWrite, path: "my/transport/orders/:id/signatures", permission: "orders:self", summary: "登记本人客户方真实签署依据", params: id, body: customerSignature },
  customerServiceConfirm: { ...clientWrite, path: "my/transport/deliveries/:id/confirm", permission: "orders:self", summary: "确认或提出独立服务回执争议", params: id, body: ConfirmServiceDelivery },
  customerTemplateSave: { ...clientWrite, startsNewBusiness: true, path: "my/transport/templates", permission: "orders:self", summary: "保存本人周期需求模板", body: SaveRecurringDemand },
  customerTemplateDecide: { ...clientWrite, path: "my/transport/templates/:id/state", permission: "orders:self", summary: "启用、暂停或结束模板，不取消原订单", params: id, body: DecideRecurringDemand },
  customerTemplateGenerate: { ...clientWrite, startsNewBusiness: true, path: "my/transport/templates/:id/generate", permission: "orders:self", summary: "按明确批次生成可审核需求草稿", params: id, body: GenerateRecurringDemands }
} as const;
function paging(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const name of ["offset", "limit"]) if (typeof query[name] === "string" && /^\d+$/.test(query[name] as string)) query[name] = Number(query[name]); return query;
}
type ReadHandler<Result> = (principal: CorePrincipal, params: unknown) => Promise<Result>;
type WriteHandler = (principal: CorePrincipal, params: unknown, body: unknown) => Promise<OrdersReceipt>;
type CustomerWriteHandler = (principal: CorePrincipal, body: unknown) => Promise<OrdersReceipt>;
export type OrdersHttpHandlers = {
  ordersPage: (principal: CorePrincipal, params: unknown, query: unknown) => ReturnType<MultimodalOrdersService["page"]>;
  ordersGet: ReadHandler<Awaited<ReturnType<MultimodalOrdersService["get"]>>>;
  ordersInquiry: ReadHandler<Awaited<ReturnType<MultimodalOrdersService["inquiry"]>>>;
  ordersReceive: WriteHandler; ordersQuoteSave: WriteHandler; ordersQuoteSubmit: WriteHandler; ordersQuoteReview: WriteHandler;
  ordersSignature: WriteHandler; ordersDelivery: WriteHandler;
  ordersPool: ReadHandler<Awaited<ReturnType<MultimodalOrdersService["page"]>>>;
  ordersPoolGet: ReadHandler<Awaited<ReturnType<MultimodalOrdersService["get"]>>>;
  ordersPoolShares: ReadHandler<Awaited<ReturnType<MultimodalOrdersService["shares"]>>>;
  ordersAssign: WriteHandler;
  customerOrdersPage: ReadHandler<Awaited<ReturnType<MultimodalOrdersService["page"]>>>;
  customerOrdersGet: ReadHandler<Awaited<ReturnType<MultimodalOrdersService["get"]>>>;
  customerDemandSave: CustomerWriteHandler; customerDemandSubmit: WriteHandler; customerDemandWithdraw: WriteHandler;
  customerDemandShares: ReadHandler<Awaited<ReturnType<MultimodalOrdersService["shares"]>>>;
  customerDemandSplit: WriteHandler; customerDemandRepeat: ReadHandler<Awaited<ReturnType<MultimodalOrdersService["repeat"]>>>;
  customerProject: ReadHandler<Awaited<ReturnType<MultimodalOrdersService["projects"]["lookup"]>>>;
  customerProjectRoutes: (principal: CorePrincipal, params: unknown, query: unknown) => ReturnType<MultimodalOrdersService["projects"]["routes"]>;
  customerProjectPrepare: (principal: CorePrincipal, params: unknown, query: unknown) => ReturnType<MultimodalOrdersService["projects"]["prepare"]>;
  customerProjectConfigure: CustomerWriteHandler;
  customerProjectCoordinator: CustomerWriteHandler;
  customerQuoteAccept: WriteHandler; customerOrderSignature: WriteHandler; customerServiceConfirm: WriteHandler;
  customerTemplateSave: CustomerWriteHandler; customerTemplateDecide: WriteHandler; customerTemplateGenerate: WriteHandler;
};
export function createOrdersHttpHandlers(service: MultimodalOrdersService): OrdersHttpHandlers {
  const routes = MULTIMODAL_ORDERS_HTTP;
  return {
    ordersPage: (principal: CorePrincipal, params: unknown, query: unknown) => service.page(principal, { ...routes.ordersPage.query.parse(paging(query)), ...enterprise.parse(params) }, "enterprise"),
    ordersGet: (principal: CorePrincipal, params: unknown) => { const scope = routes.ordersGet.params.parse(params); return service.get(principal, scope.kind, scope.id, "enterprise", scope.enterpriseId); },
    ordersInquiry: (principal: CorePrincipal, params: unknown) => { const scope = owned.parse(params); return service.inquiry(principal, scope.enterpriseId, scope.id); },
    ordersReceive: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.quotes.receive(principal, scope.enterpriseId, scope.id, ReceiveInquiry.parse(body)); },
    ordersQuoteSave: (principal: CorePrincipal, params: unknown, body: unknown) => service.quotes.save(principal, enterprise.parse(params).enterpriseId, SaveQuote.parse(body)),
    ordersQuoteSubmit: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.quotes.submit(principal, scope.enterpriseId, scope.id, SubmitQuote.parse(body)); },
    ordersQuoteReview: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.quotes.review(principal, scope.enterpriseId, scope.id, ReviewQuote.parse(body)); },
    ordersSignature: (principal: CorePrincipal, params: unknown, body: unknown) => service.fulfillment.signature(principal, id.parse(params).id, RegisterSignature.parse(body)),
    ordersDelivery: (principal: CorePrincipal, params: unknown, body: unknown) => { const scope = owned.parse(params); return service.fulfillment.submitService(principal, scope.enterpriseId, scope.id, SubmitServiceDelivery.parse(body)); },
    ordersPool: (principal: CorePrincipal, query: unknown) => service.page(principal, routes.ordersPool.query.parse(paging(query)), "pool"),
    ordersPoolGet: (principal: CorePrincipal, params: unknown) => service.get(principal, "demand", id.parse(params).id, "pool"),
    ordersPoolShares: (principal: CorePrincipal, params: unknown) => service.shares(principal, id.parse(params).id, true),
    ordersAssign: (principal: CorePrincipal, params: unknown, body: unknown) => service.demands.assign(principal, id.parse(params).id, AssignInquiry.parse(body)),
    customerOrdersPage: (principal: CorePrincipal, query: unknown) => service.page(principal, OrdersQuery.parse(paging(query)), "customer"),
    customerOrdersGet: (principal: CorePrincipal, params: unknown) => { const scope = record.parse(params); return service.get(principal, scope.kind, scope.id, "customer"); },
    customerDemandSave: (principal: CorePrincipal, body: unknown) => service.demands.save(principal, SaveDemand.parse(body)),
    customerDemandSubmit: (principal: CorePrincipal, params: unknown, body: unknown) => service.demands.submit(principal, id.parse(params).id, SubmitDemand.parse(body)),
    customerDemandWithdraw: (principal: CorePrincipal, params: unknown, body: unknown) => service.demands.withdraw(principal, id.parse(params).id, WithdrawDemand.parse(body)),
    customerDemandShares: (principal: CorePrincipal, params: unknown) => service.shares(principal, id.parse(params).id),
    customerDemandSplit: (principal: CorePrincipal, params: unknown, body: unknown) => service.demands.split(principal, id.parse(params).id, SplitDemandShare.parse(body)),
    customerDemandRepeat: (principal: CorePrincipal, params: unknown) => service.repeat(principal, id.parse(params).id),
    customerProject: (principal, params) => service.projects.lookup(principal, id.parse(params).id),
    customerProjectRoutes: (principal, params, query) => service.projects.routes(principal, id.parse(params).id, ProjectRouteQuery.parse(paging(query))),
    customerProjectPrepare: (principal, params, query) => {
      const value = query && typeof query === "object" ? { ...query } as Record<string, unknown> : {};
      if (typeof value.routeVersion === "string" && /^\d+$/.test(value.routeVersion)) value.routeVersion = Number(value.routeVersion);
      return service.projects.prepare(principal, id.parse(params).id, ProjectPreparationQuery.parse(value));
    },
    customerProjectConfigure: (principal, body) => service.projects.configure(principal, ConfigureTransportProject.parse(body)),
    customerProjectCoordinator: (principal, body) => service.projects.authorizeCoordinator(principal, AuthorizeProjectCoordinator.parse(body)),
    customerQuoteAccept: (principal: CorePrincipal, params: unknown, body: unknown) => service.quotes.accept(principal, id.parse(params).id, AcceptQuote.parse(body)),
    customerOrderSignature: (principal: CorePrincipal, params: unknown, body: unknown) => service.fulfillment.signature(principal, id.parse(params).id, routes.customerOrderSignature.body.parse(body)),
    customerServiceConfirm: (principal: CorePrincipal, params: unknown, body: unknown) => service.fulfillment.confirmService(principal, id.parse(params).id, ConfirmServiceDelivery.parse(body)),
    customerTemplateSave: (principal: CorePrincipal, body: unknown) => service.recurring.save(principal, SaveRecurringDemand.parse(body)),
    customerTemplateDecide: (principal: CorePrincipal, params: unknown, body: unknown) => service.recurring.decide(principal, id.parse(params).id, DecideRecurringDemand.parse(body)),
    customerTemplateGenerate: (principal: CorePrincipal, params: unknown, body: unknown) => service.recurring.generate(principal, id.parse(params).id, GenerateRecurringDemands.parse(body))
  };
}
