/** 物流材料与正式发生事实分离；草稿固定原趟次范围，不授予发到、交接或签收权。 */
import { z } from "zod";
import { Id, PlatformId, Revision } from "../../enterprise-contracts";
import { TransportEvidence, TransportMode, TransportReference } from "../../transport-resources/contracts";
import { ExecutionOccurrence, TripSchema, WaybillCargoLine, WaybillReceiptSchema } from "../contracts";
import { ReverseExecutionReference } from "../../transport-plans/reverse-execution-contracts";
const At = z.string().datetime(), Hash = z.string().regex(/^[a-f0-9]{64}$/), expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2);
export const TransportEventKind = z.enum(["depart", "arrive"]);
export const TransportEventSource = z.object({ tenantId: PlatformId, enterpriseId: Id, selectedWaybillId: Id,
  trip: z.object({ id: Id, revision: Revision, number: z.string(), state: TripSchema.shape.state, mode: TransportMode,
    from: TransportReference, to: TransportReference }).strict(),
  affected: z.array(z.object({ id: Id, revision: Revision, number: z.string(), state: z.string(), orderId: Id, orderRevision: Revision,
    projectId: Id.nullable(), projectRevision: Revision.nullable(), transactionMode: z.enum(["SINGLE_LEAD", "MULTI_DIRECT"]),
    planId: Id, planRevision: Revision, planVersion: Revision, segmentId: Id, reverseExecution: ReverseExecutionReference.optional(),
    commission: z.object({ id: Id, revision: Revision, version: Revision }).strict().nullable(), cargo: z.array(WaybillCargoLine).min(1).max(100) }).strict()).min(1).max(500),
  effect: z.literal("whole_trip"), sourceHash: Hash }).strict();
export type TransportEventSource = z.infer<typeof TransportEventSource>;
export const TransportEventDraft = z.object({ id: Id, tenantId: PlatformId, enterpriseId: Id, revision: Revision,
  createdBy: PlatformId, updatedBy: PlatformId, createdAt: At, updatedAt: At, state: z.enum(["draft", "withdrawn", "submitted"]),
  kind: TransportEventKind, source: TransportEventSource, occurrence: ExecutionOccurrence, location: TransportReference,
  locationDescription: z.string().trim().min(1).max(500), note: TransportEvidence,
  withdrawnAt: At.nullable(), withdrawalEvidence: TransportEvidence.nullable(), verification: z.enum(["pending", "confirmed"]),
  submission: z.object({ operationId: Id, draftRevision: Revision, previewHash: Hash, evidence: TransportEvidence, submittedAt: At }).strict().nullable() }).strict();
export type TransportEventDraft = z.infer<typeof TransportEventDraft>;
export const SaveTransportEventDraft = TransportEventDraft.pick({ kind: true, occurrence: true, location: true, locationDescription: true, note: true })
  .extend({ operationId: Id, id: Id.optional(), expectedRevision: expected, waybillId: Id, expectedWaybillRevision: Revision, expectedTripRevision: Revision }).strict();
export const WithdrawTransportEventDraft = z.object({ operationId: Id, expectedRevision: Revision, evidence: TransportEvidence }).strict();
export const TransportEventDraftQuery = z.object({ state: TransportEventDraft.shape.state.optional(), waybillId: Id.optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export type TransportEventDraftQuery = z.infer<typeof TransportEventDraftQuery>;
export const TransportEventDraftPage = z.object({ rows: z.array(TransportEventDraft), total: z.number().int().min(0) }).strict();
export const TransportEventDraftReceipt = z.object({ domain: z.literal("transport_event_draft"), operationId: Id, tenantId: PlatformId, enterpriseId: Id,
  requesterUserId: PlatformId, action: z.enum(["save", "withdraw"]), records: z.tuple([z.object({ kind: z.literal("transport_event_draft"), id: Id,
    revision: Revision, state: TransportEventDraft.shape.state }).strict()]) }).strict();
export type TransportEventDraftReceipt = z.infer<typeof TransportEventDraftReceipt>;
export const TransportEventDraftReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: TransportEventDraftReceipt }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()]);
export const TransportEventSubmissionPreview = z.object({ draft: TransportEventDraft, current: TransportEventSource, previewHash: Hash }).strict();
export type TransportEventSubmissionPreview = z.infer<typeof TransportEventSubmissionPreview>;
export const SubmitTransportEventDraft = z.object({ operationId: Id, expectedRevision: Revision, previewHash: Hash, evidence: TransportEvidence }).strict();
export const TransportEventSubmissionLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: WaybillReceiptSchema }).strict(), z.object({ status: z.literal("unknown") }).strict()
]);
