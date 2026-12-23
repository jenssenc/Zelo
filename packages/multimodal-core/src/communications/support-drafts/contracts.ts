/** 未发送答复是原客服对象的编辑材料；草稿收据仍由唯一 communications_result 保存，发送沿原 SupportAction。 */
import { z } from "zod";
import { BillingEvidence } from "../../billing/contracts";
import { CommunicationReceipt, SupportAction, SupportCase } from "../contracts";
import { NotificationSource } from "../publishing/contracts";
const id = z.string().uuid(), key = z.string().min(1).max(191), hash = z.string().regex(/^[0-9a-f]{64}$/);
const revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 2);
const expected = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 3);
const timestamp = z.string().datetime();
export const SupportReplyContent = SupportAction.pick({ text: true, evidence: true, visibility: true, attachments: true });
export type SupportReplyContent = z.infer<typeof SupportReplyContent>;
/** 财务助手和原客服草稿端口共用的输入与回执。普通 Core 可独立编译。 */
export const FinanceSupportReplyInput = z.object({
  category: z.literal("support_reply"), operationId: id, enterpriseId: id.nullable(),
  source: NotificationSource.extend({ kind: z.literal("support") }),
  text: z.string().trim().min(1).max(2000), evidence: BillingEvidence, visibility: z.enum(["shared", "internal"])
}).strict();
export const FinanceDraftReference = z.object({
  operationId: id, recordId: id, revision: z.number().int().min(1), state: z.literal("draft"),
  sourceVersion: z.string().min(1), receiptReference: z.string().min(1).max(191)
}).strict();
export const SupportReplySource = SupportCase.pick({ id: true, revision: true, enterpriseId: true, requesterUserId: true,
  requesterAudience: true, customerId: true, source: true });
export type SupportReplySource = z.infer<typeof SupportReplySource>;
export const SupportReplyDraft = z.object({ id, tenantId: key, enterpriseId: id.nullable(), caseId: id, revision,
  state: z.enum(["draft", "sent"]), source: SupportReplySource, sourceVersion: hash, content: SupportReplyContent, contentHash: hash,
  revisionReason: z.string().trim().min(1).max(1000).nullable(), createdAt: timestamp, createdBy: key, updatedAt: timestamp, updatedBy: key,
  sent: z.object({ operationId: id, entryId: id, caseRevision: revision, actorId: key, recordedAt: timestamp }).strict().nullable() }).strict();
export type SupportReplyDraft = z.infer<typeof SupportReplyDraft>;
export const SaveSupportReplyDraft = SupportReplyContent.extend({ operationId: id, draftId: id.optional(), expectedRevision: expected,
  caseId: id, caseRevision: revision, enterpriseId: id.nullable(), revisionReason: z.string().trim().min(1).max(1000).nullable().default(null) }).strict();
export type SaveSupportReplyDraft = z.infer<typeof SaveSupportReplyDraft>;
export const SendSupportReplyDraft = z.object({ operationId: id, draftId: id, expectedRevision: revision, sourceVersion: hash, contentHash: hash }).strict();
export type SendSupportReplyDraft = z.infer<typeof SendSupportReplyDraft>;
export const SupportReplyDraftQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20), state: SupportReplyDraft.shape.state.optional() }).strict();
export type SupportReplyDraftQuery = z.infer<typeof SupportReplyDraftQuery>;
export const SupportReplyDraftContext = z.object({ value: SupportCase, canEdit: z.boolean(),
  sendStatus: z.enum(["available", "not_connected"]), attachmentsStatus: z.enum(["available", "not_connected"]) }).strict();
export type SupportReplyDraftContext = z.infer<typeof SupportReplyDraftContext>;
export const SupportReplyDraftDetail = z.object({ value: SupportReplyDraft, context: SupportReplyDraftContext,
  sourceStatus: z.enum(["current", "changed", "closed"]), canRevise: z.boolean(), canSend: z.boolean() }).strict();
export const SupportReplyDraftPage = z.object({ rows: z.array(SupportReplyDraft), total: z.number().int().min(0) }).strict();
/** 中心须把本分支并入原收据 union；本目录不维护新的操作表。 */
export const SupportReplyDraftReceipt = z.object({ operationId: id, tenantId: key, enterpriseId: id.nullable(),
  communications: z.object({ kind: z.literal("support_reply_draft"), id, revision, action: z.enum(["save", "revise"]),
    actorAudience: z.literal("operator"), caseId: id, caseRevision: revision, state: z.literal("draft"), sourceVersion: hash, contentHash: hash }).strict() }).strict();
export type SupportReplyDraftReceipt = z.infer<typeof SupportReplyDraftReceipt>;
export const SupportReplyDraftReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: SupportReplyDraftReceipt }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()]);
export const OriginalSupportReplyReceipt = CommunicationReceipt.extend({ communications: CommunicationReceipt.shape.communications.extend({
  kind: z.literal("support"), action: z.literal("reply"), actorAudience: z.literal("operator") }).strict() }).strict();
export type OriginalSupportReplyReceipt = z.infer<typeof OriginalSupportReplyReceipt>;
export const OriginalSupportReplyLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: OriginalSupportReplyReceipt }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()]);
