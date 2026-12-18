/** CRM外发控制与原派发事实；SMTP受理不等于送达，围栏或unknown不能重新派发。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmOutreachRelationSchema } from "./outreach-contracts";

const at = z.string().datetime({ precision: 3 });
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
export const CrmOutreachControlsInputSchema = z.object({
  paused: z.boolean(), tenant24HourLimit: z.number().int().min(1).max(10000),
  destination24HourLimit: z.number().int().min(1).max(10), minimumIntervalHours: z.number().int().min(1).max(720),
  quietHours: z.object({ startMinute: z.number().int().min(0).max(1439), endMinute: z.number().int().min(0).max(1439) }).strict().nullable()
}).strict().superRefine((value, context) => {
  if (value.quietHours && value.quietHours.startMinute === value.quietHours.endMinute)
    context.addIssue({ code: "custom", path: ["quietHours"], message: "安静时段的起止不能相同" });
});
export type CrmOutreachControlsInput = z.infer<typeof CrmOutreachControlsInputSchema>;
export const CrmOutreachControlsSchema = z.object({
  revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), settings: CrmOutreachControlsInputSchema,
  updatedAt: at.nullable(), updatedBy: CrmMemberIdSchema.nullable()
}).strict();
export type CrmOutreachControls = z.infer<typeof CrmOutreachControlsSchema>;
export const CrmOutreachControlsViewSchema = CrmOutreachControlsSchema.extend({ timeZone: z.string().min(1).max(80) }).strict();
export const SaveCrmOutreachControlsSchema = z.object({ operationId: CrmIdSchema,
  expectedRevision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), settings: CrmOutreachControlsInputSchema,
  reason: z.string().trim().min(1).max(240)
}).strict();
export const CrmOutreachControlsReceiptSchema = z.object({ operationId: CrmIdSchema, revision: CrmRevisionSchema,
  action: z.literal("controls_saved") }).strict();
export type CrmOutreachControlsReceipt = z.infer<typeof CrmOutreachControlsReceiptSchema>;
export const CrmOutreachControlsReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmOutreachControlsReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CrmOutreachDeliveryStateSchema = z.enum(["dispatch_fenced", "accepted", "not_accepted", "unknown"]);
export const CrmOutreachChannelReferenceSchema = z.object({ id: z.literal("crm.smtp"), version: z.literal(1),
  accountId: z.string().min(1).max(191), configurationHash: hash }).strict();
export type CrmOutreachChannelReference = z.infer<typeof CrmOutreachChannelReferenceSchema>;
export const CrmOutreachDeliverySchema = z.object({ tenantId: CrmIdSchema, intentId: CrmIdSchema, operationId: CrmIdSchema, ownerId: CrmMemberIdSchema,
  customerId: CrmIdSchema, contactId: CrmIdSchema.optional(), contentHash: hash, dispatchKey: hash,
  messageId: z.string().regex(/^[a-f0-9]{64}@crm\.invalid$(?![\s\S])/), channel: CrmOutreachChannelReferenceSchema,
  controlsRevision: CrmRevisionSchema, fencedAt: at, state: CrmOutreachDeliveryStateSchema, finishedAt: at.nullable(),
  evidence: z.enum(["dispatch_committed", "smtp_accepted", "smtp_not_accepted", "result_unknown"])
}).strict();
export type CrmOutreachDelivery = z.infer<typeof CrmOutreachDeliverySchema>;
export const CrmOutreachDeliverySummarySchema = CrmOutreachDeliverySchema.pick({ intentId: true, operationId: true,
  messageId: true, fencedAt: true, state: true, finishedAt: true, evidence: true }).extend({
  recovery: z.enum(["manual_review", "none"]), deliveryConfirmed: z.literal(false)
}).strict();
export const DispatchCrmOutreachSchema = CrmOutreachRelationSchema.extend({ operationId: CrmIdSchema,
  expectedRevision: CrmRevisionSchema, contentHash: hash, expectedControlsRevision: CrmRevisionSchema,
  reason: z.string().trim().min(1).max(240)
}).strict();
export const CrmOutreachDeliveryReceiptSchema = CrmOutreachRelationSchema.extend({ operationId: CrmIdSchema,
  customerId: CrmIdSchema, intentId: CrmIdSchema, dispatchKey: hash, action: z.literal("dispatch_requested")
}).strict();
export type CrmOutreachDeliveryReceipt = z.infer<typeof CrmOutreachDeliveryReceiptSchema>;
export const CrmOutreachDeliveryReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmOutreachDeliveryReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CrmOutreachDispatchOptionsSchema = z.object({ controls: CrmOutreachControlsSchema,
  timeZone: z.string().min(1).max(80), channel: z.enum(["configured", "unavailable"]),
  dispatchAvailable: z.boolean(), nativeIdempotency: z.literal(false), originalProviderQuery: z.literal(false)
}).strict();
export const CrmOutreachDeliveryLookupSchema = z.object({ delivery: CrmOutreachDeliverySummarySchema.nullable() }).strict();
export const CRM_OUTREACH_DELIVERY_PERMISSIONS = [
  { resource: "outreach", action: "configure", name: "由当前租户治理人配置CRM总停发、频控与安静时段" },
  { resource: "outreach", action: "send", name: "在本人当前联系资格及频控内派发已批准固定内容" }
] as const;
