/** 项目、原需求与正式报价往返；筛选交原客户读口，不在浏览器拼凑报价或改变接受条件。 */
import { z } from "zod";
import { ClientError, type ClientDestination, type ClientItem, type ClientLifetime, type ClientPageRequest,
  type ClientScope } from "@rental-os/platform-client-contracts";
import type { createOrdersClientPort, OrdersClientOptions, OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

type OrdersFactory = typeof createOrdersClientPort;
const Id = z.string().uuid(), Revision = z.number().int().positive(), Offset = z.number().int().min(0).max(1000000);
const routes = { demand: "transport-demand", quotes: "transport-quotes", quote: "transport-quote" } satisfies
  Pick<typeof import("./index").TRANSPORT_CLIENT_ROUTES, "demand" | "quotes" | "quote">;
// 原客户端已解码完整文档。仅从同次本人响应摘取定位、时窗和成交核对项。
const Window = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("transport"), readyFrom: z.string(), readyUntil: z.string(), requestedArrivalAt: z.string() }),
  z.object({ kind: z.literal("service"), serviceFrom: z.string(), serviceUntil: z.string() }),
]);
const DemandLocation = z.object({ kind: z.literal("demand"), value: z.object({ id: Id, tenantId: z.string(),
  requesterUserId: z.string(), revision: Revision, state: z.string(), payload: Window }) });
const QuotedLine = z.object({ title: z.string(), quantity: z.string(), unit: z.string() });
const QuotedService = z.object({ title: z.string(), fromAt: z.string().datetime(), untilAt: z.string().datetime(), boundaryEvidence: z.string() });
const QuoteLocation = z.object({ kind: z.literal("quote"), value: z.object({ id: Id, tenantId: z.string(),
  demandId: Id, revision: Revision, version: Revision, shareId: Id, shareRevision: Revision,
  state: z.enum(["approved", "accepted", "expired", "superseded"]), releasedAt: z.string().datetime(),
  validUntil: z.string().datetime(), totals: z.object({ gross: z.string() }), collectionAccount: z.object({ currency: z.literal("CNY") }),
  payload: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("transport"), cargo: z.array(QuotedLine) }),
    z.object({ kind: z.literal("service"), services: z.array(QuotedLine) }),
  ]),
  projectScope: z.object({ mode: z.enum(["SINGLE_LEAD", "MULTI_DIRECT"]), service: QuotedService,
    includedServices: z.array(QuotedService) }).optional(),
  lines: z.array(z.object({ contractPricing: z.object({ kind: z.string() }).optional() })),
  promisedArrivalAt: z.string().nullable(), terms: z.object({ customerSignatureRequired: z.boolean(),
    enterpriseSignatureRequired: z.boolean(), completionCondition: z.string(), paymentMode: z.enum(["prepaid", "deposit_balance", "monthly"]),
    paymentMilestones: z.array(z.object({ code: z.string(), title: z.string(), gate: z.enum(["contract", "dispatch", "due"]), dueAt: z.string().nullable() })) }) }) });
const QuoteLocations = z.object({ rows: z.array(QuoteLocation).max(20), total: z.number().int().min(0) });
type Quote = z.infer<typeof QuoteLocation>["value"];
const paymentMode = { prepaid: "先款后运", deposit_balance: "预付加尾款", monthly: "月结" };
const units = new Map(Object.entries({ tonne:"吨", kg:"千克", m3:"立方米", piece:"件", container:"箱", vehicle:"辆" }));
const deadlinePassed = (quote: Quote) => quote.state === "approved" && Date.parse(quote.validUntil) <= Date.now();
function quoteSummary(item: ClientItem, quote: Quote, group: number): ClientItem {
  const project = quote.projectScope;
  const estimate = quote.lines.some(row => row.contractPricing?.kind === "reference_estimate");
  const measured = quote.lines.some(row => row.contractPricing?.kind === "measured");
  const lines = quote.payload.kind === "transport" ? quote.payload.cargo : quote.payload.services;
  const subject = lines.slice(0, 3).map(row => row.title + " " + row.quantity + " " + (units.get(row.unit) ?? row.unit));
  if (lines.length > 3) subject.push("另有 " + (lines.length - 3) + " 项，详见报价");
  const status = deadlinePassed(quote) ? "已到截止时间，待复核"
    : estimate && quote.state === "approved" ? "含参考估价，暂不可成交" : item.status;
  return { ...item, status, detail: [
    "本页份额 " + group + " · 第 " + quote.version + " 版 · 份额号 " + quote.shareId,
    project ? (project.mode === "SINGLE_LEAD" ? "单主承运" : "多直接合同") + " · " + project.service.title
      : quote.payload.kind === "service" ? "独立服务" : "原报价未列项目签约方式",
    project && "服务时窗 " + project.service.fromAt + " 至 " + project.service.untilAt,
    subject.join("，"),
    (estimate ? "含税参考估价 " : measured ? "按实计量，含税测算 " : "含税销售报价 ") + quote.totals.gross + " " + quote.collectionAccount.currency + " · " + paymentMode[quote.terms.paymentMode],
    quote.promisedArrivalAt ? "承诺到达 " + quote.promisedArrivalAt : quote.payload.kind === "transport" && "未约定到达时间",
    "有效至 " + quote.validUntil,
  ].filter(Boolean).join("\n") };
}
const ProjectLocation = z.discriminatedUnion("status", [
  z.object({ status: z.literal("configured"), project: z.object({ id: Id, revision: Revision, tenantId: z.string(),
    requesterUserId: z.string(), demandId: Id }) }),
  z.object({ status: z.literal("legacy") }), z.object({ status: z.literal("unconfigured") })
]);
const Basis = z.object({ id: Id, revision: Revision, shareRevision: Revision.optional() });
const ProjectBasis = z.object({ kind: z.literal("customer_project"), id: Id, projectId: Id, revision: Revision }).strict();

function current(scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
}
function quoteList(demand: { id: string; revision: number }, offset = 0): ClientDestination {
  return { routeId: routes.quotes, params: { demandId: Id.parse(demand.id), demandRevision: String(Revision.parse(demand.revision)),
    offset: String(Offset.parse(offset)) } };
}

// 当前寿命内的原件改版需要可见的返回入口。只有离页或切换会话才由公共视图静默丢弃读取。
function changedDemand(id: string) {
  return { title: "需求已更新", description: "原需求的办理进度或内容已变化，请从需求详情重新核对份额和各版报价。",
    items: [{ id: "quotes-original-demand", title: "查看最新需求", destination: { routeId: routes.demand, params: { id } } }],
    emptyText: "请重新核对原需求。", availableActionIds: [] };
}

async function readDemand(factory: OrdersFactory, http: OrdersClientRequest, request: ClientPageRequest, scope: ClientScope,
  lifetime: ClientLifetime, options?: OrdersClientOptions) {
  current(scope, lifetime);
  const id = Id.parse(request.params.id);
  let raw: unknown, reads = 0, shareReads = 0;
  const page = await factory({ async request(path, input, life) {
    current(scope, lifetime);
    if (life !== lifetime || input.method !== "get") throw new ClientError("denied");
    if (path === `/my/transport/records/demand/${id}`) {
      if (++reads !== 1) throw new ClientError("unavailable");
      raw = await http.request(path, input, life); current(scope, lifetime); return raw;
    }
    if (path !== `/my/transport/demands/${id}/shares` || ++shareReads !== 1) throw new ClientError("denied");
    const result = await http.request(path, input, life); current(scope, lifetime); return result;
  } }, options).demand(request, scope, lifetime);
  current(scope, lifetime);
  const { value } = DemandLocation.parse(raw), basis = Basis.parse(JSON.parse(page.actionBasis ?? "null"));
  if (reads !== 1 || value.id !== id || value.tenantId !== scope.principal.tenantId || value.requesterUserId !== scope.principal.subjectId
    || basis.id !== id || basis.revision !== value.revision) throw new ClientError("unavailable");
  return { page, value };
}

export function withCustomerProjectInquiry(factory: OrdersFactory): OrdersFactory {
  return (http, options) => {
    const port = factory(http, options);
    return { ...port,
      async project(request, scope, lifetime) {
        current(scope, lifetime);
        const id = Id.parse(request.params.id);
        let raw: unknown, reads = 0;
        const page = await factory({ async request(path, input, life) {
          current(scope, lifetime);
          if (life !== lifetime || input.method !== "get" || path !== `/my/transport/shares/${id}/project` || ++reads !== 1)
            throw new ClientError("denied");
          raw = await http.request(path, input, life); current(scope, lifetime); return raw;
        } }, options).project(request, scope, lifetime);
        current(scope, lifetime);
        const lookup = ProjectLocation.parse(raw);
        if (reads !== 1) throw new ClientError("unavailable");
        if (lookup.status !== "configured") return page;
        const value = lookup.project, basis = ProjectBasis.parse(JSON.parse(page.actionBasis ?? "null"));
        if (value.tenantId !== scope.principal.tenantId || value.requesterUserId !== scope.principal.subjectId
          || basis.id !== id || basis.projectId !== value.id || basis.revision !== value.revision) throw new ClientError("unavailable");
        return { ...page, items: [...page.items, { id: "project-original-demand", title: "查看原需求与各份报价",
          detail: "从本项目的原需求继续查看正式报价；各份服务范围与合同分别办理。",
          destination: { routeId: routes.demand, params: { id: value.demandId } } }] };
      },
      async demand(request, scope, lifetime) {
        const { page, value } = await readDemand(factory, http, request, scope, lifetime, options);
        const window = value.payload;
        const items = [
          { id: "demand-version", title: "需求号与修订", detail: value.id + " · 修订 " + value.revision },
          { id: "demand-window", title: window.kind === "transport" ? "备货窗口与要求到达" : "服务期间",
            detail: window.kind === "transport" ? window.readyFrom + " 至 " + window.readyUntil + "，要求到达 " + window.requestedArrivalAt
              : window.serviceFrom + " 至 " + window.serviceUntil },
          ...page.items,
        ];
        if (value.state !== "draft") items.push({ id: "demand-published-quotes", title: "查看本需求的正式报价",
          detail: "按服务范围和份额核对不同企业的报价。各份合同分别确认。", destination: quoteList(value) });
        return { ...page, items };
      },
      async quotes(request, scope, lifetime) {
        current(scope, lifetime);
        const id = Id.optional().parse(request.params.demandId);
        if (!id && request.params.demandRevision !== undefined) throw new ClientError("unavailable");
        const offset = Offset.parse(Number(request.params.offset ?? 0));
        const demand = (key: string) => readDemand(factory, http, { params: { id: key }, search: "" }, scope, lifetime, options);
        const before = id ? (await demand(id)).value : undefined;
        if (before && before.revision !== Revision.parse(Number(request.params.demandRevision))) return changedDemand(before.id);
        let raw: unknown, reads = 0;
        const page = await factory({ async request(path, input, life) {
          current(scope, lifetime);
          if (life !== lifetime || input.method !== "get" || path !== "/my/transport/records" || ++reads !== 1
            || input.query?.kind !== "quote" || input.query.offset !== offset || input.query.limit !== 20) throw new ClientError("denied");
          raw = await http.request(path, id ? { ...input, query: { ...input.query, demandId: id } } : input, life);
          current(scope, lifetime); return raw;
        } }, options).quotes(request, scope, lifetime);
        current(scope, lifetime);
        const result = QuoteLocations.parse(raw);
        if (reads !== 1 || new Set(result.rows.map(row => row.value.id)).size !== result.rows.length
          || result.total < result.rows.length || result.rows.some(row => row.value.tenantId !== scope.principal.tenantId || id && row.value.demandId !== id))
          throw new ClientError("unavailable");
        const after = id ? (await demand(id)).value : undefined;
        if (before && JSON.stringify(after) !== JSON.stringify(before)) return changedDemand(before.id);
        // 仅在本次读取中用序号辨认相同需求和份额，不将不同范围合计或排序。
        const groups = new Map<string, number>();
        const items = page.items.map(item => {
          if (item.id === "previous" || item.id === "next") {
            if (item.destination?.routeId !== routes.quotes) throw new ClientError("unavailable");
            return after ? { ...item, destination: quoteList(after, Offset.parse(Number(item.destination.params?.offset))) } : item;
          }
          const row = result.rows.find(row => row.value.id === item.id);
          if (!row || item.destination?.routeId !== routes.quote || item.destination.params?.id !== row.value.id)
            throw new ClientError("unavailable");
          const key = row.value.demandId + ":" + row.value.shareId;
          const group = groups.get(key) ?? (groups.size + 1);
          groups.set(key, group);
          return quoteSummary(item, row.value, group);
        });
        if (!id) return { ...page, items, description: "按需求和份额核对本页报价。请先确认服务范围、单位和时窗，再比较费用。" };
        return { ...page, title: "本需求的正式报价", description: "按原需求查看当前本人可读的报价；同一需求可能包含不同项目或服务份额，请进入详情核对范围及版本。",
          items: [...items, ...(result.rows.length ? [] : [{ id: "demand-quotes-empty", title: "本页暂无可查看的正式报价",
            detail: "企业受理或内部草稿不属于正式报价；原需求及项目办理进度分别查看。" }]),
            { id: "quotes-original-demand", title: "返回原需求与项目", destination: { routeId: routes.demand, params: { id } } },
            { id: "quotes-all", title: "查看全部本人报价", destination: { routeId: routes.quotes } }],
          emptyText: "本页暂无当前可查看的正式报价。" };
      },
      async quote(request, scope, lifetime) {
        current(scope, lifetime);
        const id = Id.parse(request.params.id);
        let raw: unknown, reads = 0;
        const page = await factory({ async request(path, input, life) {
          current(scope, lifetime);
          if (life !== lifetime || input.method !== "get" || path !== `/my/transport/records/quote/${id}` || ++reads !== 1)
            throw new ClientError("denied");
          raw = await http.request(path, input, life); current(scope, lifetime); return raw;
        } }, options).quote(request, scope, lifetime);
        current(scope, lifetime);
        const { value } = QuoteLocation.parse(raw), basis = Basis.parse(JSON.parse(page.actionBasis ?? "null"));
        if (reads !== 1 || value.id !== id || value.tenantId !== scope.principal.tenantId || basis.id !== id || basis.revision !== value.revision
          || page.availableActionIds?.includes("accept-quote") && basis.shareRevision !== value.shareRevision)
          throw new ClientError("unavailable");
        const { terms } = value;
        const past = deadlinePassed(value);
        const gates = { contract: "合同生效前", dispatch: "发运前", due: "约定付款" };
        return { ...page, ...(past ? { availableActionIds: [], description: "按本机时间已过报价截止时间，请刷新并向报价企业核对最新版本。" } : {}), items: [
          { id: "quote-version", title: "第 " + value.version + " 版报价", detail: "份额 " + value.shareId + " · 发布于 " + value.releasedAt },
          { id: "quote-currency", title: "合同结算币种", detail: value.collectionAccount.currency + "（人民币）" },
          { id: "quote-signature", title: "签署要求", detail: "客户" + (terms.customerSignatureRequired ? "须签署" : "无签署要求")
            + "，企业" + (terms.enterpriseSignatureRequired ? "须签署" : "无签署要求") },
          { id: "quote-completion", title: "完成条件", detail: terms.completionCondition },
          { id: "quote-payment", title: "付款方式", detail: paymentMode[terms.paymentMode] },
          ...terms.paymentMilestones.map(row => ({ id: "quote-due-" + row.code, title: row.title + " · " + gates[row.gate],
            detail: row.dueAt ?? "原报价未指定到期时间" })),
          ...(value.promisedArrivalAt ? [{ id: "quote-arrival", title: "承诺到达", detail: value.promisedArrivalAt }] : []),
          ...(value.projectScope?.includedServices ?? []).map((service, index) => ({ id: "included-service-" + index,
            title: "本合同包含 · " + service.title, detail: service.fromAt + " 至 " + service.untilAt + "，" + service.boundaryEvidence })),
          ...page.items.map(item => past && item.id === "state" ? { ...item, detail: "已到截止时间，待复核" } : item),
          { id: "quote-original-demand", title: "返回原需求与各份报价",
          destination: { routeId: routes.demand, params: { id: value.demandId } } }] };
      }
    };
  };
}
