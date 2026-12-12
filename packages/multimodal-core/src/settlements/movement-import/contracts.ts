/** 银行凭证导入纯合同；来源原号只用于防重，到账核实仍走原款项动作。 */
import { z } from "zod";
import { MoneyMovementFields, SettlementId } from "../contracts";
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
export const MovementImportRow = MoneyMovementFields.extend({
  sourceReference: z.string().trim().min(1).max(191),
  voucherEvidence: z.string().trim().min(1).max(1600)
}).strict();
export type MovementImportRow = z.infer<typeof MovementImportRow>;
// 保留坏行供逐行反馈，只有通过单行合同和原来源核对的数据才能保存。
export const PreviewMovementImport = z.object({ rows: z.array(z.unknown()).min(1).max(500) }).strict();
export const MovementImportCheck = z.object({ row: z.number().int().min(1),
  state: z.enum(["ready", "existing", "invalid", "conflict"]), sourceReference: z.string().nullable(),
  operationId: SettlementId.nullable(), sourceFingerprint: fingerprint.nullable(), recordId: SettlementId.nullable(),
  messages: z.array(z.string().max(300)).max(30)
}).strict();
export const MovementImportPreview = z.object({ enterpriseId: SettlementId, rows: z.array(MovementImportCheck).min(1).max(500) }).strict();
export type MovementImportPreview = z.infer<typeof MovementImportPreview>;
export const SaveImportedMovement = z.object({ operationId: SettlementId, sourceFingerprint: fingerprint, row: MovementImportRow }).strict();
