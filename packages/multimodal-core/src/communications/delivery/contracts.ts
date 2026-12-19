/** 本Core业务短信只关联原事件、公共投递记录及原操作。手机号/变量不接受HTTP输入，受理与实际送达分开。 */
import { z } from "zod";
import { CommunicationAudience, MessageTopic } from "../contracts";
const key = z.string().min(1).max(191), hash = z.string().regex(/^[a-f0-9]{64}$/), time = z.string().datetime();
export const SmsRecipient = z.object({ userId: key, audience: CommunicationAudience }).strict();
export type SmsRecipient = z.infer<typeof SmsRecipient>;
export const SmsProvider = z.enum(["aliyun_sms", "tencent_sms"]);
export const SmsConfiguration = z.object({ id: key, provider: SmsProvider, revision: key, identityReference: key,
  scope: z.literal("tenant_default") }).strict();
export type SmsConfiguration = z.infer<typeof SmsConfiguration>;
export const SmsVariable = z.enum(["eventTitle", "reference", "revision"]);
export const SmsTemplateBinding = z.object({ id: key, code: key, revision: time, contentHash: hash,
  providerTemplateCode: z.string().regex(/^[A-Za-z0-9_.-]{1,191}$/), approvalReference: key,
  variableNames: z.array(SmsVariable).min(1).max(3) }).strict();
export type SmsTemplateBinding = z.infer<typeof SmsTemplateBinding>;
export const SmsBasis = z.object({ enterpriseId: z.string().uuid().nullable(), configuration: SmsConfiguration, template: SmsTemplateBinding,
  consent: z.object({ reference: key, revision: key, purpose: z.enum(["business", "marketing"]) }).strict(),
  contact: z.object({ reference: key, revision: key, fingerprint: hash }).strict() }).strict();
export type SmsBasis = z.infer<typeof SmsBasis>;
export const SmsReason = z.enum(["configuration_missing", "template_unavailable", "consent_missing", "recipient_unavailable", "dispatch_fence_missing",
  "public_runtime_missing", "source_changed", "provider_result_unknown", "original_provider_id_missing", "provider_rejected", "receipt_conflict"]);
export type SmsReason = z.infer<typeof SmsReason>;
export const SmsStatus = z.enum(["queued", "not_configured", "not_connected", "blocked", "delivery_uncertain", "accepted", "pending", "delivered", "failed"]);
export const SmsBinding = z.object({ format: z.literal("multimodal-business-sms-1"), id: key, tenantId: key,
  enterpriseId: z.string().uuid().nullable(), eventId: key, eventFingerprint: hash, sourceOperationReference: key, recipient: SmsRecipient, topic: MessageTopic,
  basis: SmsBasis.nullable(), preparedHash: hash, protectedPayload: z.string().min(1).max(16000).nullable(),
  targetMasked: z.string().min(1).max(32).nullable(), createdAt: time }).strict();
export type SmsBinding = z.infer<typeof SmsBinding>;
export const SmsOutcome = z.object({ revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1), status: SmsStatus,
  reason: SmsReason.nullable(), dispatchedAt: time.nullable(), acceptedAt: time.nullable(), observedAt: time,
  providerMessageId: key.nullable(), providerStatus: z.string().max(100).nullable(), conflict: z.boolean(),
  lastQueryStatus: z.enum(["observed", "unknown"]).nullable(), lastQueryAt: time.nullable() }).strict();
export type SmsOutcome = z.infer<typeof SmsOutcome>;
export const SmsRecord = z.object({ binding: SmsBinding, outcome: SmsOutcome }).strict();
export type SmsRecord = z.infer<typeof SmsRecord>;
export const SmsView = z.object({ id: key, eventId: key, sourceOperationReference: key, enterpriseId: z.string().uuid().nullable(),
  recipient: SmsRecipient, targetMasked: z.string().max(32).nullable(), templateCode: key.nullable(), provider: SmsProvider.nullable(),
  configurationReference: key.nullable(), status: SmsStatus, revision: z.number().int().min(1), reason: SmsReason.nullable(),
  dispatchedAt: time.nullable(), acceptedAt: time.nullable(), observedAt: time, conflict: z.boolean(),
  lastQueryStatus: z.enum(["observed", "unknown"]).nullable(), lastQueryAt: time.nullable(),
  canDispatch: z.boolean(), canQuery: z.boolean() }).strict();
export type SmsView = z.infer<typeof SmsView>;
export const SmsPage = z.object({ rows: z.array(SmsView), total: z.number().int().min(0), canPrepare: z.boolean() }).strict();
export const SmsAction = z.object({ operationId: z.string().uuid(), deliveryId: key, expectedRevision: z.number().int().min(1) }).strict();
export const PrepareSms = z.object({ operationId: z.string().uuid(), eventId: key }).strict();
export const SmsReceipt = z.object({ operationId: z.string().uuid(), tenantId: key, enterpriseId: z.string().uuid().nullable(),
  communications: z.object({ kind: z.literal("sms_delivery"), id: key, actorAudience: z.literal("operator"),
    action: z.enum(["prepare", "dispatch", "query"]), eventId: key, deliveries: z.array(z.object({ id: key, revision: z.number().int().min(1), status: SmsStatus,
      preparedHash: hash, reason: SmsReason.nullable(), lastQueryStatus: z.enum(["observed", "unknown"]).nullable() }).strict()).max(100) }).strict() }).strict();
export type SmsReceipt = z.infer<typeof SmsReceipt>;
export const SmsReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: SmsReceipt }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
