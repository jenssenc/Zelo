/** 线索派发沿原触达结果/最小收据语义，主关联保持线索，受理不表示送达。 */
import { z } from "zod";
import { CrmIdSchema } from "./contract-values";
import { CrmOutreachDeliverySchema, CrmOutreachDeliveryReceiptSchema, DispatchCrmOutreachSchema } from "./outreach-delivery-contracts";

export const CrmLeadOutreachDeliverySchema = CrmOutreachDeliverySchema.omit({ customerId: true, contactId: true })
  .extend({ leadId: CrmIdSchema }).strict();
export type CrmLeadOutreachDelivery = z.infer<typeof CrmLeadOutreachDeliverySchema>;
export const DispatchCrmLeadOutreachSchema = DispatchCrmOutreachSchema.omit({ contactId: true }).strict();
export const CrmLeadOutreachDeliveryReceiptSchema = CrmOutreachDeliveryReceiptSchema.omit({ customerId: true, contactId: true })
  .extend({ leadId: CrmIdSchema }).strict();
export type CrmLeadOutreachDeliveryReceipt = z.infer<typeof CrmLeadOutreachDeliveryReceiptSchema>;
export const CrmLeadOutreachDeliveryReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmLeadOutreachDeliveryReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
