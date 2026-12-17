/** Webhook历史读取的同源请求与结果合同；只声明有限字段，不包含身份、查询或关闭算法。 */
import { z } from "zod";
import { CarrierWebhookOriginalResult, CarrierWebhookResultRequest, CARRIER_WEBHOOK_RESULT_GAPS } from "../carrier-webhook-results/contracts";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";

const at = z.string().datetime({ offset: true }), hash = z.string().regex(/^[a-f0-9]{64}$/);
export const CarrierWebhookHistoryRequest = CarrierWebhookResultRequest.pick({ connectionId: true, contractId: true, fields: true }).extend({
  from: at, cutoffAt: at, cursor: z.string().max(160).optional(), limit: z.number().int().min(1).max(99).default(20)
}).strict();
export type CarrierWebhookHistoryRequest = z.infer<typeof CarrierWebhookHistoryRequest>;
const gaps = [...CARRIER_WEBHOOK_RESULT_GAPS, "history_window_limit", "history_index_invalid"] as const;
export type CarrierWebhookHistoryGap = typeof gaps[number];
export interface CarrierWebhookHistoryPage {
  rows: CarrierWebhookOriginalResult[];
  window: { from: string; cutoffAt: string; scopeDigest: string; complete: boolean; total: number | null;
    sourceLimit: 1000; watermark: string | null; nextCursor: string | null };
  gaps: CarrierWebhookHistoryGap[];
}
export const CarrierWebhookHistoryPage: z.ZodType<CarrierWebhookHistoryPage> = z.object({ rows: z.array(CarrierWebhookOriginalResult).max(99), window: z.object({
  from: at, cutoffAt: at, scopeDigest: hash, complete: z.boolean(), total: z.number().int().nonnegative().nullable(),
  sourceLimit: z.literal(1000), watermark: hash.nullable(), nextCursor: z.string().max(160).nullable()
}).strict(), gaps: z.array(z.enum(gaps)).max(gaps.length) }).strict();

export const CarrierWebhookOperatorHistoryRequest = CarrierWebhookHistoryRequest.extend({
  enterpriseId: CarrierWebhookManagementRequest.shape.enterpriseId, commissionId: CarrierWebhookManagementRequest.shape.commissionId
}).strict();
export type CarrierWebhookOperatorHistoryRequest = z.infer<typeof CarrierWebhookOperatorHistoryRequest>;
export type CarrierWebhookOperatorHistoryRead = { availability: "available"; page: CarrierWebhookHistoryPage }
  | { availability: "pending_authority"; reason: "connection_scope_unavailable" | "connection_scope_invalid" | "plan_read_authority_unavailable" };
export const CarrierWebhookOperatorHistoryRead: z.ZodType<CarrierWebhookOperatorHistoryRead> = z.discriminatedUnion("availability", [
  z.object({ availability: z.literal("available"), page: CarrierWebhookHistoryPage }).strict(),
  z.object({ availability: z.literal("pending_authority"), reason: z.enum([
    "connection_scope_unavailable", "connection_scope_invalid", "plan_read_authority_unavailable"
  ]) }).strict()
]);
