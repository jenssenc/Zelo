/** 沿公共结构解释器核本Core不可变迁移和真实物理表；不执行DDL、不建另一迁移账。 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import { mysqlMigrationStatements, mysqlStructureFromMigrations, readMysqlPhysicalData } from "@rental-os/platform-core-host";
import type { CoreRemovalAssessment } from "@rental-os/core-contracts";
import type { MultimodalSqlTransaction } from "./mysql";
import { PlatformId, MULTIMODAL_DATA_VERSION } from "./contracts";
import { MULTIMODAL_MIGRATIONS } from "./manifest";
// 公共结构解释器只接DDL；唯一已登记回填逐字复制旧键，不能将任意DML默认为可忽略。
const operationIndexBackfill = "INSERT INTO `multimodal_operation_index` (`tenant_id`,`operation_id`,`storage_kind`,`actor_id`,`request_sha256`,`enterprise_id`,`enterprise_snapshot`) SELECT `tenant_id`,`operation_id`,'legacy',`actor_id`,`fingerprint`,`enterprise_id`,`result` FROM `multimodal_operations`";
export function multimodalStructure() {
  return mysqlStructureFromMigrations(MULTIMODAL_MIGRATIONS.map(migration => {
    const bytes = readFileSync(resolve(__dirname, "..", migration.file));
    if (createHash("sha256").update(bytes).digest("hex") !== migration.sha256) throw new Error("多式联运迁移原文摘要不符");
    const text = bytes.toString("utf8");
    if (migration.id !== "multimodal.w0039-operation-index") return text;
    const statements = mysqlMigrationStatements(text);
    const backfills = statements.filter(statement => statement.replace(/\s+/gu, " ").trim() === operationIndexBackfill);
    if (backfills.length !== 1) throw new Error("全域操作号迁移缺少唯一原键回填");
    return statements.filter(statement => !backfills.includes(statement)).join(";\n") + ";";
  }));
}
export function readMultimodalPhysicalData(database: Pick<MultimodalSqlTransaction, "$queryRaw">) {
  return readMysqlPhysicalData(database, multimodalStructure(), MULTIMODAL_DATA_VERSION);
}
export async function readMultimodalRemoval(database: Pick<MultimodalSqlTransaction, "$queryRaw">, tenantId?: string): Promise<CoreRemovalAssessment> {
  if (tenantId !== undefined) PlatformId.parse(tenantId);
  if (!await readMultimodalPhysicalData(database)) return { blockers: [{ kind: "unknown", code: "multimodal_data_unavailable", message: "实际企业数据结构尚未核定" }] };
  const scope = tenantId === undefined ? empty : sql`WHERE tenant_id=${tenantId}`;
  const rows = await database.$queryRaw<Array<{ total: number | bigint }>>(sql`SELECT
    (SELECT COUNT(*) FROM multimodal_carrier_connections ${scope}) +
    (SELECT COUNT(*) FROM multimodal_carrier_inbox ${scope}) +
    (SELECT COUNT(*) FROM multimodal_carrier_outbox ${scope}) +
    (SELECT COUNT(*) FROM multimodal_carrier_command_requests ${scope}) +
    (SELECT COUNT(*) FROM multimodal_carrier_event_requests ${scope}) +
    (SELECT COUNT(*) FROM multimodal_carrier_result_heads ${scope}) +
    (SELECT COUNT(*) FROM multimodal_carrier_result_versions ${scope}) +
    (SELECT COUNT(*) FROM multimodal_refund_applications ${scope}) +
    (SELECT COUNT(*) FROM multimodal_refund_application_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_prepaid_carryovers ${scope}) +
    (SELECT COUNT(*) FROM multimodal_prepaid_events ${scope}) +
    (SELECT COUNT(*) FROM multimodal_prepaid_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_sms_delivery_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_knowledge_bindings ${scope}) +
    (SELECT COUNT(*) FROM multimodal_knowledge_binding_versions ${scope}) +
    (SELECT COUNT(*) FROM multimodal_knowledge_binding_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_operation_index ${scope}) +
    (SELECT COUNT(*) FROM multimodal_plan_eta_observations ${scope}) +
    (SELECT COUNT(*) FROM multimodal_plan_eta_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_quote_negotiations ${scope}) +
    (SELECT COUNT(*) FROM multimodal_quote_negotiation_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_revenue_stage_approvals ${scope}) +
    (SELECT COUNT(*) FROM multimodal_revenue_stage_approval_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_carrier_scope_versions ${scope}) +
    (SELECT COUNT(*) FROM multimodal_carrier_scope_current ${scope}) +
    (SELECT COUNT(*) FROM multimodal_carrier_scope_operations ${scope}) +
    (SELECT COUNT(*) FROM multimodal_invoice_split_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_invoice_split_links ${scope}) +
    (SELECT COUNT(*) FROM multimodal_direct_cost_bases ${scope}) +
    (SELECT COUNT(*) FROM multimodal_direct_cost_basis_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_procurement_receivable_bases ${scope}) +
    (SELECT COUNT(*) FROM multimodal_procurement_receivable_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_additional_charge_bases ${scope}) +
    (SELECT COUNT(*) FROM multimodal_additional_charge_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_exception_records ${scope}) +
    (SELECT COUNT(*) FROM multimodal_exception_versions ${scope}) +
    (SELECT COUNT(*) FROM multimodal_exception_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_statement_reviews ${scope}) +
    (SELECT COUNT(*) FROM multimodal_statement_review_items ${scope}) +
    (SELECT COUNT(*) FROM multimodal_statement_review_events ${scope}) +
    (SELECT COUNT(*) FROM multimodal_statement_review_credits ${scope}) +
    (SELECT COUNT(*) FROM multimodal_statement_review_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_payment_merchant_bindings ${scope}) +
    (SELECT COUNT(*) FROM multimodal_merchant_verifications ${scope}) +
    (SELECT COUNT(*) FROM multimodal_payment_evidence ${scope}) +
    (SELECT COUNT(*) FROM multimodal_payment_orders ${scope}) +
    (SELECT COUNT(*) FROM multimodal_payment_allocation_plans ${scope}) +
    (SELECT COUNT(*) FROM multimodal_payment_allocation_reversals ${scope}) +
    (SELECT COUNT(*) FROM multimodal_notification_drafts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_report_subscriptions ${scope}) +
    (SELECT COUNT(*) FROM multimodal_portal_records ${scope}) +
    (SELECT COUNT(*) FROM multimodal_enterprises ${scope}) +
    (SELECT COUNT(*) FROM multimodal_transport_records ${scope}) +
    (SELECT COUNT(*) FROM multimodal_transport_projects ${scope}) +
    (SELECT COUNT(*) FROM multimodal_order_records ${scope}) +
    (SELECT COUNT(*) FROM multimodal_plan_records ${scope}) +
    (SELECT COUNT(*) FROM multimodal_waybill_records ${scope}) +
    (SELECT COUNT(*) FROM multimodal_transport_event_drafts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_transport_event_draft_versions ${scope}) +
    (SELECT COUNT(*) FROM multimodal_transport_event_draft_receipts ${scope}) +
    (SELECT COUNT(*) FROM multimodal_safety_records ${scope}) +
    (SELECT COUNT(*) FROM multimodal_support_cases ${scope}) +
    (SELECT COUNT(*) FROM multimodal_message_recipients ${scope}) +
    (SELECT COUNT(*) FROM multimodal_message_subscriptions ${scope}) +
    (SELECT COUNT(*) FROM multimodal_benefit_rules ${scope}) +
    (SELECT COUNT(*) FROM multimodal_coupon_issues ${scope}) +
    (SELECT COUNT(*) FROM multimodal_points_ledger ${scope}) +
    (SELECT COUNT(*) FROM multimodal_charge_definitions ${scope}) +
    (SELECT COUNT(*) FROM multimodal_tax_profiles ${scope}) +
    (SELECT COUNT(*) FROM multimodal_pricing_rules ${scope}) +
    (SELECT COUNT(*) FROM multimodal_operations ${scope}) AS total`);
  if (rows.length !== 1 || Number(rows[0].total) < 0 || !Number.isSafeInteger(Number(rows[0].total))) throw new Error("企业历史观察不完整");
  return { blockers: Number(rows[0].total) ? [{ kind: "history", code: "multimodal_business_history", message: "存在企业、运输资源、计费或原操作历史，须保留受权读取" }] : [] };
}
