/** 议价保存原诉求、销售答复及版本引用；不把答复当作报价发布或成交。 */
import { z } from "zod";
import { EnterpriseSchema, Id, PlatformId, Revision } from "../enterprise-contracts";

const text = z.string().trim().min(1).max(2000);
const at = z.string().datetime();
const negotiationRevision = z.number().int().min(1).max(2);
export const NegotiatedQuoteReference = z.object({ id: Id, revision: Revision, version: Revision }).strict();
export const QuotationNegotiation = z.object({
  id: Id, tenantId: PlatformId, enterpriseId: Id, inquiryId: Id, demandId: Id, shareId: Id, customerId: Id, customerUserId: PlatformId,
  quote: NegotiatedQuoteReference, revision: negotiationRevision, request: text, requestedAt: at,
  reply: z.object({ text, actorId: PlatformId, recordedAt: at, draft: NegotiatedQuoteReference.nullable() }).strict().nullable(),
}).strict();
export type QuotationNegotiation = z.infer<typeof QuotationNegotiation>;
export const RequestQuoteNegotiation = z.object({ operationId: Id, expectedQuoteRevision: Revision, request: text }).strict();
export const RecordQuoteNegotiationReply = z.object({ operationId: Id, expectedRevision: z.literal(1), reply: text,
  draft: NegotiatedQuoteReference.nullable() }).strict();
export const QuoteNegotiationQuery = z.object({ offset: z.number().int().min(0).max(1_000_000).default(0),
  limit: z.number().int().min(1).max(50).default(20) }).strict();
export type QuoteNegotiationQuery = z.infer<typeof QuoteNegotiationQuery>;

export const CustomerQuoteNegotiation = QuotationNegotiation.pick({ id: true, revision: true, request: true, requestedAt: true })
  .extend({ reply: z.object({ text, recordedAt: at, revised: NegotiatedQuoteReference.nullable() }).strict().nullable() }).strict();
export const CustomerQuoteNegotiationPage = z.object({ tenantId: PlatformId, ownerId: PlatformId, enterpriseId: Id,
  quote: NegotiatedQuoteReference, canRequest: z.boolean(), rows: z.array(CustomerQuoteNegotiation), hasMore: z.boolean() }).strict();
export const EnterpriseQuoteNegotiationPage = z.object({ tenantId: PlatformId, enterpriseId: Id,
  rows: z.array(QuotationNegotiation), hasMore: z.boolean() }).strict();
export const EnterpriseQuoteNegotiationDetail = z.object({ value: QuotationNegotiation, canReply: z.boolean(),
  latest: NegotiatedQuoteReference.nullable(), draft: NegotiatedQuoteReference.nullable() }).strict();

export const QuoteNegotiationReceipt = z.object({ domain: z.literal("quote_negotiation"), operationId: Id, tenantId: PlatformId,
  enterpriseId: Id, action: z.enum(["request", "respond"]), quoteId: Id, negotiationId: Id, revision: negotiationRevision,
  recordedAt: at }).strict();
export type QuoteNegotiationReceipt = z.infer<typeof QuoteNegotiationReceipt>;
export const QuoteNegotiationLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: QuoteNegotiationReceipt }).strict(),
  z.object({ status: z.literal("unavailable") }).strict(),
]);
export const StoredQuoteNegotiationReceipt = QuoteNegotiationReceipt.extend({ actorId: PlatformId, fingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
  enterprise: EnterpriseSchema, value: QuotationNegotiation }).strict();
export type StoredQuoteNegotiationReceipt = z.infer<typeof StoredQuoteNegotiationReceipt>;
