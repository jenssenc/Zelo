/** 供原HTTP注册表与Nest适配消费；公共维护、企业办理、公共审核使用各自显式Guard权限。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { NodeData, ReferenceRouteData, ResourceData, ScheduleData, ServiceRouteData, DecideTransportRecord,
  SaveTransportRecord, TransportHistoryQuery, TransportPage, TransportQuery, TransportReceiptSchema, TransportRecordSchema } from "./contracts";
import type { MultimodalTransportResourcesService } from "./service";

const record = z.object({ recordId: z.string().uuid() }).strict();
const owner = z.object({ enterpriseId: z.string().uuid() }).strict();
const business = { purpose: "business", startsNewBusiness: false } as const;
const semantic = "原事务逐对象复权；校验已发布节点版本、连续性、当前主体资格、来源确认、同单位容量及重叠班期。发布资料不构成订舱、承运关系或可用性保证。";
export const MULTIMODAL_TRANSPORT_HTTP = {
  transportPage: { ...business, method: "GET", path: "transport-resource-pages", permission: "transport:read", summary: "查询当前受权线路、资源与班期", query: TransportQuery, response: TransportPage },
  transportGet: { ...business, method: "GET", path: "transport-resources/:recordId", permission: "transport:read", summary: "读取资源当前可见版本", params: record, response: TransportRecordSchema },
  transportHistory: { ...business, method: "GET", path: "transport-resources/:recordId/versions", permission: "transport:read", summary: "读取资源不可覆盖的原版本", params: record, query: TransportHistoryQuery, response: TransportPage },
  transportSavePublic: { ...business, startsNewBusiness: true, method: "POST", path: "public-transport-resources", permission: "transport-public:manage", summary: "保存公共节点或参考线路草稿",
    body: SaveTransportRecord.omit({ enterpriseId: true }).extend({ data: z.discriminatedUnion("kind", [NodeData, ReferenceRouteData]) }).describe(semantic), response: TransportReceiptSchema },
  transportSaveEnterprise: { ...business, startsNewBusiness: true, method: "POST", path: "enterprises/:enterpriseId/transport-resources", permission: "transport:manage", summary: "保存本企业服务、资源或班期草稿", params: owner,
    body: SaveTransportRecord.omit({ enterpriseId: true }).extend({ data: z.discriminatedUnion("kind", [ServiceRouteData, ResourceData, ScheduleData]) }).describe(semantic), response: TransportReceiptSchema },
  transportDecidePublic: { ...business, method: "POST", path: "public-transport-resources/:recordId/actions", permission: "transport-public:manage", summary: "发布或撤回公共资料、删除未使用草稿", params: record,
    body: DecideTransportRecord.extend({ action: z.enum(["publish", "withdraw", "delete_draft"]) }).describe(semantic), response: TransportReceiptSchema },
  transportDecideEnterprise: { ...business, method: "POST", path: "enterprises/:enterpriseId/transport-resources/:recordId/actions", permission: "transport:publish", summary: "提交公开服务审核或办理企业内部发布、撤回", params: owner.extend(record.shape),
    body: DecideTransportRecord.extend({ action: z.enum(["publish", "submit_review", "withdraw", "delete_draft"]) }).describe(semantic), response: TransportReceiptSchema },
  transportReview: { ...business, method: "POST", path: "transport-resources/:recordId/review", permission: "transport-public:review", summary: "审核企业公开服务及公开班期信息", params: record,
    body: DecideTransportRecord.extend({ action: z.enum(["approve", "reject"]) }).describe(semantic), response: TransportReceiptSchema }
} as const;

function paging(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/.test(query[key] as string)) query[key] = Number(query[key]);
  return query;
}
export function createTransportHttpHandlers(service: MultimodalTransportResourcesService) {
  const routes = MULTIMODAL_TRANSPORT_HTTP;
  return {
    transportPage: (principal: CorePrincipal, query: unknown) => service.page(principal, routes.transportPage.query.parse(paging(query))),
    transportGet: (principal: CorePrincipal, params: unknown) => service.get(principal, record.parse(params).recordId),
    transportHistory: (principal: CorePrincipal, params: unknown, query: unknown) => service.history(principal, record.parse(params).recordId, routes.transportHistory.query.parse(paging(query))),
    transportSavePublic: (principal: CorePrincipal, body: unknown) => service.save(principal, { ...routes.transportSavePublic.body.parse(body), enterpriseId: null }),
    transportSaveEnterprise: (principal: CorePrincipal, params: unknown, body: unknown) => service.save(principal, { ...routes.transportSaveEnterprise.body.parse(body), enterpriseId: owner.parse(params).enterpriseId }),
    transportDecidePublic: (principal: CorePrincipal, params: unknown, body: unknown) => service.decide(principal, record.parse(params).recordId, routes.transportDecidePublic.body.parse(body), null),
    transportDecideEnterprise: (principal: CorePrincipal, params: unknown, body: unknown) => {
      const scope = routes.transportDecideEnterprise.params.parse(params);
      return service.decide(principal, scope.recordId, routes.transportDecideEnterprise.body.parse(body), scope.enterpriseId);
    },
    transportReview: (principal: CorePrincipal, params: unknown, body: unknown) => service.decide(principal, record.parse(params).recordId, routes.transportReview.body.parse(body))
  };
}
