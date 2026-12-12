/** 原签收差异及处置方案的双向入口；只读同源关联并复权，不裁定责任、不新增处置或签收动作。 */
import { z } from "zod";
import { ClientError, type ClientItem } from "@rental-os/platform-client-contracts";
import type { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";

type ExceptionsFactory = typeof createExceptionsClientPort;
const routeId: typeof EXCEPTIONS_CLIENT_ROUTES.record = "transport-exception";
const Id = z.string().uuid(), Revision = z.number().int().positive(), Kind = z.enum(["delivery", "incident", "disposition"]);
const base = { id: Id, tenantId: z.string(), enterpriseId: Id, operatorEnterpriseId: Id, orderId: Id,
  customerUserId: z.string(), projectId: Id.optional(), revision: Revision };
const ids = (maximum: number) => z.array(Id).max(maximum).refine(values => new Set(values).size === values.length);
// 完整业务对象仍由原客户端解码；这里只保留建立和复核导航所需的原引用。
const Location = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("delivery"), value: z.object({ ...base, waybillId: Id, incidentIds: ids(300) }) }),
  z.object({ kind: z.literal("incident"), value: z.object({ ...base, deliveryId: Id.nullable(), waybillId: Id.nullable(), resolutionIds: ids(1000) }) }),
  z.object({ kind: z.literal("disposition"), value: z.object({ ...base, incidentId: Id }) })
]);
type Location = z.infer<typeof Location>;
function related(left: Location, right: Location): boolean {
  const a = left.value, b = right.value;
  if (a.tenantId !== b.tenantId || a.enterpriseId !== b.enterpriseId || a.orderId !== b.orderId
    || a.customerUserId !== b.customerUserId || a.projectId !== b.projectId) return false;
  if (left.kind === "delivery" && right.kind === "incident") return left.value.incidentIds.includes(b.id)
    && right.value.deliveryId === a.id && right.value.waybillId === left.value.waybillId && a.operatorEnterpriseId === b.operatorEnterpriseId;
  if (left.kind === "incident" && right.kind === "disposition") return left.value.resolutionIds.includes(b.id) && right.value.incidentId === a.id;
  if (left.kind === "incident" && right.kind === "delivery" || left.kind === "disposition" && right.kind === "incident") return related(right, left);
  return false;
}

export function withCustomerDeliveryFollowUp(factory: ExceptionsFactory): ExceptionsFactory {
  return (http, navigation) => {
    const port = factory(http, navigation);
    return { ...port, async record(request, scope, lifetime) {
      const kind = Kind.safeParse(request.params.kind);
      if (!kind.success) return port.record(request, scope, lifetime);
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id), offset = z.number().int().min(0).max(1000).parse(Number(request.params.followUpOffset ?? 0));
      async function read(kind: z.infer<typeof Kind>, id: string) {
        const recordPath = `/my/transport/exceptions/${kind}/${id}`,
          preparationPath = kind === "delivery" ? `/my/transport/deliveries/${id}/preparation`
            : kind === "disposition" ? `/my/transport/dispositions/${id}/preparation` : undefined;
        let raw: unknown, preparation: unknown;
        const seen = new Set<string>();
        const page = await factory({ async request(path, input, life) {
          lifetime.assertCurrent();
          if (life !== lifetime || input.method !== "get" || path !== recordPath && path !== preparationPath || seen.has(path))
            throw new ClientError("denied");
          seen.add(path);
          const value = await http.request(path, input, life); lifetime.assertCurrent();
          if (path === recordPath) raw = value;
          else preparation = value;
          return value;
        } }, navigation).record({ params: { kind, id }, search: "" }, scope, lifetime);
        lifetime.assertCurrent();
        const source = Location.parse(raw);
        if (source.kind !== kind || source.value.id !== id || source.value.tenantId !== scope.principal.tenantId
          || source.value.customerUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
        if (preparationPath) {
          const prepared = z.record(z.unknown()).parse(preparation);
          if (JSON.stringify(Location.parse({ kind, value: prepared[kind] })) !== JSON.stringify(source)) throw new ClientError("stale");
        }
        return { page, source };
      }
      const params = request.params, hasOrigin = [params.followUpKind, params.followUpId, params.followUpRevision].some(value => value !== undefined);
      const origin = hasOrigin ? { kind: Kind.parse(params.followUpKind), id: Id.parse(params.followUpId), revision: Revision.parse(Number(params.followUpRevision)) } : undefined;
      const before = origin ? (await read(origin.kind, origin.id)).source : undefined;
      if (before && before.value.revision !== origin!.revision) throw new ClientError("stale");
      const { page, source } = await read(kind.data, id);
      if ((offset || params.followUpPageRevision !== undefined)
        && Revision.parse(Number(params.followUpPageRevision)) !== source.value.revision) throw new ClientError("stale");
      if (before) {
        if (!related(before, source)) throw new ClientError("unavailable");
        const after = (await read(before.kind, before.value.id)).source;
        if (JSON.stringify(before) !== JSON.stringify(after)) throw new ClientError("stale");
      }
      const entry = (kind: z.infer<typeof Kind>, targetId: string, title: string): ClientItem => ({ id: `follow-up-${kind}-${targetId}`, title,
        destination: { routeId, params: { kind, id: targetId, followUpKind: source.kind, followUpId: source.value.id, followUpRevision: String(source.value.revision) } } });
      const references = source.kind === "delivery" ? source.value.incidentIds : source.kind === "incident" ? source.value.resolutionIds : [];
      if (offset && offset >= references.length) throw new ClientError("stale");
      const items: ClientItem[] = [];
      if (source.kind === "incident" && source.value.deliveryId) items.push(entry("delivery", source.value.deliveryId, "返回原交付批次与签收"));
      if (source.kind === "disposition") items.push(entry("incident", source.value.incidentId, "返回原异常及处理依据"));
      if (references.length) {
        const incident = source.kind === "delivery";
        items.push({ id: "follow-up-summary", title: incident ? "本批关联差异事项" : "本事项的原处置方案",
          detail: `共 ${references.length} 项；打开后核对当前处理状态，关联记录不代表责任已认定或处置已完成。` });
        references.slice(offset, offset + 20).forEach((targetId, index) => items.push(entry(incident ? "incident" : "disposition", targetId,
          `${incident ? "查看本批差异事项" : "核对原处置方案"} ${offset + index + 1}`)));
        const pager = (next: number, title: string): ClientItem => ({ id: `follow-up-page-${next}`, title,
          destination: { routeId, params: { ...params, id, kind: kind.data, followUpOffset: String(next), followUpPageRevision: String(source.value.revision) } } });
        if (offset) items.push(pager(Math.max(0, offset - 20), "上一页关联事项"));
        if (offset + 20 < references.length) items.push(pager(offset + 20, "下一页关联事项"));
      }
      lifetime.assertCurrent();
      return items.length ? { ...page, items: [...page.items, ...items] } : page;
    } };
  };
}
