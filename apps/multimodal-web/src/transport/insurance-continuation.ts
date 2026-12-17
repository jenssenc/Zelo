/** 本人保单登记的原号定位与撤回后续读；原件核验、真实撤保和理赔仍由原业务分别办理。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientPageRequest,
  type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import type { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

export type InsuranceClientFactory = typeof createExceptionsClientPort;
export const insuranceRoutes = { record: "transport-exception", workspace: "transport-exceptions", insuranceDraft: "transport-insurance-draft",
  insuranceWithdraw: "transport-insurance-withdraw", insuranceCoverage: "transport-insurance-coverage" } satisfies
  Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "record" | "workspace" | "insuranceDraft" | "insuranceWithdraw" | "insuranceCoverage">;
export const insuranceSaveAction = "save-transport-insurance";
const routes = insuranceRoutes, Id = z.string().uuid(), Revision = z.number().int().positive();
const orderRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.order = "transport-order";
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
// 完整业务对象由原客户端先解码；这里仅提取本次原号、导航与撤回展示需要的字段。
const ReceiptSource = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(), enterpriseId: Id,
  actorEnterpriseId: z.null(), orderId: Id, requesterUserId: z.string(), action: z.literal("save_policy"),
  records: z.tuple([z.object({ kind: z.literal("policy"), id: Id, revision: z.literal(1), state: z.literal("draft") })]) }) });
const PolicySource = z.object({ kind: z.literal("policy"), value: z.object({ id: Id, tenantId: z.string(), enterpriseId: Id,
  operatorEnterpriseId: Id, orderId: Id, customerUserId: z.string(), createdBy: z.string(), sourceEnterpriseId: Id.nullable(),
  revision: Revision, state: z.enum(["draft", "documented", "cancelled", "withdrawn"]), scope: z.enum(["contract", "project"]),
  projectId: Id.optional(), shareCoverageWithProject: z.boolean(), withdrawalEvidence: z.string().nullable() }) });
const FormSource = z.object({ id: Id, orderId: Id, revision: Revision, kind: z.literal("policy"), state: z.literal("draft") });

async function readPolicy(http: OrdersClientRequest, factory: InsuranceClientFactory, id: string, scope: ClientScope, lifetime: ClientLifetime,
  navigation?: Parameters<InsuranceClientFactory>[1]) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const expectedPath = `/my/transport/exceptions/policy/${Id.parse(id)}`;
  let raw: unknown, calls = 0;
  const page = await factory({ async request(path, input, life) {
    lifetime.assertCurrent();
    if (life !== lifetime || path !== expectedPath || input.method !== "get" || ++calls !== 1) throw new ClientError("denied");
    raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
  } }, navigation).record({ params: { id, kind: "policy" }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  if (calls !== 1) throw new ClientError("unavailable");
  const value = PolicySource.parse(raw).value;
  const returns = page.items.filter(item => item.id === "back" && item.destination?.routeId === routes.workspace);
  if (value.id !== id || value.tenantId !== scope.principal.tenantId || value.customerUserId !== scope.principal.subjectId
    || value.operatorEnterpriseId !== value.enterpriseId || returns.length !== 1 || returns[0].destination?.params?.id !== value.orderId)
    throw new ClientError("unavailable");
  return { page, value };
}

export async function readSavedInsuranceResult(http: OrdersClientRequest, factory: InsuranceClientFactory,
  request: ClientPageRequest, reference: ClientOperationReference, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal" || local(reference.routeId) !== routes.insuranceDraft
    || reference.actionId !== insuranceSaveAction) throw new ClientError("denied");
  const orderId = Id.parse(request.params.id), operationId = Id.parse(reference.operationKey),
    insuranceScope = z.enum(["contract", "project"]).parse(request.params.scope ?? "contract");
  if (reference.targetId !== orderId) throw new ClientError("denied");
  let raw: unknown, calls = 0;
  const result = await factory({ async request(path, input, life) {
    lifetime.assertCurrent();
    if (life !== lifetime || path !== `/my/transport/exception-operations/${operationId}` || input.method !== "get" || ++calls !== 1)
      throw new ClientError("denied");
    raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
  } }).readReceipt({ ...reference, routeId: routes.insuranceDraft }, scope, lifetime);
  lifetime.assertCurrent();
  if (calls !== 1) throw new ClientError("unavailable");
  if (result.status === "unknown") return { status: "unknown" } as const;
  if (result.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = ReceiptSource.parse(raw), saved = receipt.records[0];
  if (receipt.operationId !== operationId || receipt.orderId !== orderId || receipt.tenantId !== scope.principal.tenantId
    || receipt.requesterUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
  const { value } = await readPolicy(http, factory, saved.id, scope, lifetime);
  if (value.orderId !== orderId || value.enterpriseId !== receipt.enterpriseId || value.createdBy !== scope.principal.subjectId
    || value.sourceEnterpriseId !== null || value.scope !== insuranceScope || value.shareCoverageWithProject !== (insuranceScope === "project")
    || insuranceScope === "project" && !value.projectId || value.revision < saved.revision
    || value.revision === saved.revision && value.state !== saved.state) throw new ClientError("unavailable");
  lifetime.assertCurrent();
  return { status: "recorded", destination: { routeId: routes.record, params: { id: value.id, kind: "policy" } } } as const;
}

export function withCustomerInsuranceContinuation(factory: InsuranceClientFactory): InsuranceClientFactory {
  return (http, navigation) => {
    const port = factory(http, navigation);
    const read = async (...[request, scope, lifetime]: Parameters<ClientRoute["load"]>) => {
      const { page, value } = await readPolicy(http, factory, Id.parse(request.params.id), scope, lifetime, navigation);
      const links: ClientItem[] = [
        { id: "insurance-current-coverage", title: "核对本合同逐段保险覆盖", destination: { routeId: routes.insuranceCoverage, params: { id: value.orderId } } },
        { id: "insurance-current-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: value.orderId } } }
      ];
      const withdrawal: ClientItem[] = value.state === "withdrawn" ? [{ id: "insurance-withdrawal", title: "原登记撤回依据",
        detail: value.withdrawalEvidence ?? "原记录未提供撤回依据" }] : [];
      return { value, links, page: { ...page, items: [...page.items, ...withdrawal, ...links] } };
    };
    const insuranceWithdraw: ClientRoute["load"] = async (request, scope, lifetime) => {
      const { page: record, value, links } = await read(request, scope, lifetime);
      const original: ClientItem = { id: "insurance-current-record", title: "查看本次保单登记与核验进度",
        destination: { routeId: routes.record, params: { id: value.id, kind: "policy" } } };
      if (!record.items.some(item => item.destination?.routeId === routes.insuranceWithdraw && item.destination.params?.id === value.id)) {
        return { ...record, description: "当前保单已不适用此草稿撤回入口。登记撤回、原件核验与真实撤保分别核对；结果不明时只查原操作。",
          actionBasis: undefined, availableActionIds: [], items: [...record.items, original] };
      }
      const page = await port.insuranceWithdraw(request, scope, lifetime); lifetime.assertCurrent();
      let raw: unknown;
      try { raw = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
      const basis = FormSource.safeParse(raw);
      if (!basis.success || basis.data.id !== value.id || basis.data.orderId !== value.orderId) throw new ClientError("unavailable");
      if (basis.data.revision !== value.revision) throw new ClientError("stale");
      return { ...page, items: [...page.items, original, ...links] };
    };
    return { ...port, insuranceWithdraw, record: (request, scope, lifetime) => request.params.kind === "policy"
      ? read(request, scope, lifetime).then(({ page }) => page) : port.record(request, scope, lifetime) };
  };
}
