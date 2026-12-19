/** 配方、冻结触发依据和到期纠正沿同事务保存；公共队列、租约和销售事实不在这里复制。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { assertCrmMaintenanceDateMergeOrigin } from "./maintenance-merge-origin";
import { PostgresCrmMaintenanceControls } from "./maintenance-control-postgres";
import { CrmError } from "./contracts";
import { CrmMaintenanceRecipeSchema, CrmMaintenancePublicationSchema, CrmMaintenanceReceiptSchema, CrmMaintenanceTriggerSchema,
  CrmMaintenanceEvaluationSchema, CrmMaintenanceDueDateSchema, CrmMaintenanceDueDateReceiptSchema,
  type CrmMaintenanceRecipe, type CrmMaintenancePublication, type CrmMaintenanceReceipt, type CrmMaintenanceTrigger,
  type CrmMaintenanceMatch, type CrmMaintenanceEvaluation, type CrmMaintenanceDueDate, type CrmMaintenanceDueDateReceipt } from "./maintenance-contracts";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export class PostgresCrmMaintenance {
  constructor(readonly tx: CoreHostSqlTransaction, readonly tenantId: string, readonly ownerId: string) {}
  private checked(input: unknown) {
    const value = CrmMaintenanceRecipeSchema.parse(json(input));
    if (value.ownerId !== this.ownerId || value.definitionHash !== requestFingerprint(value.definition)
      || (value.publication === null) !== (value.ruleRevision === null)
      || value.state === "active" && (!value.publication || value.publication.definitionHash !== value.definitionHash)
      || value.publication && (value.publication.recipeId !== value.id || value.publication.publishedBy !== this.ownerId))
      throw new CrmError("state_conflict", "维护配方或原发布映射不一致");
    return value;
  }
  async read(id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ id: string; revision: number | bigint; state: string; value: unknown }>>`
      SELECT id,revision,state,value FROM "crm_maintenance_recipes" WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND id=${id} FOR UPDATE`;
    if (!row) return; const value = this.checked(row.value);
    if (value.id !== row.id || value.revision !== Number(row.revision) || value.state !== row.state) throw new CrmError("state_conflict", "维护持久修订不一致");
    await new PostgresCrmMaintenanceControls(this.tx, this.tenantId, this.ownerId).assertRecipe(value);
    return value;
  }
  async list(offset: number, limit: number) {
    const rows = await this.tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_maintenance_recipes"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} ORDER BY "created_at" DESC,id DESC LIMIT ${limit} OFFSET ${offset}`;
    const [count] = await this.tx.$queryRaw<Array<{ total: number | bigint }>>`SELECT COUNT(*)::int AS total FROM "crm_maintenance_recipes"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId}`;
    const values = [];
    for (const row of rows) { const value = this.checked(row.value); await new PostgresCrmMaintenanceControls(this.tx, this.tenantId, this.ownerId).assertRecipe(value); values.push(value); }
    return { rows: values, total: Number(count?.total ?? 0) };
  }
  async save(previous: CrmMaintenanceRecipe | undefined, input: CrmMaintenanceRecipe) {
    const value = this.checked(input);
    await new PostgresCrmMaintenanceControls(this.tx, this.tenantId, this.ownerId).assertRecipe(value);
    if (value.revision !== (previous?.revision ?? 0) + 1 || previous && (previous.id !== value.id || previous.ownerId !== value.ownerId))
      throw new CrmError("revision_conflict", "维护变更不沿原修订");
    if (!previous) {
      const [count] = await this.tx.$queryRaw<Array<{ total: number | bigint }>>`SELECT COUNT(*)::int AS total FROM "crm_maintenance_recipes"
        WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId}`;
      if (Number(count?.total ?? 0) >= 100) throw new CrmError("state_conflict", "本人维护配方数量已达上限");
    }
    const changed = previous ? await this.tx.$executeRaw`UPDATE "crm_maintenance_recipes" SET revision=${value.revision},state=${value.state},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND id=${value.id} AND revision=${previous.revision}`
      : await this.tx.$executeRaw`INSERT INTO "crm_maintenance_recipes" ("tenant_id",id,"owner_id",revision,state,"created_at",value)
        VALUES (${this.tenantId},${value.id},${this.ownerId},${value.revision},${value.state},(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("revision_conflict", "维护提交前已变化");
  }
  async version(recipeId: string, version: number) {
    const [row] = await this.tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_maintenance_recipe_versions"
      WHERE "tenant_id"=${this.tenantId} AND "recipe_id"=${recipeId} AND version=${version}`;
    if (!row) throw new CrmError("not_found", "原维护发布版本不可用");
    const value = CrmMaintenancePublicationSchema.parse(json(row.value));
    if (value.recipeId !== recipeId || value.version !== version || value.ruleVersion !== version || value.publishedBy !== this.ownerId
      || requestFingerprint(value.definition) !== value.definitionHash || (value.definition.scenario.kind === "welcome") !== (value.schedule === null)
      || Date.parse(value.startsAt) >= Date.parse(value.endsAt)) throw new CrmError("state_conflict", "原维护发布内容不一致");
    return value;
  }
  async appendVersion(input: CrmMaintenancePublication) {
    const value = CrmMaintenancePublicationSchema.parse(input);
    if (value.publishedBy !== this.ownerId || value.definitionHash !== requestFingerprint(value.definition)) throw new CrmError("denied", "维护版本不属于原发布人");
    await this.tx.$executeRaw`INSERT INTO "crm_maintenance_recipe_versions" ("tenant_id","recipe_id",version,"rule_id",value)
      VALUES (${this.tenantId},${value.recipeId},${value.version},${value.ruleId},CAST(${JSON.stringify(value)} AS JSONB))`;
  }
  async original(operationId: string, fingerprint?: string) {
    const [row] = await this.tx.$queryRaw<Array<{ actorId: string; recipeId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId","recipe_id" AS "recipeId",fingerprint,result FROM "crm_maintenance_operations" WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!row) return;
    if (row.actorId !== this.ownerId || fingerprint !== undefined && row.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "原维护操作键属于其他请求");
    const result = CrmMaintenanceReceiptSchema.parse(json(row.result));
    if (result.recipeId !== row.recipeId || result.operationId !== operationId || !await this.read(result.recipeId)) throw new CrmError("not_found", "原维护操作不在当前本人范围");
    return result;
  }
  async receipt(result: CrmMaintenanceReceipt, fingerprint: string) {
    CrmMaintenanceReceiptSchema.parse(result);
    await this.tx.$executeRaw`INSERT INTO "crm_maintenance_operations" ("tenant_id","operation_id","recipe_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${result.operationId},${result.recipeId},${this.ownerId},${fingerprint},CAST(${JSON.stringify(result)} AS JSONB))`;
  }
  async triggers(recipeId: string, version: number) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; customerId: string; revision: number | bigint; state: string; basisHash: string; value: unknown }>>`
      SELECT id,"customer_id" AS "customerId",revision,state,"basis_hash" AS "basisHash",value FROM "crm_maintenance_triggers"
      WHERE "tenant_id"=${this.tenantId} AND "recipe_id"=${recipeId} AND version=${version} AND "owner_id"=${this.ownerId}
      ORDER BY "entered_at" DESC,id DESC LIMIT 1001 FOR UPDATE`;
    if (rows.length > 1000) throw new CrmError("state_conflict", "该维护版本历史超过受控上限");
    return rows.map(row => {
      const value = CrmMaintenanceTriggerSchema.parse(json(row.value));
      if (value.id !== row.id || value.recipeId !== recipeId || value.version !== version || value.ownerId !== this.ownerId
        || value.customerId !== row.customerId || value.revision !== Number(row.revision) || value.state !== row.state
        || value.basisHash !== row.basisHash || value.basisHash !== requestFingerprint(value.basis)
        || (value.state === "exited") !== (value.exitedAt !== null)) throw new CrmError("state_conflict", "原维护触发依据不一致");
      return value;
    });
  }
  async evaluation(actionKey: string, fingerprint: string) {
    const [row] = await this.tx.$queryRaw<Array<{ fingerprint: string; value: unknown }>>`SELECT fingerprint,value FROM "crm_maintenance_evaluations"
      WHERE "tenant_id"=${this.tenantId} AND "action_key"=${actionKey}`;
    if (!row) return; const value = CrmMaintenanceEvaluationSchema.parse(json(row.value));
    if (row.fingerprint !== fingerprint || value.ownerId !== this.ownerId || value.actionKey !== actionKey)
      throw new CrmError("operation_conflict", "原维护执行键属于其他请求");
    return value;
  }
  async evaluate(input: Omit<CrmMaintenanceEvaluation, "entered" | "exited" | "matched">, fingerprint: string,
    matches: CrmMaintenanceMatch[], eventCustomerId?: string) {
    const existing = await this.evaluation(input.actionKey, fingerprint); if (existing) return existing;
    const previous = await this.triggers(input.recipeId, input.version), chosen = new Set(matches.map(m => `${m.customerId}:${m.basisHash}`));
    let entered = 0, exited = 0;
    for (const old of previous) {
      // 一个创建事件不能将同配方其他客户退出；定时核定才观察整个当前范围。
      if (eventCustomerId && old.customerId !== eventCustomerId || old.state !== "pending" || chosen.has(`${old.customerId}:${old.basisHash}`)) continue;
      const next = CrmMaintenanceTriggerSchema.parse({ ...old, state: "exited", revision: old.revision + 1, evaluationId: input.id, exitedAt: input.observedAt });
      const changed = await this.tx.$executeRaw`UPDATE "crm_maintenance_triggers" SET state='exited',revision=${next.revision},value=CAST(${JSON.stringify(next)} AS JSONB)
        WHERE "tenant_id"=${this.tenantId} AND id=${old.id} AND revision=${old.revision} AND state='pending'`;
      if (changed !== 1) throw new CrmError("revision_conflict", "维护触发退出前已变化"); exited++;
    }
    for (const match of matches) {
      if (previous.some(old => old.customerId === match.customerId && old.basisHash === match.basisHash)) continue;
      if (previous.length + entered >= 1000) throw new CrmError("state_conflict", "维护版本入组历史已满，不保存部分触发");
      const id = `mt${requestFingerprint([this.tenantId, input.recipeId, input.version, match.customerId, match.basisHash]).slice(0, 32)}`;
      const value = CrmMaintenanceTriggerSchema.parse({ id, recipeId: input.recipeId, version: input.version, ownerId: this.ownerId,
        customerId: match.customerId, customerRevision: match.customerRevision, basis: match.basis, basisHash: match.basisHash,
        revision: 1, state: "pending", evaluationId: input.id, enteredAt: input.observedAt, exitedAt: null });
      await this.tx.$executeRaw`INSERT INTO "crm_maintenance_triggers" ("tenant_id",id,"recipe_id",version,"owner_id","customer_id","basis_hash",revision,state,"entered_at",value)
        VALUES (${this.tenantId},${id},${input.recipeId},${input.version},${this.ownerId},${match.customerId},${match.basisHash},1,'pending',(CAST(${new Date(input.observedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
      entered++;
    }
    const value = CrmMaintenanceEvaluationSchema.parse({ ...input, entered, exited, matched: matches.length });
    await this.tx.$executeRaw`INSERT INTO "crm_maintenance_evaluations" ("tenant_id",id,"recipe_id",version,"owner_id","action_key","execution_id","event_id",fingerprint,value)
      VALUES (${this.tenantId},${value.id},${value.recipeId},${value.version},${this.ownerId},${value.actionKey},${value.executionId},${value.eventId},${fingerprint},CAST(${JSON.stringify(value)} AS JSONB))`;
    return value;
  }
  async dueDates(customerId: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; revision: number | bigint; revoked: boolean | number; expiresAt: Date; value: unknown }>>`
      SELECT id,revision,revoked,"expires_at" AS "expiresAt",value FROM "crm_maintenance_due_dates"
      WHERE "tenant_id"=${this.tenantId} AND "customer_id"=${customerId} AND "owner_id"=${this.ownerId} ORDER BY "expires_at",id LIMIT 21 FOR UPDATE`;
    if (rows.length > 20) throw new CrmError("state_conflict", "本人客户到期依据数量超限");
    const dates = rows.map(row => {
      const value = CrmMaintenanceDueDateSchema.parse(json(row.value));
      if (value.id !== row.id || value.customerId !== customerId || value.ownerId !== this.ownerId || value.revision !== Number(row.revision)
        || value.revoked !== Boolean(row.revoked) || value.expiresAt !== row.expiresAt.toISOString()) throw new CrmError("state_conflict", "原到期依据不一致");
      return value;
    });
    for (const date of dates) await assertCrmMaintenanceDateMergeOrigin(this.tx, this.tenantId, date);
    return dates;
  }
  async saveDueDate(previous: CrmMaintenanceDueDate | undefined, value: CrmMaintenanceDueDate, reason: string) {
    CrmMaintenanceDueDateSchema.parse(value);
    if (value.ownerId !== this.ownerId || value.revision !== (previous?.revision ?? 0) + 1
      || previous && (previous.id !== value.id || previous.customerId !== value.customerId || previous.revoked
        || requestFingerprint(previous.mergeOrigin ?? null) !== requestFingerprint(value.mergeOrigin ?? null))) throw new CrmError("revision_conflict", "到期纠正不沿原依据修订");
    const changed = previous ? await this.tx.$executeRaw`UPDATE "crm_maintenance_due_dates" SET revision=${value.revision},revoked=${value.revoked},"expires_at"=(CAST(${new Date(value.expiresAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND "customer_id"=${value.customerId} AND id=${value.id} AND revision=${previous.revision} AND revoked=FALSE`
      : await this.tx.$executeRaw`INSERT INTO "crm_maintenance_due_dates" ("tenant_id",id,"customer_id","owner_id",revision,revoked,"expires_at",value)
        VALUES (${this.tenantId},${value.id},${value.customerId},${this.ownerId},1,FALSE,(CAST(${new Date(value.expiresAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("revision_conflict", "到期依据提交前已变化");
    await this.tx.$executeRaw`INSERT INTO "crm_maintenance_due_date_versions" ("tenant_id","due_date_id",revision,value)
      VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify({ date: value, actorId: this.ownerId, at: value.updatedAt, reason })} AS JSONB))`;
  }
  async dueDateOriginal(operationId: string, fingerprint?: string) {
    const [row] = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId",fingerprint,result FROM "crm_maintenance_due_date_operations" WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!row) return;
    if (row.actorId !== this.ownerId || fingerprint !== undefined && row.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "原到期操作键属于其他请求");
    const result = CrmMaintenanceDueDateReceiptSchema.parse(json(row.result));
    if (result.operationId !== operationId || !(await this.dueDates(result.customerId)).some(date => date.id === result.dueDateId))
      throw new CrmError("not_found", "原到期操作不可读");
    return result;
  }
  async dueDateReceipt(result: CrmMaintenanceDueDateReceipt, fingerprint: string) {
    CrmMaintenanceDueDateReceiptSchema.parse(result);
    await this.tx.$executeRaw`INSERT INTO "crm_maintenance_due_date_operations" ("tenant_id","operation_id","due_date_id","customer_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${result.operationId},${result.dueDateId},${result.customerId},${this.ownerId},${fingerprint},CAST(${JSON.stringify(result)} AS JSONB))`;
  }
}
