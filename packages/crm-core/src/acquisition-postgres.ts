/** 获客原账在CRM设置锁内提交；报告append-only，候选不自动改写正式线索或原来源字段。 */
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmAcquisitionCandidateSchema, CrmAcquisitionPlanSchema, CrmAcquisitionPublicationSchema,
  CrmAcquisitionReceiptSchema, CrmAcquisitionReportSchema, type CrmAcquisitionCandidate, type CrmAcquisitionPlan,
  type CrmAcquisitionPublication, type CrmAcquisitionReceipt, type CrmAcquisitionReport, type CrmAcquisitionReportInput,
  type CrmAcquisitionPlanQuerySchema, type CrmAcquisitionCandidateQuerySchema, type CrmAcquisitionReportQuerySchema } from "./acquisition-contracts";
import type { z } from "zod";
import { crmAcquisitionManualOverrides } from "./acquisition-assessment";
import { requireCrmAcquisitionScoring, scoreCrmAcquisitionFields } from "./acquisition-scoring";
import { PostgresCrmAcquisitionAdmissions } from "./acquisition-admission-postgres";
import type { CrmAcquisitionAdmission } from "./acquisition-admission-contracts";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export const crmAcquisitionExternalKey = (tenantId: string, serviceId: string, externalId: string) => requestFingerprint([tenantId, serviceId, externalId]);
export const crmAcquisitionEventKey = (tenantId: string, serviceId: string, sourceEventId: string) => requestFingerprint([tenantId, serviceId, sourceEventId]);
export const crmAcquisitionReportFingerprint = (tenantId: string, serviceId: string, input: CrmAcquisitionReportInput) => requestFingerprint([tenantId, serviceId, input]);
type PlanRow = { id: string; ownerId: string; revision: bigint | number; state: string; publishedVersion: bigint | number | null;
  candidateCount: number; reportCount: number; createdAt: Date; updatedAt: Date; value: unknown };
const plans = sql`id,"owner_id" AS "ownerId",revision,state,"published_version" AS "publishedVersion","candidate_count" AS "candidateCount",
  "report_count" AS "reportCount","created_at" AS "createdAt","updated_at" AS "updatedAt",value`;
type CandidateRow = { id: string; planId: string; ownerId: string; publishedVersion: bigint | number; revision: bigint | number;
  state: string; serviceId: string; externalKey: string; reportCount: number; createdAt: Date; updatedAt: Date; value: unknown };
const candidates = sql`id,"plan_id" AS "planId","owner_id" AS "ownerId","published_version" AS "publishedVersion",revision,state,"service_id" AS "serviceId",
  "external_key" AS "externalKey","report_count" AS "reportCount","created_at" AS "createdAt","updated_at" AS "updatedAt",value`;
type ReportRow = { id: string; planId: string; ownerId: string; candidateId: string | null; serviceId: string; eventKey: string;
  fingerprint: string; recordedAt: Date; value: unknown };
const reports = sql`id,"plan_id" AS "planId","owner_id" AS "ownerId","candidate_id" AS "candidateId","service_id" AS "serviceId",
  "event_key" AS "eventKey",fingerprint,"recorded_at" AS "recordedAt",value`;
export class PostgresCrmAcquisition<Tx extends CoreHostSqlTransaction> {
  constructor(private readonly tx: Tx, readonly tenantId: string,
    private readonly audit: (actorId: string, fingerprint: string, result: CrmAcquisitionReceipt) => Promise<void>) {}
  private planValue(row: PlanRow) {
    const value = CrmAcquisitionPlanSchema.parse(json(row.value)), publication = value.publication;
    if (value.draft.scoring) requireCrmAcquisitionScoring(value.draft.scoring);
    if (publication?.definition.scoring) requireCrmAcquisitionScoring(publication.definition.scoring);
    if (row.id !== value.id || row.ownerId !== value.ownerId || Number(row.revision) !== value.revision || row.state !== value.state
      || (row.publishedVersion === null ? null : Number(row.publishedVersion)) !== (publication?.version ?? null)
      || Number(row.candidateCount) !== value.candidateCount || Number(row.reportCount) !== value.reportCount
      || row.createdAt.toISOString() !== value.createdAt || row.updatedAt.toISOString() !== value.updatedAt
      || value.draftHash !== requestFingerprint(value.draft) || publication && (publication.planId !== value.id
        || publication.publishedBy !== value.ownerId || publication.definitionHash !== requestFingerprint(publication.definition))
      || ["published", "running", "paused", "completed"].includes(value.state) && !publication)
      throw new CrmError("state_conflict", "原获客计划、范围或发布依据不一致");
    return value;
  }
  async readPlan(id: string, ownerId: string) {
    const rows = await this.tx.$queryRaw<PlanRow[]>(sql`SELECT ${plans} FROM "crm_acquisition_plans"
      WHERE "tenant_id"=${this.tenantId} AND id=${id} AND "owner_id"=${ownerId} FOR UPDATE`);
    if (rows.length > 1) throw new CrmError("state_conflict", "原获客计划不唯一");
    const value = rows[0] && this.planValue(rows[0]);
    if (value) await this.assertPublication(value);
    return value;
  }
  async listPlans(ownerId: string, query: z.infer<typeof CrmAcquisitionPlanQuerySchema>) {
    const rows = await this.tx.$queryRaw<PlanRow[]>(sql`SELECT ${plans} FROM "crm_acquisition_plans" WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${ownerId}
      ${query.state ? sql`AND state=${query.state}` : empty}
      ${query.before ? sql`AND ("created_at"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "created_at"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${query.before.id})` : empty}
      ORDER BY "created_at" DESC,id DESC LIMIT ${query.limit + 1}`);
    const values = rows.map(row => this.planValue(row));
    for (const value of values) await this.assertPublication(value);
    return values;
  }
  async insertPlan(value: CrmAcquisitionPlan) {
    const [count] = await this.tx.$queryRaw<Array<{ total: number | bigint }>>`SELECT COUNT(*)::int AS total FROM "crm_acquisition_plans"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${value.ownerId} AND state<>'archived'`;
    if (!count || Number(count.total) >= 100) throw new CrmError("state_conflict", "本人活动获客计划已达有界容量，请先完成原计划");
    if (await this.tx.$executeRaw`INSERT INTO "crm_acquisition_plans" ("tenant_id",id,"owner_id",revision,state,"published_version",
      "candidate_count","report_count","created_at","updated_at",value) VALUES (${this.tenantId},${value.id},${value.ownerId},${value.revision},${value.state},NULL,
      0,0,(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))` !== 1) throw new CrmError("state_conflict", "原获客草稿未保存");
  }
  async updatePlan(previous: CrmAcquisitionPlan, value: CrmAcquisitionPlan) {
    if (previous.id !== value.id || previous.ownerId !== value.ownerId || previous.createdAt !== value.createdAt || value.revision !== previous.revision + 1
      || value.candidateCount < previous.candidateCount || value.reportCount < previous.reportCount || previous.admissionsStarted && !value.admissionsStarted
      || previous.discoveryStarted && !value.discoveryStarted)
      throw new CrmError("state_conflict", "获客修订不能改归属、历史或重置累计额度");
    if (await this.tx.$executeRaw`UPDATE "crm_acquisition_plans" SET revision=${value.revision},state=${value.state},
      "published_version"=${value.publication?.version ?? null},"candidate_count"=${value.candidateCount},"report_count"=${value.reportCount},
      "updated_at"=(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),value=CAST(${JSON.stringify(value)} AS JSONB) WHERE "tenant_id"=${this.tenantId} AND id=${previous.id}
        AND "owner_id"=${previous.ownerId} AND revision=${previous.revision}` !== 1) throw new CrmError("revision_conflict", "获客计划已变化");
  }
  async insertPublication(value: CrmAcquisitionPublication) {
    if (await this.tx.$executeRaw`INSERT INTO "crm_acquisition_publications" ("tenant_id","plan_id",version,"definition_hash","delegation_hash",value)
      VALUES (${this.tenantId},${value.planId},${value.version},${value.definitionHash},${value.delegationHash},CAST(${JSON.stringify(value)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "获客不可变发布版本未保存");
  }
  private publicationValue(planId: string, row: { version: bigint | number; definitionHash: string; delegationHash: string; value: unknown }) {
    const value = CrmAcquisitionPublicationSchema.parse(json(row.value));
    if (value.definition.scoring) requireCrmAcquisitionScoring(value.definition.scoring);
    if (value.planId !== planId || value.version !== Number(row.version) || value.definitionHash !== row.definitionHash
      || value.definitionHash !== requestFingerprint(value.definition) || value.delegationHash !== row.delegationHash)
      throw new CrmError("state_conflict", "原获客发布内容不一致");
    return value;
  }
  private async assertPublication(plan: CrmAcquisitionPlan) {
    if (!plan.publication) return;
    const rows = await this.tx.$queryRaw<Array<{ version: bigint | number; definitionHash: string; delegationHash: string; value: unknown }>>`
      SELECT version,"definition_hash" AS "definitionHash","delegation_hash" AS "delegationHash",value FROM "crm_acquisition_publications"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${plan.id} AND version=${plan.publication.version} FOR UPDATE`;
    if (rows.length !== 1 || requestFingerprint(this.publicationValue(plan.id, rows[0])) !== requestFingerprint(plan.publication))
      throw new CrmError("state_conflict", "当前计划未对应原不可变发布版本");
  }
  async publications(planId: string, before: number | undefined, limit: number) {
    const rows = await this.tx.$queryRaw<Array<{ version: bigint | number; definitionHash: string; delegationHash: string; value: unknown }>>(sql`
      SELECT version,"definition_hash" AS "definitionHash","delegation_hash" AS "delegationHash",value FROM "crm_acquisition_publications"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${planId} ${before ? sql`AND version<${before}` : empty} ORDER BY version DESC LIMIT ${limit}`);
    return rows.map(row => this.publicationValue(planId, row));
  }
  private candidateValue(row: CandidateRow) {
    const value = CrmAcquisitionCandidateSchema.parse(json(row.value));
    if (value.id !== row.id || value.planId !== row.planId || value.ownerId !== row.ownerId || value.publishedVersion !== Number(row.publishedVersion)
      || value.revision !== Number(row.revision) || value.state !== row.state || value.source.serviceId !== row.serviceId
      || value.source.ownerUserId !== value.ownerId || row.externalKey !== crmAcquisitionExternalKey(this.tenantId, row.serviceId, value.externalId)
      || value.reportCount !== Number(row.reportCount) || value.createdAt !== row.createdAt.toISOString() || value.updatedAt !== row.updatedAt.toISOString()
      || value.review && (value.review.actorId !== value.ownerId || value.state !== (value.review.action === "exclude" ? "excluded" : "requires_review"))
      || value.verification && (value.verification.verifiedBy !== value.ownerId || value.verification.fieldsHash !== requestFingerprint(value.verification.fields)
        || value.verification.at > value.updatedAt || new Set(value.verification.overrides).size !== value.verification.overrides.length)
      || value.sourceConflicts && (new Set(value.sourceConflicts).size !== value.sourceConflicts.length || !value.verification)
      || ["verified", "ready"].includes(value.state) && (!value.verification || value.sourceConflicts?.length || value.review)
      || value.score && (!value.verification || value.score.verificationHash !== requestFingerprint(value.verification)
        || value.score.publishedVersion !== value.verification.publishedVersion || value.score.calculatedBy !== value.ownerId || value.score.at > value.updatedAt
        || value.score.maximum !== value.score.reasons.reduce((sum, item) => sum + item.weight, 0)
        || value.score.points !== value.score.reasons.reduce((sum, item) => sum + item.awarded, 0)
        || value.score.threshold > value.score.maximum || value.score.eligible !== (value.score.points >= value.score.threshold)
        || new Set(value.score.reasons.map(item => item.criterion)).size !== value.score.reasons.length
        || value.score.reasons.some(item => item.awarded !== (item.reason === "matched" ? item.weight : 0)))
      || ["ready", "pending_assignment", "admitted"].includes(value.state) && !value.score?.eligible
      || ["pending_assignment", "admitted"].includes(value.state) && !value.admissionRevision
      || value.state === "verified" && value.score?.eligible)
      throw new CrmError("state_conflict", "来源候选与当前获权归属或原字段不一致");
    return value;
  }
  async readCandidate(planId: string, id: string, ownerId: string) {
    const rows = await this.tx.$queryRaw<CandidateRow[]>(sql`SELECT ${candidates} FROM "crm_acquisition_candidates"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${planId} AND id=${id} AND "owner_id"=${ownerId} FOR UPDATE`);
    if (rows.length > 1) throw new CrmError("state_conflict", "来源候选不唯一");
    const value = rows[0] && this.candidateValue(rows[0]);
    if (value?.score) await this.scoringBasis(value);
    if (value?.admissionRevision) await this.admissionBasis(value);
    return value;
  }
  async listCandidates(planId: string, ownerId: string, query: z.infer<typeof CrmAcquisitionCandidateQuerySchema>) {
    const rows = await this.tx.$queryRaw<CandidateRow[]>(sql`SELECT ${candidates} FROM "crm_acquisition_candidates"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${planId} AND "owner_id"=${ownerId} ${query.state ? sql`AND state=${query.state}` : empty}
      ${query.before ? sql`AND ("created_at"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "created_at"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${query.before.id})` : empty}
      ORDER BY "created_at" DESC,id DESC LIMIT ${query.limit + 1}`);
    const values = rows.map(row => this.candidateValue(row));
    for (const value of values) { if (value.score) await this.scoringBasis(value); if (value.admissionRevision) await this.admissionBasis(value); }
    return values;
  }
  async external(serviceId: string, externalId: string) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; planId: string; ownerId: string }>>`SELECT id,"plan_id" AS "planId","owner_id" AS "ownerId"
      FROM "crm_acquisition_candidates" WHERE "tenant_id"=${this.tenantId} AND "external_key"=${crmAcquisitionExternalKey(this.tenantId, serviceId, externalId)} FOR UPDATE`;
    if (rows.length > 1) throw new CrmError("state_conflict", "原来源外部标识不唯一"); return rows[0];
  }
  async insertCandidate(value: CrmAcquisitionCandidate) {
    if (await this.tx.$executeRaw`INSERT INTO "crm_acquisition_candidates" ("tenant_id",id,"plan_id","owner_id","published_version",revision,state,"service_id",
      "external_key","report_count","created_at","updated_at",value) VALUES (${this.tenantId},${value.id},${value.planId},${value.ownerId},${value.publishedVersion},
      ${value.revision},${value.state},${value.source.serviceId},${crmAcquisitionExternalKey(this.tenantId, value.source.serviceId, value.externalId)},
      ${value.reportCount},(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "原来源候选未保存");
  }
  async updateCandidate(previous: CrmAcquisitionCandidate, value: CrmAcquisitionCandidate) {
    if (value.revision !== previous.revision + 1 || requestFingerprint([value.id,value.planId,value.ownerId,value.publishedVersion,value.externalId,
      value.source,value.initialReportId,value.initialFields,value.createdAt]) !== requestFingerprint([previous.id,previous.planId,previous.ownerId,previous.publishedVersion,
      previous.externalId,previous.source,previous.initialReportId,previous.initialFields,previous.createdAt]) || value.reportCount < previous.reportCount
      || previous.state === "admitted" && value.state !== "admitted"
      || previous.admissionRevision && (!value.admissionRevision || value.admissionRevision < previous.admissionRevision))
      throw new CrmError("state_conflict", "补全报告不能覆盖原字段、来源或归属");
    if (await this.tx.$executeRaw`UPDATE "crm_acquisition_candidates" SET revision=${value.revision},state=${value.state},"report_count"=${value.reportCount},
      "updated_at"=(CAST(${new Date(value.updatedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),value=CAST(${JSON.stringify(value)} AS JSONB) WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${previous.planId}
      AND id=${previous.id} AND "owner_id"=${previous.ownerId} AND revision=${previous.revision}` !== 1)
      throw new CrmError("revision_conflict", "来源候选已变化");
  }
  private reportValue(row: ReportRow) {
    const value = CrmAcquisitionReportSchema.parse(json(row.value)), receipt = value.receipt;
    if (value.id !== row.id || value.source.ownerUserId !== row.ownerId || value.source.serviceId !== row.serviceId || value.input.planId !== row.planId
      || value.recordedAt !== row.recordedAt.toISOString() || row.eventKey !== crmAcquisitionEventKey(this.tenantId, row.serviceId, value.input.sourceEventId)
      || row.fingerprint !== crmAcquisitionReportFingerprint(this.tenantId, row.serviceId, value.input)
      || receipt.reportId !== row.id || receipt.planId !== row.planId || receipt.candidateId !== row.candidateId
      || (receipt.status === "candidate_recorded") !== Boolean(receipt.candidateId && receipt.candidateRevision))
      throw new CrmError("state_conflict", "原来源报告或候选结果不一致");
    return value;
  }
  async originalReport(serviceId: string, sourceEventId: string) {
    const rows = await this.tx.$queryRaw<ReportRow[]>(sql`SELECT ${reports} FROM "crm_acquisition_reports"
      WHERE "tenant_id"=${this.tenantId} AND "event_key"=${crmAcquisitionEventKey(this.tenantId, serviceId, sourceEventId)} FOR UPDATE`);
    if (rows.length > 1) throw new CrmError("state_conflict", "原来源事件不唯一"); return rows[0] && this.reportValue(rows[0]);
  }
  async readReport(planId: string, candidateId: string, reportId: string, ownerId: string) {
    const rows = await this.tx.$queryRaw<ReportRow[]>(sql`SELECT ${reports} FROM "crm_acquisition_reports"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${planId} AND "candidate_id"=${candidateId} AND id=${reportId} AND "owner_id"=${ownerId} FOR UPDATE`);
    if (rows.length > 1) throw new CrmError("state_conflict", "原候选报告不唯一");
    return rows[0] && this.reportValue(rows[0]);
  }
  async verificationBasis(candidate: CrmAcquisitionCandidate) {
    const verification = candidate.verification;
    if (!verification) throw new CrmError("state_conflict", "候选尚无人工核定依据");
    const report = await this.readReport(candidate.planId, candidate.id, verification.reportId, candidate.ownerId);
    if (!report || crmAcquisitionReportFingerprint(this.tenantId, report.source.serviceId, report.input) !== verification.reportHash
      || report.source.serviceId !== candidate.source.serviceId || verification.at < report.recordedAt
      || !report.receipt.candidateRevision || report.receipt.candidateRevision > candidate.revision
      || requestFingerprint(crmAcquisitionManualOverrides(report.input.fields, verification.fields)) !== requestFingerprint(verification.overrides))
      throw new CrmError("state_conflict", "候选核定未对应原来源报告");
    return report;
  }
  private async scoringBasis(candidate: CrmAcquisitionCandidate) {
    const score = candidate.score, verification = candidate.verification;
    if (!score || !verification) throw new CrmError("state_conflict", "评分缺少原核定依据");
    await this.verificationBasis(candidate);
    const rows = await this.tx.$queryRaw<Array<{ version: bigint | number; definitionHash: string; delegationHash: string; value: unknown }>>`
      SELECT version,"definition_hash" AS "definitionHash","delegation_hash" AS "delegationHash",value FROM "crm_acquisition_publications"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${candidate.planId} AND version=${score.publishedVersion} FOR UPDATE`;
    const publication = rows.length === 1 && this.publicationValue(candidate.planId, rows[0]);
    const rule = publication && publication.definition.scoring;
    if (!publication || publication.publishedBy !== candidate.ownerId || !rule || rule.version !== score.ruleVersion
      || requestFingerprint(rule) !== score.ruleHash || score.at < publication.at || score.at < verification.at
      || requestFingerprint(scoreCrmAcquisitionFields(rule, publication.definition.target, verification.fields)) !== requestFingerprint({
        points: score.points, maximum: score.maximum, threshold: score.threshold, eligible: score.eligible, reasons: score.reasons }))
      throw new CrmError("state_conflict", "原评分未对应冻结规则与已核定字段");
  }
  private async admissionBasis(candidate: CrmAcquisitionCandidate) {
    const admission = await new PostgresCrmAcquisitionAdmissions(this.tx, this.tenantId).read(candidate.planId, candidate.id, candidate.ownerId);
    if (!admission || admission.revision !== candidate.admissionRevision || admission.candidateRevision > candidate.revision
      || (candidate.state === "admitted") !== (admission.state === "admitted")
      || candidate.state === "pending_assignment" && admission.state !== "pending")
      throw new CrmError("state_conflict", "候选未对应原接纳或待分配映射");
    return admission;
  }
  async insertReport(value: CrmAcquisitionReport) {
    if (await this.tx.$executeRaw`INSERT INTO "crm_acquisition_reports" ("tenant_id",id,"plan_id","owner_id","candidate_id","service_id","event_key",fingerprint,"recorded_at",value)
      VALUES (${this.tenantId},${value.id},${value.input.planId},${value.source.ownerUserId},${value.receipt.candidateId},${value.source.serviceId},
      ${crmAcquisitionEventKey(this.tenantId, value.source.serviceId, value.input.sourceEventId)},${crmAcquisitionReportFingerprint(this.tenantId, value.source.serviceId, value.input)},
      (CAST(${new Date(value.recordedAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))` !== 1) throw new CrmError("state_conflict", "原来源报告未保存");
  }
  async listReports(planId: string, candidateId: string, ownerId: string, query: z.infer<typeof CrmAcquisitionReportQuerySchema>) {
    const rows = await this.tx.$queryRaw<ReportRow[]>(sql`SELECT ${reports} FROM "crm_acquisition_reports"
      WHERE "tenant_id"=${this.tenantId} AND "plan_id"=${planId} AND "candidate_id"=${candidateId} AND "owner_id"=${ownerId}
      ${query.before ? sql`AND ("recorded_at"<(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') OR "recorded_at"=(CAST(${new Date(query.before.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AND id<${query.before.id})` : empty}
      ORDER BY "recorded_at" DESC,id DESC LIMIT ${query.limit + 1}`);
    return rows.map(row => this.reportValue(row));
  }
  async version(kind: "plan" | "candidate", value: CrmAcquisitionPlan | CrmAcquisitionCandidate, action: string, actorId: string | null, at: Date,
    reason?: string, admission?: CrmAcquisitionAdmission) {
    if (await this.tx.$executeRaw`INSERT INTO "crm_acquisition_versions" ("tenant_id","target_kind","target_id",revision,"actor_id",action,value)
      VALUES (${this.tenantId},${kind},${value.id},${value.revision},${actorId},${action},CAST(${JSON.stringify({ value, at: at.toISOString(), ...(reason ? { reason } : {}), ...(admission ? { admission } : {}) })} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "获客原版本未保存");
  }
  async originalOperation(operationId: string) {
    const rows = await this.tx.$queryRaw<Array<{ actorId: string; planId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId","plan_id" AS "planId",fingerprint,result FROM "crm_acquisition_operations" WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!rows.length) return;
    const result = CrmAcquisitionReceiptSchema.parse(json(rows[0].result));
    if (rows.length !== 1 || result.operationId !== operationId || result.planId !== rows[0].planId) throw new CrmError("state_conflict", "获客原操作收据不一致");
    return { actorId: rows[0].actorId, fingerprint: rows[0].fingerprint, result };
  }
  async saveOperation(actorId: string, fingerprint: string, result: CrmAcquisitionReceipt) {
    if (await this.tx.$executeRaw`INSERT INTO "crm_acquisition_operations" ("tenant_id","operation_id","plan_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${result.operationId},${result.planId},${actorId},${fingerprint},CAST(${JSON.stringify(result)} AS JSONB))` !== 1)
      throw new CrmError("state_conflict", "获客原操作未保存");
    await this.audit(actorId, fingerprint, result);
  }
}
