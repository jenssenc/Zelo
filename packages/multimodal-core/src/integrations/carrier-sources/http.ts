/** 中心按原operator Guard/ALS登记此只读目录；不是service身份的业务HTTP入口。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../../enterprise-contracts";
import { CarrierSourceKind, CarrierSourcePage, CarrierSourceQuery, CarrierSourceReference } from "./contracts";
import type { CarrierSourceNative } from "./ports";
import type { createCarrierSourceManagement } from "./management";
export const MULTIMODAL_CARRIER_SOURCES_HTTP = {
  carrierSourceChoices: { method: "GET", path: "enterprises/:enterpriseId/carrier-source-choices", permission: "carrier-integrations:read", purpose: "business",
    startsNewBusiness: false, params: z.object({ enterpriseId: Id }).strict(), query: CarrierSourceQuery, response: CarrierSourcePage, summary: "读取本企业原客户、合同及项目摘要" },
  carrierSourceReference: { method: "GET", path: "enterprises/:enterpriseId/carrier-source-choices/:kind/:id", permission: "carrier-integrations:read", purpose: "business",
    startsNewBusiness: false, params: z.object({ enterpriseId: Id, kind: CarrierSourceKind, id: Id }).strict(), response: CarrierSourceReference, summary: "核对当前原对象及准确修订" }
} as const;
export function createCarrierSourceHttpHandlers<Native extends CarrierSourceNative>(source: ReturnType<typeof createCarrierSourceManagement<Native>>) {
  return { carrierSourceChoices(principal: CorePrincipal, params: unknown, query: unknown) {
    const input = query && typeof query === "object" && !Array.isArray(query) ? { ...query } as Record<string, unknown> : query;
    if (input && typeof input === "object") for (const key of ["offset", "limit"]) { const values = input as Record<string, unknown>;
      if (typeof values[key] === "string" && /^\d+$/.test(values[key] as string)) values[key] = Number(values[key]); }
    return source.choices(principal, MULTIMODAL_CARRIER_SOURCES_HTTP.carrierSourceChoices.params.parse(params).enterpriseId, input);
  }, carrierSourceReference(principal: CorePrincipal, params: unknown) {
    const input = MULTIMODAL_CARRIER_SOURCES_HTTP.carrierSourceReference.params.parse(params); return source.reference(principal, input.enterpriseId, input.kind, input.id);
  } };
}
