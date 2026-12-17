/** 箱货显式HTTP合同供中心Guard装配；客户只有本人原订单轨迹，不开放企业原始证据或收据。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { CargoTrackingPage, ChangeContainerSeal, ContainerAction, ContainerAvailableQuery, ContainerAvailabilityPage, ContainerPage, ContainerQuery,
  ContainerReceiptLookup, ContainerReceiptSchema, ContainerRecordKind, ContainerRecordSchema, OfferContainerGrant, PackContainer, RecordTrackingPoint,
  PackingOptions, PackingOptionsQuery, SaveContainer, TrackingQuery, UnpackContainer, type ContainerReceipt } from "./contracts";
import type { MultimodalContainersService } from "./service";

const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), target = enterprise.extend({ id: z.string().uuid() }).strict();
const read = { method: "GET", permission: "handovers:read", purpose: "business", startsNewBusiness: false } as const;
const write = { method: "POST", permission: "handovers:manage", purpose: "business", startsNewBusiness: false, response: ContainerReceiptSchema } as const;
export const MULTIMODAL_CONTAINERS_HTTP = {
  containersPage: { ...read, path: "enterprises/:enterpriseId/containers/records", params: enterprise, query: ContainerQuery, response: ContainerPage, summary: "查询本企业受权箱货对象" },
  containersAvailable: { ...read, path: "enterprises/:enterpriseId/containers/available", params: enterprise, query: ContainerAvailableQuery, response: ContainerAvailabilityPage, summary: "查询自有与已获权可用箱最小字段" },
  containersPackingOptions: { ...read, path: "enterprises/:enterpriseId/container-cargo-options", params: enterprise, query: PackingOptionsQuery, response: PackingOptions, summary: "读取本企业本节点可装箱原位置" },
  containersGet: { ...read, path: "enterprises/:enterpriseId/containers/records/:kind/:id", params: target.extend({ kind: ContainerRecordKind }), response: ContainerRecordSchema, summary: "读取当前获权箱货对象" },
  containersSave: { ...write, path: "enterprises/:enterpriseId/containers", params: enterprise, body: SaveContainer, summary: "保存唯一箱登记来源及能力" },
  containersActivate: { ...write, path: "enterprises/:enterpriseId/containers/:id/activate", params: target, body: ContainerAction, summary: "核实来源后启用原箱" },
  containersRetire: { ...write, path: "enterprises/:enterpriseId/containers/:id/retire", params: target, body: ContainerAction, summary: "无在箱货物及承诺后退役" },
  containersOfferGrant: { ...write, path: "enterprises/:enterpriseId/container-grants", params: enterprise, body: OfferContainerGrant, summary: "提出明确箱使用授权" },
  containersAcceptGrant: { ...write, path: "enterprises/:enterpriseId/container-grants/:id/accept", params: target, body: ContainerAction, summary: "被授权企业接受原箱使用条件" },
  containersRejectGrant: { ...write, path: "enterprises/:enterpriseId/container-grants/:id/reject", params: target, body: ContainerAction, summary: "被授权企业拒绝原授权" },
  containersRevokeGrant: { ...write, path: "enterprises/:enterpriseId/container-grants/:id/revoke", params: target, body: ContainerAction, summary: "管理方撤回无在途占用授权" },
  containersPack: { ...write, path: "enterprises/:enterpriseId/container-bindings", params: enterprise, body: PackContainer, summary: "按原整份位置与真实计量装箱" },
  containersUnpack: { ...write, path: "enterprises/:enterpriseId/container-bindings/:id/unpack", params: target, body: UnpackContainer, summary: "实际到位后结束装箱区间" },
  containersSeal: { ...write, path: "enterprises/:enterpriseId/container-seals", params: enterprise, body: ChangeContainerSeal, summary: "沿原封志登记真实换封" },
  containersRecordTracking: { ...write, path: "enterprises/:enterpriseId/transport-tracking", params: enterprise, body: RecordTrackingPoint, summary: "登记或更正原定位来源" },
  containersTracking: { ...read, path: "enterprises/:enterpriseId/transport-tracking", params: enterprise, query: TrackingQuery, response: CargoTrackingPage, summary: "按原订单或段保管区间读取轨迹" },
  containersCustomerTracking: { ...read, audience: "client", permission: "orders:self", path: "my/transport/tracking", query: TrackingQuery, response: CargoTrackingPage, summary: "本人订单货物获权轨迹" },
  containersReceipt: { ...read, purpose: "original_receipt", path: "enterprises/:enterpriseId/containers/operations/:operationId", params: enterprise.extend({ operationId: z.string().uuid() }), response: ContainerReceiptLookup, summary: "读取本人原箱货操作收据" }
} as const;
function query(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const value = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit", "nodeVersion"]) if (typeof value[key] === "string" && /^\d+$/.test(value[key] as string)) value[key] = Number(value[key]);
  return value;
}
export function createContainersHttpHandlers(service: MultimodalContainersService) {
  const action = (method: (principal: CorePrincipal, enterpriseId: string, id: string, body: unknown) => Promise<ContainerReceipt>) =>
    (principal: CorePrincipal, params: unknown, body: unknown): Promise<ContainerReceipt> => { const value = target.parse(params); return method(principal, value.enterpriseId, value.id, body); };
  const create = (method: (principal: CorePrincipal, enterpriseId: string, body: unknown) => Promise<ContainerReceipt>) =>
    (principal: CorePrincipal, params: unknown, body: unknown): Promise<ContainerReceipt> => method(principal, enterprise.parse(params).enterpriseId, body);
  return {
    containersPage: (principal: CorePrincipal, params: unknown, input: unknown) => service.page(principal, enterprise.parse(params).enterpriseId, query(input)),
    containersAvailable: (principal: CorePrincipal, params: unknown, input: unknown) => service.available(principal, enterprise.parse(params).enterpriseId, query(input)),
    containersPackingOptions: (principal: CorePrincipal, params: unknown, input: unknown) => service.packingOptions(principal, enterprise.parse(params).enterpriseId, query(input)),
    containersGet: (principal: CorePrincipal, params: unknown) => { const value = MULTIMODAL_CONTAINERS_HTTP.containersGet.params.parse(params); return service.get(principal, value.enterpriseId, value.kind, value.id); },
    containersSave: create(service.registry.save.bind(service.registry)),
    containersActivate: action((principal, enterpriseId, id, body) => service.registry.state(principal, enterpriseId, id, body, false)),
    containersRetire: action((principal, enterpriseId, id, body) => service.registry.state(principal, enterpriseId, id, body, true)),
    containersOfferGrant: create(service.registry.offer.bind(service.registry)),
    containersAcceptGrant: action((principal, enterpriseId, id, body) => service.registry.decide(principal, enterpriseId, id, body, "accept")),
    containersRejectGrant: action((principal, enterpriseId, id, body) => service.registry.decide(principal, enterpriseId, id, body, "reject")),
    containersRevokeGrant: action((principal, enterpriseId, id, body) => service.registry.decide(principal, enterpriseId, id, body, "revoke")),
    containersPack: create(service.packing.pack.bind(service.packing)), containersUnpack: action(service.packing.unpack.bind(service.packing)),
    containersSeal: create(service.packing.seal.bind(service.packing)), containersRecordTracking: create(service.tracking.record.bind(service.tracking)),
    containersTracking: (principal: CorePrincipal, params: unknown, input: unknown) => service.track(principal, query(input), enterprise.parse(params).enterpriseId),
    containersCustomerTracking: (principal: CorePrincipal, _params: unknown, input: unknown) => service.track(principal, query(input)),
    containersReceipt: (principal: CorePrincipal, params: unknown) => { const value = MULTIMODAL_CONTAINERS_HTTP.containersReceipt.params.parse(params); return service.receipt(principal, value.enterpriseId, value.operationId); }
  };
}
