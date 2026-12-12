/** 当前额度读取投影；原价税余额与争议后的含税上限并列，缺来源不表示零争议，不改变历史票据合同。 */
import { z } from "zod";
import { BillingMoney } from "../billing/contracts";
import { SignedSettlementMoney } from "../settlements/contracts";
import { InvoiceId, InvoiceQuotaSchema } from "./contracts";

export const InvoiceDisputeQuotaSchema = z.object({ chargeId: InvoiceId, disputedGross: BillingMoney, uncontestedGross: BillingMoney,
  eligibleGross: BillingMoney, maximumInvoiceGross: BillingMoney, availableGross: SignedSettlementMoney,
  resolutionPending: z.boolean(), sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/u) }).strict();
export const InvoiceQuotaReadSchema = InvoiceQuotaSchema.extend({ dispute: InvoiceDisputeQuotaSchema.nullable() }).strict();
export type InvoiceQuotaRead = z.infer<typeof InvoiceQuotaReadSchema>;
