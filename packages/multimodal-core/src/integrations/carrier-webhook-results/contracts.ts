/** 标准Webhook原结果的有限读合同；传输、接收回执与源业务字段分别保留，不带目标或原信封。 */
import { z } from "zod";
import { CoreEventIdSchema } from "@rental-os/core-contracts/events";
import { WebhookIdSchema, WebhookReceiptSchema, WebhookPayloadValueSchema, WebhookCoreSubscriptionSchema } from "@rental-os/core-contracts/external-webhooks";
import { WEBHOOK_DELIVERY_STATES } from "@rental-os/platform-contracts/external-webhooks";
import { Id } from "../../enterprise-contracts";
import { CARRIER_WEBHOOK_SUBSCRIPTION } from "../carrier-webhooks/subscription";

const version = z.number().int().positive().safe();
export const CarrierWebhookResultReference = z.object({ deliveryId: WebhookIdSchema, eventId: CoreEventIdSchema,
  connectionId: WebhookIdSchema, targetVersion: version }).strict();
export type CarrierWebhookResultReference = z.infer<typeof CarrierWebhookResultReference>;
const fields = WebhookCoreSubscriptionSchema.shape.fields.min(1).max(CARRIER_WEBHOOK_SUBSCRIPTION.fields.length)
  .refine(value => value.includes("orderId") && new Set(value).size === value.length
    && value.every(field => CARRIER_WEBHOOK_SUBSCRIPTION.fields.includes(field)), "须选择原合同定位及已登记的不重复字段");
export const CarrierWebhookResultRequest = CarrierWebhookResultReference.extend({ contractId: Id, fields }).strict();
export type CarrierWebhookResultRequest = z.infer<typeof CarrierWebhookResultRequest>;
export const CARRIER_WEBHOOK_RESULT_GAPS = ["connection_version_missing", "connection_version_invalid", "delivery_invalid",
  "event_missing", "event_invalid", "source_evidence_unavailable", "receipt_missing", "receipt_inconsistent"] as const;
export type CarrierWebhookResultGap = typeof CARRIER_WEBHOOK_RESULT_GAPS[number];

const at = z.string().datetime({ precision: 3 });
export const CarrierWebhookOriginalResult = z.discriminatedUnion("availability", [
  z.object({ availability: z.literal("available"), reference: CarrierWebhookResultReference,
    connection: z.object({ currentVersion: version, enabled: z.boolean() }).strict(),
    transport: z.object({ state: z.enum(WEBHOOK_DELIVERY_STATES), attempt: z.number().int().min(0).safe(),
      lastStatus: z.number().int().min(100).max(599).nullable(), createdAt: at, expiresAt: at, finishedAt: at.nullable(),
      nextAttemptAt: at.nullable(), recovery: z.enum(["read_original_result", "none"]) }).strict(),
    reception: z.discriminatedUnion("availability", [
      z.object({ availability: z.literal("not_observed") }).strict(),
      z.object({ availability: z.literal("available"), receipt: WebhookReceiptSchema }).strict()
    ]),
    source: z.object({ type: z.literal("commission.issued"), version: z.literal(1),
      object: z.object({ type: z.literal("commission"), id: Id, revision: z.string().min(1).max(128) }).strict(),
      values: z.record(WebhookPayloadValueSchema).refine(value => Object.keys(value).length <= CARRIER_WEBHOOK_SUBSCRIPTION.fields.length
        && Object.keys(value).every(field => CARRIER_WEBHOOK_SUBSCRIPTION.fields.includes(field)), "原业务字段须来自登记集合") }).strict()
  }).strict(),
  z.object({ availability: z.literal("pending_authority"), requested: CarrierWebhookResultReference,
    reason: z.enum(CARRIER_WEBHOOK_RESULT_GAPS) }).strict(),
  z.object({ availability: z.literal("unavailable"), requested: CarrierWebhookResultReference,
    reason: z.literal("delivery_not_found") }).strict()
]);
export type CarrierWebhookOriginalResult = z.infer<typeof CarrierWebhookOriginalResult>;
