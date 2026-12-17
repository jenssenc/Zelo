/** 发票合同区分申请、在途额度、不可变真实票据、账簿匹配与税务事实；不包含税务或支付执行器。 */
import { z } from "zod";
import { BillingDecimal, BillingEvidence, BillingMoney, BillingRounding, BillingTotals } from "../billing/contracts";
import { BusinessReference, FinancialProjectSnapshot, SignedSettlementMoney } from "../settlements/contracts";
export const InvoiceId = z.string().uuid();
const PlatformId = z.string().min(1).max(191), Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const ExpectedRevision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
const stamp = { id: InvoiceId, tenantId: PlatformId, enterpriseId: InvoiceId, revision: Revision, createdBy: PlatformId, updatedBy: PlatformId,
  createdAt: z.string().datetime(), updatedAt: z.string().datetime() };
export const InvoiceColour = z.enum(["blue", "red"]);
export const InvoicePriceBasis = z.enum(["exclusive", "inclusive"]);
export const InvoiceTax = z.object({ category: z.string().trim().min(1).max(160), treatment: z.enum(["standard", "exempt", "external_only"]),
  rate: BillingDecimal.nullable(), rounding: BillingRounding }).strict();
export const InvoiceParty = z.object({ kind: z.enum(["organization", "individual"]), legalName: z.string().trim().min(1).max(160),
  taxId: z.string().trim().min(1).max(80).nullable(), taxpayerIdentity: z.string().trim().min(1).max(160),
  addressAndPhone: z.string().trim().max(500), bankDetails: z.string().trim().max(500) }).strict();
export type InvoiceParty = z.infer<typeof InvoiceParty>;
export const InvoiceHeader = z.object({ seller: InvoiceParty, buyer: InvoiceParty, currency: z.literal("CNY"),
  invoiceType: z.enum(["digital_special", "digital_ordinary", "other_legal"]), channel: z.string().trim().min(1).max(80),
  mergeBasis: z.string().trim().min(1).max(300), agencyEvidence: BillingEvidence.nullable() }).strict();
export type InvoiceHeader = z.infer<typeof InvoiceHeader>;
export const InvoiceBasisSchema = z.object({ tenantId: PlatformId, enterpriseId: InvoiceId, chargeId: InvoiceId, chargeRevision: Revision,
  project: FinancialProjectSnapshot.nullable().optional(),
  business: BusinessReference, counterpartyId: InvoiceId, direction: z.enum(["outgoing", "incoming"]), tradeId: InvoiceId,
  header: InvoiceHeader, serviceName: z.string().trim().min(1).max(160), unit: z.string().trim().min(1).max(80), quantity: BillingDecimal,
  tax: InvoiceTax, priceBasis: InvoicePriceBasis.nullable().optional(), eligible: BillingTotals, authority: z.literal("confirmed"), sourceVersion: z.string().min(1).max(191), evidence: BillingEvidence }).strict();
export type InvoiceBasis = z.infer<typeof InvoiceBasisSchema>;
export const ConfirmInvoiceBasis = z.object({ operationId: InvoiceId, chargeId: InvoiceId, expectedChargeRevision: Revision, expectedVersion: ExpectedRevision,
  sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/), header: InvoiceHeader, serviceName: z.string().trim().min(1).max(160),
  unit: z.string().trim().min(1).max(80), quantity: BillingDecimal, tax: InvoiceTax, priceBasis: InvoicePriceBasis.optional(), eligible: BillingTotals, evidence: BillingEvidence }).strict();
export const VerifiedInvoiceBasisSchema = z.object({ ...stamp, chargeId: InvoiceId, version: Revision, replacesId: InvoiceId.nullable(),
  state: z.literal("confirmed"), sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/), basis: InvoiceBasisSchema }).strict();
export type VerifiedInvoiceBasis = z.infer<typeof VerifiedInvoiceBasisSchema>;
const InvoiceLegalIdentity = InvoiceParty.pick({ kind: true, legalName: true, taxId: true });
export const InvoiceBasisPreparationSchema = z.object({ chargeId: InvoiceId, chargeRevision: Revision, sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  latest: VerifiedInvoiceBasisSchema.nullable(), amounts: BillingTotals, seller: InvoiceLegalIdentity, buyer: InvoiceLegalIdentity,
  serviceName: z.string(), unit: z.string().nullable(), quantity: BillingDecimal.nullable(), tax: InvoiceTax.nullable(), priceBasis: InvoicePriceBasis.nullable(), sellerTaxpayerIdentity: z.string().nullable() }).strict();
export const InvoiceBasisHistorySchema = z.array(VerifiedInvoiceBasisSchema);
export const ExternalInvoiceLine = z.object({ lineId: z.string().trim().min(1).max(80), serviceName: z.string().trim().min(1).max(160),
  unit: z.string().trim().min(1).max(80), quantity: BillingDecimal, tax: InvoiceTax, amounts: BillingTotals,
  originalDocumentId: InvoiceId.nullable(), originalLineId: z.string().trim().min(1).max(80).nullable() }).strict();
export const InvoiceRawOriginal = z.object({ bookId: InvoiceId, documentId: InvoiceId, line: ExternalInvoiceLine, header: InvoiceHeader,
  registeredEnterpriseId: InvoiceId.optional() }).strict();
export const InvoiceRequestSelection = z.object({ chargeId: InvoiceId, amounts: BillingTotals, originalAllocationId: InvoiceId.nullable() }).strict();
export const InvoiceRequestLine = InvoiceRequestSelection.extend({ basis: InvoiceBasisSchema.nullable(), rawOriginal: InvoiceRawOriginal.nullable().default(null) }).strict();
const InvoiceReissueFact = z.object({ kind: z.enum(["match", "correction"]), id: InvoiceId }).strict();
export const InvoiceReissueSelection = z.object({ redBookId: InvoiceId, fact: InvoiceReissueFact }).strict();
export const InvoiceReissueReference = InvoiceReissueSelection.extend({ redDocumentId: InvoiceId,
  blueBooks: z.array(z.object({ bookId: InvoiceId, documentId: InvoiceId }).strict()).min(1).max(100) }).strict();
export type InvoiceReissueReference = z.infer<typeof InvoiceReissueReference>;
export const InvoiceReissueSource = z.object({ reference: InvoiceReissueReference,
  charges: z.array(z.object({ id: InvoiceId, name: z.string().min(1) }).strict()).min(1).max(100) }).strict();
export type InvoiceReissueSource = z.infer<typeof InvoiceReissueSource>;
export const RedConfirmation = z.object({ required: z.boolean(), state: z.enum(["not_required", "pending", "confirmed"]),
  deadline: z.string().datetime().nullable(), evidence: BillingEvidence }).strict();
export const InvoiceRequestSchema = z.object({ ...stamp, colour: InvoiceColour, purpose: z.enum(["business", "correction"]).default("business"), counterpartyId: InvoiceId, header: InvoiceHeader,
  lines: z.array(InvoiceRequestLine).min(1).max(100), amounts: BillingTotals,
  state: z.enum(["draft", "submitted", "returned", "approved", "issuing", "unknown", "completed", "failed", "withdrawn"]),
  redConfirmation: RedConfirmation.nullable(), externalOperationId: InvoiceId.nullable(), externalReference: z.string().trim().min(1).max(191).nullable(),
  resultEvidence: BillingEvidence.nullable(), documentId: InvoiceId.nullable(), evidence: BillingEvidence, reissue: InvoiceReissueReference.optional() }).strict();
export type InvoiceRequest = z.infer<typeof InvoiceRequestSchema>;
export function redInformationSettled(value: InvoiceRequest["redConfirmation"]) {
  return value !== null && value.state === (value.required ? "confirmed" : "not_required");
}
export function canRecordInvoiceRedInformation(value: Pick<InvoiceRequest, "colour" | "state" | "externalOperationId" | "redConfirmation">) {
  return value.colour === "red" && (["draft", "submitted", "approved"].includes(value.state)
    || ["issuing", "unknown"].includes(value.state) && value.externalOperationId !== null && !redInformationSettled(value.redConfirmation));
}
export const SaveInvoiceRequest = z.object({ operationId: InvoiceId, id: InvoiceId.optional(), expectedRevision: ExpectedRevision, colour: InvoiceColour,
  lines: z.array(InvoiceRequestSelection).min(1).max(100), evidence: BillingEvidence, reissue: InvoiceReissueSelection.optional() }).strict();
export const InvoiceCorrectionSelection = z.object({ chargeId: InvoiceId, documentLineId: z.string().trim().min(1).max(80), amounts: BillingTotals }).strict();
export const SaveInvoiceCorrectionRequest = z.object({ operationId: InvoiceId, id: InvoiceId.optional(), expectedRevision: ExpectedRevision, bookId: InvoiceId,
  lines: z.array(InvoiceCorrectionSelection).min(1).max(100), evidence: BillingEvidence }).strict();
export const DecideInvoiceRequest = z.object({ operationId: InvoiceId, expectedRevision: Revision,
  decision: z.enum(["submit", "return", "approve", "withdraw", "start_external", "unknown", "confirm_failed"]),
  externalReference: z.string().trim().min(1).max(191).nullable(), evidence: BillingEvidence }).strict();
export const PrepareInvoiceDecision = DecideInvoiceRequest.extend({ decision: z.enum(["submit", "withdraw"]) }).strict();
export const ReviewInvoiceDecision = DecideInvoiceRequest.extend({ decision: z.enum(["return", "approve", "start_external", "unknown", "confirm_failed"]) }).strict();
export const ConfirmRedInformation = z.object({ operationId: InvoiceId, expectedRevision: Revision, confirmation: RedConfirmation }).strict();
export const InvoiceAttachment = z.object({ attachmentId: PlatformId, fileName: z.string().trim().min(1).max(255), sha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
export const ExternalInvoiceFields = z.object({ identityNumber: z.string().trim().min(1).max(80), colour: InvoiceColour, header: InvoiceHeader,
  issuedAt: z.string().datetime(), lines: z.array(ExternalInvoiceLine).min(1).max(100), amounts: BillingTotals,
  attachments: z.array(InvoiceAttachment).min(1).max(20), evidence: BillingEvidence }).strict();
const InvoiceDocumentObject = ExternalInvoiceFields.extend({ id: InvoiceId, tenantId: PlatformId, identityKey: z.string().regex(/^[0-9a-f]{64}$/),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/), registeredBy: PlatformId, registeredAt: z.string().datetime(), registeredEnterpriseId: InvoiceId.optional(), channelResult: z.literal("external_manual") }).strict();
export type InvoiceDocument = z.infer<typeof InvoiceDocumentObject>;
// 同一票面会嵌在账簿、历史和原收据；命名类型避免公共收据声明无限展开，运行时仍为原严格对象。
export const InvoiceDocumentSchema: z.ZodType<InvoiceDocument> = InvoiceDocumentObject;
export const InvoiceBookSchema = z.object({ ...stamp, documentId: InvoiceId, direction: z.enum(["outgoing", "incoming"]), counterpartyId: InvoiceId,
  originalDocument: InvoiceDocumentSchema.nullable().optional(),
  requestId: InvoiceId.nullable(), affectedChargeIds: z.array(InvoiceId).min(1).max(100), state: z.enum(["quarantined", "matched", "corrected", "voided"]),
  activeMatchId: InvoiceId.nullable(), activeTranscriptionId: InvoiceId.nullable().default(null), differences: z.array(z.string()).max(200), attachments: z.array(InvoiceAttachment).max(20).default([]), evidence: BillingEvidence }).strict();
export type InvoiceBook = z.infer<typeof InvoiceBookSchema>;
export const RegisterExternalInvoice = ExternalInvoiceFields.extend({ operationId: InvoiceId, direction: z.enum(["outgoing", "incoming"]),
  counterpartyId: InvoiceId, requestId: InvoiceId.nullable(), affectedChargeIds: z.array(InvoiceId).min(1).max(100) }).strict();
export const InvoiceObservationSchema = z.object({ ...stamp, documentId: InvoiceId, originalFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  bookId: InvoiceId.nullable().default(null),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/), observationKey: z.string().regex(/^[0-9a-f]{64}$/), registration: RegisterExternalInvoice.omit({ operationId: true }),
  counterpartyId: InvoiceId, state: z.enum(["pending", "resolved"]), resolution: z.object({ bookId: InvoiceId, bookRevision: Revision,
    externalReference: z.string().trim().min(1).max(191), evidence: BillingEvidence, resolvedAt: z.string().datetime(), resolvedBy: PlatformId,
    transcriptionId: InvoiceId.nullable().default(null) }).strict().nullable() }).strict();
export type InvoiceObservation = z.infer<typeof InvoiceObservationSchema>;
export const ResolveInvoiceObservation = z.object({ operationId: InvoiceId, expectedRevision: Revision, bookId: InvoiceId, expectedBookRevision: Revision,
  externalReference: z.string().trim().min(1).max(191), evidence: BillingEvidence }).strict();
export const InvoiceTranscriptionSchema = z.object({ ...stamp, bookId: InvoiceId, documentId: InvoiceId, observationId: InvoiceId,
  version: Revision, previousId: InvoiceId.nullable(), previousFingerprint: z.string().regex(/^[0-9a-f]{64}$/), document: InvoiceDocumentSchema,
  externalReference: z.string().trim().min(1).max(191), evidence: BillingEvidence }).strict();
export type InvoiceTranscription = z.infer<typeof InvoiceTranscriptionSchema>;
export const InvoiceAllocationFields = z.object({ documentLineId: z.string().trim().min(1).max(80), chargeId: InvoiceId, amounts: BillingTotals,
  originalAllocationId: InvoiceId.nullable() }).strict();
export const InvoiceAllocationSchema = InvoiceAllocationFields.extend({ id: InvoiceId, tenantId: PlatformId, enterpriseId: InvoiceId,
  documentId: InvoiceId, bookId: InvoiceId, matchId: InvoiceId, colour: InvoiceColour, basis: InvoiceBasisSchema }).strict();
export type InvoiceAllocation = z.infer<typeof InvoiceAllocationSchema>;
export const InvoiceMatchSchema = z.object({ ...stamp, bookId: InvoiceId, documentId: InvoiceId, replacesMatchId: InvoiceId.nullable(),
  allocations: z.array(InvoiceAllocationSchema).min(1).max(200), evidence: BillingEvidence }).strict();
export type InvoiceMatch = z.infer<typeof InvoiceMatchSchema>;
export const MatchInvoice = z.object({ operationId: InvoiceId, expectedRevision: Revision, lines: z.array(InvoiceAllocationFields).min(1).max(200),
  discrepancyEvidence: BillingEvidence.nullable().default(null), evidence: BillingEvidence }).strict();
const CorrectedInvoiceSelection = InvoiceAllocationFields.omit({ originalAllocationId: true });
export const MatchCorrectedInvoice = z.object({ operationId: InvoiceId, expectedRevision: Revision,
  lines: z.array(CorrectedInvoiceSelection).min(1).max(200),
  reds: z.array(z.object({ bookId: InvoiceId, expectedRevision: Revision, lines: z.array(CorrectedInvoiceSelection).min(1).max(200) }).strict()).min(1).max(100),
  discrepancyEvidence: BillingEvidence.nullable().optional(), evidence: BillingEvidence }).strict();
export const InvoiceCorrectionSchema = z.object({ ...stamp, blueBookId: InvoiceId, redBookId: InvoiceId, blueDocumentId: InvoiceId, redDocumentId: InvoiceId,
  lines: z.array(z.object({ originalLineId: z.string().min(1).max(80), amounts: BillingTotals }).strict()).min(1).max(100), evidence: BillingEvidence }).strict();
export type InvoiceCorrection = z.infer<typeof InvoiceCorrectionSchema>;
export const ResolveInvoiceCorrection = z.object({ operationId: InvoiceId, expectedRevision: Revision, redBookId: InvoiceId, expectedRedRevision: Revision,
  discrepancyEvidence: BillingEvidence.nullable().optional(), evidence: BillingEvidence }).strict();
export const InvoiceEventKind = z.enum(["verification", "delivery", "download", "accounting", "tax_use", "deduction", "declaration", "legal_void"]);
export const InvoiceEventSchema = z.object({ ...stamp, bookId: InvoiceId, documentId: InvoiceId, kind: InvoiceEventKind,
  outcome: z.enum(["confirmed", "failed", "unknown"]), externalReference: z.string().trim().min(1).max(191), occurredAt: z.string().datetime(), evidence: BillingEvidence,
  resolvesEventId: InvoiceId.optional() }).strict();
export type InvoiceEvent = z.infer<typeof InvoiceEventSchema>;
export const RecordInvoiceEvent = z.object({ operationId: InvoiceId, expectedRevision: Revision, kind: InvoiceEventKind,
  outcome: z.enum(["confirmed", "failed", "unknown"]), externalReference: z.string().trim().min(1).max(191), occurredAt: z.string().datetime(), evidence: BillingEvidence,
  resolvesEventId: InvoiceId.optional() }).strict();
export function unresolvedInvoiceEvents({ book, events }: { book: InvoiceBook; events: readonly InvoiceEvent[] }) {
  const sources = new Map<string, number>(), resolved = new Set<string>();
  const key = (event: InvoiceEvent) => JSON.stringify([event.kind, event.externalReference]);
  for (const event of events) {
    const source = key(event); sources.set(source, (sources.get(source) ?? 0) + 1);
    if (event.resolvesEventId) resolved.add(event.resolvesEventId);
  }
  return events.filter(event => event.outcome === "unknown" && event.kind !== "download" && !event.resolvesEventId && !resolved.has(event.id)
    && event.tenantId === book.tenantId && event.enterpriseId === book.enterpriseId && event.bookId === book.id && event.documentId === book.documentId
    && sources.get(key(event)) === 1);
}
export const InvoiceSignedAmounts = z.object({ net: SignedSettlementMoney, tax: SignedSettlementMoney, gross: SignedSettlementMoney }).strict();
export const InvoiceQuotaSchema = z.object({ chargeId: InvoiceId, eligible: BillingTotals, blue: BillingTotals, red: BillingTotals,
  reserved: BillingTotals, available: InvoiceSignedAmounts, frozen: z.boolean(), reasons: z.array(z.string()) }).strict();
export const RedInvoiceQuotaSchema = z.object({ allocationId: InvoiceId, original: BillingTotals, red: BillingTotals, reserved: BillingTotals, available: InvoiceSignedAmounts }).strict();
export const InvoiceQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20),
  counterpartyId: InvoiceId.optional(), chargeId: InvoiceId.optional(), direction: z.enum(["outgoing", "incoming"]).optional(), search: z.string().trim().max(160).optional() }).strict();
export type InvoiceQuery = z.infer<typeof InvoiceQuery>;
export const InvoiceBookQuery = InvoiceQuery.extend({ requestId: InvoiceId.optional(), chargeTrace: z.literal("current").optional() }).strict();
export type InvoiceBookQuery = z.infer<typeof InvoiceBookQuery>;
export const InvoiceRequestPage = z.object({ rows: z.array(InvoiceRequestSchema), total: z.number().int().min(0) }).strict();
export const InvoiceRequestExportSchema = z.object({ title: z.literal("开票申请资料"), fileName: z.string(), mediaType: z.literal("application/json"), content: z.string(),
  externalOperationId: InvoiceId.nullable(), usage: z.object({ kind: z.enum(["issue_preparation", "original_review"]),
    requestRevision: InvoiceRequestSchema.shape.revision, exportedAt: z.string().datetime() }).strict().optional() }).strict();
export const InvoiceBookChargeTrace = z.object({ bookId: InvoiceId, documentId: InvoiceId,
  document: ExternalInvoiceFields.pick({ identityNumber: true, issuedAt: true, colour: true }).nullable(),
  matching: z.object({ id: InvoiceId, amounts: BillingTotals }).strict().nullable(), legallyVoided: z.boolean() }).strict();
export type InvoiceBookChargeTrace = z.infer<typeof InvoiceBookChargeTrace>;
export const InvoiceBookPage = z.object({ rows: z.array(InvoiceBookSchema), total: z.number().int().min(0),
  chargeTrace: z.object({ chargeId: InvoiceId, rows: z.array(InvoiceBookChargeTrace).max(100) }).strict().optional() }).strict();
export const InvoiceObservationPage = z.object({ rows: z.array(InvoiceObservationSchema), total: z.number().int().min(0) }).strict();
export const InvoiceDetailSchema = z.object({ book: InvoiceBookSchema, document: InvoiceDocumentSchema, matches: z.array(InvoiceMatchSchema), events: z.array(InvoiceEventSchema),
  corrections: z.array(InvoiceCorrectionSchema), observations: z.array(InvoiceObservationSchema), transcriptions: z.array(InvoiceTranscriptionSchema).default([]),
  originalDocument: InvoiceDocumentSchema.optional(), reissue: InvoiceReissueSource.optional(), legallyVoided: z.boolean(),
  automaticVerification: z.literal("not_connected"), automaticIssuing: z.literal("not_connected") }).strict();
export const InvoiceResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("basis"), value: VerifiedInvoiceBasisSchema }).strict(),
  z.object({ kind: z.literal("request"), value: InvoiceRequestSchema }).strict(),
  z.object({ kind: z.literal("book"), value: InvoiceBookSchema, document: InvoiceDocumentSchema, match: InvoiceMatchSchema.nullable(),
    relatedMatches: z.array(z.object({ book: InvoiceBookSchema, match: InvoiceMatchSchema }).strict()).max(100).optional() }).strict(),
  z.object({ kind: z.literal("event"), value: InvoiceEventSchema, book: InvoiceBookSchema }).strict(),
  z.object({ kind: z.literal("correction"), value: InvoiceCorrectionSchema, blue: InvoiceBookSchema, red: InvoiceBookSchema }).strict(),
  z.object({ kind: z.literal("observation"), value: InvoiceObservationSchema }).strict()
]);
export type InvoiceResult = z.infer<typeof InvoiceResultSchema>;
export const INVOICE_PERMISSIONS = ["invoices:read", "invoices:prepare", "invoices:review", "invoices:register", "invoices:match", "invoices:tax-facts", "invoices:self"] as const;
export type InvoicePermission = typeof INVOICE_PERMISSIONS[number];
