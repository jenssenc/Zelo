/** 当前款项资金投影；银行账、受益分配及预收用途分别保留，不代表退款批准或原收据。 */
import { z } from "zod";
import { BillingMoney } from "../../billing/contracts";
import { MoneyMovementSchema, SettlementId } from "../contracts";

const Fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const SettlementMovementFundingParams = z.object({ enterpriseId: SettlementId, recordId: SettlementId }).strict();
export const SettlementMovementFundingSchema = z.object({
  enterpriseId: SettlementId, movementId: SettlementId, movementRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  kind: MoneyMovementSchema.shape.kind, state: MoneyMovementSchema.shape.state, currency: z.literal("CNY"),
  bankAvailableUnallocatedAmount: BillingMoney.nullable(), bankRefundableAmount: BillingMoney.nullable(), distributionHeldAmount: BillingMoney.nullable(),
  purposeHeldAmount: BillingMoney.nullable(), availableUnallocatedAmount: BillingMoney.nullable(), availableForRefund: BillingMoney.nullable(),
  bankFundingFingerprint: Fingerprint, purposeSourceFingerprint: Fingerprint.nullable(), sourceFingerprint: Fingerprint,
  bankSourceUpdatedAt: z.string().datetime().nullable(), sourceUpdatedAt: z.string().datetime().nullable()
}).strict();
export type SettlementMovementFunding = z.infer<typeof SettlementMovementFundingSchema>;
