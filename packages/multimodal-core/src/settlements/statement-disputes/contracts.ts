/** 原账单逐行认可、异议与答复的同源合同；原费用、调整、资金和账单快照仍归原财务域。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";
import { EnterpriseSchema, PlatformId } from "../../enterprise-contracts";
import { BusinessReference, ChargeAdjustmentSchema, SettlementDirection, SettlementId, StatementPaymentAmounts, StatementPaymentSummary, StatementSchema } from "../contracts";

const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const Fingerprint = z.string().regex(/^[a-f0-9]{64}$/u);
export const StatementDisputeAction = z.enum(["decide", "respond", "apply"]);
export type StatementDisputeAction = z.infer<typeof StatementDisputeAction>;
export const StatementDisputeActor = z.object({ actorId: PlatformId, method: z.enum(["client_member", "external_evidence", "member"]),
  name: z.string().trim().min(1).max(160), at: z.string().datetime(), evidence: BillingEvidence }).strict();
export const StatementLineResponse = z.object({ kind: z.enum(["uphold", "credit", "withdraw"]), actor: StatementDisputeActor,
  adjustmentIds: z.array(SettlementId).max(50) }).strict();
export const StatementDisputeLine = z.object({ chargeId: SettlementId, originalAmount: BillingMoney, currentAmount: BillingMoney,
  acceptedAmount: BillingMoney, disputedAmount: BillingMoney, evidence: BillingEvidence, decisionBy: StatementDisputeActor,
  response: StatementLineResponse.nullable(), credits: z.array(ChargeAdjustmentSchema).max(200) }).strict();
export const StatementDisputeRecord = z.object({ id: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId,
  revision: Revision, basis: StatementSchema, lines: z.array(StatementDisputeLine).min(1).max(200),
  state: z.enum(["disputed", "answered", "agreed", "applied"]), counterpartyConfirmation: StatementDisputeActor.nullable(),
  acceptedSourceFingerprint: Fingerprint.nullable(), result: z.object({ original: StatementSchema, replacement: StatementSchema.nullable(), handledBy: StatementDisputeActor }).strict().nullable(),
  lastOperationId: SettlementId, createdBy: PlatformId, updatedBy: PlatformId, createdAt: z.string().datetime(), updatedAt: z.string().datetime() }).strict();
export type StatementDisputeRecord = z.infer<typeof StatementDisputeRecord>;
export const StatementDisputeEvent = z.object({ statementId: SettlementId, revision: Revision, operationId: SettlementId,
  action: StatementDisputeAction, evidence: BillingEvidence, record: StatementDisputeRecord }).strict();
export type StatementDisputeEvent = z.infer<typeof StatementDisputeEvent>;
export const StatementDisputeReceipt = z.object({ operationId: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId,
  action: StatementDisputeAction, record: StatementDisputeRecord }).strict();
export type StatementDisputeReceipt = z.infer<typeof StatementDisputeReceipt>;
export const StoredStatementDisputeReceipt = StatementDisputeReceipt.extend({ actorId: PlatformId, audience: z.enum(["operator", "client"]),
  fingerprint: Fingerprint, enterprise: EnterpriseSchema }).strict();
export type StoredStatementDisputeReceipt = z.infer<typeof StoredStatementDisputeReceipt>;

const SourceCommand = z.object({ operationId: SettlementId, expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 2),
  expectedStatementRevision: Revision, sourceFingerprint: Fingerprint, evidence: BillingEvidence }).strict();
export const DecideStatementLines = SourceCommand.extend({
  lines: z.array(z.object({ chargeId: SettlementId, acceptedAmount: BillingMoney, evidence: BillingEvidence }).strict()).min(1).max(200),
  confirmedName: z.string().trim().min(1).max(160).optional(), confirmedAt: z.string().datetime().optional()
}).strict();
export type DecideStatementLines = z.infer<typeof DecideStatementLines>;
export const RespondStatementLines = SourceCommand.extend({ handlerName: z.string().trim().min(1).max(160),
  lines: z.array(z.object({ chargeId: SettlementId, decision: z.enum(["uphold", "credit", "withdraw"]),
    adjustmentIds: z.array(SettlementId).max(50), evidence: BillingEvidence }).strict()).min(1).max(200) }).strict();
export type RespondStatementLines = z.infer<typeof RespondStatementLines>;
export const ApplyStatementResolution = SourceCommand.extend({ confirmedName: z.string().trim().min(1).max(160),
  replacementId: SettlementId.optional() }).strict();
export type ApplyStatementResolution = z.infer<typeof ApplyStatementResolution>;
export const StatementDisputeHistoryQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20), payment: z.literal("current").optional() }).strict();

export const StatementDisputeProjection = StatementDisputeRecord.omit({ basis: true, lines: true, result: true }).extend({
  counterpartyId: SettlementId, direction: SettlementDirection, currency: z.literal("CNY"), originalRevision: Revision,
  replacementId: SettlementId.nullable(), handledBy: StatementDisputeActor.nullable(), lines: z.array(StatementDisputeLine.omit({ credits: true }).extend({
    name: z.string().nullable(), business: BusinessReference.nullable(),
    credits: z.array(z.object({ id: SettlementId, amount: BillingMoney, recordedAt: z.string().datetime() }).strict())
  }).strict()).min(1).max(200)
}).strict();
export type StatementDisputeProjection = z.infer<typeof StatementDisputeProjection>;
export const StatementDisputePublicReceipt = StatementDisputeReceipt.omit({ record: true }).extend({ record: StatementDisputeProjection }).strict();
export const StatementDisputeReceiptLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: StatementDisputePublicReceipt }).strict()
]);
const StatementPaymentBalance = StatementPaymentSummary.extend({
  lines: z.array(StatementPaymentAmounts.extend({ chargeId: SettlementId }).strict()).min(1).max(200) }).strict();
export type StatementPaymentBalance = z.infer<typeof StatementPaymentBalance>;
export const StatementVersionExportQuery = z.object({ expectedRevision: StatementSchema.shape.revision }).strict();
export const StatementVersionExport = z.object({ documentType: z.literal("企业原账单"), cutoff: z.string().datetime(),
  statement: StatementSchema, payment: StatementPaymentBalance.nullable() }).strict();
export const StatementDisputeResolutionSource = z.object({ kind: z.enum(["original", "replacement", "withdraw"]),
  statement: StatementSchema.pick({ id: true, revision: true, amount: true, ownerConfirmation: true, counterpartyConfirmation: true }) }).strict();
export type StatementDisputeResolutionSource = z.infer<typeof StatementDisputeResolutionSource>;
export const StatementDisputeView = z.object({ statement: StatementSchema.pick({ id: true, tenantId: true, enterpriseId: true,
  counterpartyId: true, direction: true, currency: true, amount: true, revision: true, state: true, lines: true, chargeSnapshots: true }),
  record: StatementDisputeProjection.nullable(), sourceFingerprint: Fingerprint, sourceUpdatedAt: z.string().datetime(),
  resolutionSource: StatementDisputeResolutionSource.nullable().optional(),
  payment: StatementPaymentBalance.nullable().optional(),
  history: z.object({ total: z.number().int().min(0), rows: z.array(z.object({ revision: Revision, operationId: SettlementId,
    action: StatementDisputeAction, evidence: BillingEvidence, record: StatementDisputeProjection }).strict()) }).strict()
}).strict();
export type StatementDisputeView = z.infer<typeof StatementDisputeView>;

export function statementDisputeProjection(record: StatementDisputeRecord): StatementDisputeProjection {
  const { basis, lines, result, ...fields } = record;
  return StatementDisputeProjection.parse({ ...fields, counterpartyId: basis.counterpartyId, direction: basis.direction,
    currency: basis.currency, originalRevision: basis.revision, replacementId: result?.replacement?.id ?? null, handledBy: result?.handledBy ?? null,
    lines: lines.map(line => { const snapshot = basis.chargeSnapshots.find(item => item.chargeId === line.chargeId);
      return { ...line, name: snapshot?.name ?? null, business: snapshot?.business ?? null,
        credits: line.credits.map(item => ({ id: item.id, amount: item.amounts.gross, recordedAt: item.createdAt })) }; }) });
}
export function statementDisputePublicReceipt(input: unknown) {
  const value = StatementDisputeReceipt.parse(input);
  return StatementDisputePublicReceipt.parse({ ...value, record: statementDisputeProjection(value.record) });
}
