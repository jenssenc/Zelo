/** 运输读取和原号核对合同。游标绑定原版本集合；complete只证明本次已持久窗口，不证明外部同步或在途清零。 */
import { z } from "zod";
import { Id, Revision } from "../../enterprise-contracts";
import { CarrierBusinessOutcome, CarrierQueryResult } from "../carriers/contracts";
const at = z.string().datetime({ offset: true }), hash = z.string().regex(/^[a-f0-9]{64}$/);
export const LogisticsAnchor = z.object({ kind: z.enum(["sale", "commission"]), id: Id, revision: Revision }).strict();
export type LogisticsAnchor = z.infer<typeof LogisticsAnchor>;
export const LogisticsKind = z.enum(["plan", "commission", "waybill", "handover", "stay", "task", "position", "movement", "binding", "tracking", "railway_booking"]);
export type LogisticsKind = z.infer<typeof LogisticsKind>;
export const LogisticsQuery = z.object({ anchor: LogisticsAnchor, kind: LogisticsKind, mode: z.enum(["current", "history"]),
  id: Id.optional(), from: at.optional(), cutoffAt: at.optional(), cursor: z.string().max(160).optional(), limit: z.number().int().min(1).max(99).default(20) }).strict();
export type LogisticsQuery = z.infer<typeof LogisticsQuery>;
// 偏移按投影行计；原计划收据500对象×(主行+500流×100货物)覆盖最大有界展开，不扩大原收据或单页。
export const LOGISTICS_ORIGINAL_ROW_LIMIT = 25_000_500;
export const LogisticsOriginalQuery = z.object({ anchor: LogisticsAnchor, operationId: Id,
  family: z.enum(["plans", "project_plans", "waybills", "handovers", "containers"]),
  offset: z.number().int().min(0).max(LOGISTICS_ORIGINAL_ROW_LIMIT).default(0), limit: z.number().int().min(1).max(99).default(20) }).strict();
export type LogisticsOriginalQuery = z.infer<typeof LogisticsOriginalQuery>;
export const WAYBILL_RESULT_FIELDS = ["booking_id", "offer_version", "accepted_offer_version", "offered_at", "offer_valid_until", "customer_decision", "customer_decided_at",
  "external_status", "external_reference", "recorded_at", "issued_at", "document_type", "parent_document_id",
  "mode", "observed_at", "departure_at", "arrival_at", "released_at"] as const;
export const LOGISTICS_FIELDS = ["state", "number", "order_id", "project_id", "plan_id", "plan_version", "commission_id", "commission_version", "segment_id", "flow_id",
  "trip_id", "waybill_id", "station_id", "source_id", "source_revision", "line_id", "quantity", "unit", "process", "occurred_at", "received_at", "updated_at",
  "from_at", "until_at", "departed_at", "arrived_at", "provider", "event_id", "quality", "source_method", "latitude", "longitude", "coordinate_system",
  ...WAYBILL_RESULT_FIELDS, "window", "result"] as const;
export const LogisticsField = z.enum(LOGISTICS_FIELDS);
export type LogisticsField = z.infer<typeof LogisticsField>;
export const LogisticsRecord = CarrierQueryResult.shape.records.element;
export type LogisticsRecord = z.infer<typeof LogisticsRecord>;
export const LogisticsWindow = z.object({ cutoffAt: at, from: at.nullable(), watermark: hash.nullable(), scopeDigest: hash,
  complete: z.boolean(), reason: z.enum(["bounded_source_limit", "tracking_source_not_connected", "booking_source_unavailable"]).nullable(),
  basis: z.literal("persisted_versions"), total: z.number().int().min(0).nullable(), nextCursor: z.string().max(160).nullable(),
  anchor: LogisticsAnchor, sourceCount: z.number().int().min(0), sourceLimit: z.number().int().positive() }).strict();
export type LogisticsWindow = z.infer<typeof LogisticsWindow>;
export const LogisticsPage = z.object({ rows: z.array(LogisticsRecord).max(99), window: LogisticsWindow }).strict();
export type LogisticsPage = z.infer<typeof LogisticsPage>;
export const LogisticsOriginal = z.object({ operationId: Id, status: z.enum(["recorded", "unavailable"]), action: z.string().nullable(),
  technical: z.enum(["recorded", "unavailable"]), business: z.enum(["original_action_recorded", "unavailable"]),
  recordedAt: at.nullable(), rows: z.array(LogisticsRecord).max(99), total: z.number().int().min(0).max(LOGISTICS_ORIGINAL_ROW_LIMIT),
  nextOffset: z.number().int().min(0).max(LOGISTICS_ORIGINAL_ROW_LIMIT).nullable() }).strict();
export type LogisticsOriginal = z.infer<typeof LogisticsOriginal>;
/** 只投影原业务状态、时间、规则码及办理要求，不释放收据内其他合同或证据载荷。 */
export const LogisticsBusinessResult = CarrierBusinessOutcome.innerType().pick({ state: true, acceptedAt: true, completedAt: true, code: true, next: true });
export type LogisticsBusinessResult = z.infer<typeof LogisticsBusinessResult>;
export const LogisticsRequest = z.object({ connectionRevision: Revision, fields: z.array(LogisticsField).min(1).max(LOGISTICS_FIELDS.length), query: LogisticsQuery }).strict();
export const LogisticsResultRequest = z.object({ connectionRevision: Revision, fields: z.array(LogisticsField).min(1).max(LOGISTICS_FIELDS.length), query: LogisticsOriginalQuery }).strict();
export const LogisticsChoicesQuery = z.object({ kind: z.enum(["sale", "commission"]), offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export const LogisticsChoice = z.object({ anchor: LogisticsAnchor, title: z.string(), orderId: Id, projectId: Id.nullable() }).strict();
/** 准确原号只定位对象；修订、企业及连接范围由原Native来源核定，不接受请求自报。 */
export const LogisticsAnchorRequest = z.object({ connectionRevision: Revision, kind: LogisticsAnchor.shape.kind, id: Id }).strict();
export const LogisticsChoices = z.object({ rows: z.array(LogisticsChoice), total: z.number().int().min(0).nullable(), complete: z.boolean() }).strict();
export type LogisticsChoices = z.infer<typeof LogisticsChoices>;
export const LogisticsCatalog = z.object({ connectionId: Id, revision: Revision, state: z.string(), capabilities: z.array(z.object({ operation: z.string(), fields: z.array(LogisticsField) }).strict()) }).strict();
export const ExchangeQuery = z.object({ anchor: LogisticsAnchor, after: Id.optional(), limit: z.number().int().min(1).max(100).default(20), cutoffAt: at.optional() }).strict();
export const ExchangeSummary = z.object({ id: Id, operationId: Id, connectionId: Id, connectionRevision: Revision, disposition: z.string(), reason: z.string().nullable(), receivedAt: at,
  capability: z.string(), objectType: z.string(), objectId: z.string().nullable(), objectRevision: Revision.nullable(), digest: hash }).strict();
export const ExchangePage = z.object({ rows: z.array(ExchangeSummary), cutoffAt: at, next: Id.nullable(), complete: z.boolean() }).strict();
export const ExchangeReviewRequest = z.object({ connectionRevision: Revision, anchor: LogisticsAnchor, exchangeOperationId: Id, original: LogisticsOriginalQuery,
  expectedDigest: hash }).strict();
export const ExchangeReview = z.object({ exchange: ExchangeSummary, original: LogisticsOriginal, businessResult: LogisticsBusinessResult.nullable(), comparison: z.enum(["consistent", "different", "unavailable"]),
  reasons: z.array(z.string()), evidenceDigest: hash, closure: z.enum(["ready", "different", "pending_authority"]), closureReasons: z.array(z.string()).default([]), intake: z.enum(["available", "not_connected"]) }).strict();
export type ExchangeReview = z.infer<typeof ExchangeReview>;
export const ExchangeIntake = ExchangeReviewRequest.extend({ operationId: Id, evidenceDigest: hash, note: z.string().trim().min(1).max(1000) }).strict();
