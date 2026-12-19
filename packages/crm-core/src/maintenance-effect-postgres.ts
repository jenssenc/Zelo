/** 只保存原触发到领域收据的不可变映射；重启/unknown读原映射，不另造动作或重置额度。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmMaintenanceEffectSchema, type CrmMaintenanceEffect, type CrmMaintenanceTrigger, type CrmMaintenancePublication } from "./maintenance-contracts";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export const crmMaintenanceEffectId = (tenantId: string, triggerId: string) => `ma${requestFingerprint([tenantId, "crm.maintenance.effect", triggerId]).slice(0, 32)}`;
export const crmMaintenanceEffectFingerprint = (trigger: CrmMaintenanceTrigger, publication: CrmMaintenancePublication) =>
  requestFingerprint(["crm.maintenance.effect", trigger.id, trigger.customerId, trigger.ownerId, trigger.basisHash, publication]);
export class PostgresCrmMaintenanceEffects {
  constructor(private readonly tx: CoreHostSqlTransaction, private readonly tenantId: string, private readonly ownerId: string) {}
  async forEvaluation(evaluationId: string) {
    const rows = await this.tx.$queryRaw<Array<{ triggerId: string }>>`SELECT "trigger_id" AS "triggerId" FROM "crm_maintenance_effects"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND "evaluation_id"=${evaluationId} ORDER BY id LIMIT 101`;
    if (rows.length > 100) throw new CrmError("state_conflict", "原维护执行动作数量超限");
    return rows.map(row => row.triggerId);
  }
  async read(trigger: CrmMaintenanceTrigger, publication: CrmMaintenancePublication) {
    const [row] = await this.tx.$queryRaw<Array<{ id: string; customerId: string; evaluationId: string; operationId: string; fingerprint: string;
      kind: string; state: string; taskId: string | null; runId: string | null; value: unknown }>>`
      SELECT id,"customer_id" AS "customerId","evaluation_id" AS "evaluationId","operation_id" AS "operationId",fingerprint,kind,state,"task_id" AS "taskId","run_id" AS "runId",value
      FROM "crm_maintenance_effects" WHERE "tenant_id"=${this.tenantId} AND "trigger_id"=${trigger.id} AND "owner_id"=${this.ownerId} FOR UPDATE`;
    if (!row) return;
    const value = CrmMaintenanceEffectSchema.parse(json(row.value));
    if (value.id !== crmMaintenanceEffectId(this.tenantId, trigger.id) || value.triggerId !== trigger.id || value.customerId !== trigger.customerId
      || value.ownerId !== this.ownerId || value.recipeId !== trigger.recipeId || value.version !== trigger.version || value.basisHash !== trigger.basisHash
      || value.definitionHash !== publication.definitionHash || value.kind !== publication.definition.action?.kind
      || row.fingerprint !== crmMaintenanceEffectFingerprint(trigger, publication)
      || Object.entries(row).some(([key, field]) => !["value", "fingerprint"].includes(key) && value[key as keyof CrmMaintenanceEffect] !== (field ?? undefined))
      || (value.state === "task_created") !== Boolean(value.taskId) || (value.state === "outreach_scheduled") !== Boolean(value.runId)
      || (value.state === "suppressed") === (value.notice === "none"))
      throw new CrmError("state_conflict", "原维护动作与触发、领域收据或固定发布不一致");
    return value;
  }
  async insert(trigger: CrmMaintenanceTrigger, publication: CrmMaintenancePublication, value: CrmMaintenanceEffect) {
    CrmMaintenanceEffectSchema.parse(value);
    if (value.id !== crmMaintenanceEffectId(this.tenantId, trigger.id) || value.operationId !== value.id || value.ownerId !== this.ownerId
      || value.triggerId !== trigger.id || value.recipeId !== publication.recipeId || value.version !== publication.version
      || value.customerId !== trigger.customerId || value.evaluationId !== trigger.evaluationId || value.basisHash !== trigger.basisHash
      || value.definitionHash !== publication.definitionHash || value.kind !== publication.definition.action?.kind)
      throw new CrmError("denied", "维护动作只接受本次原触发的一个固定结果");
    await this.tx.$executeRaw`INSERT INTO "crm_maintenance_effects"
      ("tenant_id",id,"trigger_id","recipe_id",version,"owner_id","customer_id","evaluation_id","operation_id",fingerprint,kind,state,"task_id","run_id",value)
      VALUES (${this.tenantId},${value.id},${trigger.id},${value.recipeId},${value.version},${this.ownerId},${value.customerId},${value.evaluationId},${value.operationId},
        ${crmMaintenanceEffectFingerprint(trigger, publication)},${value.kind},${value.state},${value.taskId ?? null},${value.runId ?? null},CAST(${JSON.stringify(value)} AS JSONB))`;
  }
}
