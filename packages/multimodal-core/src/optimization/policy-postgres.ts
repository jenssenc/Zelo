/** 政策与额度历史复用原SQL事务；额度是政策计量，不是第二本业务操作或执行调度账。 */
import { assertLegacyMultimodalOperation, decodeMultimodalOperationIndex, saveMultimodalOperationIndex } from "../operation-index";
import { MultimodalError } from "../contracts";
import { EnterpriseSchema, type Enterprise } from "../enterprise-contracts";
import type { MultimodalSqlTransaction } from "../postgres";
import { multimodalInstantSql as sql } from "../postgres-sql";
import { PolicyReceiptSchema, PolicySchema, PolicySimulation, PolicyUsage, type CarrierPolicy, type PolicyQuery, type PolicyLocator } from "./policy-contracts";
import type { CarrierPolicyRepository, StoredPolicyReceipt, StoredPolicyInterventionReceipt } from "./policy-ports";
import type { PolicyIntervention } from "./policy-intervention-contracts";
import { PostgresPolicyInterventions } from "./policy-intervention-postgres";
import { carrierPolicyStorageKind, decodeIndependentCarrierPolicyReceipt, type CarrierPolicyReceiptRow, type LegacyPolicyOperationRow } from "./policy-operations";
interface PolicyRow { id: string; enterpriseId: string; revision: number | bigint; body: unknown }
const columns = sql`p.id,p.enterprise_id AS "enterpriseId",v.revision,v.body`;
const duplicate = (error: unknown) => { const item = error as { code?: string; meta?: { code?: string } }; return item.code === "P2002" || item.code === "P2010" && String(item.meta?.code) === "23505"; };
interface CarrierPolicyOperationRow extends CarrierPolicyReceiptRow {
  legacyOperationId: string | null; legacyActorId: string | null; legacyFingerprint: string | null;
  legacyEnterpriseId: string | null; legacyResult: unknown; legacyOptimizationResult: unknown;
}
export function isPolicyReceipt(value: unknown): boolean { return Boolean(value && typeof value === "object" && !Array.isArray(value) && "policyId" in value); }
export function decodePolicyReceipt(tenantId: string, operationId: string, row: LegacyPolicyOperationRow): StoredPolicyReceipt | undefined {
  if (!isPolicyReceipt(row.optimizationResult)) return undefined;
  const receipt = PolicyReceiptSchema.parse(row.optimizationResult), enterprise = EnterpriseSchema.parse(row.result);
  if (receipt.tenantId !== tenantId || receipt.operationId !== operationId || receipt.enterpriseId !== row.enterpriseId || enterprise.tenantId !== tenantId
    || enterprise.id !== receipt.enterpriseId || !row.actorId || !/^[a-f0-9]{64}$/.test(row.fingerprint)) throw new Error("原政策收据与租户、企业和操作索引不符");
  return { ...receipt, actorId: row.actorId, fingerprint: row.fingerprint };
}
export class PostgresCarrierPolicyRepository implements CarrierPolicyRepository {
  private readonly interventionStore: PostgresPolicyInterventions;
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean,
    private readonly original: { enterprise(id: string): Promise<Enterprise | undefined>; audit(value: StoredPolicyReceipt): Promise<void>;
      auditUsage(value: PolicyUsage): Promise<void>; auditIntervention(value: StoredPolicyInterventionReceipt): Promise<void> }) {
    this.interventionStore = new PostgresPolicyInterventions(tx, tenantId, writable, { enterprise: original.enterprise,
      policyVersion: (id, revision) => this.version(id, revision), audit: value => original.auditIntervention(value) });
  }
  intervention(id: string) { return this.interventionStore.get(id); }
  interventionVersion(id: string, revision: number) { return this.interventionStore.version(id, revision); }
  interventionForIntent(intentKey: string) { return this.interventionStore.forIntent(intentKey); }
  interventionForLocator(enterpriseId: string, locator: PolicyLocator) { return this.interventionStore.forLocator(enterpriseId, locator); }
  interventions(enterpriseId: string) { return this.interventionStore.page(enterpriseId); }
  saveIntervention(value: PolicyIntervention, expectedRevision: number) { return this.interventionStore.save(value, expectedRevision); }
  interventionOperation(operationId: string) { return this.interventionStore.operation(operationId); }
  saveInterventionReceipt(value: StoredPolicyInterventionReceipt) { return this.interventionStore.saveReceipt(value); }
  private write(tenantId = this.tenantId) { if (!this.writable || tenantId !== this.tenantId) throw new MultimodalError("denied", "原事务不能修改企业政策或累计占额"); }
  private decode(row: PolicyRow) {
    const value = PolicySchema.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.id !== row.id || value.tenantId !== this.tenantId || value.enterpriseId !== row.enterpriseId || value.revision !== Number(row.revision)) throw new Error("原政策索引与版本不一致");
    return value;
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<PolicyRow[]>(sql`SELECT ${columns} FROM "multimodal_carrier_policies" p JOIN "multimodal_carrier_policy_versions" v
      ON v.tenant_id=p.tenant_id AND v.id=p.id AND v.revision=p.revision WHERE p.tenant_id=${this.tenantId} AND p.id=${id}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async version(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<PolicyRow[]>(sql`SELECT ${columns} FROM "multimodal_carrier_policies" p JOIN "multimodal_carrier_policy_versions" v
      ON v.tenant_id=p.tenant_id AND v.id=p.id WHERE p.tenant_id=${this.tenantId} AND p.id=${id} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async page(enterpriseId: string, query: PolicyQuery) {
    const rows = await this.tx.$queryRaw<Array<PolicyRow & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},p.updated_at AS "updatedAt"
      FROM "multimodal_carrier_policies" p JOIN "multimodal_carrier_policy_versions" v ON v.tenant_id=p.tenant_id AND v.id=p.id AND v.revision=p.revision
      WHERE p.tenant_id=${this.tenantId} AND p.enterprise_id=${enterpriseId}) SELECT page.*,totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals LEFT JOIN
      (SELECT * FROM visible ORDER BY "updatedAt" DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page."updatedAt" DESC,page.id DESC`);
    if (!rows.length) throw new Error("原政策分页缺少总数"); return { rows: rows.filter(item => item.id).map(item => this.decode(item)), total: Number(rows[0].total) };
  }
  async enabled(enterpriseId: string) {
    const rows = await this.tx.$queryRaw<PolicyRow[]>(sql`SELECT ${columns} FROM "multimodal_carrier_policies" p JOIN "multimodal_carrier_policy_versions" v
      ON v.tenant_id=p.tenant_id AND v.id=p.id AND v.revision=p.revision WHERE p.tenant_id=${this.tenantId} AND p.enterprise_id=${enterpriseId} AND p.state='enabled' ORDER BY p.id LIMIT 1001`);
    if (rows.length > 1000) throw new MultimodalError("state_conflict", "当前政策超出完整选择上限，须人工核定"); return rows.map(item => this.decode(item));
  }
  async save(input: CarrierPolicy, expectedRevision: number) {
    const value = PolicySchema.parse(input); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1 || value.state === "enabled" && !value.approval) throw new Error("原政策修订或启用依据不完整");
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_policies" (tenant_id,id,enterprise_id,state,revision,updated_at)
        VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.state},${value.revision},${new Date(value.updatedAt)})`);
      else {
        const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_carrier_policies" SET state=${value.state},revision=${value.revision},updated_at=${new Date(value.updatedAt)}
          WHERE tenant_id=${this.tenantId} AND id=${value.id} AND enterprise_id=${value.enterpriseId} AND revision=${expectedRevision}`);
        if (changed !== 1) throw new MultimodalError("revision_conflict", "原政策版本已变化");
      }
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_policy_versions" (tenant_id,id,revision,body) VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("revision_conflict", "原政策修订已存在"); throw error; }
  }
  async simulation(id: string) {
    const rows = await this.tx.$queryRaw<Array<{ policyId: string; policyRevision: number | bigint; body: unknown }>>(sql`SELECT policy_id AS "policyId",policy_revision AS "policyRevision",body
      FROM "multimodal_carrier_policy_simulations" WHERE tenant_id=${this.tenantId} AND id=${id}`);
    if (!rows[0]) return undefined; const value = PolicySimulation.parse(typeof rows[0].body === "string" ? JSON.parse(rows[0].body) : rows[0].body);
    if (value.tenantId !== this.tenantId || value.id !== id || value.policyId !== rows[0].policyId || value.policyRevision !== Number(rows[0].policyRevision)) throw new Error("原政策模拟索引不符"); return value;
  }
  async saveSimulation(input: PolicySimulation) {
    const value = PolicySimulation.parse(input); this.write(value.tenantId);
    const policy = await this.version(value.policyId, value.policyRevision);
    if (!policy || policy.enterpriseId !== value.enterpriseId) throw new Error("模拟缺少原政策版本");
    await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_policy_simulations" (tenant_id,id,policy_id,policy_revision,body)
      VALUES (${this.tenantId},${value.id},${value.policyId},${value.policyRevision},CAST(${JSON.stringify(value)} AS JSONB))`);
  }
  private decodeUsage(row: PolicyRow & { policyId: string; operationId: string; intentKey: string; businessKey: string }) {
    const value = PolicyUsage.parse(typeof row.body === "string" ? JSON.parse(row.body) : row.body);
    if (value.tenantId !== this.tenantId || value.id !== row.id || value.policyId !== row.policyId || value.enterpriseId !== row.enterpriseId
      || value.revision !== Number(row.revision) || value.operationId !== row.operationId || value.intentKey !== row.intentKey || value.businessKey !== row.businessKey) throw new Error("政策累计占额与原意图索引不符"); return value;
  }
  private async usageWhere(condition: ReturnType<typeof sql>) {
    const rows = await this.tx.$queryRaw<Array<PolicyRow & { policyId: string; operationId: string; intentKey: string; businessKey: string }>>(sql`SELECT u.id,u.enterprise_id AS "enterpriseId",u.policy_id AS "policyId",
      u.operation_id AS "operationId",u.intent_key AS "intentKey",u.business_key AS "businessKey",v.revision,v.body FROM "multimodal_carrier_policy_usage" u JOIN "multimodal_carrier_policy_usage_versions" v
      ON v.tenant_id=u.tenant_id AND v.id=u.id AND v.revision=u.revision WHERE u.tenant_id=${this.tenantId} AND ${condition} ORDER BY u.id LIMIT 10001`);
    if (rows.length > 10000) throw new MultimodalError("state_conflict", "原占额超过完整观察上限，不能以截断结果放行"); return rows.map(row => this.decodeUsage(row));
  }
  usages(policyId: string) { return this.usageWhere(sql`u.policy_id=${policyId}`); }
  async usageForIntent(intentKey: string) { return (await this.usageWhere(sql`u.intent_key=${intentKey}`))[0]; }
  async usageForOperation(operationId: string) { return (await this.usageWhere(sql`u.operation_id=${operationId}`))[0]; }
  async usageVersion(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Array<PolicyRow & { policyId: string; operationId: string; intentKey: string; businessKey: string }>>(sql`SELECT u.id,u.enterprise_id AS "enterpriseId",u.policy_id AS "policyId",
      u.operation_id AS "operationId",u.intent_key AS "intentKey",u.business_key AS "businessKey",v.revision,v.body FROM "multimodal_carrier_policy_usage" u JOIN "multimodal_carrier_policy_usage_versions" v
      ON v.tenant_id=u.tenant_id AND v.id=u.id WHERE u.tenant_id=${this.tenantId} AND u.id=${id} AND v.revision=${revision}`);
    return rows[0] ? this.decodeUsage(rows[0]) : undefined;
  }
  businessUsages(enterpriseId: string, businessKey: string) { return this.usageWhere(sql`u.enterprise_id=${enterpriseId} AND u.business_key=${businessKey}`); }
  async saveUsage(input: PolicyUsage, expectedRevision: number) {
    const value = PolicyUsage.parse(input); this.write(value.tenantId);
    if (value.revision !== expectedRevision + 1) throw new Error("政策占额版本不连续");
    const policy = await this.version(value.policyId, value.policyRevision);
    if (!policy || policy.enterpriseId !== value.enterpriseId || policy.definition.quantityUnit !== value.quantityUnit) throw new Error("政策占额缺少原主体及计量版本");
    if (value.state === "recorded") {
      const rows = await this.tx.$queryRaw<Array<{ enterpriseId: string | null }>>(sql`SELECT enterprise_id AS "enterpriseId" FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${value.operationId}`);
      if (!rows[0] || rows[0].enterpriseId !== value.enterpriseId) throw new Error("政策已执行额度必须关联真实本企业原操作");
    }
    const previous = expectedRevision ? await this.usageForIntent(value.intentKey) : undefined;
    if (expectedRevision && (!previous || previous.id !== value.id || previous.revision !== expectedRevision || ["recorded", "not_submitted"].includes(previous.state)
      || JSON.stringify({ ...previous, revision: value.revision, state: value.state, originalReference: value.originalReference, stoppedPolicyRevision: value.stoppedPolicyRevision, review: value.review,
        updatedAt: value.updatedAt, evidence: value.evidence }) !== JSON.stringify(value))) throw new Error("原政策额度身份、量或终态不能被改写");
    if (previous?.review && (!value.review || JSON.stringify({ ...previous.review, acknowledgement: value.review.acknowledgement, resolvedAt: value.review.resolvedAt }) !== JSON.stringify(value.review)
      || previous.review.acknowledgement && JSON.stringify(previous.review.acknowledgement) !== JSON.stringify(value.review.acknowledgement))) throw new Error("原接管责任及已确认的接管事实不能被改写");
    if (value.review && (value.review.assignedUserId !== policy.definition.escalation.userId
      || value.review.acknowledgement && value.review.acknowledgement.userId !== value.review.assignedUserId
      || Boolean(value.review.resolvedAt) !== ["recorded", "not_submitted"].includes(value.state))) throw new Error("原接管关系或解决依据与实际占额结果不符");
    try {
      if (!expectedRevision) await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_policy_usage" (tenant_id,id,enterprise_id,policy_id,policy_revision,intent_key,business_key,operation_id,state,revision)
        VALUES (${this.tenantId},${value.id},${value.enterpriseId},${value.policyId},${value.policyRevision},${value.intentKey},${value.businessKey},${value.operationId},${value.state},${value.revision})`);
      else {
        const changed = await this.tx.$executeRaw(sql`UPDATE "multimodal_carrier_policy_usage" SET state=${value.state},revision=${value.revision}
          WHERE tenant_id=${this.tenantId} AND id=${value.id} AND policy_id=${value.policyId} AND revision=${expectedRevision}`);
        if (changed !== 1) throw new MultimodalError("revision_conflict", "原政策额度已变化");
      }
      await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_policy_usage_versions" (tenant_id,id,revision,body) VALUES (${this.tenantId},${value.id},${value.revision},CAST(${JSON.stringify(value)} AS JSONB))`);
    } catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原业务意图或操作已经占额，不得换执行方重做"); throw error; }
    await this.original.auditUsage(value);
  }
  async operation(operationId: string) {
    const rows = await this.tx.$queryRaw<CarrierPolicyOperationRow[]>(sql`SELECT i.tenant_id AS "operationTenantId",i.operation_id AS "operationId",
      i.storage_kind AS "storageKind",i.actor_id AS "actorId",i.request_sha256 AS fingerprint,i.enterprise_id AS "enterpriseId",i.enterprise_snapshot AS result,
      r.tenant_id AS "policyResultTenantId",r.operation_id AS "policyResultOperationId",r.enterprise_id AS "policyResultEnterpriseId",
      r.policy_id AS "policyResultId",r.revision AS "policyResultRevision",r.schema_version AS "policyResultSchemaVersion",r.result AS "policyResult",
      o.operation_id AS "legacyOperationId",o.actor_id AS "legacyActorId",o.fingerprint AS "legacyFingerprint",o.enterprise_id AS "legacyEnterpriseId",
      o.result AS "legacyResult",to_jsonb(o) -> 'optimization_result' AS "legacyOptimizationResult"
      FROM "multimodal_operation_index" i LEFT JOIN "multimodal_carrier_policy_results" r
        ON r.tenant_id=i.tenant_id AND r.operation_id=i.operation_id
      LEFT JOIN "multimodal_operations" o ON o.tenant_id=i.tenant_id AND o.operation_id=i.operation_id
      WHERE i.tenant_id=${this.tenantId} AND i.operation_id=${operationId}`);
    if (!rows.length) {
      const legacy = await this.tx.$queryRaw<Array<{ operationId: string }>>(sql`SELECT operation_id AS "operationId"
        FROM "multimodal_operations" WHERE tenant_id=${this.tenantId} AND operation_id=${operationId}`);
      if (legacy.length) throw new MultimodalError("state_conflict", "原宽表操作存在但缺少全域操作索引，不能认定未办理");
      return { status: "absent" } as const;
    }
    if (rows.length !== 1) throw new MultimodalError("state_conflict", "原政策操作号索引重复");
    if (rows[0].storageKind === "carrier_policy") carrierPolicyStorageKind();
    else if (rows[0].storageKind === "carrier_policy_intervention") carrierPolicyStorageKind(true);
    const index = decodeMultimodalOperationIndex(this.tenantId, operationId, rows[0]);
    if (index.storageKind === "legacy") {
      const row = rows[0];
      if ([row.policyResultTenantId, row.policyResultOperationId, row.policyResultEnterpriseId, row.policyResultId,
        row.policyResultRevision, row.policyResultSchemaVersion, row.policyResult].some(value => value !== null))
        throw new MultimodalError("state_conflict", "legacy政策索引同时存在独立政策收据");
      if (row.legacyOperationId !== operationId) throw new MultimodalError("state_conflict", "原legacy政策操作缺少历史宽表收据");
      const legacy = { actorId: row.legacyActorId ?? "", fingerprint: row.legacyFingerprint ?? "",
        enterpriseId: row.legacyEnterpriseId, result: row.legacyResult, optimizationResult: row.legacyOptimizationResult };
      await assertLegacyMultimodalOperation(this.tx, this.tenantId, operationId, legacy);
      const receipt = decodePolicyReceipt(this.tenantId, operationId, legacy);
      return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
    }
    const receipt = decodeIndependentCarrierPolicyReceipt(this.tenantId, operationId, rows[0]);
    return receipt ? { status: "recorded", receipt } as const : { status: "other" } as const;
  }
  async saveReceipt(value: StoredPolicyReceipt) {
    this.write(value.tenantId); const { actorId, fingerprint, ...receipt } = value, enterprise = await this.original.enterprise(receipt.enterpriseId), policy = await this.get(receipt.policyId);
    if (!enterprise) throw new Error("原优化收据缺少真实企业快照");
    decodePolicyReceipt(this.tenantId, receipt.operationId, { actorId, fingerprint, enterpriseId: receipt.enterpriseId, result: enterprise, optimizationResult: receipt });
    if (!policy || policy.enterpriseId !== receipt.enterpriseId || policy.revision !== receipt.revision || policy.state !== receipt.state) throw new Error("原政策收据缺少准确办理结果");
    if (["reconcile_usage", "acknowledge_usage"].includes(receipt.action) !== Boolean(receipt.usage)) throw new Error("核对办理必须关联准确原占额");
    if (receipt.usage) {
      const usage = await this.usageVersion(receipt.usage.id, receipt.usage.revision);
      if (!usage || usage.policyId !== receipt.policyId || usage.enterpriseId !== receipt.enterpriseId || usage.operationId !== receipt.usage.originalOperationId
        || usage.state !== receipt.usage.state) throw new Error("核对办理缺少准确占额历史结果");
    }
    if ((await this.operation(receipt.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
    await saveMultimodalOperationIndex(this.tx, this.tenantId, carrierPolicyStorageKind(), { operationId: value.operationId, actorId, fingerprint,
      enterpriseId: value.enterpriseId, enterprise });
    try {
      const changed = await this.tx.$executeRaw(sql`INSERT INTO "multimodal_carrier_policy_results"
        (tenant_id,operation_id,enterprise_id,policy_id,revision,schema_version,result)
        VALUES (${this.tenantId},${receipt.operationId},${receipt.enterpriseId},${receipt.policyId},${receipt.revision},${1},CAST(${JSON.stringify(receipt)} AS JSONB))`);
      if (changed !== 1) throw new MultimodalError("state_conflict", "原政策独立收据未完整保存");
    }
    catch (error) { if (duplicate(error)) throw new MultimodalError("operation_conflict", "原操作号已占用"); throw error; }
    await this.original.audit(value);
  }
}
