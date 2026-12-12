/** 已确认方案固定原委托版本；取消结果只回链原计划操作，受托确认、外部释放和资金仍各自办理。 */
import { z } from "zod";
import { CargoLine } from "../transport-plans/contracts";
import { TransportEvidence, TransportRevision } from "../transport-resources/contracts";

const Id = z.string().uuid(), User = z.string().min(1).max(191), Hash = z.string().regex(/^[a-f0-9]{64}$/);
export const TransportChangeCommissionSource = z.object({ id: Id, revision: TransportRevision, version: TransportRevision,
  planId: Id, segmentId: Id, state: z.enum(["draft", "pending", "accepted", "rejected", "change_requested", "cancel_pending", "cancelled"]) }).strict();
export type TransportChangeCommissionSource = z.infer<typeof TransportChangeCommissionSource>;
export const TransportChangeCommissionCancellation = z.object({ requestId: Id, requestRevision: TransportRevision, agreementHash: Hash,
  commissionId: Id, sourceRevision: TransportRevision, resultRevision: TransportRevision, operationId: Id,
  state: z.enum(["cancel_pending", "cancelled"]), appliedBy: User, appliedAt: z.string().datetime(), evidence: TransportEvidence }).strict();
export type TransportChangeCommissionCancellation = z.infer<typeof TransportChangeCommissionCancellation>;
export const TransportChangeCommissionChoice = z.object({ source: TransportChangeCommissionSource, title: z.string(),
  supplierName: z.string().nullable(), arrangement: z.enum(["self", "delegated"]), cargo: z.array(CargoLine.extend({ title: z.string() }).strict()),
  availability: z.enum(["available", "not_connected", "executed", "changed", "partial_scope", "already_requested", "not_cancellable"]),
  currentState: z.string(), reasons: z.array(TransportEvidence) }).strict();
export type TransportChangeCommissionChoice = z.infer<typeof TransportChangeCommissionChoice>;
export const ApplyTransportChangeCommissions = z.object({ operationId: Id, expectedRevision: TransportRevision, expectedOrderRevision: TransportRevision,
  expectedAgreementHash: Hash, expectedPreviewHash: Hash, evidence: TransportEvidence,
  commissions: z.array(z.object({ commissionId: Id, expectedRevision: TransportRevision, operationId: Id }).strict()).min(1).max(100) }).strict();
export type ApplyTransportChangeCommissions = z.infer<typeof ApplyTransportChangeCommissions>;
export const TransportChangeCommissionStatus = z.object({ commissionId: Id, originalOperationId: Id, originalResultRevision: TransportRevision,
  originalState: z.enum(["cancel_pending", "cancelled"]), currentRevision: TransportRevision.nullable(),
  currentState: z.enum(["cancel_pending", "cancelled", "accepted"]).nullable(), availability: z.enum(["known", "unavailable"]), note: TransportEvidence }).strict()
  .describe("已知结果携带准确当前状态和修订；待核结果两项均为空，由原服务和客户适配显式核对。");
