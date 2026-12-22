/** 索赔与原异常的获权回链；读取当前原记录，不把当前正文当作索赔时的历史版本，不办理赔付。 */
import { z } from "zod";
import { ClientError, type ClientPageRequest, type ClientScope, type ClientLifetime } from "@rental-os/platform-client-contracts";
import type { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";

type ExceptionsFactory = typeof createExceptionsClientPort;
const routes = { record: "transport-exception", workspace: "transport-exceptions" } satisfies
  Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "record" | "workspace">;
const orderRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.order = "transport-order";
const Id = z.string().uuid(), Revision = z.number().int().positive();
const base = { id: Id, tenantId: z.string(), enterpriseId: Id, orderId: Id, customerUserId: z.string(), projectId: Id.optional(), revision: Revision };
// 完整对象继续由原客户端解码；此处只保留导航的来源定位。
const Location = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("claim"), value: z.object({ ...base, direction: z.literal("customer_compensation"),
    incidentId: Id, incidentRevision: Revision, incidentOccurredAt: z.string().datetime() }) }),
  z.object({ kind: z.literal("incident"), value: z.object({ ...base, occurredAt: z.string().datetime() }) })
]);

export function withCustomerClaimOrigins(factory: ExceptionsFactory): ExceptionsFactory {
  return (http, navigation) => {
    const port = factory(http, navigation);
    async function read(kind: "claim" | "incident", request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id), recordPath = `/my/transport/exceptions/${kind}/${id}`;
      const financePath = kind === "claim" ? `/my/transport/claims/${id}/finance` : undefined;
      let raw: unknown;
      const seen = new Set<string>();
      const page = await factory({ async request(path, input, life) {
        lifetime.assertCurrent();
        if (life !== lifetime || input.method !== "get" || path !== recordPath && path !== financePath || seen.has(path))
          throw new ClientError("denied");
        seen.add(path);
        const result = await http.request(path, input, life); lifetime.assertCurrent();
        if (path === recordPath) raw = result;
        return result;
      } }, navigation).record(request, scope, lifetime);
      lifetime.assertCurrent();
      const source = Location.parse(raw);
      if (source.kind !== kind || source.value.id !== id || source.value.tenantId !== scope.principal.tenantId
        || source.value.customerUserId !== scope.principal.subjectId || financePath && !seen.has(financePath)) throw new ClientError("unavailable");
      const back = page.items.filter(item => item.id === "back" && item.destination?.routeId === routes.workspace);
      if (back.length !== 1 || back[0].destination?.params?.id !== source.value.orderId) throw new ClientError("unavailable");
      return { page, source };
    }
    return { ...port, async record(request, scope, lifetime) {
      const { params } = request, hasClaimOrigin = params.claimOriginId !== undefined || params.claimOriginRevision !== undefined;
      if (hasClaimOrigin && params.kind !== "incident") throw new ClientError("denied");
      if (params.kind === "claim") {
        const { page, source } = await read("claim", request, scope, lifetime);
        if (source.kind !== "claim") throw new ClientError("unavailable");
        const claim = source.value;
        return { ...page, items: [...page.items,
          { id: "claim-original-incident", title: "查看所关联异常的当前记录", detail: `本索赔引用异常修订 ${claim.incidentRevision}。`,
            destination: { routeId: routes.record, params: { kind: "incident", id: claim.incidentId,
              claimOriginId: claim.id, claimOriginRevision: String(claim.revision) } } },
          { id: "claim-original-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: claim.orderId } } }
        ] };
      }
      if (!hasClaimOrigin) return port.record(request, scope, lifetime);
      const claimId = Id.parse(params.claimOriginId), claimRevision = Revision.parse(Number(params.claimOriginRevision));
      const originRequest = { params: { kind: "claim", id: claimId }, search: "" };
      const before = (await read("claim", originRequest, scope, lifetime)).source;
      if (before.kind !== "claim" || before.value.incidentId !== Id.parse(params.id)) throw new ClientError("unavailable");
      if (before.value.revision !== claimRevision) throw new ClientError("stale");
      const { page, source } = await read("incident", request, scope, lifetime), claim = before.value;
      if (source.kind !== "incident") throw new ClientError("unavailable");
      const incident = source.value;
      // 索赔责任企业是原卖方，异常可由实际运输段企业记录；两者不要求operatorEnterpriseId相同。
      if (incident.id !== claim.incidentId || incident.tenantId !== claim.tenantId || incident.enterpriseId !== claim.enterpriseId
        || incident.orderId !== claim.orderId || incident.customerUserId !== claim.customerUserId || incident.projectId !== claim.projectId
        || incident.revision < claim.incidentRevision || incident.occurredAt !== claim.incidentOccurredAt) throw new ClientError("unavailable");
      const after = (await read("claim", originRequest, scope, lifetime)).source;
      if (JSON.stringify(before) !== JSON.stringify(after)) throw new ClientError("stale");
      lifetime.assertCurrent();
      return { ...page, items: [...page.items,
        { id: "claim-origin-version", title: "本索赔的异常引用", detail: `索赔引用修订 ${claim.incidentRevision}；当前异常修订 ${incident.revision}。当前记录不替代索赔时的历史正文。` },
        { id: "claim-origin-return", title: "返回本次索赔与费用状态", destination: { routeId: routes.record, params: { kind: "claim", id: claim.id } } },
        { id: "claim-origin-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: claim.orderId } } }
      ] };
    } };
  };
}
