/** 双磅对比的只读结果；净重差和途耗不认定损失、签收、文件关系或货物数量调整。 */
import { z } from "zod";
import type { FileAssetSummary } from "@rental-os/platform-contracts/files";
import type { AttachmentProof } from "../../attachments/contracts";
import { Id, PlatformId } from "../../enterprise-contracts";
import { ContractMeasurementToleranceSource } from "../../orders/measurement-tolerance-contracts";
import { CargoLine, CargoMeasurement } from "../../transport-plans/contracts";
import { TransportEvidence, TransportQuantity, TransportReference, TransportRevision } from "../../transport-resources/contracts";

const computed = z.string().regex(/^-?(0|[1-9]\d{0,30})(\.\d{1,12})?$/);
export const WeighingComparison = z.object({
  originNetKg: computed.nullable(), arrivalNetKg: computed.nullable(), netDifferenceKg: computed.nullable(),
  lossRatePermille: computed.nullable(), lossRateDisplayRounded: z.boolean(),
  assessment: z.enum(["within_contract_tolerance", "exceeds_contract_tolerance", "needs_reconciliation"]),
  tolerance: ContractMeasurementToleranceSource, reasons: z.array(z.string().min(1).max(1000)).max(20)
}).strict();
export type WeighingComparison = z.infer<typeof WeighingComparison>;

export const WeighingReceiptFileId = z.string().trim().min(1).max(191) satisfies z.ZodType<FileAssetSummary["id"]>;
export const WeighingFileProof = z.object({ fileId: WeighingReceiptFileId, fileName: z.string().min(1).max(255), mimeType: z.string().min(1),
  sizeBytes: z.number().int().positive(), version: z.string().datetime(), sha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict() satisfies z.ZodType<AttachmentProof>;
export const WeighingTicketInput = z.object({ measurement: CargoMeasurement, receiptFileId: WeighingReceiptFileId }).strict();
export type WeighingTicketInput = z.infer<typeof WeighingTicketInput>;
/** 原件摘要由同事务文件参加者取得，客户端输入不能填充或替换。 */
export const OriginWeighingTicket = WeighingTicketInput.extend({ document: WeighingFileProof }).strict();
export type OriginWeighingTicket = z.infer<typeof OriginWeighingTicket>;
export const WeighingDocumentLocator = z.object({ tenantId: PlatformId, orderId: Id, handoverId: Id, waybillId: Id, positionId: Id, lineId: Id,
  recordedEnterpriseId: Id, stage: z.enum(["origin", "arrival"]), receiptFileId: WeighingReceiptFileId.nullable() }).strict();
export type WeighingDocumentLocator = z.infer<typeof WeighingDocumentLocator>;
export const WeighingDocumentStatus = z.object({ locator: WeighingDocumentLocator, status: z.enum(["not_connected", "unavailable", "available"]),
  proof: WeighingFileProof.nullable(), evidence: TransportEvidence }).strict();
export type WeighingDocumentStatus = z.infer<typeof WeighingDocumentStatus>;
export const WeighingDisposition = z.enum(["none", "original_shortage_hold", "requires_destination_review", "not_evaluated"]);
export const HandoverWeighingComparison = z.object({ positionId: Id, lineId: Id, origin: OriginWeighingTicket,
  arrival: OriginWeighingTicket, comparison: WeighingComparison, disposition: WeighingDisposition }).strict();
export type HandoverWeighingComparison = z.infer<typeof HandoverWeighingComparison>;
export const HandoverWeighingPreview = z.object({ source: z.object({ handoverId: Id, handoverRevision: TransportRevision, orderId: Id,
  orderRevision: TransportRevision, waybillId: Id, waybillRevision: TransportRevision, from: TransportReference, to: TransportReference,
  departedAt: z.string().datetime().nullable(), arrivedAt: z.string().datetime().nullable() }).strict(),
  rows: z.array(z.object({ positionId: Id, lineId: Id, title: z.string().min(1).max(160), unit: CargoLine.shape.unit, offeredQuantity: TransportQuantity,
    origin: OriginWeighingTicket.nullable(), arrival: WeighingTicketInput.nullable(), originDocument: WeighingDocumentStatus, arrivalDocument: WeighingDocumentStatus,
    comparison: WeighingComparison.nullable(), disposition: WeighingDisposition }).strict()).min(1).max(100),
  businessEffect: z.literal("read_original_weighing_only") }).strict();
export type HandoverWeighingPreview = z.infer<typeof HandoverWeighingPreview>;
