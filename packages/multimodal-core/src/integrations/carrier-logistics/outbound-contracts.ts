/** 出站历史只读原持久记录；作业、技术接收和业务结果分别表达，缺失不能补为成功。 */
import { z } from "zod";
import { AUTOMATION_EXECUTION_REASONS, AUTOMATION_EXECUTION_STATES } from "@rental-os/platform-contracts/automation";
import { Id, PlatformId, Revision } from "../../enterprise-contracts";
import { CarrierBusinessOutcome } from "../carriers/contracts";
import { LogisticsAnchor, LogisticsBusinessResult } from "./contracts";
const at = z.string().datetime({ offset: true }), hash = z.string().regex(/^[a-f0-9]{64}$/);
export const OutboundQuery = z.object({ anchor: LogisticsAnchor, from: at, cutoffAt: at.optional(), cursor: z.string().max(160).optional(),
  limit: z.number().int().min(1).max(99).default(20) }).strict();
export const OutboundOriginalQuery = z.object({ anchor: LogisticsAnchor, outboxId: Id }).strict();
export const OutboundRequest = z.object({ connectionRevision: Revision, query: OutboundQuery }).strict();
export const OutboundOriginalRequest = z.object({ connectionRevision: Revision, query: OutboundOriginalQuery }).strict();
export const OutboundJob = z.object({ id: PlatformId, actionKey: PlatformId, state: z.enum(AUTOMATION_EXECUTION_STATES), reason: z.enum(AUTOMATION_EXECUTION_REASONS),
  attempt: z.number().int().nonnegative(), maxAttempts: z.number().int().nonnegative(), dispatchedAt: at.nullable(), finishedAt: at.nullable(),
  originalOperationId: Id.nullable(), originalReferenceSource: z.enum(["job_result", "persisted_outbound_result", "persisted_outbound_request"]).nullable() }).strict();
export const OutboundView = z.object({ id: Id, connectionId: Id, connectionRevision: Revision, eventId: PlatformId,
  objectType: z.string().max(80), objectId: PlatformId, objectRevision: Revision, createdAt: at, occurredAt: at,
  disposition: z.enum(["ready", "held"]), reason: z.string().nullable(), sourceOperationId: Id.nullable(),
  job: OutboundJob.nullable(), technical: z.enum(["received", "not_received", "unknown", "unavailable"]),
  business: CarrierBusinessOutcome.innerType().shape.state, resultRecordedAt: at.nullable(), evidenceDigest: hash,
  remoteBusiness: LogisticsBusinessResult.nullable(), localBusiness: LogisticsBusinessResult.nullable(),
  recovery: z.enum(["read_original_result", "manual_review", "none"]), issues: z.array(z.string()).max(12) }).strict();
export type OutboundView = z.infer<typeof OutboundView>;
export const OutboundPage = z.object({ rows: z.array(OutboundView).max(99), window: z.object({ from: at, cutoffAt: at,
  scopeDigest: hash, watermark: hash.nullable(), complete: z.boolean(), total: z.number().int().nonnegative().nullable(),
  sourceCount: z.number().int().nonnegative(), sourceLimit: z.literal(1000), nextCursor: z.string().max(160).nullable() }).strict() }).strict();
export const OutboundOriginal = z.object({ status: z.enum(["recorded", "unavailable"]), outboxId: Id, value: OutboundView.nullable() }).strict();
