/** 纯HTTP合同；人工确认只提交定位和选择，不接受tenant、owner或grant。根Guard/ALS及注册由宿主负责。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { WebhookIdSchema } from "@rental-os/core-contracts/external-webhooks";
import { Id } from "../../../enterprise-contracts";
import type { CarrierSourceNative } from "../../carrier-sources/ports";
import type { CarrierConnectionScopeServices } from "./services";
import { CarrierConnectionScopeQuery, CarrierConnectionScopeSelection, CarrierConnectionScopePreparation, CarrierConnectionScopeState,
  CarrierConnectionScopeMutation, CarrierConnectionScopeLookup, ConfirmCarrierConnectionScope, RevokeCarrierConnectionScope } from "./contracts";

const params = z.object({ connectionId: WebhookIdSchema }).strict();
const operationParams = z.object({ operationId: Id }).strict();
const path = "carrier-webhook-connections/:connectionId/read-scopes";
const base = { permission: "carrier-integrations:manage", method: "POST", params, startsNewBusiness: false } as const;
const readBody = CarrierConnectionScopeQuery.omit({ connectionId: true });
const prepareBody = CarrierConnectionScopeSelection.omit({ connectionId: true });
const confirmBody = ConfirmCarrierConnectionScope.omit({ connectionId: true });
const revokeBody = RevokeCarrierConnectionScope.omit({ connectionId: true });
export const CARRIER_CONNECTION_SCOPE_HTTP = {
  carrierConnectionScopeRead: { ...base, path: `${path}/read`, purpose: "original_receipt", body: readBody,
    response: CarrierConnectionScopeState, summary: "读取该真实连接目标版的原企业登记" },
  carrierConnectionScopePrepare: { ...base, path: `${path}/prepare`, purpose: "business", body: prepareBody,
    response: CarrierConnectionScopePreparation, summary: "核对人工选择和原SDK合同字段范围" },
  carrierConnectionScopeConfirm: { ...base, path: `${path}/confirm`, purpose: "business", startsNewBusiness: true, body: confirmBody,
    response: CarrierConnectionScopeMutation, summary: "由当前企业管理岗位人工确认原连接读取范围" },
  carrierConnectionScopeRevoke: { ...base, path: `${path}/revoke`, purpose: "original_receipt", body: revokeBody,
    response: CarrierConnectionScopeMutation, summary: "追加撤销版本并保留原批准来源" },
  carrierConnectionScopeOriginal: { permission: base.permission, method: "GET", path: "carrier-webhook-connections/read-scope-operations/:operationId",
    params: operationParams, purpose: "original_receipt", startsNewBusiness: false, response: CarrierConnectionScopeLookup,
    summary: "按原办理人和原操作号读取独立登记收据" }
} as const;

export function createCarrierConnectionScopeHttpHandlers<Native extends CarrierSourceNative>(service: CarrierConnectionScopeServices<Native>["carrierConnectionScopes"]) {
  return {
    carrierConnectionScopeRead(principal: CorePrincipal, raw: unknown, body: unknown) {
      return service.read(principal, { ...params.parse(raw), ...readBody.parse(body) });
    },
    carrierConnectionScopePrepare(principal: CorePrincipal, raw: unknown, body: unknown) {
      return service.prepare(principal, { ...params.parse(raw), ...prepareBody.parse(body) });
    },
    carrierConnectionScopeConfirm(principal: CorePrincipal, raw: unknown, body: unknown) {
      return service.confirm(principal, { ...params.parse(raw), ...confirmBody.parse(body) });
    },
    carrierConnectionScopeRevoke(principal: CorePrincipal, raw: unknown, body: unknown) {
      return service.revoke(principal, { ...params.parse(raw), ...revokeBody.parse(body) });
    },
    carrierConnectionScopeOriginal(principal: CorePrincipal, raw: unknown) { return service.original(principal, operationParams.parse(raw).operationId); }
  };
}
