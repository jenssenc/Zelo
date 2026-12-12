/** 付款动作显式参与原Core新业务准入；实际金额、当前主体和占额仍由财务原服务校验。 */
import { PAYMENT_ORDER_HTTP } from "./settlements/payment-orders/http";
type PaymentHttp = { [K in keyof typeof PAYMENT_ORDER_HTTP]: typeof PAYMENT_ORDER_HTTP[K] & { readonly startsNewBusiness: boolean } };
export const MULTIMODAL_PAYMENT_HTTP: PaymentHttp = {
  settlementPaymentOrders: { ...PAYMENT_ORDER_HTTP.settlementPaymentOrders, startsNewBusiness: false },
  settlementPaymentOrder: { ...PAYMENT_ORDER_HTTP.settlementPaymentOrder, startsNewBusiness: false },
  prepareSettlementPaymentOrder: { ...PAYMENT_ORDER_HTTP.prepareSettlementPaymentOrder, startsNewBusiness: true },
  confirmSettlementPaymentOrder: { ...PAYMENT_ORDER_HTTP.confirmSettlementPaymentOrder, startsNewBusiness: true },
  decideSettlementPaymentOrder: { ...PAYMENT_ORDER_HTTP.decideSettlementPaymentOrder, startsNewBusiness: false },
  observeSettlementPaymentOrder: { ...PAYMENT_ORDER_HTTP.observeSettlementPaymentOrder, startsNewBusiness: false },
  linkSettlementPaymentReceipt: { ...PAYMENT_ORDER_HTTP.linkSettlementPaymentReceipt, startsNewBusiness: false },
  settlementSellerPaymentItems: { ...PAYMENT_ORDER_HTTP.settlementSellerPaymentItems, startsNewBusiness: false },
  settlementSellerPaymentItem: { ...PAYMENT_ORDER_HTTP.settlementSellerPaymentItem, startsNewBusiness: false },
  linkSettlementSellerPaymentReceipt: { ...PAYMENT_ORDER_HTTP.linkSettlementSellerPaymentReceipt, startsNewBusiness: false },
  recordSettlementManualPaymentOutcome: { ...PAYMENT_ORDER_HTTP.recordSettlementManualPaymentOutcome, startsNewBusiness: false },
  settlementPaymentAllocations: { ...PAYMENT_ORDER_HTTP.settlementPaymentAllocations, startsNewBusiness: false },
  settlementPaymentAllocation: { ...PAYMENT_ORDER_HTTP.settlementPaymentAllocation, startsNewBusiness: false },
  prepareSettlementPaymentAllocation: { ...PAYMENT_ORDER_HTTP.prepareSettlementPaymentAllocation, startsNewBusiness: true },
  decideSettlementPaymentAllocation: { ...PAYMENT_ORDER_HTTP.decideSettlementPaymentAllocation, startsNewBusiness: false },
  prepareSettlementAllocationReversal: { ...PAYMENT_ORDER_HTTP.prepareSettlementAllocationReversal, startsNewBusiness: true },
  settlementAllocationReversal: { ...PAYMENT_ORDER_HTTP.settlementAllocationReversal, startsNewBusiness: false },
  decideSettlementAllocationReversal: { ...PAYMENT_ORDER_HTTP.decideSettlementAllocationReversal, startsNewBusiness: false }
};
