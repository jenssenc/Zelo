/** 费用来源导入纯合同；输入不接受客户端金额，预检保留原来源和当前原费用引用。 */
import { z } from "zod";
import { BillingTotals } from "../../billing/contracts";
import { BusinessReference, ChargeSchema, FeeSourceReference, PrepareCharge, SettlementDirection, SettlementId } from "../contracts";
export const ChargeImportRow = PrepareCharge.omit({ operationId: true }).strict();
export type ChargeImportRow = z.infer<typeof ChargeImportRow>;
export const ChargePreparation = z.object({ source: FeeSourceReference, sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/), business: BusinessReference,
  direction: SettlementDirection, counterpartyId: SettlementId, chargeName: z.string(), currency: z.literal("CNY"), amounts: BillingTotals,
  existing: z.object({ id: SettlementId, revision: z.number().int().min(1), state: ChargeSchema.shape.state }).strict().nullable()
}).strict();
export const PreviewChargeImport = z.object({ rows: z.array(z.unknown()).min(1).max(500) }).strict();
export const ChargeImportPreview = z.object({ enterpriseId: SettlementId, rows: z.array(z.object({ row: z.number().int().min(1),
  state: z.enum(["ready", "existing", "invalid", "conflict"]), value: ChargePreparation.nullable(), messages: z.array(z.string().max(300)).max(30)
}).strict()).min(1).max(500) }).strict();
export type ChargeImportPreview = z.infer<typeof ChargeImportPreview>;
export const PrepareImportedCharge = PrepareCharge.extend({ sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
