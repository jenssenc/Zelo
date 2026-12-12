/** 项目、原需求与正式报价往返；筛选交原客户读口，不在浏览器拼凑报价或改变接受条件。 */
import { z } from "zod";
import { ClientError, type ClientDestination, type ClientLifetime, type ClientPageRequest,
  type ClientScope } from "@rental-os/platform-client-contracts";
import type { createOrdersClientPort, OrdersClientOptions, OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

type OrdersFactory = typeof createOrdersClientPort;
const Id = z.string().uuid(), Revision = z.number().int().positive(), Offset = z.number().int().min(0).max(1000000);
const routes = { demand: "transport-demand", quotes: "transport-quotes", quote: "transport-quote" } satisfies
  Pick<typeof import("./index").TRANSPORT_CLIENT_ROUTES, "demand" | "quotes" | "quote">;
// 原客户端已解码完整文档；这里只提取同次页面的原定位，不建立另一份业务DTO。
const DemandLocation = z.object({ kind: z.literal("demand"), value: z.object({ id: Id, tenantId: z.string(),
  requesterUserId: z.string(), revision: Revision, state: z.string() }) });
const QuoteLocation = z.object({ kind: z.literal("quote"), value: z.object({ id: Id, tenantId: z.string(),
  demandId: Id, revision: Revision, state: z.enum(["approved", "accepted", "expired", "superseded"]), releasedAt: z.string().datetime() }) });
const QuoteLocations = z.object({ rows: z.array(QuoteLocation).max(20), total: z.number().int().min(0) });
const ProjectLocation = z.discriminatedUnion("status", [
  z.object({ status: z.literal("configured"), project: z.object({ id: Id, revision: Revision, tenantId: z.string(),
    requesterUserId: z.string(), demandId: Id }) }),
  z.object({ status: z.literal("legacy") }), z.object({ status: z.literal("unconfigured") })
]);
const Basis = z.object({ id: Id, revision: Revision });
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
        if (value.state === "draft") return page;
        return { ...page, items: [...page.items, { id: "demand-published-quotes", title: "查看本需求的正式报价",
          detail: "仅列当前本人可读的已发布报价；历史版本、成交和可接受条件仍分别核对。", destination: quoteList(value) }] };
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
          return item;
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
        if (reads !== 1 || value.id !== id || value.tenantId !== scope.principal.tenantId || basis.id !== id || basis.revision !== value.revision)
          throw new ClientError("unavailable");
        return { ...page, items: [...page.items, { id: "quote-original-demand", title: "返回原需求与各份报价",
          destination: { routeId: routes.demand, params: { id: value.demandId } } }] };
      }
    };
  };
}
