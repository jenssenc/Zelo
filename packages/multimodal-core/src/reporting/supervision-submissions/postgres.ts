/** 仅写原监管事项的期限扩展；与case/event和原operations在同一租户锁事务提交。 */
import type { MultimodalSqlTransaction } from "../../postgres";
import { join } from "@prisma/client/runtime/library";
import { multimodalInstantSql as sql } from "../../postgres-sql";
import { MultimodalError } from "../../contracts";
import { SupervisionTerms } from "./contracts";
import type { SupervisionTermsRepository } from "./ports";
export class PostgresSupervisionTermsRepository implements SupervisionTermsRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  async get(enterpriseId: string, caseId: string) {
    return (await this.forCases([{ enterpriseId, id: caseId }]))[0];
  }
  async forCases(cases: readonly { enterpriseId: string; id: string }[]) {
    if (!cases.length) return [];
    const keys = cases.map(row => sql`(${row.enterpriseId}, ${row.id})`);
    const rows = await this.tx.$queryRaw<Array<{ enterpriseId: string; caseId: string; operationId: string; dueAt: Date; body: unknown }>>(sql`
      SELECT "enterprise_id" AS "enterpriseId", "case_id" AS "caseId", "operation_id" AS "operationId", "due_at" AS "dueAt", "body"
      FROM "multimodal_supervision_request_terms"
      WHERE "tenant_id" = ${this.tenantId} AND ("enterprise_id", "case_id") IN (${join(keys)})`);
    return rows.map(row => {
      const value = SupervisionTerms.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
      if (value.tenantId !== this.tenantId || value.enterpriseId !== row.enterpriseId || value.caseId !== row.caseId
        || value.operationId !== row.operationId || Date.parse(value.dueAt) !== row.dueAt.getTime())
        throw new MultimodalError("state_conflict", "监管期限索引与原事项不符");
      return value;
    });
  }
  async append(raw: SupervisionTerms) {
    const value = SupervisionTerms.parse(raw);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能保存监管期限");
    if (Date.parse(value.dueAt) <= Date.parse(value.requestedAt)) throw new MultimodalError("state_conflict", "说明期限须晚于原请求时间");
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_supervision_request_terms" (tenant_id,enterprise_id,case_id,operation_id,due_at,body)
      VALUES (${value.tenantId},${value.enterpriseId},${value.caseId},${value.operationId},${new Date(value.dueAt)},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
}
