/** 接管事项、不可变版本、独立收据和统一操作号同Native提交；不创建另一执行账。 */
import { assertLegacyMultimodalOperation, decodeMultimodalOperationIndex, saveMultimodalOperationIndex } from "../operation-index";
import { MultimodalError } from "../contracts";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalInstantSql as sql } from "../postgres-sql";
import { optimizationHash } from "./observe";
import { carrierPolicyStorageKind, decodeIndependentCarrierPolicyInterventionReceipt, type CarrierPolicyInterventionReceiptRow, type LegacyPolicyOperationRow } from "./policy-operations";
import type { CarrierPolicy, PolicyLocator } from "./policy-contracts";
import { PolicyIntervention, PolicyInterventionReceipt } from "./policy-intervention-contracts";
import type { StoredPolicyInterventionReceipt } from "./policy-ports";
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && String(value.meta?.code) === "23505"; };
export const isPolicyInterventionReceipt = (value: unknown): boolean => Boolean(value && typeof value === "object" && !Array.isArray(value) && "interventionId" in value);
export function decodePolicyInterventionReceipt(tenantId: string, operationId: string, row: LegacyPolicyOperationRow): StoredPolicyInterventionReceipt | undefined {
  if (!isPolicyInterventionReceipt(row.optimizationResult)) return undefined;
  const receipt = PolicyInterventionReceipt.parse(row.optimizationResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.id !== receipt.enterpriseId
    || enterprise.tenantId !== tenantId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("原接管收据与主体和操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
interface Row { id: string; enterpriseId: string; operationId: string; intentKey: string | null; locatorHash: string; revision: number | bigint; body: unknown }
interface PolicyInterventionOperationRow extends CarrierPolicyInterventionReceiptRow {
  legacyOperationId: string | null; legacyActorId: string | null; legacyFingerprint: string | null;
  legacyEnterpriseId: string | null; legacyResult: unknown; legacyOptimizationResult: unknown;
}
export class PostgresPolicyInterventions {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; policyVersion(id: string, revision: number): Promise<CarrierPolicy | undefined>;
      audit(value: StoredPolicyInterventionReceipt): Promise<void> }) {}
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "当前原事务不能修改政策接管事项"); }
  private decode(row: Row) {
    const value = PolicyIntervention.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.enterpriseId !== row.enterpriseId || value.operationId !== row.operationId || value.revision !== Number(row.revision)
      || value.intentKey !== row.intentKey || optimizationHash(value.locator) !== row.locatorHash)
      throw new Error("政策接管索引与原版本不符");
    return value;
  }
  private async read(where: ReturnType<typeof sql>) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT i.id,i.enterprise_id AS "enterpriseId",i.operation_id AS "operationId",i.intent_key AS "intentKey",i.locator_hash AS "locatorHash",v.revision,v.body
      FROM "multimodal_carrier_policy_interventions" i JOIN "multimodal_carrier_policy_intervention_versions" v ON v.tenant_id=i.tenant_id AND v.id=i.id
      WHERE i.tenant_id=${this.tenantId} AND ${where} ORDER BY i.created_at DESC,i.id DESC LIMIT 10001`);
    if (rows.length > 10000) throw new MultimodalError("state_conflict", "原接管范围超过完整读取上限，不能返回截断总数");
    return rows.map(row => this.decode(row));
  }
  async get(id: string) { return (await this.read(sql`i.id=${id} AND v.revision=i.revision`))[0]; }
  async version(id: string, revision: number) { return (await this.read(sql`i.id=${id} AND v.revision=${revision}`))[0]; }
  async forIntent(intentKey: string) { return (await this.read(sql`i.intent_key=${intentKey} AND v.revision=i.revision`))[0]; }
  async forLocator(enterpriseId: string, locator: PolicyLocator) { return (await this.read(sql`i.enterprise_id=${enterpriseId} AND i.locator_hash=${optimizationHash(locator)} AND v.revision=i.revision`))[0]; }
  page(enterpriseId: string) { return this.read(sql`i.enterprise_id=${enterpriseId} AND v.revision=i.revision`); }
  async save(input: PolicyIntervention, expectedRevision: number) {
    const value = PolicyIntervention.parse(input); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1 || !expectedRevision && (value.state !== "open" || value.acknowledgement)) throw new Error("原接管事项初始状态或修订不正确");
    if (expectedRevision) {
      const previous = await this.get(value.id);
      if (!previous || previous.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "原接管版本已变化");
      if (previous.state !== "open" || value.state !== "acknowledged" || !value.acknowledgement
        || !previous.candidates.some(item => item.assignedUserId === value.acknowledgement!.userId)
        || optimizationHash({ ...previous, revision: value.revision, state: value.state, acknowledgement: value.acknowledgement, updatedAt: value.updatedAt,
          allowedActions: previous.allowedActions.filter(action => action !== "acknowledge") }) !== optimizationHash(value))
        throw new Error("接管不能改写原拒因、来源或已确认事实");
    } else {
      if (new Set(value.candidates.map(item => item.policyId)).size !== value.candidates.length) throw new Error("接管政策不能重复");
      for (const candidate of value.candidates) {
        const policy = await this.original.policyVersion(candidate.policyId, candidate.revision);
        if (!policy || policy.tenantId !== value.tenantId || policy.enterpriseId !== value.enterpriseId || optimizationHash(policy.definition) !== optimizationHash(candidate.definition)
          || optimizationHash(candidate.evaluation.locator) !== optimizationHash(value.locator) || !candidate.evaluation.issues.length
          || candidate.evaluation.facts && (candidate.evaluation.facts.tenantId !== value.tenantId || candidate.evaluation.facts.enterpriseId !== value.enterpriseId || candidate.evaluation.facts.intentKey !== value.intentKey
            || optimizationHash(candidate.evaluation.facts.locator) !== optimizationHash(value.locator) || candidate.evaluation.facts.inputHash !== candidate.evaluation.inputHash)
          || candidate.assignedUserId !== (candidate.assignment === "escalation" ? policy.definition.escalation.userId : policy.definition.responsibleUserId)) throw new Error("接管缺少准确政策、原来源或责任依据");
        if (candidate.stoppedRevision) {
          const stopped = await this.original.policyVersion(candidate.policyId, candidate.stoppedRevision);
          if (!stopped || stopped.state !== "paused" || stopped.revision !== candidate.revision + 1 || optimizationHash(stopped.definition) !== optimizationHash(policy.definition)) throw new Error("接管暂停缺少准确政策版本");
        }
      }
    }
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_policy_interventions" (tenant_id,id,enterprise_id,operation_id,intent_key,locator_hash,revision,created_at)
        VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.operationId},${value.intentKey},${optimizationHash(value.locator)},${value.revision},${new Date(value.createdAt)})`);
      else if (await this.tx.$executeRaw(sql`UPDATE "multimodal_carrier_policy_interventions" SET revision=${value.revision}
        WHERE tenant_id=${this.tenantId} AND id=${value.id} AND revision=${expectedRevision}`) !== 1) throw new MultimodalError("revision_conflict", "原接管版本已变化");
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_policy_intervention_versions" (tenant_id,id,revision,body)
        VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原接管操作或修订已存在"); throw error; }
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<PolicyInterventionOperationRow[]>(sql`SELECT i.tenant_id AS "operationTenantId",i.operation_id AS "operationId",
      i.storage_kind AS "storageKind",i.actor_id AS "actorId",i.request_sha256 AS fingerprint,i.enterprise_id AS "enterpriseId",i.enterprise_snapshot AS result,
      r.tenant_id AS "interventionResultTenantId",r.operation_id AS "interventionResultOperationId",r.enterprise_id AS "interventionResultEnterpriseId",
      r.intervention_id AS "interventionResultId",r.revision AS "interventionResultRevision",r.schema_version AS "interventionResultSchemaVersion",r.result AS "interventionResult",
      o.operation_id AS "legacyOperationId",o.actor_id AS "legacyActorId",o.fingerprint AS "legacyFingerprint",o.enterprise_id AS "legacyEnterpriseId",
      o.result AS "legacyResult",to_jsonb(o) -> 'optimization_result' AS "legacyOptimizationResult"
      FROM "multimodal_operation_index" i LEFT JOIN "multimodal_carrier_policy_intervention_results" r
        ON r.tenant_id=i.tenant_id AND r.operation_id=i.operation_id
      LEFT JOIN "multimodal_operations" o ON o.tenant_id=i.tenant_id AND o.operation_id=i.operation_id
      WHERE i.tenant_id=${this.tenantId} AND i.operation_id=${operationId}`);
    if (!rows.length) {
      const legacy = await this.tx.$queryRaw<Array<{ operationId: string }>>(sql`SELECT operation_id AS "operationId"
        FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
      if (legacy.length) throw new MultimodalError("state_conflict", "原宽表操作存在但缺少全域操作索引，不能认定未办理");
      return { status: "absent" } as const;
    }
    if (rows.length !== 1) throw new MultimodalError("state_conflict", "原接管操作号索引重复");
    if (rows[0].storageKind === "carrier_policy_intervention") carrierPolicyStorageKind(true);
    else if (rows[0].storageKind === "carrier_policy") carrierPolicyStorageKind();
    const index = decodeMultimodalOperationIndex(this.tenantId, operationId, rows[0]);
    if (index.storageKind === "legacy") {
      const row = rows[0];
      if ([row.interventionResultTenantId, row.interventionResultOperationId, row.interventionResultEnterpriseId, row.interventionResultId,
        row.interventionResultRevision, row.interventionResultSchemaVersion, row.interventionResult].some(value => value !== null))
        throw new MultimodalError("state_conflict", "legacy接管索引同时存在独立接管收据");
      if (row.legacyOperationId !== operationId) throw new MultimodalError("state_conflict", "原legacy接管操作缺少历史宽表收据");
      const legacy = { actorId: row.legacyActorId ?? "", fingerprint: row.legacyFingerprint ?? "",
        enterpriseId: row.legacyEnterpriseId, result: row.legacyResult, optimizationResult: row.legacyOptimizationResult };
      await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, legacy);
      const receipt = decodePolicyInterventionReceipt(this.tenantId, operationId, legacy);
      return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
    }
    const receipt = decodeIndependentCarrierPolicyInterventionReceipt(this.tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredPolicyInterventionReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(value.enterpriseId), record = await this.get(value.interventionId);
    if (!enterprise) throw new Error("原优化收据缺少真实企业快照");
    decodePolicyInterventionReceipt(this.tenantId, value.operationId, { actorId, fingerprint, enterpriseId: value.enterpriseId, result: enterprise, optimizationResult: receipt });
    if (!record || record.enterpriseId !== value.enterpriseId || record.revision !== value.revision || record.state !== value.state
      || value.action === "refer_policy" && record.operationId !== value.operationId) throw new Error("接管收据缺少实际业务结果");
    if ((await this.operation(value.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作已被占用");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, carrierPolicyStorageKind(true), { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise });
    try {
      const changed = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_policy_intervention_results"
        (tenant_id,operation_id,enterprise_id,intervention_id,revision,schema_version,result)
        VALUES (${this.tenantId},${value.operationId},${value.enterpriseId},${value.interventionId},${value.revision},${1},CAST(${JSON.stringify(receipt)} AS JSONB))`);
      if (changed !== 1) throw new MultimodalError("state_conflict", "原接管独立收据未完整保存");
    }
    catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作已有结果"); throw error; }
    await this.original.audit(value);
  }
}
export function policyInterventionAuditProjection(value: StoredPolicyInterventionReceipt) {
  return { coreId: "multimodal", tenantId: value.tenantId, userId: value.actorId, operationId: value.operationId, targetType: "multimodal-policy-intervention",
    targetId: value.interventionId, revision: value.revision, state: value.state, action: value.action, fingerprint: value.fingerprint };
}
