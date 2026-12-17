/** 原九项订单指标的统一粒度与来源合同；输入只由原运输域同事务供给，不接受客户端提交业务事实。 */
import { z } from "zod";
import { ReportAggregate, ReportMetric, ReportQuery, ReportReference, ReportRow, ReportingId, ReportMode } from "../contracts";

export const OrderDashboardSelection = z.object({ granularity: z.enum(["project", "contract"]).default("project"),
  interval: z.enum(["day", "week"]).default("day") }).strict();
export type OrderDashboardSelection = z.infer<typeof OrderDashboardSelection>;
export const OrderDashboardQuery = ReportQuery.extend({ orders: OrderDashboardSelection.default({ granularity: "project", interval: "day" }) }).strict();
export type OrderDashboardQuery = z.infer<typeof OrderDashboardQuery>;
export const OrderDashboardReference = ReportReference.extend({ kind: z.enum([...ReportReference.shape.kind.options, "project"]) }).strict();
export type OrderDashboardReference = z.infer<typeof OrderDashboardReference>;
const At = z.string().datetime();
const Region = z.object({ label: z.string().max(160).nullable(), province: z.string().max(80).nullable(), city: z.string().max(80).nullable() }).strict();
export const OrderDashboardFact = z.object({ kind: z.enum(["project", "contract"]), id: ReportingId, number: z.string().min(1).max(160),
  enterpriseIds: z.array(ReportingId).min(1), sourceVersion: z.string().min(1).max(191), sourceUpdatedAt: At.nullable(), createdAt: At,
  eligible: z.boolean(), state: z.enum(["active", "cancelled", "terminated"]),
  customerIds: z.array(ReportingId).nullable(), routeIds: z.array(ReportingId).nullable(), origin: Region, destination: Region,
  plannedModes: z.array(ReportMode).nullable(), actualModes: z.array(ReportMode).nullable(),
  departure: z.enum(["not_departed", "departed", "unknown"]), firstDepartedAt: At.nullable(),
  hasInTransit: z.boolean().nullable(), readiness: z.enum(["ready", "not_ready", "unknown"]),
  completion: z.object({ state: z.enum(["complete", "incomplete", "unknown"]), completedAt: At.nullable(),
    unexecutedScopeResolved: z.boolean().nullable() }).strict(),
  references: z.array(OrderDashboardReference).min(1), missing: z.array(z.string()) }).strict();
export type OrderDashboardFact = z.infer<typeof OrderDashboardFact>;
const Coverage = z.enum(["complete", "incomplete", "unavailable"]);
export const OrderDashboardDataset = z.object({ tenantId: z.string().min(1).max(191), enterpriseIds: z.array(ReportingId), cutoff: At,
  coverage: z.object({ project: Coverage, contract: Coverage }).strict(), records: z.array(OrderDashboardFact), missing: z.array(z.string()) }).strict();
export type OrderDashboardDataset = z.infer<typeof OrderDashboardDataset>;
export const OrderDashboardMetricId = z.enum(["orders_created", "orders_completed", "orders_in_transit", "orders_waiting", "duration_trend", "region_ranking", "order_map", "orders_trend", "latest_orders"]);
export const OrderDashboardRow = ReportRow.extend({ references: z.array(OrderDashboardReference).min(1),
  target: z.object({ kind: z.enum(["project", "contract"]), id: ReportingId, enterpriseId: ReportingId, sourceVersion: z.string() }).strict(),
  sourceUpdatedAt: At.nullable() }).strict();
export type OrderDashboardRow = z.infer<typeof OrderDashboardRow>;
export const OrderDashboardMetric = ReportMetric.extend({ id: OrderDashboardMetricId, rows: z.array(OrderDashboardRow) }).strict();
export type OrderDashboardMetric = z.infer<typeof OrderDashboardMetric>;
export const OrderDashboardAggregate = ReportAggregate.extend({ metricId: OrderDashboardMetricId,
  references: z.array(OrderDashboardReference), recordKeys: z.array(z.string()), dimension: z.enum(["time", "province", "city"]) }).strict();
export type OrderDashboardAggregate = z.infer<typeof OrderDashboardAggregate>;
export const OrderDashboardOutput = z.object({ tenantId: z.string(), enterpriseIds: z.array(ReportingId), query: OrderDashboardQuery,
  definitionVersion: z.literal("multimodal-v0.2"), generatedAt: At,
  metrics: z.array(OrderDashboardMetric).length(9), aggregates: z.array(OrderDashboardAggregate),
  durationExclusions: z.array(OrderDashboardRow), missing: z.array(z.string()) }).strict();
export type OrderDashboardOutput = z.infer<typeof OrderDashboardOutput>;
