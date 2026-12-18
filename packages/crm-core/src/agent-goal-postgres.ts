/** 本人目标CAS、不可变目标/计划快照与原收据同事务；不写公共Task或模型账。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmAgentGoalSchema, CrmAgentGoalReceiptSchema, CrmAgentGoalVersionSummarySchema, type CrmAgentGoal,
  type CrmAgentGoalReceipt, type CrmAgentGoalCursorSchema } from "./agent-goal-contracts";
import type { z } from "zod";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export class PostgresCrmAgentGoals {
  constructor(readonly tx: CoreHostSqlTransaction, readonly tenantId: string, readonly ownerId: string) {}
  private checked(raw: unknown) {
    const value = CrmAgentGoalSchema.parse(json(raw));
    if (value.ownerId !== this.ownerId || value.definitionHash !== requestFingerprint(value.definition)
      || value.inputAnswer && (value.inputAnswer.by !== this.ownerId || value.inputAnswer.definitionHash !== value.definitionHash)
      || value.plan && (value.plan.goalDefinitionHash !== value.definitionHash || value.plan.createdBy !== this.ownerId
        || value.plan.version !== value.lastPlanVersion)) throw new CrmError("state_conflict", "原目标或候选计划映射不一致");
    return value;
  }
  async read(id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ id: string; revision: bigint | number; state: string; createdAt: Date; value: unknown }>>`
      SELECT id,revision,state,"created_at" AS "createdAt",value FROM "crm_agent_goals"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND id=${id} FOR UPDATE`;
    if (!row) return; const value = this.checked(row.value);
    if (value.id !== row.id || value.revision !== Number(row.revision) || value.state !== row.state || value.createdAt !== row.createdAt.toISOString())
      throw new CrmError("state_conflict", "目标持久修订不一致");
    return value;
  }
  async list(before: z.infer<typeof CrmAgentGoalCursorSchema> | undefined, archived: boolean, limit: number) {
    const rows = await this.tx.$queryRaw<Array<{ value: unknown }>>(sql`SELECT value FROM "crm_agent_goals"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} ${archived ? empty : sql`AND state='draft'`}
      ${before ? sql`AND ("created_at"<(CAST(${new Date(before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "created_at"=(CAST(${new Date(before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${before.id})` : empty}
      ORDER BY "created_at" DESC,id DESC LIMIT ${limit}`);
    return rows.map(row => this.checked(row.value));
  }
  async save(previous: CrmAgentGoal | undefined, next: CrmAgentGoal, action: CrmAgentGoalReceipt["action"]) {
    const value = this.checked(next);
    if (value.revision !== (previous?.revision ?? 0) + 1 || previous && (previous.id !== value.id
      || previous.createdAt !== value.createdAt || previous.ownerId !== value.ownerId || previous.state === "archived"
      || value.lastPlanVersion < previous.lastPlanVersion)) throw new CrmError("revision_conflict", "目标不沿原修订或归属保存");
    if (!previous) {
      const [count] = await this.tx.$queryRaw<Array<{ total: bigint | number }>>`SELECT COUNT(*)::int AS total FROM "crm_agent_goals"
        WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND state='draft'`;
      if (!count || Number(count.total) >= 100) throw new CrmError("state_conflict", "本人未归档目标已达容量上限");
    }
    const changed = previous ? await this.tx.$executeRaw`UPDATE "crm_agent_goals" SET revision=${value.revision},state=${value.state},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND id=${value.id} AND revision=${previous.revision}`
      : await this.tx.$executeRaw`INSERT INTO "crm_agent_goals" ("tenant_id",id,"owner_id",revision,state,"created_at",value)
        VALUES (${this.tenantId},${value.id},${this.ownerId},${value.revision},${value.state},(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("revision_conflict", "目标提交前已变化");
    if (await this.tx.$executeRaw`INSERT INTO "crm_agent_goal_versions" ("tenant_id","goal_id",revision,action,"recorded_at","plan_version",value)
      VALUES (${this.tenantId},${value.id},${value.revision},${action},(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),${value.plan?.version ?? null},CAST(${JSON.stringify(value)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "原目标快照未保存");
  }
  async original(operationId: string, fingerprint?: string) {
    const [row] = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; goalId: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId",fingerprint,"goal_id" AS "goalId",result FROM "crm_agent_goal_operations" WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!row) return;
    if (row.actorId !== this.ownerId || fingerprint !== undefined && fingerprint !== row.fingerprint)
      throw new CrmError("operation_conflict", "原目标操作属于其他请求");
    const result = CrmAgentGoalReceiptSchema.parse(json(row.result));
    if (result.operationId !== operationId || result.goalId !== row.goalId || !await this.read(result.goalId))
      throw new CrmError("not_found", "原目标收据不在本人范围");
    return result;
  }
  async receipt(value: CrmAgentGoalReceipt, fingerprint: string) {
    if (await this.tx.$executeRaw`INSERT INTO "crm_agent_goal_operations" ("tenant_id","operation_id","goal_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${value.operationId},${value.goalId},${this.ownerId},${fingerprint},CAST(${JSON.stringify(value)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "原目标操作未保存");
  }
  async history(id: string, before: number | undefined, limit: number) {
    const rows = await this.tx.$queryRaw<Array<{ revision: bigint | number; action: string; at: Date; planVersion: bigint | number | null }>>(sql`
      SELECT revision,action,"recorded_at" AS at,"plan_version" AS "planVersion" FROM "crm_agent_goal_versions"
      WHERE "tenant_id"=${this.tenantId} AND "goal_id"=${id} ${before ? sql`AND revision<${before}` : empty} ORDER BY revision DESC LIMIT ${limit + 1}`);
    return rows.map(row => CrmAgentGoalVersionSummarySchema.parse({ ...row, revision: Number(row.revision), at: row.at.toISOString(),
      planVersion: row.planVersion === null ? null : Number(row.planVersion) }));
  }
  async version(id: string, revision: number) {
    const [row] = await this.tx.$queryRaw<Array<{ value: unknown; at: Date }>>`SELECT value,"recorded_at" AS at FROM "crm_agent_goal_versions"
      WHERE "tenant_id"=${this.tenantId} AND "goal_id"=${id} AND revision=${revision}`;
    if (!row) throw new CrmError("not_found", "原目标版本不存在"); const value = this.checked(row.value);
    if (value.id !== id || value.revision !== revision || value.updatedAt !== row.at.toISOString())
      throw new CrmError("state_conflict", "原目标版本与记录时点不一致");
    return value;
  }
}
