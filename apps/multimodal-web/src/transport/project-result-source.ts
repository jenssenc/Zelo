/** 项目模式确认后只读原收据及当前本人项目；不重新配置，不把项目确认当作合同成交或生效。 */
import { z } from "zod";
import { ClientError, type ClientLifetime, type ClientOperationReference, type ClientPageRequest,
  type ClientScope } from "@rental-os/platform-client-contracts";
import type { createOrdersClientPort, OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

export type ConfiguredProjectClientFactory = typeof createOrdersClientPort;
export const configuredProjectResultActions = ["configure-single-lead", "configure-multi-direct"] as const;
export const configuredProjectResultRoutes = { projectConfirm: "transport-project-confirm", project: "transport-project" } satisfies
  Pick<typeof import("./index").TRANSPORT_CLIENT_ROUTES, "projectConfirm" | "project">;
const Id = z.string().uuid(), Revision = z.number().int().positive();
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
// 完整收据和项目已交原客户端解码；这里只提取同次导航所需的原定位，不复制业务合同。
const ReceiptLocation = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(),
  requesterUserId: z.string(), enterpriseId: z.null(), action: z.literal("configure_project"),
  projects: z.array(z.object({ id: Id, revision: Revision })).length(1),
  records: z.array(z.object({ kind: z.enum(["share", "demand"]), id: Id, revision: Revision, state: z.string() })).min(3).max(201) }) });
const ProjectLocation = z.object({ status: z.literal("configured"), project: z.object({ id: Id, revision: Revision,
  tenantId: z.string(), requesterUserId: z.string(), demandId: Id, sourceShareId: Id, source: z.literal("customer_confirmed") }) });
const Basis = z.object({ kind: z.literal("customer_project"), id: Id, projectId: Id, revision: Revision }).strict();

export async function readConfiguredProjectResult(http: OrdersClientRequest, factory: ConfiguredProjectClientFactory,
  request: ClientPageRequest, reference: ClientOperationReference, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal"
    || local(reference.routeId) !== configuredProjectResultRoutes.projectConfirm
    || !configuredProjectResultActions.some(action => action === reference.actionId)) throw new ClientError("denied");
  const sourceShareId = Id.parse(request.params.id), operationId = Id.parse(reference.operationKey);
  if (reference.targetId !== sourceShareId) throw new ClientError("denied");
  let rawReceipt: unknown, receiptReads = 0;
  const result = await factory({ async request(path, input, life) {
    lifetime.assertCurrent();
    if (life !== lifetime || path !== `/my/transport/operations/${operationId}` || input.method !== "get" || ++receiptReads !== 1)
      throw new ClientError("denied");
    rawReceipt = await http.request(path, input, life); lifetime.assertCurrent(); return rawReceipt;
  } }).readReceipt({ ...reference, routeId: configuredProjectResultRoutes.projectConfirm }, scope, lifetime);
  lifetime.assertCurrent();
  if (receiptReads !== 1) throw new ClientError("unavailable");
  if (result.status === "unknown") return { status: "unknown" } as const;
  if (result.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = ReceiptLocation.parse(rawReceipt), saved = receipt.projects[0], records = receipt.records;
  const sources = records.filter(record => record.kind === "share" && record.id === sourceShareId),
    demands = records.filter(record => record.kind === "demand"),
    children = records.filter(record => record.kind === "share" && record.id !== sourceShareId);
  if (receipt.operationId !== operationId || receipt.tenantId !== scope.principal.tenantId
    || receipt.requesterUserId !== scope.principal.subjectId || new Set(records.map(record => record.id)).size !== records.length
    || sources.length !== 1 || sources[0].state !== "split" || demands.length !== 1
    || !["submitted", "partially_accepted"].includes(demands[0].state) || !children.length
    || children.some(record => record.state !== "open" || record.revision !== 1)) throw new ClientError("unavailable");
  let rawProject: unknown, projectReads = 0;
  const page = await factory({ async request(path, input, life) {
    lifetime.assertCurrent();
    if (life !== lifetime || path !== `/my/transport/shares/${sourceShareId}/project` || input.method !== "get" || ++projectReads !== 1)
      throw new ClientError("denied");
    rawProject = await http.request(path, input, life); lifetime.assertCurrent(); return rawProject;
  } }).project({ params: { id: sourceShareId }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const { project } = ProjectLocation.parse(rawProject), basis = Basis.parse(JSON.parse(page.actionBasis ?? "null"));
  if (projectReads !== 1 || project.id !== saved.id || project.sourceShareId !== sourceShareId || project.demandId !== demands[0].id
    || project.tenantId !== receipt.tenantId || project.requesterUserId !== receipt.requesterUserId || project.revision < saved.revision
    || basis.id !== sourceShareId || basis.projectId !== project.id || basis.revision !== project.revision) throw new ClientError("unavailable");
  // 后续重配或成交仍查看同一项目的当前状态；原确认收据没有保存模式正文，不能用当前模式冒充当时结果。
  return { status: "recorded", destination: { routeId: configuredProjectResultRoutes.project, params: { id: sourceShareId } } } as const;
}
