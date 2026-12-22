/** 企业能力配置复用 SystemParameterSet；当前配置、不可变原操作和 OperationLog 同事务保存。
 * 不保存业务执行账。调用方先持原租户/主体锁；失应答只查原操作，不换键重做。 */
import { randomUUID } from "node:crypto";
import { join, sqltag as sql } from "@prisma/client/runtime/library";
import { CoreAccessError } from "@rental-os/core-host";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { CoreAiConfigurationCursorSchema, CoreAiConfigurationListQuerySchema, CoreAiConfigurationSummarySchema,
  CoreAiTenantConfigurationSchema, type CoreAiPresetReference, type CoreAiTenantConfiguration,
  type ChangeCoreAiTenantConfiguration } from "@rental-os/core-contracts/ai";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";

type Row = { id: string; tenantId: string; module: string; versionNo: number; status: string; content: unknown; operator: string | null };
type Receipt = { actor: CorePrincipal; fingerprint: string; configuration: CoreAiTenantConfiguration };
const referenceOf = (value: CoreAiPresetReference) => ({ coreId: value.coreId, presetId: value.presetId, templateVersion: value.templateVersion });
const referenceKey = (value: CoreAiPresetReference) => JSON.stringify(referenceOf(value));
const object = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const decode = (value: unknown) => typeof value === "string" ? JSON.parse(value) as unknown : value;
const unavailable = () => new CoreAccessError("core_unavailable", "工作能力配置记录缺失、损坏或归属不符");
export const coreAiConfigurationFingerprint = (actor: CorePrincipal, input: ChangeCoreAiTenantConfiguration) =>
  requestFingerprint({ actor, input });

/** 只在一个原数据库事务内使用；shared=true 的实例永远不能写入。 */
export class CoreAiConfigurationStore {
  private readonly module: string;
  private readonly currentId: string;
  constructor(private readonly transaction: CoreHostSqlTransaction, private readonly actor: CorePrincipal,
    private readonly reference: CoreAiPresetReference, private readonly shared: boolean) {
    this.module = `core-ai-configuration:${requestFingerprint(referenceOf(reference))}`;
    this.currentId = `aicc_${requestFingerprint([actor.tenantId, this.module])}`;
  }

  private receiptId(operationId: string) {
    // 精确定位原键，避免每次重读扫描历次 JSON 收据，也不受数据库字符串排序规则影响。
    return `aicr_${requestFingerprint([this.actor.tenantId, this.module, operationId])}`;
  }

  private own(row: Row, id: string, status: string): boolean {
    return row.id === id && row.tenantId === this.actor.tenantId && row.module === this.module && row.status === status;
  }

  private configuration(value: unknown): CoreAiTenantConfiguration {
    const parsed = CoreAiTenantConfigurationSchema.parse(value);
    if (parsed.coreId !== this.reference.coreId || parsed.presetId !== this.reference.presetId
      || parsed.templateVersion !== this.reference.templateVersion) throw unavailable();
    return parsed;
  }

  /** 有界目录只读当前模板的配置，避免每个模板重复查询；缺失配置永远不显示为已启用。
   * 不创建或修复记录，缺当前行的历史完整性仍由管理/执行原读取器检查。 */
  static async currentForTemplates(transaction: CoreHostSqlTransaction, actor: CorePrincipal, references: readonly CoreAiPresetReference[]) {
    if (references.length > 64) throw unavailable();
    const stores = new Map(references.map(reference => {
      const store = new CoreAiConfigurationStore(transaction, actor, reference, true);
      return [store.module, store] as const;
    }));
    if (stores.size !== references.length) throw unavailable();
    const result = new Map<string, CoreAiTenantConfiguration>();
    if (!stores.size) return result;
    const rows = await transaction.$queryRaw<Row[]>(sql`
      SELECT "id","tenantId","module","versionNo","status","content","operator" FROM "SystemParameterSet"
      WHERE "tenantId"=${actor.tenantId} AND "module" IN (${join([...stores.keys()])}) AND "versionNo"=1
      ORDER BY "module" FOR SHARE`);
    if (!Array.isArray(rows) || rows.length > stores.size) throw unavailable();
    for (const row of rows) {
      try {
        const store = stores.get(row.module);
        if (!store || row.versionNo !== 1 || !store.own(row, store.currentId, "effective") || result.has(row.module)) throw unavailable();
        result.set(row.module, store.configuration(decode(row.content)));
      } catch { throw unavailable(); }
    }
    return new Map([...stores.values()].map(store => [referenceKey(store.reference), result.get(store.module)] as const));
  }

  /** 沿原租户/主体读锁分页查当前配置；不要求模板仍在目录，也不读取人员名单到响应。 */
  static async list(transaction: CoreHostSqlTransaction, actor: CorePrincipal, value: unknown) {
    const query = CoreAiConfigurationListQuerySchema.parse(value), after = query.after ?? "", limit = query.limit + 1;
    const rows = await transaction.$queryRaw<Row[]>`
      SELECT "id","tenantId","module","versionNo","status","content","operator" FROM "SystemParameterSet"
      WHERE "tenantId"=${actor.tenantId} AND "module" LIKE 'core-ai-configuration:%' AND "versionNo"=1
        AND "id">${after} ORDER BY "id" LIMIT ${limit} FOR SHARE`;
    if (!Array.isArray(rows) || rows.length > limit) throw unavailable();
    let previous = after;
    const configurations = rows.map(row => {
      try {
        CoreAiConfigurationCursorSchema.parse(row.id);
        if (row.id <= previous) throw unavailable();
        previous = row.id;
        const configuration = CoreAiTenantConfigurationSchema.parse(decode(row.content));
        const store = new CoreAiConfigurationStore(transaction, actor, referenceOf(configuration), true);
        if (row.versionNo !== 1 || !store.own(row, store.currentId, "effective")) throw unavailable();
        const { coreId, presetId, templateVersion, enabled, revision } = configuration;
        return CoreAiConfigurationSummarySchema.parse({ coreId, presetId, templateVersion, enabled, revision });
      } catch { throw unavailable(); }
    });
    return { configurations: configurations.slice(0, query.limit),
      nextCursor: rows.length > query.limit ? rows[query.limit - 1].id : null };
  }

  async current(): Promise<CoreAiTenantConfiguration | undefined> {
    const rows = this.shared ? await this.transaction.$queryRaw<Row[]>`
      SELECT "id", "tenantId", "module", "versionNo", "status", "content", "operator" FROM "SystemParameterSet"
      WHERE "tenantId"=${this.actor.tenantId} AND "module"=${this.module} AND "versionNo"=1 FOR SHARE`
      : await this.transaction.$queryRaw<Row[]>`
      SELECT "id", "tenantId", "module", "versionNo", "status", "content", "operator" FROM "SystemParameterSet"
      WHERE "tenantId"=${this.actor.tenantId} AND "module"=${this.module} AND "versionNo"=1 FOR UPDATE`;
    if (!Array.isArray(rows) || rows.length > 1) throw unavailable();
    if (!rows.length) {
      const orphaned = await this.transaction.$queryRaw<Array<{ id: string }>>`
        SELECT "id" FROM "SystemParameterSet" WHERE "tenantId"=${this.actor.tenantId} AND "module"=${this.module}
          AND "versionNo">1 LIMIT 1 FOR SHARE`;
      if (!Array.isArray(orphaned) || orphaned.length) throw unavailable();
      return undefined;
    }
    try {
      if (!this.own(rows[0], this.currentId, "effective") || rows[0].versionNo !== 1) throw unavailable();
      return this.configuration(decode(rows[0].content));
    } catch { throw unavailable(); }
  }

  async operation(operationId: string): Promise<Receipt | undefined> {
    const id = this.receiptId(operationId);
    const rows = await this.transaction.$queryRaw<Row[]>`
      SELECT "id", "tenantId", "module", "versionNo", "status", "content", "operator" FROM "SystemParameterSet"
      WHERE "id"=${id} AND "tenantId"=${this.actor.tenantId} AND "module"=${this.module} FOR SHARE`;
    if (!Array.isArray(rows) || rows.length > 1) throw unavailable();
    if (!rows.length) return undefined;
    try {
      const row = rows[0], content = decode(row.content);
      if (!this.own(row, id, "archived") || !object(content) || Object.keys(content).length !== 3
        || !object(content.actor) || Object.keys(content.actor).length !== 3
        || content.actor.tenantId !== this.actor.tenantId || content.actor.subjectId !== this.actor.subjectId
        || content.actor.audience !== this.actor.audience || row.operator !== this.actor.subjectId) throw unavailable();
      const configuration = this.configuration(content.configuration);
      if (configuration.operationId !== operationId || row.versionNo !== configuration.revision + 1) throw unavailable();
      const { revision, templateDigest: _digest, ...fields } = configuration;
      const fingerprint = coreAiConfigurationFingerprint(this.actor, { ...fields, expectedRevision: revision - 1 });
      if (content.fingerprint !== fingerprint) throw unavailable();
      return { actor: { ...this.actor }, fingerprint, configuration };
    } catch { throw new CoreAccessError("operation_conflict", "原配置操作不属于当前主体，或原收据无法核定"); }
  }

  async save(current: CoreAiTenantConfiguration | undefined, input: ChangeCoreAiTenantConfiguration, templateDigest: string) {
    if (this.shared) throw new CoreAccessError("denied", "配置读取不能改写原状态");
    const { expectedRevision, ...fields } = input;
    if ((current?.revision ?? 0) !== expectedRevision) throw new CoreAccessError("revision_conflict", "工作能力配置已变化，请重新读取");
    if (current?.operationId === input.operationId || await this.operation(input.operationId))
      throw new CoreAccessError("operation_conflict", "原操作已占用或原收据缺失，不能重复写入");
    const configuration = this.configuration({ ...fields, revision: expectedRevision + 1, templateDigest });
    const receipt: Receipt = { actor: { ...this.actor }, fingerprint: coreAiConfigurationFingerprint(this.actor, input), configuration };
    const changed = current ? await this.transaction.$executeRaw`
      UPDATE "SystemParameterSet" SET "content"=CAST(${JSON.stringify(configuration)} AS JSONB), "operator"=${this.actor.subjectId},
        "effectiveAt"=(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'), "updatedAt"=(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')
      WHERE "id"=${this.currentId} AND "tenantId"=${this.actor.tenantId} AND "module"=${this.module} AND "versionNo"=1
        AND "status"='effective' AND "content"=CAST(${JSON.stringify(current)} AS JSONB)`
      : await this.transaction.$executeRaw`
      INSERT INTO "SystemParameterSet" ("id","tenantId","module","versionNo","status","content","operator","effectiveAt","createdAt","updatedAt")
      VALUES (${this.currentId},${this.actor.tenantId},${this.module},1,'effective',CAST(${JSON.stringify(configuration)} AS JSONB),
        ${this.actor.subjectId},(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
    if (changed !== 1) throw new CoreAccessError("revision_conflict", "工作能力配置比较更新失败");
    const recorded = await this.transaction.$executeRaw`
      INSERT INTO "SystemParameterSet" ("id","tenantId","module","versionNo","status","content","operator","effectiveAt","createdAt","updatedAt")
      VALUES (${this.receiptId(input.operationId)},${this.actor.tenantId},${this.module},${configuration.revision + 1},'archived',
        CAST(${JSON.stringify(receipt)} AS JSONB),${this.actor.subjectId},(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
    if (recorded !== 1) throw new CoreAccessError("operation_conflict", "工作能力配置原收据未唯一保存");
    const detail = JSON.stringify({ operator: this.actor.subjectId, targetType: "core-ai-configuration", targetId: this.currentId,
      metadata: { ...referenceOf(input), operationId: input.operationId, revision: configuration.revision,
        fingerprint: receipt.fingerprint, enabled: input.enabled } });
    const audited = await this.transaction.$executeRaw`
      INSERT INTO "OperationLog" ("id","tenantId","userId","action","detail","createdAt")
      VALUES (${randomUUID()},${this.actor.tenantId},${this.actor.subjectId},${"core.ai-configuration.changed"},CAST(${detail} AS JSONB),(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
    if (audited !== 1) throw unavailable();
    return configuration;
  }
}
