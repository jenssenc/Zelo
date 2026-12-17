/** 路由声明及参数核对独立于Nest、数据库和写服务。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../../enterprise-contracts";
import { ContainerReceiptSchema } from "../containers/contracts";
import { AuthorizeDeliveredUnpacking, DeliveredUnpackingList, DeliveredUnpackingPreparation, DeliveredUnpackingReceipt, DeliveredUnpackingReceiptLookup,
  PerformDeliveredUnpacking, RevokeDeliveredUnpacking } from "./contracts";
import type { DeliveredUnpackingPort } from "./services";

const delivery = z.object({ deliveryId: Id }).strict(), target = delivery.extend({ id: Id }).strict();
const enterpriseDelivery = delivery.extend({ enterpriseId: Id }).strict(), enterpriseTarget = z.object({ enterpriseId: Id, id: Id }).strict();
const operation = z.object({ operationId: Id }).strict();
const read = { method: "GET", purpose: "business", startsNewBusiness: false } as const;
const write = { ...read, method: "POST" } as const;
const customer = { audience: "client", permission: "orders:self" } as const;
const operator = { audience: "operator", permission: "handovers:read" } as const;
const base = "my/transport/deliveries/:deliveryId/unpacking";
export const DELIVERED_UNPACKING_HTTP = {
  deliveredUnpackingPreparation: { ...read, ...customer, path: base, params: delivery, response: DeliveredUnpackingPreparation, summary: "读取本人原封箱的开箱授权" },
  deliveredUnpackingAuthorize: { ...write, ...customer, path: `${base}/authorize`, params: delivery,
    body: AuthorizeDeliveredUnpacking, response: DeliveredUnpackingReceipt, summary: "本人另行授权原整箱开箱" },
  deliveredUnpackingRevoke: { ...write, ...customer, path: `${base}/:id/revoke`, params: target,
    body: RevokeDeliveredUnpacking, response: DeliveredUnpackingReceipt, summary: "撤回未办理的原开箱授权" },
  deliveredUnpackingReceipt: { ...read, ...customer, path: "my/transport/delivered-unpacking/operations/:operationId",
    purpose: "original_receipt", params: operation, response: DeliveredUnpackingReceiptLookup, summary: "只读本人原操作收据" },
  deliveredUnpackingOperator: { ...read, ...operator, path: "enterprises/:enterpriseId/deliveries/:deliveryId/unpacking", params: enterpriseDelivery,
    response: DeliveredUnpackingList, summary: "查本企业被授权的原开箱作业" },
  deliveredUnpackingRecord: { ...write, ...operator, permission: "handovers:manage", path: "enterprises/:enterpriseId/delivered-unpacking/:id/record", params: enterpriseTarget,
    body: PerformDeliveredUnpacking, response: ContainerReceiptSchema, summary: "按原授权登记整箱实际开箱" },
} as const;
export function createDeliveredUnpackingHandlers(service: DeliveredUnpackingPort) {
  return {
    preparation(who: CorePrincipal, params: unknown) { return service.preparation(who, delivery.parse(params).deliveryId); },
    authorize(who: CorePrincipal, params: unknown, body: unknown) {
      return service.authorize(who, delivery.parse(params).deliveryId, AuthorizeDeliveredUnpacking.parse(body));
    },
    revoke(who: CorePrincipal, params: unknown, body: unknown) {
      const scope = target.parse(params); return service.revoke(who, scope.deliveryId, scope.id, RevokeDeliveredUnpacking.parse(body));
    },
    receipt(who: CorePrincipal, params: unknown) { return service.receipt(who, operation.parse(params).operationId); },
    operator(who: CorePrincipal, params: unknown) {
      const scope = enterpriseDelivery.parse(params); return service.operatorList(who, scope.enterpriseId, scope.deliveryId);
    },
    record(who: CorePrincipal, params: unknown, body: unknown) {
      const scope = enterpriseTarget.parse(params); return service.unpack(who, scope.enterpriseId, scope.id, PerformDeliveredUnpacking.parse(body));
    },
  };
}
