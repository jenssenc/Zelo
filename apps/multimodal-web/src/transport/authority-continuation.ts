/** 收货授权撤销后的原记录及合同回链；只展示原撤销事实，保留原命令、原号恢复与历史签收。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import type { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";

type Factory = typeof createExceptionsClientPort;
const routes = { record: "transport-exception", workspace: "transport-exceptions", revoke: "transport-receipt-revoke" } satisfies
  Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "record" | "workspace" | "revoke">;
const orderRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.order = "transport-order";
const Id = z.string().uuid(), Revision = z.number().int().positive();
// 完整原对象由正式客户端解码；此处只取本次导航、撤销展示及表单版本核对所需字段。
const AuthoritySource = z.object({ kind: z.literal("authority"), value: z.object({ id: Id, tenantId: z.string(), orderId: Id,
  customerUserId: z.string(), revision: Revision, state: z.enum(["active", "revoked"]), revokedAt: z.string().datetime().nullable(),
  revokeEvidence: z.string().nullable() }) });
const FormSource = z.object({ id: Id, orderId: Id, revision: Revision, kind: z.literal("authority"), state: z.literal("active") });

export function withCustomerReceiptAuthorityContinuation(factory: Factory): Factory {
  return (http, navigation) => {
    const port = factory(http, navigation);
    const read = async (...[request, scope, lifetime]: Parameters<ClientRoute["load"]>) => {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id), expectedPath = `/my/transport/exceptions/authority/${id}`;
      let raw: unknown, calls = 0;
      const page = await factory({ async request(path, input, life) {
        lifetime.assertCurrent();
        if (life !== lifetime || path !== expectedPath || input.method !== "get" || ++calls !== 1) throw new ClientError("denied");
        raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
      } }, navigation).record({ params: { id, kind: "authority" }, search: "" }, scope, lifetime);
      lifetime.assertCurrent();
      if (calls !== 1) throw new ClientError("unavailable");
      const source = AuthoritySource.parse(raw).value;
      const returns = page.items.filter(item => item.id === "back" && item.destination?.routeId === routes.workspace);
      if (source.id !== id || source.tenantId !== scope.principal.tenantId || source.customerUserId !== scope.principal.subjectId
        || returns.length !== 1 || returns[0].destination?.params?.id !== source.orderId) throw new ClientError("unavailable");
      const items: ClientItem[] = source.state === "revoked" ? [
        { id: "authority-revoked-at", title: "原撤销时间", detail: source.revokedAt ?? "原记录未提供撤销时间" },
        { id: "authority-revoke-evidence", title: "原撤销依据", detail: source.revokeEvidence ?? "原记录未提供撤销依据" }
      ] : [];
      items.push(
        { id: "authority-current-deliveries", title: "查看本合同交付批次与签收", destination: { routeId: routes.workspace, params: { id: source.orderId, kind: "delivery" } } },
        { id: "authority-current-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: source.orderId } } }
      );
      return { source, page: { ...page, items: [...page.items, ...items] } };
    };
    const revoke: ClientRoute["load"] = async (request, scope, lifetime) => {
      const { page: record, source } = await read(request, scope, lifetime);
      const links: ClientItem[] = [
        { id: "authority-current-record", title: "查看本项收货授权", destination: { routeId: routes.record, params: { id: source.id, kind: "authority" } } },
        ...record.items.filter(item => item.id === "authority-current-order" || item.id === "authority-current-deliveries")
      ];
      if (source.state === "revoked") {
        return { ...record, description: "该授权当前已撤销。已发生的签收保留原记录；结果不明的操作仍须按原号核对。",
          actionBasis: undefined, availableActionIds: [], items: [...record.items, links[0]] };
      }
      if (!record.items.some(item => item.destination?.routeId === routes.revoke && item.destination.params?.id === source.id))
        throw new ClientError("unavailable");
      const page = await port.revoke(request, scope, lifetime); lifetime.assertCurrent();
      let raw: unknown;
      try { raw = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
      const basis = FormSource.safeParse(raw);
      if (!basis.success || basis.data.id !== source.id || basis.data.orderId !== source.orderId) throw new ClientError("unavailable");
      if (basis.data.revision !== source.revision) throw new ClientError("stale");
      return { ...page, items: [...page.items, ...links] };
    };
    return { ...port, revoke, record: (request, scope, lifetime) => request.params.kind === "authority"
      ? read(request, scope, lifetime).then(({ page }) => page) : port.record(request, scope, lifetime) };
  };
}
