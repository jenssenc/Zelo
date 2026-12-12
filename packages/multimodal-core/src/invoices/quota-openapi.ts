/** 仅投影本域当前额度响应的ASCII指纹；运行时原schema及其他未知约束仍完整保留。 */
import { z } from "zod";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { CustomerInvoiceOptionsSchema } from "./customer-contracts";
import { InvoiceDisputeQuotaSchema, InvoiceQuotaReadSchema } from "./quota-read-contracts";

export function invoiceQuotaOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema !== InvoiceQuotaReadSchema && schema !== CustomerInvoiceOptionsSchema) return undefined;
  const dispute = InvoiceDisputeQuotaSchema.extend({ sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/) });
  const quota = InvoiceQuotaReadSchema.extend({ dispute: dispute.nullable() });
  return coreOpenApiSchema(schema === InvoiceQuotaReadSchema ? quota : CustomerInvoiceOptionsSchema.extend({
    charges: new z.ZodArray({ ...CustomerInvoiceOptionsSchema.shape.charges._def,
      type: CustomerInvoiceOptionsSchema.shape.charges.element.extend({ quota }) })
  }));
}
