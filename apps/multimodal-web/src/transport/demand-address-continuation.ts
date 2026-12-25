/** 草稿地址保存后的原需求入口；当前需求已离开草稿时只读续办，不改选址、保存或原号规则。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import { DemandServiceContentReference, type createOrdersClientPort } from "@rental-os/multimodal-core/client-orders";

type OrdersFactory = typeof createOrdersClientPort;
const Id = z.string().uuid(), Revision = z.number().int().positive(), Kind = z.enum(["transport", "service"]);
// 原客户端完整解码需求；这里只核当前来源及表单版本，不复制地址正文或自行生成地址快照。
const DemandSource = z.object({ kind: z.literal("demand"), value: z.object({ id: Id, tenantId: z.string(), revision: Revision,
  requesterUserId: z.string(), state: z.enum(["draft", "submitted", "assigned", "partially_accepted", "accepted", "withdrawn"]),
  payload: z.object({ kind: Kind }) }) });
const Basis = z.object({ id: Id, revision: Revision }).strict();
const demandRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.demand = "transport-demand";
const addressRoutes = { demandAddresses: "transport-demand-addresses", transportDraft: "transport-draft", serviceDraft: "service-draft",
  addressBooks: "transport-address-books", addressChoices: "transport-address-choices" } satisfies
  Pick<typeof import("./index").TRANSPORT_CLIENT_ROUTES, "demandAddresses" | "transportDraft" | "serviceDraft" | "addressBooks" | "addressChoices">;

function targetOf(request: Parameters<ClientRoute["load"]>[0]) {
  const target = request.params.targetEnterpriseId ?? request.params.enterpriseId;
  return target === undefined ? undefined : Id.parse(target);
}

// 保留用户已显式选择的询价对象。地址操作不授予企业资格，提交仍由原服务核准。
function carryTarget(load: ClientRoute["load"], destinations: readonly string[]): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    const targetEnterpriseId = targetOf(request), page = await load(request, scope, lifetime);
    lifetime.assertCurrent();
    const contentId = request.params.contentId, revision = request.params.contentRevision;
    if (Boolean(contentId) !== Boolean(revision)) throw new ClientError("unavailable");
    const source = contentId ? DemandServiceContentReference.parse({ id: contentId, revision: Number(revision) }) : undefined;
    if (!targetEnterpriseId && !source) return page;
    const selection = { ...(targetEnterpriseId ? { targetEnterpriseId } : {}),
      ...(source ? { contentId: source.id, contentRevision: String(source.revision) } : {}) };
    return { ...page, items: page.items.map(item => item.destination && destinations.includes(item.destination.routeId)
      ? { ...item, destination: { ...item.destination, params: { ...item.destination.params, ...selection } } } : item) };
  };
}

export function withCustomerDemandAddressContinuation(factory: OrdersFactory): OrdersFactory {
  return (http, options) => {
    const port = factory(http, options);
    const edit = carryTarget(port.demandAddresses, [addressRoutes.addressBooks]);
    const demandAddresses: ClientRoute["load"] = async (request, scope, lifetime) => {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id), kind = Kind.parse(request.params.draftKind), targetEnterpriseId = targetOf(request);
      let raw: unknown, reads = 0;
      // 原需求页不消费旧地址选择引用；已提交快照不依赖地址簿条目仍然可读。
      const current = await factory({ async request(path, input, life) {
        lifetime.assertCurrent();
        if (life !== lifetime || input.method !== "get") throw new ClientError("denied");
        if (path === `/my/transport/records/demand/${id}`) {
          if (++reads !== 1) throw new ClientError("unavailable");
          raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
        }
        if (path !== `/my/transport/demands/${id}/shares`) throw new ClientError("denied");
        const result = await http.request(path, input, life); lifetime.assertCurrent(); return result;
      } }, options).demand({ params: { id }, search: "" }, scope, lifetime);
      lifetime.assertCurrent();
      const { value } = DemandSource.parse(raw);
      let observed: unknown;
      try { observed = JSON.parse(current.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
      const basis = Basis.parse(observed);
      if (reads !== 1 || value.id !== id || value.tenantId !== scope.principal.tenantId || value.requesterUserId !== scope.principal.subjectId
        || value.payload.kind !== kind || basis.id !== id || basis.revision !== value.revision) throw new ClientError("unavailable");
      const back: ClientItem = { id: "address-original-demand", title: "返回原需求核对并继续办理",
        destination: { routeId: demandRoute, params: { id, ...(value.state === "draft" && targetEnterpriseId ? { targetEnterpriseId } : {}) } } };
      if (value.state !== "draft") {
        return { ...current, title: "原需求地址与当前进度",
          description: "本需求已不在草稿阶段，不能在此覆盖地址。请返回原需求继续办理；已成立合同的地址调整须走原合同变更。结果不明时仍只查原操作。",
          actionBasis: undefined, availableActionIds: [], items: [...current.items, back] };
      }
      const page = await edit(request, scope, lifetime);
      lifetime.assertCurrent();
      let form: unknown;
      try { form = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
      const formBasis = Basis.parse(form);
      if (formBasis.id !== id) throw new ClientError("unavailable");
      if (formBasis.revision !== value.revision) throw new ClientError("stale");
      return { ...page, items: [...page.items, back] };
    };
    return { ...port, demandAddresses,
      demand: carryTarget(port.demand, [addressRoutes.demandAddresses]),
      transportDraft: carryTarget(port.transportDraft, [addressRoutes.addressBooks]),
      serviceDraft: carryTarget(port.serviceDraft, [addressRoutes.addressBooks]),
      addressBooks: carryTarget(port.addressBooks, [addressRoutes.addressChoices]),
      addressChoices: carryTarget(port.addressChoices, [addressRoutes.addressChoices, addressRoutes.demandAddresses, addressRoutes.transportDraft, addressRoutes.serviceDraft]) };
  };
}
