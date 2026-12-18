/** 持久人工接管及原范围证据，不另建运行/发送账。恢复预览只保存当前修订与候选摘要，不保存客户名单。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmMaintenancePublicationSchema, CrmMaintenanceTakeoverSchema, CrmMaintenanceResumeObservationSchema,
  type CrmMaintenanceRecipe, type CrmMaintenancePublication, type CrmMaintenanceTakeover, type CrmMaintenanceResumeObservation } from "./maintenance-contracts";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export const crmMaintenanceTakeoverScope = (publication: CrmMaintenancePublication) => ({ version: publication.version,
  definitionHash: publication.definitionHash, ruleId: publication.ruleId, ruleVersion: publication.ruleVersion, ruleHash: publication.ruleHash });
export class PostgresCrmMaintenanceControls {
  constructor(readonly tx: CoreHostSqlTransaction, readonly tenantId: string, readonly ownerId: string) {}
  private checked(input: unknown) {
    const value = CrmMaintenanceTakeoverSchema.parse(json(input)), resumed = value.state === "resumed";
    if (value.ownerId !== this.ownerId || value.takenBy !== this.ownerId || value.revision !== (resumed ? 2 : 1)
      || ![value.takenAt, value.until, ...(value.resumedAt ? [value.resumedAt] : [])].every(at => new Date(at).toISOString() === at)
      || Date.parse(value.until) <= Date.parse(value.takenAt)
      || resumed !== (value.resumedAt !== undefined) || resumed !== (value.resumedBy !== undefined)
      || resumed !== (value.resumedVersion !== undefined) || resumed !== (value.resumedPublicationHash !== undefined)
      || resumed !== (value.resumeReason !== undefined)
      || resumed && (value.resumedBy !== this.ownerId || value.resumedAt! < value.takenAt || value.resumedVersion! <= value.scope.version))
      throw new CrmError("state_conflict", "人工接管的处理人、期限或恢复证据不一致");
    return value;
  }
  private heldValues(value: CrmMaintenanceTakeover) {
    const { resumedAt: _at, resumedBy: _by, resumedVersion: _version, resumedPublicationHash: _hash, resumeReason: _reason, ...original } = value;
    return { ...original, revision: 1, state: "held" };
  }
  private async publication(recipeId: string, version: number) {
    const [row] = await this.tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_maintenance_recipe_versions"
      WHERE "tenant_id"=${this.tenantId} AND "recipe_id"=${recipeId} AND version=${version}`;
    if (!row) throw new CrmError("state_conflict", "人工接管缺少原维护发布证据");
    const value = CrmMaintenancePublicationSchema.parse(json(row.value));
    if (value.recipeId !== recipeId || value.version !== version || value.publishedBy !== this.ownerId
      || value.definitionHash !== requestFingerprint(value.definition)) throw new CrmError("state_conflict", "人工接管引用的原发布不一致");
    return value;
  }
  async assertScope(value: CrmMaintenanceTakeover) {
    if (requestFingerprint(crmMaintenanceTakeoverScope(await this.publication(value.recipeId, value.scope.version))) !== requestFingerprint(value.scope))
      throw new CrmError("state_conflict", "人工接管范围与原不可变发布不同");
    if (value.state === "resumed" && requestFingerprint(await this.publication(value.recipeId, value.resumedVersion!)) !== value.resumedPublicationHash)
      throw new CrmError("state_conflict", "人工恢复缺少原新版本发布证据");
  }
  async read(id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ recipeId: string; revision: number | bigint; state: string; value: unknown }>>`
      SELECT "recipe_id" AS "recipeId",revision,state,value FROM "crm_maintenance_takeovers"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND id=${id} FOR UPDATE`;
    if (!row) throw new CrmError("state_conflict", "原人工接管事实不可核定");
    const value = this.checked(row.value);
    if (value.id !== id || value.recipeId !== row.recipeId || value.revision !== Number(row.revision) || value.state !== row.state)
      throw new CrmError("state_conflict", "原人工接管持久修订不一致");
    const history = await this.tx.$queryRaw<Array<{ revision: number | bigint; value: unknown }>>`SELECT revision,value FROM "crm_maintenance_takeover_versions"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND "recipe_id"=${value.recipeId} AND "takeover_id"=${id} ORDER BY revision LIMIT 3`;
    if (history.length !== value.revision || history.some((entry, index) => Number(entry.revision) !== index + 1)
      || requestFingerprint(this.checked(history[0].value)) !== requestFingerprint(this.heldValues(value))
      || requestFingerprint(this.checked(history[history.length - 1].value)) !== requestFingerprint(value))
      throw new CrmError("state_conflict", "原人工控制事实与不可变历史不同");
    await this.assertScope(value); return value;
  }
  async assertRecipe(recipe: CrmMaintenanceRecipe) {
    if (!recipe.takeover) return;
    const value = await this.read(recipe.takeover.id);
    if (value.recipeId !== recipe.id || value.revision !== recipe.takeover.revision || value.state !== recipe.takeover.state
      || !recipe.publication || value.state === "held" && (recipe.state !== "paused" || requestFingerprint(value.scope) !== requestFingerprint(crmMaintenanceTakeoverScope(recipe.publication)))
      || value.state === "resumed" && value.resumedVersion! > recipe.publication.version)
      throw new CrmError("state_conflict", "维护配方与原人工接管屏障不同");
    return value;
  }
  async save(previous: CrmMaintenanceTakeover | undefined, input: CrmMaintenanceTakeover) {
    const value = this.checked(input);
    if (previous) {
      if (previous.state !== "held" || value.state !== "resumed" || requestFingerprint(this.heldValues(value)) !== requestFingerprint(previous)
        || requestFingerprint(await this.read(previous.id)) !== requestFingerprint(previous)) throw new CrmError("revision_conflict", "恢复不能改写原接管人、范围或原因");
    } else {
      if (value.state !== "held") throw new CrmError("state_conflict", "人工接管须先形成停止事实");
      const [count] = await this.tx.$queryRaw<Array<{ total: number | bigint }>>`SELECT COUNT(*)::int AS total FROM "crm_maintenance_takeovers"
        WHERE "tenant_id"=${this.tenantId} AND "recipe_id"=${value.recipeId} AND "owner_id"=${this.ownerId}`;
      if (Number(count?.total ?? 0) >= 500) throw new CrmError("state_conflict", "该维护配方人工控制历史已达保留上限");
    }
    await this.assertScope(value);
    const changed = previous ? await this.tx.$executeRaw`UPDATE "crm_maintenance_takeovers" SET revision=2,state='resumed',value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND id=${value.id} AND "recipe_id"=${value.recipeId} AND revision=1 AND state='held'`
      : await this.tx.$executeRaw`INSERT INTO "crm_maintenance_takeovers" ("tenant_id",id,"recipe_id","owner_id",revision,state,value)
        VALUES (${this.tenantId},${value.id},${value.recipeId},${this.ownerId},1,'held',CAST(${JSON.stringify(value)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("revision_conflict", "人工控制提交前已变化");
    await this.tx.$executeRaw`INSERT INTO "crm_maintenance_takeover_versions" ("tenant_id","takeover_id","recipe_id","owner_id",revision,"recorded_at",value)
      VALUES (${this.tenantId},${value.id},${value.recipeId},${this.ownerId},${value.revision},(CAST(${new Date(value.resumedAt ?? value.takenAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
  }
  async history(recipeId: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; revision: number | bigint; value: unknown }>>`
      SELECT "takeover_id" AS id,revision,value FROM "crm_maintenance_takeover_versions"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND "recipe_id"=${recipeId}
      ORDER BY "recorded_at" DESC,"takeover_id" DESC,revision DESC LIMIT 1001`;
    if (rows.length > 1000) throw new CrmError("state_conflict", "人工接管历史不能完整核定");
    const values: CrmMaintenanceTakeover[] = [];
    for (const row of rows) {
      const value = this.checked(row.value);
      if (value.recipeId !== recipeId || value.id !== row.id || value.revision !== Number(row.revision)) throw new CrmError("state_conflict", "原人工控制历史不一致");
      await this.assertScope(value); values.push(value);
    }
    return values;
  }
  async preview(input: CrmMaintenanceResumeObservation) {
    const value = CrmMaintenanceResumeObservationSchema.parse(input);
    if (value.ownerId !== this.ownerId || new Date(value.observedAt).toISOString() !== value.observedAt || new Date(value.expiresAt).toISOString() !== value.expiresAt
      || Date.parse(value.expiresAt) - Date.parse(value.observedAt) !== 300000) throw new CrmError("state_conflict", "恢复预览的来源或有效期不一致");
    // 每份配方只保留最近一次预览；旧预览不能覆盖新事实，原恢复收据不依赖此临时观察。
    await this.tx.$executeRaw`INSERT INTO "crm_maintenance_resume_previews" ("tenant_id","recipe_id",id,"owner_id",value)
      VALUES (${this.tenantId},${value.recipeId},${value.id},${this.ownerId},CAST(${JSON.stringify(value)} AS JSONB))
      ON CONFLICT ("tenant_id", "recipe_id") DO UPDATE SET id=EXCLUDED.id,"owner_id"=EXCLUDED."owner_id",value=EXCLUDED.value`;
    return value;
  }
  async originalPreview(recipeId: string, id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_maintenance_resume_previews"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND "recipe_id"=${recipeId} AND id=${id} FOR UPDATE`;
    if (!row) throw new CrmError("revision_conflict", "原恢复预览已变化，请重新预览");
    const value = CrmMaintenanceResumeObservationSchema.parse(json(row.value));
    if (value.id !== id || value.recipeId !== recipeId || value.ownerId !== this.ownerId) throw new CrmError("state_conflict", "原恢复预览不属于当前本人配方");
    return value;
  }
  async consumePreview(recipeId: string, id: string) {
    if (await this.tx.$executeRaw`DELETE FROM "crm_maintenance_resume_previews"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND "recipe_id"=${recipeId} AND id=${id}` !== 1)
      throw new CrmError("revision_conflict", "恢复提交前的原预览已变化");
  }
}
