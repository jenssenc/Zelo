/** 命令查询沿原准备记录及旧结果观察；原请求已存不代表已经发送或取得业务结果。 */
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import { CarrierReference } from "../carriers/contracts";
import { LogisticsAnchor } from "./contracts";
import { OutboundPage, OutboundQuery, OutboundRequest, OutboundView } from "./outbound-contracts";
export const OutboundCommandQuery = OutboundQuery;
export const OutboundCommandRequest = OutboundRequest;
export const OutboundCommandOriginalQuery = z.object({ anchor: LogisticsAnchor, operationId: Id }).strict();
export const OutboundCommandOriginalRequest = OutboundRequest.pick({ connectionRevision: true }).extend({ query: OutboundCommandOriginalQuery });
export const OutboundCommandView = OutboundView.omit({ eventId: true, createdAt: true, occurredAt: true, disposition: true, reason: true, sourceOperationId: true })
  .extend({ operationId: Id, capability: CarrierReference, firstRecordedAt: z.string().datetime({ offset: true }) }).strict();
export type OutboundCommandView = z.infer<typeof OutboundCommandView>;
export const OutboundCommandPage = OutboundPage.extend({ rows: z.array(OutboundCommandView).max(99),
  coverage: z.literal("persisted_command_sources") }).strict();
export const OutboundCommandOriginal = z.object({ status: z.enum(["recorded", "unavailable"]), operationId: Id,
  value: OutboundCommandView.nullable() }).strict();
