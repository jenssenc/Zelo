/** 最终退回准备只投影原接回的准确后继位置；保存提案、客户决定和实际签署仍走原MM09处置合同。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { CargoLine, CargoMeasurement } from "../transport-plans/contracts";
import { TransportEvidence, TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";

const title = z.string().trim().min(1).max(160), at = z.string().datetime();
export const ReverseReturnPreparationQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20) }).strict();
export const ReverseReturnWaybill = z.object({ waybillId: Id, waybillRevision: TransportRevision, number: title, arrivedAt: at,
  planId: Id, planRevision: TransportRevision, planVersion: TransportRevision, flowId: Id,
  positions: z.array(z.object({ id: Id, revision: TransportRevision, batchId: Id, lineId: Id, title, unit: CargoLine.shape.unit,
    quantity: TransportQuantity, available: TransportQuantity,
    holds: z.array(z.object({ id: Id, quantity: TransportQuantity }).strict()).max(100) }).strict()).max(100) }).strict();
export type ReverseReturnWaybill = z.infer<typeof ReverseReturnWaybill>;
export const ReverseReturnPreparation = z.object({ enterpriseId: Id, orderId: Id, orderNumber: title, pickupId: Id,
  pickupRevision: TransportRevision, incidentId: Id, incidentRevision: TransportRevision, node: TransportReference,
  receiver: z.object({ name: title, authorityEvidence: TransportEvidence }).strict(), preparedAt: at,
  rows: z.array(ReverseReturnWaybill).max(100), total: z.number().int().min(0) }).strict();
export type ReverseReturnPreparation = z.infer<typeof ReverseReturnPreparation>;

/** 企业只记录原已接受方案的实际交出；货主实收确认之前不结转保管量。 */
export const RecordReverseReturnHandover = z.object({ operationId: Id, expectedRevision: TransportRevision,
  occurredAt: at, handedOverBy: title, identityEvidence: TransportEvidence, evidence: TransportEvidence }).strict();
export type RecordReverseReturnHandover = z.infer<typeof RecordReverseReturnHandover>;
export const ReverseReturnHandover = z.object({ operationId: Id, enterpriseId: Id, userId: PlatformId,
  waybill: z.object({ id: Id, revision: TransportRevision }).strict(), recordedAt: at, actual: RecordReverseReturnHandover }).strict();
export const ConfirmReverseReturn = z.object({ operationId: Id, expectedRevision: TransportRevision,
  occurredAt: at, receivedBy: title, identityEvidence: TransportEvidence, evidence: TransportEvidence,
  lines: z.array(z.object({ positionId: Id, quantity: TransportQuantity, measurement: CargoMeasurement, evidence: TransportEvidence }).strict()).min(1).max(100) }).strict();
export type ConfirmReverseReturn = z.infer<typeof ConfirmReverseReturn>;
export const ReverseReturnConfirmation = z.object({ operationId: Id, userId: PlatformId, method: z.literal("customer_platform"),
  confirmedAt: at, actual: ConfirmReverseReturn }).strict();
/** 受托方仅得本运单已接受退回方案、逐行量和接收人，不公开整单异常、报价或客户决定原文。 */
export const ReverseReturnSendingQuery = ReverseReturnPreparationQuery;
export const ReverseReturnSending = z.object({ enterpriseId: Id, waybillId: Id, number: title, rows: z.array(z.object({ id: Id,
  revision: TransportRevision, waybillId: Id, node: TransportReference, receiver: title, authorityEvidence: TransportEvidence,
  handover: ReverseReturnHandover.optional(), lines: z.array(z.object({ positionId: Id, lineId: Id, title, unit: CargoLine.shape.unit, quantity: TransportQuantity }).strict()).min(1).max(100) }).strict()).max(100),
  total: z.number().int().min(0) }).strict();

export const ReverseReturnSendingRecord = ReverseReturnSending.shape.rows.element;
export const ReverseReturnCustomerPreparation = ReverseReturnSendingRecord.extend({ orderId: Id, waybillId: Id }).strict();
