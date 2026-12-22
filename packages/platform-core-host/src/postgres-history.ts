/** 原 PostgreSQL 迁移账和物理目录的只读采集。只接受宿主同一事务，不执行 DDL、不写迁移账。
 * 保留原收据 UUID/状态/时间及日志摘要；结构按原字段采集，不能用表数量替代物理合同。 */
import { raw } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
export type PostgresHistoryRow = readonly (string | number | boolean | null)[];
export interface PostgresHistoryObservation {
  profile: PostgresHistoryRow;
  receipts: readonly PostgresHistoryRow[];
  physical: readonly PostgresHistoryRow[];
}

const queries: readonly string[] = [
  "SELECT json_build_array('postgres-history-1', version(), current_setting('server_encoding'), (SELECT datcollate FROM pg_catalog.pg_database WHERE datname = current_database()), current_setting('transaction_isolation'), current_schema()) AS value",
  "SELECT json_build_array('receipt', id, migration_name, checksum, to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US'), to_char(finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US'), to_char(rolled_back_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US'), applied_steps_count, CASE WHEN logs IS NULL THEN NULL ELSE encode(sha256(convert_to(logs, 'UTF8')), 'hex') END) AS value FROM _prisma_migrations",
  "SELECT json_build_array('table', c.relname, c.relkind::text) AS value FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = current_schema() AND c.relkind IN ('r','p','v','m')",
  "SELECT json_build_array('column', c.relname, a.attname, a.attnum, pg_catalog.format_type(a.atttypid, a.atttypmod), NOT a.attnotnull, pg_catalog.pg_get_expr(d.adbin, d.adrelid)) AS value FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum WHERE n.nspname = current_schema() AND c.relkind = 'r'",
  "SELECT json_build_array('index', t.relname, ic.relname, ord.pos::int, a.attname, i.indisunique, i.indisprimary) AS value FROM pg_catalog.pg_class t JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace JOIN pg_catalog.pg_index i ON i.indrelid = t.oid JOIN pg_catalog.pg_class ic ON ic.oid = i.indexrelid CROSS JOIN LATERAL unnest(i.indkey::int2[]) WITH ORDINALITY AS ord(attnum, pos) JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = ord.attnum WHERE n.nspname = current_schema() AND t.relkind = 'r'",
  "SELECT json_build_array('check', t.relname, con.conname, con.convalidated, pg_catalog.pg_get_constraintdef(con.oid)) AS value FROM pg_catalog.pg_constraint con JOIN pg_catalog.pg_class t ON t.oid = con.conrelid JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = current_schema() AND con.contype = 'c'",
  "SELECT json_build_array('foreign-key', t.relname, con.conname, ord.pos::int, a.attname, fn.nspname = current_schema(), ft.relname, fa.attname, con.confdeltype::text, con.confupdtype::text) AS value FROM pg_catalog.pg_constraint con JOIN pg_catalog.pg_class t ON t.oid = con.conrelid JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace JOIN pg_catalog.pg_class ft ON ft.oid = con.confrelid JOIN pg_catalog.pg_namespace fn ON fn.oid = ft.relnamespace CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS ord(attnum, fattnum, pos) JOIN pg_catalog.pg_attribute a ON a.attrelid = t.oid AND a.attnum = ord.attnum JOIN pg_catalog.pg_attribute fa ON fa.attrelid = ft.oid AND fa.attnum = ord.fattnum WHERE n.nspname = current_schema() AND con.contype = 'f'",
  "SELECT json_build_array('trigger', tg.tgname, t.relname) AS value FROM pg_catalog.pg_trigger tg JOIN pg_catalog.pg_class t ON t.oid = tg.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace WHERE n.nspname = current_schema() AND NOT tg.tgisinternal",
  "SELECT json_build_array('routine', p.proname, p.prokind::text) AS value FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = current_schema()"
];

const combinedBeforeQuery = `SELECT section, value FROM (
  SELECT 0 AS section, (${queries[0]}) AS value
  UNION ALL
  SELECT 1 AS section, json_build_array('receipt', id, migration_name, checksum, to_char(started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), to_char(finished_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), to_char(rolled_back_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'), applied_steps_count, CASE WHEN logs IS NULL THEN NULL ELSE encode(sha256(convert_to(logs, 'UTF8')), 'hex') END) AS value FROM _prisma_migrations
) q ORDER BY section`;

const combinedPhysicalQuery = `SELECT value FROM (
  ${queries.slice(2).map((query, index) => `SELECT ${index} AS section, value FROM (${query}) s_${index}`).join("\n  UNION ALL\n  ")}
) q ORDER BY section`;

function value(row: { value: unknown }): PostgresHistoryRow {
  const result: unknown = typeof row.value === "string" ? JSON.parse(row.value) : row.value;
  if (!Array.isArray(result) || !result.every(item => item === null || typeof item === "string"
    || typeof item === "boolean" || typeof item === "number" && Number.isFinite(item)))
    throw new Error("PostgreSQL历史观察包含无效字段");
  return result;
}

export async function readPostgresHistory(database: Pick<CoreHostSqlTransaction, "$queryRaw">): Promise<PostgresHistoryObservation> {
  const read = async (query: string) => (await database.$queryRaw<Array<{ value: unknown }>>(raw(query))).map(value);
  const beforeRows = await database.$queryRaw<Array<{ section: number | bigint; value: unknown }>>(raw(combinedBeforeQuery));
  const profile: PostgresHistoryRow[] = [];
  const receipts: PostgresHistoryRow[] = [];
  for (const row of beforeRows) {
    if (Number(row.section) === 0) profile.push(value(row));
    else receipts.push(value(row));
  }
  if (profile.length !== 1) throw new Error("PostgreSQL历史观察缺少唯一数据库配置");
  const physical = await read(combinedPhysicalQuery);
  const after = await read(queries[1]);
  const fingerprint = (rows: readonly PostgresHistoryRow[]) => JSON.stringify(rows.map(row => JSON.stringify(row)).sort());
  if (fingerprint(receipts) !== fingerprint(after)) throw new Error("历史观察期间迁移账已变化");
  return { profile: profile[0], receipts, physical };
}
