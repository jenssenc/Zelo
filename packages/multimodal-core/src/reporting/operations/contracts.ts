/** 运营只读目录独立于政府监管；查询和字段均闭合登记，不能以数据集名传SQL或读取凭据、私人会话。 */
import { z } from "zod";
import { BillingMoney } from "../../billing/contracts";
import { IncidentKind, IncidentSchema } from "../../exceptions/contracts";
import { OrderSchema } from "../../orders/contracts";
import { ProjectMode, TransportProjectSchema } from "../../orders/project-contracts";
import { TransportMode } from "../../transport-resources/contracts";
import { CommissionWaybillSchema } from "../../waybills/contracts";
import { MetricId, ReportMetric, ReportQuery, ReportReference } from "../contracts";
const Id = z.string().uuid(), Time = z.string().datetime(), Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const OperationsDataset = z.enum(["enterprises", "customers", "relationships", "projects", "contracts", "waybills", "cargo", "exceptions",
  "charges", "movements", "refunds", "invoice_requests", "invoice_books", "payment_orders", "payment_allocations", "support", "integrations", "automation"]);
export type OperationsDataset = z.infer<typeof OperationsDataset>;
export const OperationsField = z.enum(["name", "business_kind", "business_id", "project_id", "transaction_mode", "direction", "currency", "amount", "net", "tax",
  "counterparty_id", "document_id", "colour", "movement_id", "payment_order_id", "item_count", "occurred_at", "due_at", "created_at", "channel_status",
  "owner_enterprise_id", "source_version", "quantity", "quantity_unit", "mode", "origin", "destination", "relationship", "coverage", "quality", "status_reason"]);
export type OperationsField = z.infer<typeof OperationsField>;
const term = z.string().trim().min(1).max(160).optional();
const updated = { from: Time.optional(), until: Time.optional() };
/** 业务记录按原修订更新时间筛选。各数据集只接受能在原仓储计数前裁定的字段。 */
export const OperationsRecordFilter = z.discriminatedUnion("dataset", [
  z.object({ dataset: z.literal("projects"), ...updated, state: TransportProjectSchema.shape.state.optional(), search: term, mode: ProjectMode.optional() }).strict(),
  z.object({ dataset: z.literal("contracts"), ...updated, state: OrderSchema.shape.state.optional(), search: term, mode: ProjectMode.optional(),
    projectId: Id.optional(), customerId: Id.optional(), region: term }).strict(),
  z.object({ dataset: z.literal("waybills"), ...updated, state: CommissionWaybillSchema.shape.state.exclude(["deleted"]).optional(),
    search: term, mode: TransportMode.optional(), orderId: Id.optional(), projectId: Id.optional(), region: term }).strict(),
  z.object({ dataset: z.literal("exceptions"), ...updated, state: IncidentSchema.shape.state.optional(), category: IncidentKind.optional(),
    orderId: Id.optional(), waybillId: Id.optional() }).strict()
]);
export type OperationsRecordFilter = z.infer<typeof OperationsRecordFilter>;
export const OperationsQuery = z.object({ dataset: OperationsDataset, enterpriseId: Id.nullable(), recordId: Id.nullable().default(null),
  filter: OperationsRecordFilter.optional(),
  enterpriseSearch: z.string().trim().min(1).max(160).optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(50).default(20) }).strict();
export type OperationsQuery = z.infer<typeof OperationsQuery>;
export const OperationsRow = z.object({ enterpriseId: Id, dataset: OperationsDataset, id: Id, revision: Revision.nullable(),
  sourceUpdatedAt: Time.nullable(), sourceVersion: z.string().min(1).max(191).nullable(), state: z.string().min(1).max(64),
  fields: z.array(z.object({ code: OperationsField, value: z.string().max(1000).nullable() }).strict()).max(32) }).strict();
export type OperationsRow = z.infer<typeof OperationsRow>;
/** total是该企业与数据集的原总数，不以本页数量冒充；未知来源时间保留null。 */
export const OperationsSourcePage = z.object({ rows: z.array(OperationsRow).max(50), total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  sourceVersion: z.string().min(1).max(191), sourceUpdatedAt: Time.nullable(), missing: z.array(z.string().min(1).max(500)).max(50) }).strict();
export type OperationsSourcePage = z.infer<typeof OperationsSourcePage>;
export const OperationsResult = z.object({ query: OperationsQuery, scope: z.object({ tenantId: z.string().min(1), role: z.literal("operations"),
  authorityVersion: z.string().min(1).max(191), enterpriseCount: z.number().int().min(0), observedAt: Time }).strict(),
  rows: z.array(OperationsRow.extend({ enterpriseName: z.string().min(2).max(160).optional() })).max(50),
  total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), nextOffset: z.number().int().min(0).nullable(),
  sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/), sourceUpdatedAt: Time.nullable(), missing: z.array(z.string()).max(1000),
  timeBasis: z.literal("current_original_records"), meaning: z.literal("当前原记录分页；查询时间不代替来源时间，金额不代表已确认收入或净到账") }).strict();
export type OperationsResult = z.infer<typeof OperationsResult>;
/** 期间统计复用MM13原指标与截止；分页仅裁剪结果，不以本页原记录金额重算收入。 */
export const OperationsStatisticsQuery = z.object({ kind: z.literal("statistics"), enterpriseId: Id.nullable(), report: ReportQuery, metric: MetricId,
  section: z.enum(["sources", "groups"]).default("sources"), offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(50).default(20) }).strict();
export type OperationsStatisticsQuery = z.infer<typeof OperationsStatisticsQuery>;
export const OperationsStatisticRow = z.object({ key: z.string(), label: z.string(), value: z.string().nullable(), unit: z.string(),
  at: Time.nullable(), region: z.string().nullable(), samples: z.number().int().min(0).nullable(),
  references: z.array(ReportReference).max(50), referenceCount: z.number().int().min(0),
  facts: z.array(z.object({ label: z.string(), value: z.string().nullable() }).strict()).max(50), factCount: z.number().int().min(0), missing: z.array(z.string()) }).strict();
export type OperationsStatisticRow = z.infer<typeof OperationsStatisticRow>;
export const OperationsStatisticsResult = z.object({ query: OperationsStatisticsQuery, scope: OperationsResult.shape.scope,
  definitionVersion: z.literal("multimodal-v0.2"), metric: ReportMetric.omit({ rows: true }), rows: z.array(OperationsStatisticRow).max(50),
  total: z.number().int().min(0), nextOffset: z.number().int().min(0).nullable(), sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  sourceUpdatedAt: Time.nullable(), missing: z.array(z.string()), timeBasis: z.literal("original_reporting_period_and_cutoff") }).strict();
export type OperationsStatisticsResult = z.infer<typeof OperationsStatisticsResult>;
export const OperationsAnalysisInput = z.discriminatedUnion("kind", [OperationsQuery.extend({ kind: z.literal("records") }).strict(), OperationsStatisticsQuery]);
export function assertOperationsFields(row: OperationsRow) {
  if (new Set(row.fields.map(value => value.code)).size !== row.fields.length) throw new Error("运营投影字段重复");
  for (const field of row.fields) if (field.value !== null && ["amount", "net", "tax"].includes(field.code)) BillingMoney.parse(field.value);
}
