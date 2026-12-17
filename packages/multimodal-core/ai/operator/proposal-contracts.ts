/** 原C05预览/人工决定的有界客户端合同；批准与原业务收据分别表示。 */
import { z } from "zod";
import { Hash, Key, Revision, TaskQuery } from "./contracts";
export const OperatorProposalReference = TaskQuery.extend({ proposalId: Key.max(36), proposalRevision: Revision }).strict();
export type OperatorProposalReference = z.infer<typeof OperatorProposalReference>;
export const OperatorProposalDecision = OperatorProposalReference.extend({ reviewedPayloadHash: Hash, reviewedSourceHash: Hash,
  decision: z.enum(["approved", "rejected"]) }).strict();
export type OperatorProposalDecision = z.infer<typeof OperatorProposalDecision>;
export const OperatorProposalCard = z.object({ title: z.string().min(1).max(160), evidence: z.string().min(1).max(6000),
  changes: z.array(z.object({ label: z.string().min(1).max(160), before: z.string().max(12000), after: z.string().max(12000) }).strict()).min(1).max(80),
  meaning: z.string().min(1).max(1000) }).strict();
export type OperatorProposalCard = z.infer<typeof OperatorProposalCard>;
export const OperatorBusinessReceipt = z.object({ operationId: z.string().uuid(), status: z.enum(["recorded", "unknown"]),
  receiptReference: Key.nullable(), state: z.string().min(1).max(160).nullable() }).strict().refine(value => value.status === "recorded"
  ? value.receiptReference === `multimodal:operation:${value.operationId}` && value.state !== null
  : value.receiptReference === null && value.state === null, "原业务收据与操作号不符");
export type OperatorBusinessReceipt = z.infer<typeof OperatorBusinessReceipt>;
export const OperatorProposalReview = OperatorProposalReference.extend({ payloadHash: Hash, reviewHash: Hash, toolCode: Key,
  operationId: z.string().uuid(), status: z.enum(["pending_confirmation", "confirmed", "superseded", "cancelled", "expired"]),
  expiresAt: z.string().datetime({ offset: true }), observedAt: z.string().datetime({ offset: true }), canDecide: z.boolean(),
  card: OperatorProposalCard, businessExecution: z.literal(false) }).strict();
export type OperatorProposalReview = z.infer<typeof OperatorProposalReview>;
export const OperatorDecisionReceipt = OperatorProposalReference.extend({ status: z.enum(["recorded", "unknown"]),
  approvalId: Key.nullable(), decision: z.enum(["approved", "rejected"]).nullable(), payloadHash: Hash,
  business: OperatorBusinessReceipt, businessExecution: z.literal(false) }).strict().refine(value => value.status === "recorded"
  ? value.approvalId !== null && value.decision !== null : value.approvalId === null && value.decision === null, "原批准状态不符");
export type OperatorDecisionReceipt = z.infer<typeof OperatorDecisionReceipt>;
export const OperatorProposalPage = z.object({ state: z.enum(["available", "not_connected"]),
  rows: z.array(OperatorProposalReference).max(20) }).strict().refine(value => value.state === "available" || value.rows.length === 0);
