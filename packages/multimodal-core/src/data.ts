/** 沿公共结构解释器核本Core不可变迁移和真实物理表；不执行DDL、不建另一迁移账。 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import { mysqlStructureFromMigrations, readMysqlPhysicalData } from "@rental-os/platform-core-host";
import type { CoreRemovalAssessment } from "@rental-os/core-contracts";
import type { MultimodalSqlTransaction } from "./mysql";
import { PlatformId, MULTIMODAL_DATA_VERSION } from "./contracts";
import { MULTIMODAL_MIGRATIONS } from "./manifest";
export function multimodalStructure() {
  return mysqlStructureFromMigrations(MULTIMODAL_MIGRATIONS.map(migration => {
    const bytes = readFileSync(resolve(__dirname, "..", migration.file));
    if (createHash("sha256").update(bytes).digest("hex") !== migration.sha256) throw new Error("多式联运迁移原文摘要不符");
    return bytes.toString("utf8");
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
