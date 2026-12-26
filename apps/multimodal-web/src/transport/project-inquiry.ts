/** 项目、原需求与正式报价往返；筛选交原客户读口，不在浏览器拼凑报价或改变接受条件。 */
import { z } from "zod";
import { ClientError, type ClientDestination, type ClientLifetime, type ClientPageRequest,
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
const QuoteLocation = z.object({ kind: z.literal("quote"), value: z.object({ id: Id, tenantId: z.string(),
  demandId: Id, revision: Revision, version: Revision, shareId: Id, shareRevision: Revision,
  state: z.enum(["approved", "accepted", "expired", "superseded"]), releasedAt: z.string().datetime(),
  promisedArrivalAt: z.string().nullable(), terms: z.object({ customerSignatureRequired: z.boolean(),
    enterpriseSignatureRequired: z.boolean(), completionCondition: z.string(), paymentMode: z.enum(["prepaid", "deposit_balance", "monthly"]),
    paymentMilestones: z.array(z.object({ code: z.string(), title: z.string(), gate: z.enum(["contract", "dispatch", "due"]), dueAt: z.string().nullable() })) }) }) });
const QuoteLocations = z.object({ rows: z.array(QuoteLocation).max(20), total: z.number().int().min(0) });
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
        if (request.params.demandId === undefined) {
          if (request.params.demandRevision !== undefined) throw new ClientError("unavailable");
          return port.quotes(request, scope, lifetime);
        }
        const id = Id.parse(request.params.demandId), revision = Revision.parse(Number(request.params.demandRevision)),
          offset = Offset.parse(Number(request.params.offset ?? 0)), demandRequest = { params: { id }, search: "" };
        const before = (await readDemand(factory, http, demandRequest, scope, lifetime, options)).value;
        if (before.revision !== revision) throw new ClientError("stale");
        let raw: unknown, reads = 0;
        const page = await factory({ async request(path, input, life) {
          current(scope, lifetime);
          if (life !== lifetime || input.method !== "get" || path !== "/my/transport/records" || ++reads !== 1
            || input.query?.kind !== "quote" || input.query.offset !== offset || input.query.limit !== 20) throw new ClientError("denied");
          raw = await http.request(path, { ...input, query: { ...input.query, demandId: id } }, life);
          current(scope, lifetime); return raw;
        } }, options).quotes(request, scope, lifetime);
        current(scope, lifetime);
        const result = QuoteLocations.parse(raw);
        if (reads !== 1 || new Set(result.rows.map(row => row.value.id)).size !== result.rows.length
          || result.total < result.rows.length || result.rows.some(row => row.value.tenantId !== before.tenantId || row.value.demandId !== id))
          throw new ClientError("unavailable");
        const after = (await readDemand(factory, http, demandRequest, scope, lifetime, options)).value;
        if (JSON.stringify(after) !== JSON.stringify(before)) throw new ClientError("stale");
        const items = page.items.map(item => {
          if (item.id === "previous" || item.id === "next") {
            if (item.destination?.routeId !== routes.quotes) throw new ClientError("unavailable");
            return { ...item, destination: quoteList(after, Offset.parse(Number(item.destination.params?.offset))) };
          }
          const row = result.rows.find(row => row.value.id === item.id);
          if (!row || item.destination?.routeId !== routes.quote || item.destination.params?.id !== row.value.id)
            throw new ClientError("unavailable");
          return { ...item, detail: "份额 " + row.value.shareId.slice(0, 8) + " · 第 " + row.value.version + " 版 · " + item.detail };
        });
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
        const paymentMode = { prepaid: "先款后运", deposit_balance: "预付加尾款", monthly: "月结" };
        const gates = { contract: "合同生效前", dispatch: "发运前", due: "约定付款" };
        return { ...page, items: [
          { id: "quote-version", title: "第 " + value.version + " 版报价", detail: "份额 " + value.shareId + " · 发布于 " + value.releasedAt },
          { id: "quote-signature", title: "签署要求", detail: "客户" + (terms.customerSignatureRequired ? "须签署" : "无签署要求")
            + "，企业" + (terms.enterpriseSignatureRequired ? "须签署" : "无签署要求") },
          { id: "quote-completion", title: "完成条件", detail: terms.completionCondition },
          { id: "quote-payment", title: "付款方式", detail: paymentMode[terms.paymentMode] },
          ...terms.paymentMilestones.map(row => ({ id: "quote-due-" + row.code, title: row.title + " · " + gates[row.gate],
            detail: row.dueAt ?? "原报价未指定到期时间" })),
          ...(value.promisedArrivalAt ? [{ id: "quote-arrival", title: "承诺到达", detail: value.promisedArrivalAt }] : []),
          ...page.items, { id: "quote-original-demand", title: "返回原需求与各份报价",
          destination: { routeId: routes.demand, params: { id: value.demandId } } }] };
      }
    };
  };
}
