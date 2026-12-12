/** operator HTTP定义交中心原Guard/ALS/OpenAPI注册；公开回调独立消费callbacks，不能当operator免鉴权入口。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, DecideMerchantBinding, MerchantBindingDetail, MerchantBindingPage, OriginalPaymentSummary, PaymentIntegrationCatalog,
  PaymentIntegrationQuery, PaymentIntegrationReceipt, RequestPaymentRecovery, SaveMerchantBinding } from "./contracts";
import type { MultimodalPaymentIntegrationService } from "./service";
const enterprise = z.object({ enterpriseId: Id }).strict(), target = enterprise.extend({ id: Id }).strict(), item = target.extend({ itemId: Id }).strict();
const common = { purpose: "business", startsNewBusiness: false } as const;
const read = { ...common, method: "GET", permission: "payment-integrations:read" } as const;
const write = { ...common, method: "POST", permission: "payment-integrations:manage", response: PaymentIntegrationReceipt } as const;
export const MULTIMODAL_PAYMENT_INTEGRATIONS_HTTP = {
  paymentMerchantBindings: { ...read, path: "enterprises/:enterpriseId/payment-merchants", params: enterprise, query: PaymentIntegrationQuery, response: MerchantBindingPage, summary: "查询企业商户绑定" },
  paymentMerchantCatalog: { ...read, permission: "payment-integrations:manage", path: "enterprises/:enterpriseId/payment-merchant-catalog", params: enterprise, response: PaymentIntegrationCatalog, summary: "读取原配置公开版本和本企业已核账户" },
  paymentMerchantBinding: { ...read, path: "enterprises/:enterpriseId/payment-merchants/:id", params: target, response: MerchantBindingDetail, summary: "读取企业商户及实际派发就绪" },
  savePaymentMerchantBinding: { ...write, path: "enterprises/:enterpriseId/payment-merchants", params: enterprise, body: SaveMerchantBinding, summary: "保存商户绑定草稿" },
  activatePaymentMerchantBinding: { ...write, permission: "payment-integrations:verify", path: "enterprises/:enterpriseId/payment-merchants/:id/activate", params: target, body: DecideMerchantBinding, summary: "按原签约与配置核验启用商户" },
  disablePaymentMerchantBinding: { ...write, permission: "payment-integrations:verify", path: "enterprises/:enterpriseId/payment-merchants/:id/disable", params: target, body: DecideMerchantBinding, summary: "停用企业新增收款并保留原号" },
  paymentMerchantOriginal: { ...read, purpose: "original_receipt", path: "enterprises/:enterpriseId/payment-merchants/:id/items/:itemId", params: item, response: OriginalPaymentSummary, summary: "按当前范围读取原商户子单" },
  recoverPaymentMerchantOriginal: { ...write, permission: "payment-integrations:recover", path: "enterprises/:enterpriseId/payment-merchants/:id/recover", params: target, body: RequestPaymentRecovery, summary: "交原作业查询原号，不重新创建收款" }
} as const;
export function createPaymentIntegrationHttpHandlers<Native>(service: MultimodalPaymentIntegrationService<Native>) {
  return {
    paymentMerchantBindings: (principal: CorePrincipal, params: unknown, query: unknown) => {
      const values = query && typeof query === "object" && !Array.isArray(query) ? { ...query } as Record<string, unknown> : query;
      if (values && typeof values === "object") for (const key of ["offset", "limit"]) { const data = values as Record<string, unknown>; if (typeof data[key] === "string" && /^\d+$/.test(data[key] as string)) data[key] = Number(data[key]); }
      return service.page(principal, enterprise.parse(params).enterpriseId, values);
    },
    paymentMerchantCatalog: (principal: CorePrincipal, params: unknown) => service.catalog(principal, enterprise.parse(params).enterpriseId),
    paymentMerchantBinding: (principal: CorePrincipal, params: unknown) => { const value = target.parse(params); return service.get(principal, value.enterpriseId, value.id); },
    savePaymentMerchantBinding: (principal: CorePrincipal, params: unknown, body: unknown) => service.save(principal, enterprise.parse(params).enterpriseId, body),
    activatePaymentMerchantBinding: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = target.parse(params); return service.decide(principal, value.enterpriseId, value.id, body, true); },
    disablePaymentMerchantBinding: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = target.parse(params); return service.decide(principal, value.enterpriseId, value.id, body, false); },
    paymentMerchantOriginal: (principal: CorePrincipal, params: unknown) => { const value = item.parse(params); return service.originalPayment(principal, value.enterpriseId, value.id, value.itemId); },
    recoverPaymentMerchantOriginal: (principal: CorePrincipal, params: unknown, body: unknown) => { const value = target.parse(params); return service.recover(principal, value.enterpriseId, value.id, body); }
  };
}
/** 由宿主固定注册、保存rawBody并使用公共限流；配置notifyUrl必须精确指向相应Core端点。 */
export const MULTIMODAL_PAYMENT_CALLBACKS = [
  { provider: "alipay", method: "POST", path: "integrations/payments/callbacks/alipay", contentType: "application/x-www-form-urlencoded", rawBody: true },
  { provider: "wechat_pay", method: "POST", path: "integrations/payments/callbacks/wechat-pay", contentType: "application/json", rawBody: true }
] as const;
