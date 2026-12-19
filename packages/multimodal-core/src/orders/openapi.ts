/** 只显式展开本模块嵌套的原计费／权益快照；待核金额保持null，不修改公共转换器或运行时合同。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import { BillingCalculationSchema } from "../billing/contracts";
import { billingOpenApiSchema } from "../billing/openapi";
import { BenefitPreviewSchema, BenefitReservationSchema } from "../benefits/contracts";
import { benefitsOpenApiSchema } from "../benefits/openapi";
import { DemandSchema, OrderDocumentSchema, OrderPriceSnapshot, OrderSchema, OrdersPage, QuoteSchema } from "./contracts";
import { demandAddressSnapshotsOpenApi } from "./address-openapi";
import { CustomerConditionalRelease, CustomerOrderDocument, CustomerOrderSchema, CustomerOrdersPage, CustomerQuoteSchema } from "./projections";
import { TrunkFailureRelease } from "./trunk-failure-contracts";
import { trunkFailureOpenApiSchema } from "./trunk-failure-openapi";

function requiredProperty(target: Record<string, unknown>, key: string, value: Record<string, unknown> | undefined, nullable = false) {
  if (!value) throw new Error("原计费或权益的OpenAPI映射缺失");
  (target.properties as Record<string, unknown>)[key] = nullable ? { ...value, nullable: true } : value;
  target.required = [...target.required as string[] ?? [], key];
}
function reservationSchema() {
  const result = coreOpenApiSchema(BenefitReservationSchema.omit({ snapshot: true }));
  requiredProperty(result, "snapshot", benefitsOpenApiSchema(BenefitPreviewSchema)); return result;
}
export function ordersOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === DemandSchema) {
    const result = coreOpenApiSchema(DemandSchema.omit({ addressSnapshots: true }));
    (result.properties as Record<string, unknown>).addressSnapshots = demandAddressSnapshotsOpenApi(); return result;
  }
  if (schema === OrderDocumentSchema || schema === CustomerOrderDocument) return { oneOf: (schema === OrderDocumentSchema ? OrderDocumentSchema.options : CustomerOrderDocument.options).map(option => {
    const result = coreOpenApiSchema(option.omit({ value: true }));
    requiredProperty(result, "value", ordersOpenApiSchema(option.shape.value) ?? coreOpenApiSchema(option.shape.value)); return result;
  }), discriminator: { propertyName: "kind" } };
  if (schema === OrdersPage) {
    const result = coreOpenApiSchema(OrdersPage.omit({ rows: true }));
    requiredProperty(result, "rows", { type: "array", items: ordersOpenApiSchema(OrderDocumentSchema) }); return result;
  }
  if (schema === CustomerOrdersPage) {
    const result = coreOpenApiSchema(CustomerOrdersPage.omit({ rows: true }));
    requiredProperty(result, "rows", { type: "array", items: ordersOpenApiSchema(CustomerOrderDocument) }); return result;
  }
  if (schema === CustomerQuoteSchema) {
    const result = coreOpenApiSchema(CustomerQuoteSchema.omit({ addressSnapshots: true }));
    (result.properties as Record<string, unknown>).addressSnapshots = demandAddressSnapshotsOpenApi(); return result;
  }
  if (schema === CustomerOrderSchema) {
    const result = coreOpenApiSchema(CustomerOrderSchema.omit({ acceptedQuote: true, addressSnapshots: true, conditionalRelease: true }));
    (result.properties as Record<string, unknown>).addressSnapshots = demandAddressSnapshotsOpenApi();
    (result.properties as Record<string, unknown>).conditionalRelease = trunkFailureOpenApiSchema(CustomerConditionalRelease);
    requiredProperty(result, "acceptedQuote", ordersOpenApiSchema(CustomerQuoteSchema), true); return result;
  }
  if (schema === QuoteSchema) {
    const result = coreOpenApiSchema(QuoteSchema.omit({ calculation: true, benefitReservation: true, addressSnapshots: true }));
    (result.properties as Record<string, unknown>).addressSnapshots = demandAddressSnapshotsOpenApi();
    requiredProperty(result, "calculation", billingOpenApiSchema(BillingCalculationSchema), true);
    requiredProperty(result, "benefitReservation", reservationSchema(), true); return result;
  }
  if (schema === OrderSchema) {
    const result = coreOpenApiSchema(OrderSchema.omit({ acceptedQuote: true, benefitReservation: true, addressSnapshots: true, trunkFailureRelease: true }));
    (result.properties as Record<string, unknown>).addressSnapshots = demandAddressSnapshotsOpenApi();
    (result.properties as Record<string, unknown>).trunkFailureRelease = trunkFailureOpenApiSchema(TrunkFailureRelease);
    requiredProperty(result, "acceptedQuote", ordersOpenApiSchema(QuoteSchema), true);
    requiredProperty(result, "benefitReservation", reservationSchema(), true); return result;
  }
  if (schema === OrderPriceSnapshot) {
    const result = coreOpenApiSchema(OrderPriceSnapshot.omit({ calculation: true, benefits: true }));
    requiredProperty(result, "calculation", billingOpenApiSchema(BillingCalculationSchema));
    requiredProperty(result, "benefits", reservationSchema(), true); return result;
  }
}
