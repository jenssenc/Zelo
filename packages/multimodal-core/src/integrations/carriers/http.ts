/** 普通operator管理路由定义供原Guard/ALS/OpenAPI装配；业务调用只使用公共service-identities路由。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../../enterprise-contracts";
import { CarrierCatalog, CarrierConnectionAction, CarrierConnectionPage, CarrierDetail, CarrierMapping, CarrierPageQuery, CarrierReceipt, CarrierReceiptLookup, SaveCarrierConnection, SaveCarrierMapping, RetireCarrierMapping, CarrierAdoptManual } from "./contracts";
import type { MultimodalCarrierService } from "./service";
const enterprise = z.object({ enterpriseId: Id }).strict(), target = enterprise.extend({ id: Id }).strict(), mapping = target.extend({ mappingId: Id }).strict();
const common = { purpose: "business", startsNewBusiness: false } as const;
const read = { ...common, method: "GET", permission: "carrier-integrations:read" } as const;
const write = { ...common, method: "POST", permission: "carrier-integrations:manage", response: CarrierReceipt } as const;
export const MULTIMODAL_CARRIERS_HTTP = {
  carriersPage: { ...read, path: "enterprises/:enterpriseId/carrier-connections", params: enterprise, query: CarrierPageQuery, response: CarrierConnectionPage, summary: "查询本企业承运商连接" },
  carriersCatalog: { ...read, path: "enterprises/:enterpriseId/carrier-catalog", params: enterprise, response: CarrierCatalog, summary: "读取已登记能力和服务端引用" },
  carriersGet: { ...read, path: "enterprises/:enterpriseId/carrier-connections/:id", params: target, response: CarrierDetail, summary: "读取连接及原交换引用" },
  carriersOriginal: { ...read, purpose: "original_receipt", path: "enterprises/:enterpriseId/carrier-connections/:id/operations/:operationId", params: target.extend({ operationId: Id }).strict(), response: CarrierReceiptLookup, summary: "按当前领域读权查询服务身份原业务结果" },
  carriersSave: { ...write, path: "enterprises/:enterpriseId/carrier-connections", params: enterprise, body: SaveCarrierConnection, summary: "保存停用连接草稿与切换证据" },
  carriersEnable: { ...write, permission: "carrier-integrations:operate", path: "enterprises/:enterpriseId/carrier-connections/:id/enable", params: target, body: CarrierConnectionAction, summary: "核原身份及静态能力后启用连接" },
  carriersDisable: { ...write, permission: "carrier-integrations:operate", path: "enterprises/:enterpriseId/carrier-connections/:id/disable", params: target, body: CarrierConnectionAction, summary: "停用新增调用并保留原操作" },
  carriersAdoptManual: { ...write, permission: "carrier-integrations:operate", path: "enterprises/:enterpriseId/carrier-connections/:id/adopt-manual", params: target, body: CarrierAdoptManual, summary: "核清原操作后采用本平台人工主办版本" },
  carrierMappingsSave: { ...write, path: "enterprises/:enterpriseId/carrier-connections/:id/mappings", params: target, body: SaveCarrierMapping, summary: "核原对象后保存外部绑定" },
  carrierMappingsGet: { ...read, path: "enterprises/:enterpriseId/carrier-connections/:id/mappings/:mappingId", params: mapping, response: CarrierMapping, summary: "读取本连接原对象映射" },
  carrierMappingsRetire: { ...write, path: "enterprises/:enterpriseId/carrier-connections/:id/mappings/:mappingId/retire", params: mapping, body: RetireCarrierMapping, summary: "核清原在途后退役映射" }
} as const;
export function createCarrierHttpHandlers<Native>(service: MultimodalCarrierService<Native>) {
  return {
    carriersPage: (principal: CorePrincipal, params: unknown, query: unknown) => {
      const values = query && typeof query === "object" && !Array.isArray(query) ? { ...query } as Record<string, unknown> : query;
      if (values && typeof values === "object") for (const key of ["offset", "limit"]) { const data = values as Record<string, unknown>; if (typeof data[key] === "string" && /^\d+$/.test(data[key] as string)) data[key] = Number(data[key]); }
      return service.page(principal, enterprise.parse(params).enterpriseId, values);
    },
    carriersCatalog: (principal: CorePrincipal, params: unknown) => service.catalog(principal, enterprise.parse(params).enterpriseId),
    carriersGet: (principal: CorePrincipal, params: unknown) => { const value = target.parse(params); return service.get(principal, value.enterpriseId, value.id); },
    carriersOriginal: (principal: CorePrincipal, params: unknown) => { const value = MULTIMODAL_CARRIERS_HTTP.carriersOriginal.params.parse(params); return service.exchangeOriginal(principal, value.enterpriseId, value.id, value.operationId); },
    carriersSave: (principal: CorePrincipal, params: unknown, body: unknown) => service.save(principal, enterprise.parse(params).enterpriseId, body),
    carriersEnable: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = target.parse(params); return service.setActive(principal, value.enterpriseId, value.id, body, true); },
    carriersDisable: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = target.parse(params); return service.setActive(principal, value.enterpriseId, value.id, body, false); },
    carriersAdoptManual: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = target.parse(params); return service.adoptManual(principal, value.enterpriseId, value.id, body); },
    carrierMappingsSave: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = target.parse(params); return service.saveMapping(principal, value.enterpriseId, value.id, body); },
    carrierMappingsGet: (principal: CorePrincipal, params: unknown) => { const value = mapping.parse(params); return service.getMapping(principal, value.enterpriseId, value.id, value.mappingId); },
    carrierMappingsRetire: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = mapping.parse(params); return service.retireMapping(principal, value.enterpriseId, value.id, value.mappingId, body); }
  };
}
