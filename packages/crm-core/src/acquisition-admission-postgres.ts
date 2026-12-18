/** 每候选只有一个接纳原账；待分配/取消不造线索，已接纳映射不可改写。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmAcquisitionAdmissionSchema, type CrmAcquisitionAdmission, type CrmAcquisitionAssignmentQuerySchema } from "./acquisition-admission-contracts";
import type { z } from "zod";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
type Row = { planId: string; candidateId: string; ownerId: string; revision: bigint | number; candidateRevision: bigint | number;
  state: string; intentHash: string; leadId: string | null; createdAt: Date; updatedAt: Date; value: unknown };
const columns = sql`"plan_id" AS "planId","candidate_id" AS "candidateId","owner_id" AS "ownerId",revision,"candidate_revision" AS "candidateRevision",
  state,"intent_hash" AS "intentHash","lead_id" AS "leadId","created_at" AS "createdAt","updated_at" AS "updatedAt",value`;
export class PostgresCrmAcquisitionAdmissions<Tx extends CoreHostSqlTransaction> {
  constructor(private readonly tx: Tx, private readonly tenantId: string) {}
  private value(row: Row) {
    const value = CrmAcquisitionAdmissionSchema.parse(json(row.value)), intent = value.intent, result = value.result;
    if (value.planId !== row.planId || value.candidateId !== row.candidateId || value.ownerId !== row.ownerId
      || value.revision !== Number(row.revision) || value.candidateRevision !== Number(row.candidateRevision) || value.state !== row.state
      || requestFingerprint(intent) !== row.intentHash || (result?.lead.leadId ?? null) !== row.leadId
      || value.createdAt !== row.createdAt.toISOString() || value.updatedAt !== row.updatedAt.toISOString()
      || intent.requestedAt > value.updatedAt || value.createdAt > value.updatedAt
      || intent.verification.verifiedBy !== value.ownerId || intent.score.calculatedBy !== value.ownerId
      || intent.score.verificationHash !== requestFingerprint(intent.verification) || !intent.score.eligible
      || intent.score.publishedVersion !== intent.verification.publishedVersion
      || value.state === "pending" && (!value.pendingReason || result || value.cancellation)
      || value.state === "cancelled" && (!value.cancellation || result || value.pendingReason)
      || value.state === "admitted" && (!result || value.pendingReason || value.cancellation)
      || result && (result.ownerId !== intent.ownerId || result.lead.action !== "created" || result.task.action !== "created"
        || result.task.leadId !== result.lead.leadId || result.admittedAt !== value.updatedAt
        || new Set(result.points.map(point => point.kind)).size !== result.points.length
        || result.points.some(point => point.receipt.leadId !== result.lead.leadId || point.receipt.action !== "created")
        || (result.ownerId !== value.ownerId) !== Boolean(result.assignment)
        || result.assignment && (result.assignment.leadId !== result.lead.leadId || result.assignment.action !== "assigned")))
      throw new CrmError("state_conflict", "原候选接纳与归属、核定或目标映射不一致");
    return value;
  }
  private async originals(value: CrmAcquisitionAdmission) {
    const { verification: _verification, score: _score, requestedAt: _at, ...command } = value.intent;
    const original = await this.tx.$queryRaw<Array<{ actorId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId",fingerprint,result FROM "crm_acquisition_operations" WHERE "tenant_id"=${this.tenantId}
      AND "operation_id"=${value.intent.operationId} AND "plan_id"=${value.planId}`;
    const expected = requestFingerprint([this.tenantId, value.ownerId, "acquisition.admit", value.planId, value.candidateId, command]);
    const parent = original[0] && json(original[0].result) as { candidateId?: string; revision?: number; action?: string } | undefined;
    if (original.length !== 1 || original[0].actorId !== value.ownerId || original[0].fingerprint !== expected
      || parent?.candidateId !== value.candidateId || parent.revision !== value.intent.expectedRevision + 1
      || parent.action !== (value.result ? "admitted" : "assignment_queued"))
      throw new CrmError("state_conflict", "原接纳意图缺少匹配的实际操作收据");
    const result = value.result;
    if (!result) return;
    for (const receipt of [result.lead, ...(result.assignment ? [result.assignment] : [])]) {
      const rows = await this.tx.$queryRaw<Array<{ actorId: string; result: unknown }>>`SELECT "actor_id" AS "actorId",result FROM "crm_lead_operations"
        WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${receipt.operationId} AND "lead_id"=${receipt.leadId}`;
      if (rows.length !== 1 || rows[0].actorId !== value.ownerId || requestFingerprint(json(rows[0].result)) !== requestFingerprint(receipt))
        throw new CrmError("state_conflict", "原接纳缺少实际线索用例收据");
    }
    for (const point of result.points) {
      const receipt = point.receipt, rows = await this.tx.$queryRaw<Array<{ actorId: string; result: unknown }>>`
        SELECT "actor_id" AS "actorId",result FROM "crm_lead_contact_point_operations" WHERE "tenant_id"=${this.tenantId}
        AND "operation_id"=${receipt.operationId} AND "lead_id"=${receipt.leadId} AND "point_id"=${receipt.pointId}`;
      if (rows.length !== 1 || rows[0].actorId !== value.ownerId || requestFingerprint(json(rows[0].result)) !== requestFingerprint(receipt))
        throw new CrmError("state_conflict", "原接纳缺少实际联系方式用例收据");
    }
    const receipt = result.task, rows = await this.tx.$queryRaw<Array<{ actorId: string; result: unknown }>>`
      SELECT o."actor_id" AS "actorId",o.result FROM "crm_lead_task_operations" o
      INNER JOIN "crm_lead_tasks" t ON t."tenant_id"=o."tenant_id" AND t.id=o."task_id"
      WHERE o."tenant_id"=${this.tenantId} AND o."operation_id"=${receipt.operationId} AND o."task_id"=${receipt.taskId} AND t."lead_id"=${receipt.leadId}`;
    if (rows.length !== 1 || rows[0].actorId !== value.ownerId || requestFingerprint(json(rows[0].result)) !== requestFingerprint(receipt))
      throw new CrmError("state_conflict", "原接纳缺少实际待办用例收据");
  }
  async read(planId: string, candidateId: string, ownerId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "crm_acquisition_admissions"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${planId} AND "candidate_id"=${candidateId} AND "owner_id"=${ownerId} FOR UPDATE`);
    if (rows.length > 1) throw new CrmError("state_conflict", "候选接纳结果不唯一");
    const value = rows[0] && this.value(rows[0]); if (value) await this.originals(value); return value;
  }
  async query(ownerId: string, query: z.infer<typeof CrmAcquisitionAssignmentQuerySchema>) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM "crm_acquisition_admissions"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${ownerId} AND state='pending'
      ${query.planId ? sql`AND "plan_id"=${query.planId}` : empty}
      ${query.before ? sql`AND ("updated_at"<(CAST(${new Date(query.before.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "updated_at"=(CAST(${new Date(query.before.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND "candidate_id"<${query.before.candidateId})` : empty}
      ORDER BY "updated_at" DESC,"candidate_id" DESC LIMIT ${query.limit + 1}`);
    return rows.map(row => this.value(row));
  }
  async pending(planId: string, ownerId: string) {
    const rows = await this.tx.$queryRaw<Array<{ total: number | bigint }>>`SELECT COUNT(*)::int AS total FROM "crm_acquisition_admissions"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${planId} AND "owner_id"=${ownerId} AND state='pending'`;
    if (rows.length !== 1 || !Number.isSafeInteger(Number(rows[0].total)) || Number(rows[0].total) < 0)
      throw new CrmError("state_conflict", "原待分配集合不可核定");
    return Number(rows[0].total);
  }
  async save(previous: CrmAcquisitionAdmission | undefined, value: CrmAcquisitionAdmission) {
    if (previous && (previous.state === "admitted" || value.revision !== previous.revision + 1 || value.createdAt !== previous.createdAt
      || value.planId !== previous.planId || value.candidateId !== previous.candidateId || value.ownerId !== previous.ownerId)
      || !previous && value.revision !== 1) throw new CrmError("state_conflict", "原接纳映射不可改写或重复创建");
    const count = previous ? await this.tx.$executeRaw`UPDATE "crm_acquisition_admissions" SET revision=${value.revision},
      "candidate_revision"=${value.candidateRevision},state=${value.state},"intent_hash"=${requestFingerprint(value.intent)},"lead_id"=${value.result?.lead.leadId ?? null},
      "updated_at"=(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),value=CAST(${JSON.stringify(value)} AS JSONB) WHERE "tenant_id"=${this.tenantId} AND "candidate_id"=${previous.candidateId}
      AND "plan_id"=${previous.planId} AND "owner_id"=${previous.ownerId} AND revision=${previous.revision} AND state=${previous.state}`
      : await this.tx.$executeRaw`INSERT INTO "crm_acquisition_admissions" ("tenant_id","candidate_id","plan_id","owner_id",revision,"candidate_revision",state,
        "intent_hash","lead_id","created_at","updated_at",value) VALUES (${this.tenantId},${value.candidateId},${value.planId},${value.ownerId},${value.revision},
        ${value.candidateRevision},${value.state},${requestFingerprint(value.intent)},${value.result?.lead.leadId ?? null},(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
    if (count !== 1) throw new CrmError("revision_conflict", "候选接纳集合已变化");
  }
}
