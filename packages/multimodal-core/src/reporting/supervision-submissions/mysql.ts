/** 仅写原监管事项的期限扩展；与case/event和原operations在同一租户锁事务提交。 */
import type { MultimodalSqlTransaction } from "../../mysql";
import { MultimodalError } from "../../contracts";
import { SupervisionTerms } from "./contracts";
import type { SupervisionTermsRepository } from "./ports";
export class MysqlSupervisionTermsRepository implements SupervisionTermsRepository {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  async get(enterpriseId: string, caseId: string) {
    const rows = await this.tx.$queryRaw<Array<{ body: unknown }>>`SELECT body FROM multimodal_supervision_request_terms WHERE tenant_id=${this.tenantId} AND enterprise_id=${enterpriseId} AND case_id=${caseId}`;
    if (!rows[0]) return; const value = SupervisionTerms.parse(rows[0].body);
    if (value.tenantId !== this.tenantId || value.enterpriseId !== enterpriseId || value.caseId !== caseId) throw new MultimodalError("state_conflict", "监管期限索引与原事项不符"); return value;
  }
  async append(raw: SupervisionTerms) {
    const value = SupervisionTerms.parse(raw);
    if (!this.writable || value.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能保存监管期限");
    if (Date.parse(value.dueAt) <= Date.parse(value.requestedAt)) throw new MultimodalError("state_conflict", "说明期限须晚于原请求时间");
    await this.tx.$executeRaw`INSERT INTO multimodal_supervision_request_terms (tenant_id,enterprise_id,case_id,operation_id,due_at,body)
      VALUES (${value.tenantId},${value.enterpriseId},${value.caseId},${value.operationId},${new Date(value.dueAt)},${JSON.stringify(value)})`;
  }
}
