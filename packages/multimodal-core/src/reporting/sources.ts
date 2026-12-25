/** 运输、资源和客户评价仅由各原业务域供给带来源的事实；Core报表负责去重和计算，不保存第二份业务账。 */
import { z } from "zod";
import { BillingDecimal, BillingMoney } from "../billing/contracts";
import { BusinessReference } from "../settlements/contracts";
import { PerformanceWeights, ReportMode, ReportReference, ReportRow, ReportWindow, ReportingId } from "./contracts";
const DateTime = z.string().datetime();
/** 只读原合同保存的项目关联及当前可核来源；缺失时不能推断单主承运或一个合同一个项目。 */
export const ReportingProjectBasis = z.object({ projectId: ReportingId, transactionMode: z.enum(["SINGLE_LEAD", "MULTI_DIRECT"]),
  contractOrderId: ReportingId, serviceScopeId: ReportingId.nullable(), sourceVersion: z.string().min(1).max(191), sourceUpdatedAt: DateTime.nullable() }).strict();
export const ReportingBusinessFact = z.object({ enterpriseId: ReportingId, business: BusinessReference, demandId: ReportingId.optional(), customerId: ReportingId, routeId: ReportingId.nullable(),
  originRegion: z.string().nullable(), destinationRegion: z.string().nullable(), plannedModes: z.array(ReportMode), actualModes: z.array(ReportMode),
  sourceVersion: z.string().min(1), createdAt: DateTime, effectiveAt: DateTime.nullable(), departedAt: DateTime.nullable(), completedAt: DateTime.nullable(),
  state: z.enum(["active", "cancelled", "terminated", "completed"]), hasInTransit: z.boolean().nullable(), hasWaiting: z.boolean().nullable(),
  customerMaster: z.boolean(), onlineAccepted: z.boolean(), transactionGross: BillingMoney.nullable(), costComplete: z.boolean().nullable(),
  incomeCostBasisCompatible: z.boolean().nullable(), project: ReportingProjectBasis.nullable().optional(),
  contractOrigin: z.enum(["online", "verified_offline"]).nullable().optional() }).strict();
export type ReportingBusinessFact = z.infer<typeof ReportingBusinessFact>;
export const ReportingFreightFact = z.object({ reference: ReportReference, business: BusinessReference, at: DateTime,
  kind: z.enum(["first_received", "finally_delivered", "published", "route_adopted"]), quantityTonnes: BillingDecimal.nullable(), region: z.string().nullable(),
  firstReceiptSource: z.object({ projectId: ReportingId, cargoSourceId: z.string().min(1).max(191), firstReceiptId: z.string().min(1).max(191),
    sourceVersion: z.string().min(1).max(191), sourceUpdatedAt: DateTime.nullable() }).strict().nullable().optional(),
  eventKey: z.string().min(1).max(191).nullable().optional() }).strict();
// 发布可以早于成交，一次原提交可以对应多家询价，不能借用其中某一张合同当作发布身份。
const PublicationFact = ReportingFreightFact.extend({ kind: z.literal("published"), business: z.null(),
  publication: z.object({ demandId: ReportingId, scope: z.enum(["pool", "targeted"]), destinationRegion: z.string(), routeId: ReportingId.nullable() }).strict()
}).strict();
export const ReportingSegmentFact = z.object({ reference: ReportReference, business: BusinessReference, mode: ReportMode, departedAt: DateTime.nullable(), arrivedAt: DateTime.nullable(),
  actualTonnes: BillingDecimal.nullable(), actualDistanceKm: BillingDecimal.nullable(), fuelQuantity: BillingDecimal.nullable(), fuelUnit: z.string().nullable(), empty: z.boolean().nullable() }).strict();
export const ReportingCapacityFact = z.object({ reference: ReportReference, resourceId: z.string().min(1), mode: ReportMode, unit: z.string().min(1), window: ReportWindow,
  confirmedSupply: BillingDecimal.nullable(), unavailable: BillingDecimal.nullable(), confirmedOccupied: BillingDecimal.nullable() }).strict();
export const ReportingTransferFact = z.object({ reference: ReportReference, business: BusinessReference, nodeId: ReportingId,
  enteredAt: DateTime.nullable(), exitedAt: DateTime.nullable(), processingStartedAt: DateTime.nullable(), processingEndedAt: DateTime.nullable(),
  handledTonnes: BillingDecimal.nullable(), occupancy: BillingDecimal.nullable(), occupancyUnit: z.string().nullable(), confirmedException: z.boolean() }).strict();
export const ReportingPerformanceFact = z.object({ reference: ReportReference, subjectId: z.string().min(1), subjectKind: z.enum(["driver", "carrier"]), taskId: z.string().min(1),
  mode: ReportMode.optional(), businesses: z.array(BusinessReference).optional(),
  business: BusinessReference.nullable(), at: DateTime, completed: z.boolean(), onTime: z.boolean().nullable(), safety: z.enum(["none", "confirmed", "disputed", "unknown"]),
  damage: z.enum(["none", "confirmed", "disputed", "unknown"]), rating: z.number().int().min(0).max(5).nullable() }).strict();
export const ReportingTripFact = z.object({ reference: ReportReference, mode: ReportMode, businesses: z.array(BusinessReference), completedAt: DateTime,
  loadingVerified: z.boolean(), emptyThroughout: z.boolean().nullable(), emptyDistanceKm: BillingDecimal.nullable(),
  consumption: z.array(z.object({ unit: z.string().min(1).max(80), quantity: BillingDecimal.nullable() }).strict()) }).strict();
// 原作业按统计窗口取累计量的差额。储位实收只有占用明细，不参加工序处理量累计。
export const ReportingStationActivity = z.object({ row: ReportRow.required({ station: true }), task: z.object({
  perHour: BillingDecimal, process: z.string(),
  planned: z.boolean(), finished: z.boolean(), pending: z.boolean(), cancelled: z.boolean(), overrun: z.boolean(),
  workingMs: z.number().int().nonnegative().safe()
}).strict().nullable() }).strict();
export type ReportingStationActivity = z.infer<typeof ReportingStationActivity>;
const Coverage = z.enum(["complete", "incomplete", "unavailable"]);
export const ReportingDataset = z.object({ tenantId: z.string().min(1), enterpriseIds: z.array(ReportingId), cutoff: DateTime, sourceVersion: z.string().min(1),
  // 旧来源按原整组覆盖度读取。新来源分别说明生效、履约和首接，避免一项缺证影响整组指标。
  coverage: z.object({ businesses: Coverage, contracts: Coverage.optional(), completions: Coverage.optional(),
    freight: Coverage, publications: Coverage.optional(), firstReceipts: Coverage.optional(), segments: Coverage, capacities: Coverage, transfers: Coverage,
    performance: Coverage, trips: Coverage.default("unavailable") }).strict(),
  businesses: z.array(ReportingBusinessFact), freight: z.array(z.union([ReportingFreightFact, PublicationFact])), segments: z.array(ReportingSegmentFact), capacities: z.array(ReportingCapacityFact),
  transfers: z.array(ReportingTransferFact), stationActivities: z.array(ReportingStationActivity).optional(),
  performance: z.array(ReportingPerformanceFact), trips: z.array(ReportingTripFact).default([]), weights: PerformanceWeights.nullable(), missing: z.array(z.string()) }).strict();
export type ReportingDataset = z.infer<typeof ReportingDataset>;
