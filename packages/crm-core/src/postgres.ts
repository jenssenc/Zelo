import { crmPlatformData } from "./platform-data-port";
/**
 * CRM 自有 PostgreSQL 持久化。授权先由宿主锁定，再锁设置行；业务、收据与审计同事务。
 * 初始化复用宿主绑定事务，不新建公共身份或修改底座数据模型。
 */
import { createHash } from "node:crypto";
import { empty, join, sqltag as sql } from "@prisma/client/runtime/library";
import type { CorePhysicalDataObservation, CoreRemovalAssessment } from "@rental-os/core-contracts";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CRM_DATA_VERSION, CrmError, CrmIdSchema, CrmMemberIdSchema, CrmPipelinePublicationSchema, CrmPipelineSchema, CrmRevisionSchema, CrmSettingsSchema,
  type CrmPipeline, type CrmPipelinePublication, type CrmSettings } from "./contracts";
import type { CrmAccess, CrmExecution, CrmExecutionRequest, CrmRepository, CrmStoredReceipt } from "./ports";
import { readCrmCurrentPhysicalData } from "./data-plan";
export { readCrmCurrentPhysicalData as readCrmPhysicalData } from "./data-plan";

export type CrmSqlTransaction = CoreHostSqlTransaction;
interface SettingsRow {
  tenantId: string; timeZone: string; defaultCurrency: string; revision: bigint | number; pipelineVersion: bigint | number;
  defaultSourceId: string; sources: unknown;
  createdBy: string; updatedBy: string; createdAt: Date; updatedAt: Date;
}
const settingsColumns = sql`"tenant_id" AS "tenantId", "time_zone" AS "timeZone", "default_currency" AS "defaultCurrency",
  "default_source_id" AS "defaultSourceId", sources,
  revision, "pipeline_version" AS "pipelineVersion", "created_by" AS "createdBy", "updated_by" AS "updatedBy",
  "created_at" AS "createdAt", "updated_at" AS "updatedAt"`;
const jsonValue = (value: unknown): unknown => typeof value === "string" ? JSON.parse(value) : value;

export class PostgresCrmRepository implements CrmRepository {
  private readonly tenantId: string;
  constructor(private readonly tx: CrmSqlTransaction, tenantId: string,
    private readonly audit: (receipt: CrmStoredReceipt) => Promise<void>) {
    this.tenantId = CrmIdSchema.parse(tenantId);
  }

  /** 仅串行日常配置写入；首次配置不存在时，由公共绑定事务持有原范围锁。 */
  async lockSettings(): Promise<void> {
    const rows = await this.tx.$queryRaw<Array<{ tenantId: string }>>`
      SELECT "tenant_id" AS "tenantId" FROM "crm_settings" WHERE "tenant_id" = ${this.tenantId} FOR UPDATE`;
    if (rows.length !== 1 || rows[0].tenantId !== this.tenantId)
      throw new CrmError("not_initialized", "CRM 尚未完成首次设置");
  }

  async settings(): Promise<CrmSettings | undefined> {
    const rows = await this.tx.$queryRaw<SettingsRow[]>(sql`SELECT ${settingsColumns} FROM "crm_settings" WHERE "tenant_id" = ${this.tenantId}`);
    if (!rows[0]) return undefined;
    if (rows.length !== 1) throw new Error("CRM 配置读取未返回唯一租户记录");
    const row = rows[0];
    const value = CrmSettingsSchema.parse({ ...row, sources: jsonValue(row.sources), revision: Number(row.revision), pipelineVersion: Number(row.pipelineVersion),
      createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() });
    this.own(value);
    return value;
  }

  async pipeline(version: number): Promise<CrmPipeline | undefined> {
    CrmRevisionSchema.parse(version);
    const rows = await this.tx.$queryRaw<Array<{ definition: unknown }>>`
      SELECT definition FROM "crm_pipeline_versions" WHERE "tenant_id" = ${this.tenantId} AND version = ${version}`;
    if (!rows[0]) return undefined;
    if (rows.length !== 1) throw new Error("CRM 流程版本读取未返回唯一记录");
    const value = CrmPipelineSchema.parse(jsonValue(rows[0].definition));
    if (value.version !== version) throw new Error("CRM 流程定义与持久化版本不一致");
    return value;
  }

  async pipelineHistory(current: number, before: number | undefined, limit: number) {
    const rows = await this.tx.$queryRaw<Array<{ version: number | bigint; definition: unknown;
      operatorId: string | null; publishedAt: Date | null; reason: string | null }>>(sql`
      SELECT p.version, p.definition, r."operator_id" AS "operatorId", r."published_at" AS "publishedAt", r.reason
      FROM "crm_pipeline_versions" p LEFT JOIN "crm_pipeline_publications" r ON p."tenant_id"=r."tenant_id" AND p.version=r.version
      WHERE p."tenant_id"=${this.tenantId} AND p.version<=${current} ${before !== undefined ? sql`AND p.version<${before}` : empty}
      ORDER BY p.version DESC LIMIT ${limit}`);
    return rows.map(row => {
      const pipeline = CrmPipelineSchema.parse(jsonValue(row.definition));
      if (pipeline.version !== Number(row.version)) throw new Error("CRM 历史流程版本与定义不一致");
      if (pipeline.version === 1 && row.operatorId === null && row.publishedAt === null && row.reason === null) return { pipeline };
      const publication = CrmPipelinePublicationSchema.parse({
        operatorId: row.operatorId, publishedAt: row.publishedAt?.toISOString(), reason: row.reason
      });
      return { pipeline, publication };
    });
  }

  async publishPipeline(settings: CrmSettings, previousRevision: number, pipeline: CrmPipeline, publication: CrmPipelinePublication) {
    const value = CrmSettingsSchema.parse(settings), flow = CrmPipelineSchema.parse(pipeline);
    const record = CrmPipelinePublicationSchema.parse(publication);
    this.own(value);
    CrmRevisionSchema.parse(previousRevision);
    if (flow.version < 2 || value.revision !== previousRevision + 1 || value.pipelineVersion !== flow.version
      || value.updatedBy !== record.operatorId || value.updatedAt !== record.publishedAt)
      throw new CrmError("revision_conflict", "发布必须按原修订指向下一版流程");
    const insertedFlow = await this.tx.$executeRaw`INSERT INTO "crm_pipeline_versions" ("tenant_id", version, definition)
      VALUES (${this.tenantId}, ${flow.version}, CAST(${JSON.stringify(flow)} AS JSONB))`;
    const insertedPublication = await this.tx.$executeRaw`INSERT INTO "crm_pipeline_publications" ("tenant_id",version,"operator_id","published_at",reason)
      VALUES (${this.tenantId},${flow.version},${record.operatorId},${new Date(record.publishedAt)},${record.reason})`;
    const changed = await this.tx.$executeRaw`UPDATE "crm_settings" SET "pipeline_version" = ${flow.version}, revision = ${value.revision},
      "updated_by" = ${record.operatorId}, "updated_at" = ${new Date(record.publishedAt)}
      WHERE "tenant_id" = ${this.tenantId} AND revision = ${previousRevision} AND "pipeline_version" = ${flow.version - 1}`;
    if (insertedFlow !== 1 || insertedPublication !== 1 || changed !== 1)
      throw new CrmError("revision_conflict", "原流程或配置修订已变化，请重新读取");
  }

  async initialize(settings: CrmSettings, pipeline: CrmPipeline): Promise<void> {
    const value = CrmSettingsSchema.parse(settings), flow = CrmPipelineSchema.parse(pipeline);
    this.own(value);
    if (value.revision !== 1 || value.pipelineVersion !== 1 || flow.version !== 1)
      throw new CrmError("already_initialized", "首次配置只能创建初始修订和流程版本");
    // 只插入版本，永不 upsert 历史定义。后续插入失败时由外层同一事务回滚全部初始化事实。
    await this.tx.$executeRaw`INSERT INTO "crm_pipeline_versions" ("tenant_id", version, definition)
      VALUES (${this.tenantId}, ${flow.version}, CAST(${JSON.stringify(flow)} AS JSONB))`;
    await this.tx.$executeRaw`INSERT INTO "crm_settings"
      ("tenant_id", "time_zone", "default_currency", "default_source_id", sources, revision, "pipeline_version", "created_by", "updated_by", "created_at", "updated_at")
      VALUES (${this.tenantId}, ${value.timeZone}, ${value.defaultCurrency}, ${value.defaultSourceId}, CAST(${JSON.stringify(value.sources)} AS JSONB), ${value.revision}, ${value.pipelineVersion},
        ${value.createdBy}, ${value.updatedBy}, ${new Date(value.createdAt)}, ${new Date(value.updatedAt)})`;
  }

  async updateSettings(settings: CrmSettings, expectedRevision: number): Promise<void> {
    const value = CrmSettingsSchema.parse(settings);
    this.own(value);
    CrmRevisionSchema.parse(expectedRevision);
    if (value.revision !== expectedRevision + 1)
      throw new CrmError("revision_conflict", "CRM 配置必须按原修订递增");
    const changed = await this.tx.$executeRaw`UPDATE "crm_settings" SET "time_zone" = ${value.timeZone},
      "default_currency" = ${value.defaultCurrency}, revision = ${value.revision}, "updated_by" = ${value.updatedBy},
      "updated_at" = ${new Date(value.updatedAt)}
      WHERE "tenant_id" = ${this.tenantId} AND revision = ${expectedRevision} AND "pipeline_version" = ${value.pipelineVersion}`;
    if (changed !== 1) throw new CrmError("revision_conflict", "CRM 配置已变化，请重新读取后操作");
  }

  async receipt(operationId: string): Promise<CrmStoredReceipt | undefined> {
    CrmIdSchema.parse(operationId);
    const rows = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId", fingerprint, result FROM "crm_setting_operations"
      WHERE "tenant_id" = ${this.tenantId} AND "operation_id" = ${operationId}`;
    if (!rows[0]) return undefined;
    if (rows.length !== 1) throw new Error("CRM 原操作读取未返回唯一记录");
    const settings = CrmSettingsSchema.parse(jsonValue(rows[0].result));
    this.own(settings);
    return { operationId, actorId: CrmMemberIdSchema.parse(rows[0].actorId), fingerprint: rows[0].fingerprint, settings };
  }

  async saveReceipt(receipt: CrmStoredReceipt): Promise<void> {
    const settings = CrmSettingsSchema.parse(receipt.settings);
    this.own(settings);
    CrmIdSchema.parse(receipt.operationId); CrmMemberIdSchema.parse(receipt.actorId);
    if (!/^[a-f0-9]{64}$(?![\s\S])/.test(receipt.fingerprint)) throw new Error("CRM 原操作指纹不符合合同");
    await this.tx.$executeRaw`INSERT INTO "crm_setting_operations" ("tenant_id", "operation_id", "actor_id", fingerprint, result)
      VALUES (${this.tenantId}, ${receipt.operationId}, ${receipt.actorId}, ${receipt.fingerprint}, CAST(${JSON.stringify(settings)} AS JSONB))`;
    await this.audit({ ...receipt, settings });
  }

  private own(settings: CrmSettings): void {
    if (settings.tenantId !== this.tenantId) throw new CrmError("denied", "CRM 对象不属于当前事务租户");
  }
}

export function createPostgresCrmRepository(tx: CrmSqlTransaction, tenantId: string,
  audit: (receipt: CrmStoredReceipt) => Promise<void>): PostgresCrmRepository {
  return new PostgresCrmRepository(tx, tenantId, audit);
}

export interface PostgresCrmAuthority<Tx extends CrmSqlTransaction> {
  authorize(tx: Tx, request: CrmExecutionRequest): Promise<CrmAccess & { revalidate(): Promise<void> }>;
  /** 原平台审计使用当前事务；失败必须抛出，不能吞掉后提交业务。 */
  audit(tx: Tx, receipt: CrmStoredReceipt): Promise<void>;
}
export function createPostgresCrmExecution<Tx extends CrmSqlTransaction>(client: CoreHostSqlClient<Tx>, authority: PostgresCrmAuthority<Tx>): CrmExecution {
  return { run(request, work) {
    return client.$transaction(async tx => {
      const access = await authority.authorize(tx, request);
      if (access.tenantId !== request.principal.tenantId || access.userId !== request.principal.subjectId)
        throw new CrmError("denied", "CRM 授权与当前事务主体不一致");
      const store = createPostgresCrmRepository(tx, access.tenantId, receipt => authority.audit(tx, receipt));
      if (request.mutation) await store.lockSettings();
      const result = await work(store, access);
      // 行锁不能冻结会话和订阅时间；敏感读取同样在释放正文前复核。
      await access.revalidate();
      return result;
    }, { isolationLevel: "ReadCommitted" });
  } };
}

/** 只接受本版数值范围约束的有限语法，不能通过去括号把不同布尔表达式误判为等价。 */
function numericCheck(clause: string): string | undefined {
  if (clause.length > 2048) return;
  const matches = [...clause.matchAll(/\s+|`(?:version|revision|pipeline_version)`|[a-z_]+|[0-9]+|>=|<=|[()]/gi)];
  if (matches.map(([token]) => token).join("") !== clause) return;
  const tokens = matches.map(([token]) => token.replace(/`/g, "").toLowerCase()).filter(token => !/^\s+$/.test(token));
  type Node = string | Node[];
  let offset = 0, depth = 0;
  const take = (expected: string) => { if (tokens[offset++] !== expected) throw new Error("unsupported check"); };
  const operand = (): Node => {
    if (tokens[offset] === "(") {
      if (++depth > 32) throw new Error("unsupported check");
      take("("); const result = expression(); take(")"); depth--; return result;
    }
    const token = tokens[offset++];
    if (!token || !/^(?:version|revision|pipeline_version|[0-9]+)$/.test(token)) throw new Error("unsupported check");
    return token;
  };
  const comparison = (): Node => {
    const left = operand(), operator = tokens[offset];
    if (operator === "between") {
      take("between"); const lower = operand(); take("and"); const upper = operand();
      return ["and", [">=", left, lower], ["<=", left, upper]];
    }
    if (operator === ">=" || operator === "<=") { offset++; return [operator, left, operand()]; }
    return left;
  };
  const expression = (): Node => {
    let result = comparison();
    while (tokens[offset] === "and") { take("and"); result = ["and", result, comparison()]; }
    return result;
  };
  try { const result = expression(); return offset === tokens.length ? JSON.stringify(result) : undefined; }
  catch { return; }
}

/** 读取真实 PostgreSQL 元数据核定本版结构，零 DDL；迁移账和业务配置就绪仍由各自原入口检查。 */
export async function readCrmSettingsPhysicalData(reader: Pick<CrmSqlTransaction, "$queryRaw">,
  clock: () => Date = () => new Date()): Promise<CorePhysicalDataObservation | undefined> {
  const names = ["crm_pipeline_versions", "crm_settings", "crm_setting_operations"];
  const [tables, columns, indexes, checks, foreignKeys] = await Promise.all([
    reader.$queryRaw<Array<{ tableName: string; engine: string; collation: string }>>(sql`
      SELECT TABLE_NAME AS "tableName", ENGINE AS engine, TABLE_COLLATION AS collation FROM "information_schema".TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${join(names)}) ORDER BY TABLE_NAME`),
    reader.$queryRaw<Array<{ tableName: string; name: string; type: string; nullable: string; collation: string | null; extra: string }>>(sql`
      SELECT TABLE_NAME AS "tableName", COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLLATION_NAME AS collation, EXTRA AS extra
      FROM "information_schema".COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${join(names)}) ORDER BY TABLE_NAME, ORDINAL_POSITION`),
    reader.$queryRaw<Array<{ tableName: string; name: string; position: number | bigint; columnName: string; nonUnique: number | bigint; prefix: number | bigint | null; direction: string }>>(sql`
      SELECT TABLE_NAME AS "tableName", INDEX_NAME AS name, SEQ_IN_INDEX AS position, COLUMN_NAME AS "columnName",
        NON_UNIQUE AS "nonUnique", SUB_PART AS prefix, COLLATION AS direction FROM "information_schema".STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${join(names)}) ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`),
    reader.$queryRaw<Array<{ tableName: string; name: string; enforced: string; clause: string }>>(sql`
      SELECT t.TABLE_NAME AS "tableName", t.CONSTRAINT_NAME AS name, t.ENFORCED AS enforced, c.CHECK_CLAUSE AS clause
      FROM "information_schema".TABLE_CONSTRAINTS t JOIN "information_schema".CHECK_CONSTRAINTS c
        ON c.CONSTRAINT_SCHEMA = t.CONSTRAINT_SCHEMA AND c.CONSTRAINT_NAME = t.CONSTRAINT_NAME
      WHERE t.CONSTRAINT_SCHEMA = DATABASE() AND t.TABLE_NAME IN (${join(names)}) AND t.CONSTRAINT_TYPE = 'CHECK'
      ORDER BY t.TABLE_NAME, t.CONSTRAINT_NAME`),
    reader.$queryRaw<Array<{ tableName: string; name: string; position: number | bigint; columnName: string; targetTable: string; targetColumn: string; sameSchema: number | bigint; deleteRule: string; updateRule: string }>>(sql`
      SELECT k.TABLE_NAME AS "tableName", k.CONSTRAINT_NAME AS name, k.ORDINAL_POSITION AS position, k.COLUMN_NAME AS "columnName",
        k.REFERENCED_TABLE_NAME AS "targetTable", k.REFERENCED_COLUMN_NAME AS "targetColumn",
        (k.REFERENCED_TABLE_SCHEMA = DATABASE()) AS "sameSchema", r.DELETE_RULE AS "deleteRule", r.UPDATE_RULE AS "updateRule"
      FROM "information_schema".KEY_COLUMN_USAGE k JOIN "information_schema".REFERENTIAL_CONSTRAINTS r
        ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME
      WHERE k.CONSTRAINT_SCHEMA = DATABASE() AND k.TABLE_NAME IN (${join(names)}) AND k.REFERENCED_TABLE_NAME IS NOT NULL
      ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION`)
  ]);
  if (tables.length !== names.length || names.some(name => !tables.some(table => table.tableName === name))
    || tables.some(table => table.engine !== "InnoDB" || table.collation !== "utf8mb4_bin")) return;
  const expectedColumns: Record<string, Array<[string, string]>> = {
    crm_pipeline_versions: [["tenant_id", "varchar(36)"], ["version", "bigint unsigned"], ["definition", "json"]],
    crm_settings: [["tenant_id", "varchar(36)"], ["time_zone", "varchar(80)"], ["default_currency", "char(3)"], ["default_source_id", "varchar(36)"], ["sources", "json"], ["revision", "bigint unsigned"],
      ["pipeline_version", "bigint unsigned"], ["created_by", "varchar(36)"], ["updated_by", "varchar(36)"], ["created_at", "datetime(3)"], ["updated_at", "datetime(3)"]],
    crm_setting_operations: [["tenant_id", "varchar(36)"], ["operation_id", "varchar(36)"], ["actor_id", "varchar(36)"], ["fingerprint", "char(64)"], ["result", "json"]]
  };
  for (const [table, expected] of Object.entries(expectedColumns)) {
    const actual = columns.filter(column => column.tableName === table);
    if (actual.length !== expected.length || expected.some(([name, type], i) => {
      const column = actual[i];
      return column.name !== name || column.type !== type || column.nullable !== "NO" || column.extra !== ""
        || column.collation !== (/^(?:varchar|char)\(/.test(type) ? "utf8mb4_bin" : null);
    })) return;
  }
  const expectedIndexes: Array<[string, string, string[], number]> = [
    ["crm_pipeline_versions", "PRIMARY", ["tenant_id", "version"], 0],
    ["crm_settings", "PRIMARY", ["tenant_id"], 0],
    ["crm_settings", "crm_settings_pipeline", ["tenant_id", "pipeline_version"], 1],
    ["crm_setting_operations", "PRIMARY", ["tenant_id", "operation_id"], 0]
  ];
  for (const [table, name, expected, nonUnique] of expectedIndexes) {
    const actual = indexes.filter(index => index.tableName === table && index.name === name);
    if (actual.length !== expected.length || actual.some((index, i) => Number(index.position) !== i + 1 || index.columnName !== expected[i]
      || Number(index.nonUnique) !== nonUnique || index.prefix !== null || index.direction !== "A")) return;
  }
  if (indexes.some(index => Number(index.nonUnique) === 0 && !expectedIndexes.some(([table, name]) => index.tableName === table && index.name === name))) return;
  const expectedChecks = [
    ["crm_pipeline_versions", "crm_pipeline_version_valid", "version"],
    ["crm_settings", "crm_settings_revision_valid", "revision"],
    ["crm_settings", "crm_settings_pipeline_valid", "pipeline_version"]
  ];
  if (checks.length !== expectedChecks.length || expectedChecks.some(([table, name, field]) => {
    const check = checks.find(value => value.tableName === table && value.name === name);
    return !check || check.enforced !== "YES"
      || numericCheck(check.clause) !== JSON.stringify(["and", [">=", field, "1"], ["<=", field, "9007199254740991"]]);
  })) return;
  const expectedKeys: Array<[string, string, string[], string, string[]]> = [
    ["crm_settings", "crm_settings_pipeline_fk", ["tenant_id", "pipeline_version"], "crm_pipeline_versions", ["tenant_id", "version"]],
    ["crm_setting_operations", "crm_setting_operations_settings_fk", ["tenant_id"], "crm_settings", ["tenant_id"]]
  ];
  if (foreignKeys.length !== 3 || expectedKeys.some(([table, name, fields, target, targetFields]) => {
    const actual = foreignKeys.filter(key => key.tableName === table && key.name === name);
    return actual.length !== fields.length || actual.some((key, i) => Number(key.position) !== i + 1 || key.columnName !== fields[i]
      || key.targetTable !== target || key.targetColumn !== targetFields[i] || Number(key.sameSchema) !== 1
      || !["RESTRICT", "NO ACTION"].includes(key.deleteRule) || !["RESTRICT", "NO ACTION"].includes(key.updateRule));
  })) return;
  return { version: "0.1.0", observedAt: clock().toISOString(),
    sha256: createHash("sha256").update(JSON.stringify({ tables, columns, indexes, checks, foreignKeys },
      (_key, value) => typeof value === "bigint" ? value.toString() : value)).digest("hex") };
}

/** 停用不清空配置或历史；移除代码必须保留受权的配置、流程版本与原收据读取实现。 */
export async function readCrmRemoval(reader: Pick<CrmSqlTransaction, "$queryRaw">, tenantId?: string): Promise<CoreRemovalAssessment> {
  const tenant = tenantId === undefined ? undefined : CrmIdSchema.parse(tenantId);
  if (!await readCrmCurrentPhysicalData(reader)) return { blockers: [{ kind: "unknown", code: "crm_data_unavailable",
    message: "CRM 实际结构未核定，不能证明历史依赖已排空" }] };
  const where = tenant === undefined ? empty : sql`WHERE "tenant_id" = ${tenant}`;
  const rows = await reader.$queryRaw<Array<{ settings: number | bigint | boolean; pipelines: number | bigint | boolean; receipts: number | bigint | boolean }>>(sql`
    SELECT EXISTS(SELECT 1 FROM "crm_settings" ${where}) AS settings,
      EXISTS(SELECT 1 FROM "crm_pipeline_versions" ${where}) AS pipelines,
      EXISTS(SELECT 1 FROM "crm_setting_operations" ${where}) AS receipts`);
  if (rows.length !== 1 || [rows[0].settings, rows[0].pipelines, rows[0].receipts].some(value => ![true, false, 0, 1, 0n, 1n].includes(value)))
    throw new Error("CRM 移除依赖读取未返回完整存在性证据");
  const flag = (value: number | bigint | boolean) => value === true || value === 1 || value === 1n;
  const blockers: CoreRemovalAssessment["blockers"] = [];
  if (flag(rows[0].settings) || flag(rows[0].pipelines)) blockers.push({ kind: "history", code: "crm_configuration_retained", message: "存在 CRM 配置或历史流程版本，须保留受权读取实现" });
  if (flag(rows[0].receipts)) blockers.push({ kind: "history", code: "crm_receipts_retained", message: "存在 CRM 原操作收据，须保留原结果核对实现" });
  const business = await reader.$queryRaw<Array<{ customers: number | bigint; activities: number | bigint; tasks: number | bigint;
    contacts: number | bigint; contactReceipts: number | bigint; points: number | bigint;
    preferenceEvents: number | bigint; pointReceipts: number | bigint; attachments: number | bigint;
    attachmentReceipts: number | bigint; customerShares: number | bigint; customerShareReceipts: number | bigint;
    opportunities: number | bigint; opportunityEvents: number | bigint; opportunityReceipts: number | bigint; opportunityCloses: number | bigint; stakeholders: number | bigint; closeFiles: number | bigint; opportunityTasks: number | bigint; closeTasks: number | bigint; manualActivities: number | bigint; manualActivityVersions: number | bigint; manualActivityOperations: number | bigint;
    customerTasks: number | bigint; customerTaskVersions: number | bigint; customerTaskOperations: number | bigint; taskReminders: number | bigint;
    handoffOperations: number | bigint; handoffPreviews: number | bigint; opportunityProjections: number | bigint;
    leads: number | bigint; leadVersions: number | bigint; leadOperations: number | bigint;
    leadPoints: number | bigint; leadPreferences: number | bigint; leadPointOperations: number | bigint; leadRecordHandoffs: number | bigint;
    importBatches: number | bigint; importSources: number | bigint; importPreviews: number | bigint; importRows: number | bigint; importOperations: number | bigint;
    importExecutions: number | bigint; importExecutionRows: number | bigint; importControls: number | bigint; importAttempts: number | bigint; importRevisions: number | bigint;
    unfinishedImports: number | bigint; unknownImportRows: number | bigint;
    exportJobs: number | bigint; exportOperations: number | bigint; unfinishedExports: number | bigint; unknownExports: number | bigint;
    mergePreviews: number | bigint; mergeOperations: number | bigint; mergeResults: number | bigint; mergePointMappings: number | bigint; customerArchives: number | bigint;
    outreachTemplates: number | bigint; outreachTemplateVersions: number | bigint; outreachTemplateOperations: number | bigint; outreachTemplateUses: number | bigint;
    outreachRuns: number | bigint; outreachRunSteps: number | bigint; outreachRunVersions: number | bigint; outreachRunOperations: number | bigint;
    outreachRules: number | bigint; outreachRuleOperations: number | bigint; enabledOutreachRules: number | bigint;
    unfinishedOutreachRuns: number | bigint; unknownOutreachRuns: number | bigint;
    acquisitionPlans: number | bigint; acquisitionPublications: number | bigint; acquisitionCandidates: number | bigint;
    acquisitionReports: number | bigint; acquisitionVersions: number | bigint; acquisitionOperations: number | bigint;
    acquisitionAdmissions: number | bigint; pendingAcquisitionAdmissions: number | bigint; unfinishedAcquisitionPlans: number | bigint;
    acquisitionDiscoveries: number | bigint; acquisitionQueries: number | bigint; activeAcquisitionDiscoveries: number | bigint; unresolvedAcquisitionQueries: number | bigint }>>(sql`
    SELECT (SELECT COUNT(*)::int FROM "crm_customers" ${where}) AS customers,
      (SELECT COUNT(*)::int FROM "crm_activities" ${where}) AS activities,
      (SELECT COUNT(*)::int FROM "crm_followup_tasks" ${where}) AS tasks,
      (SELECT COUNT(*)::int FROM "crm_contact_relations" ${where}) AS contacts,
      (SELECT COUNT(*)::int FROM "crm_contact_operations" ${where}) AS "contactReceipts",
      (SELECT COUNT(*)::int FROM "crm_contact_points" ${where}) AS points,
      (SELECT COUNT(*)::int FROM "crm_contact_preference_events" ${where}) AS "preferenceEvents",
      (SELECT COUNT(*)::int FROM "crm_contact_point_operations" ${where}) AS "pointReceipts",
      (SELECT COUNT(*)::int FROM "crm_attachment_bindings" ${where}) AS attachments,
      (SELECT COUNT(*)::int FROM "crm_attachment_detach_operations" ${where}) AS "attachmentReceipts",
      (SELECT COUNT(*)::int FROM "crm_customer_shares" ${where}) AS "customerShares",
      (SELECT COUNT(*)::int FROM "crm_customer_share_operations" ${where}) AS "customerShareReceipts",
      (SELECT COUNT(*)::int FROM "crm_opportunities" ${where}) AS opportunities,
      (SELECT COUNT(*)::int FROM "crm_opportunity_stage_events" ${where}) AS "opportunityEvents",
      (SELECT COUNT(*)::int FROM "crm_opportunity_operations" ${where}) AS "opportunityReceipts",
      (SELECT COUNT(*)::int FROM "crm_opportunity_close_results" ${where}) AS "opportunityCloses",
      (SELECT COUNT(*)::int FROM "crm_opportunity_stakeholders" ${where}) AS stakeholders,
      (SELECT COUNT(*)::int FROM "crm_opportunity_close_files" ${where}) AS "closeFiles",
      (SELECT COUNT(*)::int FROM "crm_opportunity_tasks" ${where}) AS "opportunityTasks",
      (SELECT COUNT(*)::int FROM "crm_opportunity_close_tasks" ${where}) AS "closeTasks",
      (SELECT COUNT(*)::int FROM "crm_manual_activities" ${where}) AS "manualActivities",
      (SELECT COUNT(*)::int FROM "crm_manual_activity_versions" ${where}) AS "manualActivityVersions",
      (SELECT COUNT(*)::int FROM "crm_manual_activity_operations" ${where}) AS "manualActivityOperations",
      (SELECT COUNT(*)::int FROM "crm_customer_tasks" ${where}) AS "customerTasks",
      (SELECT COUNT(*)::int FROM "crm_customer_task_versions" ${where}) AS "customerTaskVersions",
      (SELECT COUNT(*)::int FROM "crm_customer_task_operations" ${where}) AS "customerTaskOperations",
      (SELECT COUNT(*)::int FROM "crm_task_reminders" ${where}) AS "taskReminders",
      (SELECT COUNT(*)::int FROM "crm_customer_handoff_operations" ${where}) AS "handoffOperations",
      (SELECT COUNT(*)::int FROM "crm_customer_handoff_previews" ${where}) AS "handoffPreviews",
      (SELECT COUNT(*)::int FROM "crm_opportunity_customer_access" ${where}) AS "opportunityProjections",
      (SELECT COUNT(*)::int FROM "crm_leads" ${where}) AS leads,
      (SELECT COUNT(*)::int FROM "crm_lead_versions" ${where}) AS "leadVersions",
      (SELECT COUNT(*)::int FROM "crm_lead_operations" ${where}) AS "leadOperations",
      (SELECT COUNT(*)::int FROM "crm_lead_contact_points" ${where}) AS "leadPoints",
      (SELECT COUNT(*)::int FROM "crm_lead_contact_preference_events" ${where}) AS "leadPreferences",
      (SELECT COUNT(*)::int FROM "crm_lead_contact_point_operations" ${where}) AS "leadPointOperations",
      (SELECT COUNT(*)::int FROM "crm_lead_conversion_previews" ${where}) AS "leadConversionPreviews",
      (SELECT COUNT(*)::int FROM "crm_lead_conversions" ${where}) AS "leadConversions",
      (SELECT COUNT(*)::int FROM "crm_lead_tasks" ${where}) AS "leadTasks",
      (SELECT COUNT(*)::int FROM "crm_lead_task_versions" ${where}) AS "leadTaskVersions",
      (SELECT COUNT(*)::int FROM "crm_lead_task_operations" ${where}) AS "leadTaskOperations",
      (SELECT COUNT(*)::int FROM "crm_lead_record_handoffs" ${where}) AS "leadRecordHandoffs",
      (SELECT COUNT(*)::int FROM "crm_import_batches" ${where}) AS "importBatches",
      (SELECT COUNT(*)::int FROM "crm_import_sources" ${where}) AS "importSources",
      (SELECT COUNT(*)::int FROM "crm_import_previews" ${where}) AS "importPreviews",
      (SELECT COUNT(*)::int FROM "crm_import_rows" ${where}) AS "importRows",
      (SELECT COUNT(*)::int FROM "crm_import_operations" ${where}) AS "importOperations",
      (SELECT COUNT(*)::int FROM "crm_import_executions" ${where}) AS "importExecutions",
      (SELECT COUNT(*)::int FROM "crm_import_execution_rows" ${where}) AS "importExecutionRows",
      (SELECT COUNT(*)::int FROM "crm_import_execution_controls" ${where}) AS "importControls",
      (SELECT COUNT(*)::int FROM "crm_import_row_attempts" ${where}) AS "importAttempts",
      (SELECT COUNT(*)::int FROM "crm_import_row_revisions" ${where}) AS "importRevisions",
      (SELECT COUNT(*)::int FROM "crm_import_executions" WHERE ${tenant === undefined ? empty : sql`"tenant_id"=${tenant} AND`} state<>'complete') AS "unfinishedImports",
      (SELECT COUNT(*)::int FROM "crm_import_execution_rows" WHERE ${tenant === undefined ? empty : sql`"tenant_id"=${tenant} AND`} state IN ('processing','unknown')) AS "unknownImportRows",
      (SELECT COUNT(*)::int FROM "crm_export_jobs" ${where}) AS "exportJobs",
      (SELECT COUNT(*)::int FROM "crm_export_operations" ${where}) AS "exportOperations",
      (SELECT COUNT(*)::int FROM "crm_export_jobs" WHERE ${tenant === undefined ? empty : sql`"tenant_id"=${tenant} AND`} state IN ('prepared','generating','unknown')) AS "unfinishedExports",
      (SELECT COUNT(*)::int FROM "crm_export_jobs" WHERE ${tenant === undefined ? empty : sql`"tenant_id"=${tenant} AND`} state IN ('generating','unknown') AND (value #> '{dispatch}') IS NOT NULL) AS "unknownExports",
      (SELECT COUNT(*)::int FROM "crm_customer_merge_previews" ${where}) AS "mergePreviews",
      (SELECT COUNT(*)::int FROM "crm_customer_merge_operations" ${where}) AS "mergeOperations",
      (SELECT COUNT(*)::int FROM "crm_customer_merge_results" ${where}) AS "mergeResults",
      (SELECT COUNT(*)::int FROM "crm_customer_merge_point_mappings" ${where}) AS "mergePointMappings",
      (SELECT COUNT(*)::int FROM "crm_customer_archive_events" ${where}) AS "customerArchives",
      (SELECT COUNT(*)::int FROM "crm_first_followup_rules" ${where}) AS "automationRules",
      (SELECT COUNT(*)::int FROM "crm_automation_operations" ${where}) AS "automationReceipts",
      (SELECT COUNT(*)::int FROM "crm_first_followup_effects" ${where}) AS "firstFollowupEffects",
      (SELECT COUNT(*)::int FROM "crm_automation_execution_operations" ${where}) AS "automationExecutionOperations",
      (SELECT COUNT(*)::int FROM "crm_outreach_intents" ${where}) AS "outreachIntents",
      (SELECT COUNT(*)::int FROM "crm_outreach_versions" ${where}) AS "outreachVersions",
      (SELECT COUNT(*)::int FROM "crm_outreach_operations" ${where}) AS "outreachOperations",
      (SELECT COUNT(*)::int FROM "crm_outreach_controls" ${where}) AS "outreachControls",
      (SELECT COUNT(*)::int FROM "crm_outreach_control_versions" ${where}) AS "outreachControlVersions",
      (SELECT COUNT(*)::int FROM "crm_outreach_control_operations" ${where}) AS "outreachControlOperations",
      (SELECT COUNT(*)::int FROM "crm_outreach_deliveries" ${where}) AS "outreachDeliveries",
      (SELECT COUNT(*)::int FROM "crm_outreach_delivery_operations" ${where}) AS "outreachDeliveryOperations",
      (SELECT COUNT(*)::int FROM "crm_outreach_templates" ${where}) AS "outreachTemplates",
      (SELECT COUNT(*)::int FROM "crm_outreach_template_versions" ${where}) AS "outreachTemplateVersions",
      (SELECT COUNT(*)::int FROM "crm_outreach_template_operations" ${where}) AS "outreachTemplateOperations",
      (SELECT COUNT(*)::int FROM "crm_outreach_template_uses" ${where}) AS "outreachTemplateUses",
      (SELECT COUNT(*)::int FROM "crm_outreach_runs" ${where}) AS "outreachRuns",
      (SELECT COUNT(*)::int FROM "crm_outreach_run_steps" ${where}) AS "outreachRunSteps",
      (SELECT COUNT(*)::int FROM "crm_outreach_run_versions" ${where}) AS "outreachRunVersions",
      (SELECT COUNT(*)::int FROM "crm_outreach_run_operations" ${where}) AS "outreachRunOperations",
      (SELECT COUNT(*)::int FROM "crm_outreach_rule_requests" ${where}) AS "outreachRules",
      (SELECT COUNT(*)::int FROM "crm_outreach_rule_operations" ${where}) AS "outreachRuleOperations",
      (SELECT COUNT(*)::int FROM "crm_outreach_feedback" ${where}) AS "outreachFeedback",
      (SELECT COUNT(*)::int FROM "crm_outreach_feedback_pending" ${where}) AS "pendingOutreachFeedback",
      (SELECT COUNT(*)::int FROM "crm_acquisition_plans" ${where}) AS "acquisitionPlans",
      (SELECT COUNT(*)::int FROM "crm_acquisition_publications" ${where}) AS "acquisitionPublications",
      (SELECT COUNT(*)::int FROM "crm_acquisition_candidates" ${where}) AS "acquisitionCandidates",
      (SELECT COUNT(*)::int FROM "crm_acquisition_reports" ${where}) AS "acquisitionReports",
      (SELECT COUNT(*)::int FROM "crm_acquisition_versions" ${where}) AS "acquisitionVersions",
      (SELECT COUNT(*)::int FROM "crm_acquisition_operations" ${where}) AS "acquisitionOperations",
      (SELECT COUNT(*)::int FROM "crm_acquisition_discoveries" ${where}) AS "acquisitionDiscoveries",
      (SELECT COUNT(*)::int FROM "crm_acquisition_discovery_queries" ${where}) AS "acquisitionQueries",
      (SELECT COUNT(*)::int FROM "crm_acquisition_discoveries" ${where} ${tenant === undefined ? sql`WHERE` : sql`AND`} "active_plan_id" IS NOT NULL) AS "activeAcquisitionDiscoveries",
      (SELECT COUNT(*)::int FROM "crm_acquisition_discovery_queries" ${where} ${tenant === undefined ? sql`WHERE` : sql`AND`} state IN ('issued','unknown','received')) AS "unresolvedAcquisitionQueries",
      (SELECT COUNT(*)::int FROM "crm_acquisition_admissions" ${where}) AS "acquisitionAdmissions",
      (SELECT COUNT(*)::int FROM "crm_acquisition_admissions" ${where} ${tenant === undefined ? sql`WHERE` : sql`AND`} state='pending') AS "pendingAcquisitionAdmissions",
      (SELECT COUNT(*)::int FROM "crm_acquisition_plans" ${where} ${tenant === undefined ? sql`WHERE` : sql`AND`} state IN ('draft','published','running','paused')) AS "unfinishedAcquisitionPlans",
      (SELECT COUNT(*)::int FROM "crm_outreach_rule_requests" ${where} ${tenant === undefined ? sql`WHERE` : sql`AND`} enabled=TRUE) AS "enabledOutreachRules",
      (SELECT COUNT(*)::int FROM "crm_outreach_runs" ${where} ${tenant === undefined ? sql`WHERE` : sql`AND`} state IN ('running','waiting_approval','paused','requires_review')) AS "unfinishedOutreachRuns",
      (SELECT COUNT(*)::int FROM "crm_outreach_runs" ${where} ${tenant === undefined ? sql`WHERE` : sql`AND`} state='requires_review') AS "unknownOutreachRuns"`);
  if (business.length !== 1) throw new Error("CRM业务依赖读取不完整");
  if (Object.values(business[0]).some(count => count > 0))
    blockers.push({ kind: "history", code: "crm_business_retained", message: "存在客户、联系人关系或服务跟进的原数据，须保留受权读取实现" });
  if (business[0].unfinishedImports > 0) blockers.push({ kind: "job", code: "crm_import_unfinished", message: "存在未结束的原导入委托，须保留停止与原行恢复实现" });
  if (business[0].unknownImportRows > 0) blockers.push({ kind: "unknown", code: "crm_import_unresolved", message: "存在处理中或未知导入行，不能证明原领域操作已核定" });
  if (business[0].unfinishedExports > 0) blockers.push({ kind: "job", code: "crm_export_unfinished", message: "存在未结束的原导出任务，须保留停止与原文件核对实现" });
  if (business[0].unknownExports > 0) blockers.push({ kind: "unknown", code: "crm_export_unresolved", message: "存在已派发且尚未核定的导出文件，不能据取消或过期判定未上传" });
  if (business[0].unfinishedOutreachRuns > 0) blockers.push({ kind: "job", code: "crm_outreach_run_unfinished", message: "存在未结束的有限触达委托，须保留持久停止及原步骤核对" });
  if (business[0].unfinishedAcquisitionPlans > 0) blockers.push({ kind: "job", code: "crm_acquisition_plan_unfinished", message: "存在未结束的获客计划，须保留停止及原来源结果核对" });
  if (business[0].pendingAcquisitionAdmissions > 0) blockers.push({ kind: "job", code: "crm_acquisition_admission_pending", message: "存在原待分配或待核候选，须先处理或明确取消接纳意图" });
  if (business[0].activeAcquisitionDiscoveries > 0) blockers.push({ kind: "job", code: "crm_acquisition_discovery_active", message: "存在活动发现委托，须保留持久停止与原页结果处理" });
  if (business[0].unresolvedAcquisitionQueries > 0) blockers.push({ kind: "unknown", code: "crm_acquisition_discovery_unresolved", message: "原发现查询尚未核定或接纳，不能按租约、停用或超时推定没有消耗" });
  if (business[0].enabledOutreachRules > 0) blockers.push({ kind: "job", code: "crm_outreach_rule_enabled", message: "存在原公共触达规则的期间委托，须先停用并保留原结果" });
  if (business[0].unknownOutreachRuns > 0) blockers.push({ kind: "unknown", code: "crm_outreach_run_unresolved", message: "有限触达仍有原派发待核对，不能按租约或停用推定未发送" });
  const segments = await reader.$queryRaw<Array<{ segments: number | bigint; versions: number | bigint; members: number | bigint;
    evaluations: number | bigint; receipts: number | bigint; enabled: number | bigint }>>(sql`SELECT
    (SELECT COUNT(*)::int FROM "crm_customer_segments" ${where}) AS segments,
    (SELECT COUNT(*)::int FROM "crm_customer_segment_versions" ${where}) AS versions,
    (SELECT COUNT(*)::int FROM "crm_customer_segment_members" ${where}) AS members,
    (SELECT COUNT(*)::int FROM "crm_customer_segment_evaluations" ${where}) AS evaluations,
    (SELECT COUNT(*)::int FROM "crm_customer_segment_operations" ${where}) AS receipts,
    (SELECT COUNT(*)::int FROM "crm_customer_segments" ${tenant === undefined ? sql`WHERE state='active'` : sql`WHERE "tenant_id"=${tenant} AND state='active'`}) AS enabled`);
  if (segments.length !== 1 || Object.values(segments[0]).some(value => !Number.isSafeInteger(Number(value)) || Number(value) < 0))
    throw new Error("CRM分群依赖读取不完整");
  if (Object.values(segments[0]).some(value => Number(value) > 0)) blockers.push({ kind: "history", code: "crm_segment_retained",
    message: "存在原分群发布、入退组或计算收据，须保留受权读取实现" });
  if (Number(segments[0].enabled) > 0) blockers.push({ kind: "job", code: "crm_segment_enabled", message: "存在活动维护分群委托，须先停用并保留原结果" });
  const maintenance = await reader.$queryRaw<Array<Record<string, number | bigint>>>(sql`SELECT
    (SELECT COUNT(*)::int FROM "crm_maintenance_recipes" ${where}) AS recipes,
    (SELECT COUNT(*)::int FROM "crm_maintenance_recipe_versions" ${where}) AS versions,
    (SELECT COUNT(*)::int FROM "crm_maintenance_operations" ${where}) AS receipts,
    (SELECT COUNT(*)::int FROM "crm_maintenance_evaluations" ${where}) AS evaluations,
    (SELECT COUNT(*)::int FROM "crm_maintenance_triggers" ${where}) AS triggers,
    (SELECT COUNT(*)::int FROM "crm_maintenance_effects" ${where}) AS effects,
    (SELECT COUNT(*)::int FROM "crm_maintenance_due_dates" ${where}) AS dates,
    (SELECT COUNT(*)::int FROM "crm_maintenance_due_date_versions" ${where}) AS "dateVersions",
    (SELECT COUNT(*)::int FROM "crm_maintenance_due_date_operations" ${where}) AS "dateReceipts",
    (SELECT COUNT(*)::int FROM "crm_maintenance_takeovers" ${where}) AS takeovers,
    (SELECT COUNT(*)::int FROM "crm_maintenance_takeover_versions" ${where}) AS "takeoverVersions",
    (SELECT COUNT(*)::int FROM "crm_maintenance_resume_previews" ${where}) AS "resumePreviews",
    (SELECT COUNT(*)::int FROM "crm_maintenance_takeovers" ${tenant === undefined ? sql`WHERE state='held'` : sql`WHERE "tenant_id"=${tenant} AND state='held'`}) AS held,
    (SELECT COUNT(*)::int FROM "crm_maintenance_recipes" ${tenant === undefined ? sql`WHERE state='active'` : sql`WHERE "tenant_id"=${tenant} AND state='active'`}) AS enabled`);
  if (maintenance.length !== 1 || Object.values(maintenance[0]).some(value => !Number.isSafeInteger(Number(value)) || Number(value) < 0)) throw new Error("CRM维护依赖读取不完整");
  if (Object.values(maintenance[0]).some(value => Number(value) > 0)) blockers.push({ kind: "history", code: "crm_maintenance_retained", message: "存在原维护配方、触发、到期依据或收据，须保留受权读取实现" });
  if (Number(maintenance[0].enabled) > 0) blockers.push({ kind: "job", code: "crm_maintenance_enabled", message: "存在活动维护触发委托，须先停用并保留原结果" });
  if (Number(maintenance[0].held) > 0) blockers.push({ kind: "job", code: "crm_maintenance_taken_over", message: "存在持久人工接管范围，须保留停止事实、受权恢复和原控制历史" });
  const goals = await reader.$queryRaw<Array<Record<string, bigint | number>>>(sql`SELECT
    (SELECT COUNT(*)::int FROM "crm_agent_goals" ${where}) AS goals,
    (SELECT COUNT(*)::int FROM "crm_agent_goal_versions" ${where}) AS versions,
    (SELECT COUNT(*)::int FROM "crm_agent_goal_operations" ${where}) AS receipts,
    (SELECT COUNT(*)::int FROM "crm_agent_research_tasks" ${where}) AS "researchTasks"`);
  if (goals.length !== 1 || Object.values(goals[0]).some(value => !Number.isSafeInteger(Number(value)) || Number(value) < 0))
    throw new Error("CRM Agent目标依赖读取不完整");
  if (Object.values(goals[0]).some(value => Number(value) > 0)) blockers.push({ kind: "history", code: "crm_agent_goal_retained",
    message: "存在原Agent目标、候选计划版本或收据，须保留当前获权读取及原结果实现" });
  if (Number(goals[0].researchTasks) > 0) blockers.push({ kind: "unknown", code: "crm_agent_research_task_unobserved",
    message: "存在原公共研究Task关联，当前移除观察未核原AI运行及结果，不能推定已排空或删除恢复入口" });
  const automated = await crmPlatformData(reader).readPlatformFact7<Array<{ total: bigint | number; unresolved: bigint | number }>>([tenant === undefined, tenant]);
  if (automated.length !== 1 || [automated[0].total, automated[0].unresolved].some(value => !Number.isSafeInteger(Number(value)) || Number(value) < 0))
    throw new Error("CRM自动化依赖读取不完整");
  if (Number(automated[0].total)) blockers.push({ kind: "job", code: "crm_automation_unfinished", message: "存在未结束的原CRM自动跟进，须保留原执行与恢复实现" });
  if (Number(automated[0].unresolved)) blockers.push({ kind: "unknown", code: "crm_automation_unresolved", message: "存在已派发且尚未核定的CRM动作，不能根据停用或租约过期判定未执行" });
  return { blockers };
}
