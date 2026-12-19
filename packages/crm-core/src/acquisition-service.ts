/** 本人计划发布与原服务候选接纳；被动API不代表主动发现，候选审核不创建正式线索或联系许可。 */
import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { CoreServiceIdentityAuthority, CoreServiceOperationScope, CoreServiceOperationTarget, ServicePrincipal, ServiceIdentityLease } from "@rental-os/core-contracts/service-identities";
import { serviceAudit, type ServiceHttpOperation } from "@rental-os/platform-server/service-identities";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError, CrmIdSchema } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import type { CrmAcquisitionAction, CrmAcquisitionProof, createCrmAcquisitionAuthority } from "./acquisition-platform";
import { PostgresCrmAcquisition, crmAcquisitionEventKey, crmAcquisitionExternalKey, crmAcquisitionReportFingerprint } from "./acquisition-postgres";
import { assessCrmAcquisitionCandidate, assessCrmAcquisitionValues, crmAcquisitionManualOverrides, crmAcquisitionSourceConflicts } from "./acquisition-assessment";
import { requireCrmAcquisitionScoring, scoreCrmAcquisitionFields } from "./acquisition-scoring";
import { PostgresCrmAcquisitionAdmissions } from "./acquisition-admission-postgres";
import { PostgresCrmAcquisitionDiscovery } from "./acquisition-discovery-postgres";
import type { CrmAcquisitionLeadParticipant } from "./acquisition-lead-participant";
import { AdmitCrmAcquisitionCandidateSchema, CancelCrmAcquisitionAdmissionSchema, CrmAcquisitionAdmissionIntentSchema,
  CrmAcquisitionAdmissionSchema, CrmAcquisitionAdmissionLookupSchema, CrmAcquisitionAssignmentQuerySchema,
  CrmAcquisitionAssignmentPageSchema, CrmAcquisitionAssignmentCandidateQuerySchema, CrmAcquisitionAssignmentCandidatesSchema,
  type CrmAcquisitionAdmission } from "./acquisition-admission-contracts";
import type { CrmDuplicatePage, CrmDuplicateQuery } from "./duplicate-contracts";
import { CreateCrmAcquisitionPlanSchema, SaveCrmAcquisitionPlanSchema, PublishCrmAcquisitionPlanSchema, ControlCrmAcquisitionPlanSchema,
  CrmAcquisitionPlanSchema, CrmAcquisitionPlanQuerySchema, CrmAcquisitionPlanPageSchema, CrmAcquisitionPlanDetailSchema,
  CrmAcquisitionPublicationQuerySchema, CrmAcquisitionPublicationPageSchema, CrmAcquisitionPublicationSchema,
  CrmAcquisitionCandidateQuerySchema, CrmAcquisitionCandidatePageSchema, CrmAcquisitionCandidateSchema,
  CrmAcquisitionReportQuerySchema, CrmAcquisitionReportPageSchema, CrmAcquisitionReportSchema, ReviewCrmAcquisitionCandidateSchema,
  CrmAcquisitionReceiptSchema, CrmAcquisitionReceiptLookupSchema, CrmAcquisitionIngressReceiptSchema, ReceiveCrmAcquisitionCandidateSchema,
  CrmAcquisitionVerificationSchema, VerifyCrmAcquisitionCandidateSchema, CrmAcquisitionDuplicateQuerySchema, CrmAcquisitionDuplicatePageSchema,
  ScoreCrmAcquisitionCandidateSchema, CrmAcquisitionScoreSchema,
  CRM_ACQUISITION_SERVICE_FIELDS, type CrmAcquisitionPlan, type CrmAcquisitionDefinition, type CrmAcquisitionReportInput,
  type CrmAcquisitionCandidate, type CrmAcquisitionIngressReceipt, type CrmAcquisitionReceipt } from "./acquisition-contracts";

async function databaseClock<Tx extends PlatformCoreTransaction>(tx: Tx) {
  const rows = await tx.$queryRaw<Array<{ at: Date }>>`SELECT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC') AS at`;
  if (rows.length !== 1 || !(rows[0].at instanceof Date) || !Number.isFinite(rows[0].at.getTime())) throw new CrmError("state_conflict", "获客原观察时间不可核定");
  return rows[0].at;
}
async function serviceResult<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    if (!(error instanceof CrmError)) throw error;
    if (error.code === "denied") throw new ForbiddenException(error.message);
    if (error.code === "not_found") throw new NotFoundException(error.message);
    throw new ConflictException(error.message);
  }
}
const target = (report: CrmAcquisitionReportInput): CoreServiceOperationTarget => ({ coreId: CRM_CORE_ID, operation: "acquisition.candidate", version: 1,
  objectId: report.planId, fields: [...CRM_ACQUISITION_SERVICE_FIELDS.slice(0,4), ...Object.keys(report.fields)], purpose: "original_receipt" });
function validScope(scope: Readonly<CoreServiceOperationScope>) {
  if (scope.coreId !== CRM_CORE_ID || scope.operation !== "acquisition.candidate" || scope.version !== 1 || scope.objects.mode !== "selected"
    || !scope.objects.ids.length || scope.fields.some(field => !(CRM_ACQUISITION_SERVICE_FIELDS as readonly string[]).includes(field))
    || CRM_ACQUISITION_SERVICE_FIELDS.slice(0,5).some(field => !scope.fields.includes(field)))
    throw new CrmError("denied", "获客服务仅接受选定计划和已登记来源字段");
}
export class CrmAcquisitionService<Tx extends PlatformCoreTransaction> {
  readonly services: { authority: CoreServiceIdentityAuthority<Tx>; operations: ServiceHttpOperation<Tx>[] };
  constructor(private readonly input: { database: CoreHostSqlClient<Tx>; authorization: ReturnType<typeof createCrmAcquisitionAuthority<Tx>>;
    audit: PlatformCoreBusinessAudit<Tx>; ingressConfigured?: () => boolean; discoveryConfigured?: () => boolean;
    leadParticipant?(tx: Tx, at: Date, principal: CorePrincipal): CrmAcquisitionLeadParticipant;
    duplicates?(tx: Tx, principal: CorePrincipal, query: CrmDuplicateQuery): Promise<CrmDuplicatePage> }, private readonly id: () => string = randomUUID) {
    const authority: CoreServiceIdentityAuthority<Tx> = { coreId: CRM_CORE_ID,
      operations: [{ id: "acquisition.candidate", version: 1, fields: CRM_ACQUISITION_SERVICE_FIELDS }],
      assertGrant: (tx, request) => serviceResult(async () => {
        validScope(request.scope);
        if ((!this.configured() && !this.input.discoveryConfigured?.()) || request.scope.objects.mode !== "selected") throw new CrmError("denied", "当前宿主尚未装配获客来源服务");
        const planIds = [...request.scope.objects.ids].sort();
        for (const userId of [...new Set([request.managerUserId, request.ownerUserId])].sort())
          await input.authorization.member(tx, request.tenantId, userId, "publish", "business", async () => {
            await this.lock(tx, request.tenantId);
            for (const planId of planIds) {
              const plan = await this.plan(this.store(tx, request.tenantId), planId, userId);
              if (plan.state === "archived") throw new CrmError("denied", "归档计划不能取得新来源授权");
            }
          });
      }),
      assertCurrent: (tx, principal, scope, current) => serviceResult(async () => {
        validScope(scope);
        if (principal.kind !== "service" || principal.audience !== "service" || current.coreId !== CRM_CORE_ID
          || current.operation !== scope.operation || current.version !== 1 || !["business", "original_receipt"].includes(current.purpose)
          || current.purpose === "business" && !this.input.discoveryConfigured?.()
          || !current.objectId || scope.objects.mode !== "selected" || !scope.objects.ids.includes(current.objectId)
          || current.fields.some(field => !scope.fields.includes(field))) throw new CrmError("denied", "原获客来源或计划范围不符");
        await input.authorization.member(tx, principal.tenantId, principal.ownerUserId, "receive", current.purpose, async () => {
          await this.lock(tx, principal.tenantId); await this.plan(this.store(tx, principal.tenantId), current.objectId!, principal.ownerUserId);
        });
      })
    };
    const operation: ServiceHttpOperation<Tx> = { coreId: CRM_CORE_ID, operation: "acquisition.candidate", version: 1,
      parse: value => {
        const report = ReceiveCrmAcquisitionCandidateSchema.safeParse(value);
        if (!report.success) throw new BadRequestException("来源候选不符合获客字段及证据合同");
        return { target: target(report.data), value: report.data };
      },
      invoke: (tx, lease, value) => serviceResult(async () => {
        const report = ReceiveCrmAcquisitionCandidateSchema.parse(value);
        if (!("coreId" in lease.scope)) throw new CrmError("denied", "不是CRM获客服务范围");
        await lease.revalidate(); await authority.assertCurrent(tx, lease.principal, lease.scope, target(report));
        const result = await this.receive(tx, lease.principal, report); await lease.revalidate(); return result;
      })
    };
    this.services = { authority, operations: [operation] };
  }
  private configured() { return this.input.ingressConfigured?.() === true; }
  private availability(proof: CrmAcquisitionProof) {
    const permitted = (code: string) => hasEffectivePermission(proof.user.permissions, code);
    return { passiveApi: this.configured() ? "configured" as const : "unavailable" as const,
      activeDiscovery: proof.discoveryAvailable && this.input.discoveryConfigured?.() ? "configured" as const : "unavailable" as const,
      candidateVerification: proof.verificationAvailable,
      candidateScoring: proof.scoringAvailable,
      candidateAdmission: proof.admissionAvailable && Boolean(this.input.leadParticipant),
      duplicateReview: proof.verificationAvailable && Boolean(this.input.duplicates) && permitted("crm:data:deduplicate")
        && (permitted("crm:customer:read") || permitted("crm:lead:read")) };
  }
  private lock(tx: Tx, tenantId: string) { return new PostgresCrmRepository(tx, tenantId, async () => { throw Error("Acquisition cannot change settings"); }).lockSettings(); }
  private store(tx: Tx, tenantId: string) {
    return new PostgresCrmAcquisition(tx, tenantId, (actorId, fingerprint, result) => this.input.audit.recordCoreBusinessReceipt(tx, {
      tenantId, userId: actorId, coreId: CRM_CORE_ID, targetType: result.candidateId ? "crm-acquisition-candidate" : "crm-acquisition-plan",
      targetId: result.candidateId ?? result.planId, operationId: result.operationId, revision: result.revision, fingerprint, state: result.action }));
  }
  private run<T>(principal: CorePrincipal, action: CrmAcquisitionAction, purpose: "business" | "original_receipt",
    work: (store: PostgresCrmAcquisition<Tx>, tx: Tx, proof: CrmAcquisitionProof) => Promise<T>) {
    return this.input.database.$transaction(tx => this.input.authorization.human(tx, principal, action, purpose, async proof => {
      await this.lock(tx, principal.tenantId); const result = await work(this.store(tx, principal.tenantId), tx, proof); await proof.revalidate(); return result;
    }), { isolationLevel: "ReadCommitted", ...(action === "admit" ? { timeout: 30_000 } : {}) });
  }
  private async plan(store: PostgresCrmAcquisition<Tx>, id: string, ownerId: string): Promise<CrmAcquisitionPlan> {
    const plan = await store.readPlan(CrmIdSchema.parse(id), ownerId); if (!plan) throw new CrmError("not_found", "获客计划不在当前本人范围"); return plan;
  }
  private async candidate(store: PostgresCrmAcquisition<Tx>, planId: string, id: string, ownerId: string) {
    await this.plan(store, planId, ownerId); const value = await store.readCandidate(planId, CrmIdSchema.parse(id), ownerId);
    if (!value) throw new CrmError("not_found", "来源候选不在当前本人计划范围"); return value;
  }
  query(principal: CorePrincipal, input: unknown) {
    const query = CrmAcquisitionPlanQuerySchema.parse(input);
    return this.run(principal, "read", "original_receipt", async (store, _tx, proof) => {
      const values = await store.listPlans(principal.subjectId, query), rows = values.slice(0,query.limit), last = rows.at(-1);
      return CrmAcquisitionPlanPageSchema.parse({ rows, next: values.length > query.limit && last ? { id: last.id, createdAt: last.createdAt } : null, availability: this.availability(proof) });
    });
  }
  read(principal: CorePrincipal, planId: string) { return this.run(principal, "read", "original_receipt", async (store, _tx, proof) =>
    CrmAcquisitionPlanDetailSchema.parse({ plan: await this.plan(store, planId, principal.subjectId), availability: this.availability(proof) })); }
  publications(principal: CorePrincipal, planId: string, input: unknown) {
    const query = CrmAcquisitionPublicationQuerySchema.parse(input);
    return this.run(principal, "read", "original_receipt", async store => {
      await this.plan(store, planId, principal.subjectId); const values = await store.publications(planId, query.before, query.limit + 1), rows = values.slice(0,query.limit);
      return CrmAcquisitionPublicationPageSchema.parse({ rows, next: values.length > query.limit ? rows.at(-1)!.version : null });
    });
  }
  queryCandidates(principal: CorePrincipal, planId: string, input: unknown) {
    const query = CrmAcquisitionCandidateQuerySchema.parse(input);
    return this.run(principal, "read", "original_receipt", async store => {
      await this.plan(store, planId, principal.subjectId); const values = await store.listCandidates(planId, principal.subjectId, query), rows = values.slice(0,query.limit), last = rows.at(-1);
      return CrmAcquisitionCandidatePageSchema.parse({ rows, next: values.length > query.limit && last ? { id: last.id, createdAt: last.createdAt } : null });
    });
  }
  readCandidate(principal: CorePrincipal, planId: string, candidateId: string) {
    return this.run(principal, "read", "original_receipt", store => this.candidate(store, planId, candidateId, principal.subjectId));
  }
  reports(principal: CorePrincipal, planId: string, candidateId: string, input: unknown) {
    const query = CrmAcquisitionReportQuerySchema.parse(input);
    return this.run(principal, "read", "original_receipt", async store => {
      await this.candidate(store, planId, candidateId, principal.subjectId); const values = await store.listReports(planId, candidateId, principal.subjectId, query);
      const rows = values.slice(0,query.limit), last = rows.at(-1);
      return CrmAcquisitionReportPageSchema.parse({ rows, next: values.length > query.limit && last ? { id: last.id, createdAt: last.recordedAt } : null });
    });
  }
  readReport(principal: CorePrincipal, planId: string, candidateId: string, reportId: string) {
    CrmIdSchema.parse(reportId);
    return this.run(principal, "read", "original_receipt", async store => {
      await this.candidate(store, planId, candidateId, principal.subjectId);
      const report = await store.readReport(planId, candidateId, reportId, principal.subjectId);
      if (!report) throw new CrmError("not_found", "来源报告不在当前本人候选内");
      return report;
    });
  }
  duplicates(principal: CorePrincipal, planId: string, candidateId: string, input: unknown) {
    const query = CrmAcquisitionDuplicateQuerySchema.parse(input);
    return this.run(principal, "read", "business", async (store, tx, proof) => {
      const plan = await this.plan(store, planId, principal.subjectId), candidate = await this.candidate(store, planId, candidateId, principal.subjectId);
      this.revision(candidate, query.expectedRevision);
      const verification = candidate.verification;
      const pending = proof.admissionAvailable && candidate.admissionRevision && ["requires_review", "pending_assignment"].includes(candidate.state)
        ? await new PostgresCrmAcquisitionAdmissions(tx, principal.tenantId).read(planId, candidateId, principal.subjectId) : undefined;
      const duplicateReview = pending?.state === "pending" && verification
        && requestFingerprint(pending.intent.verification) === requestFingerprint(verification);
      if (!proof.verificationAvailable || !this.input.duplicates || plan.state === "archived"
        || !["verified", "ready"].includes(candidate.state) && !duplicateReview
        || !verification || verification.publishedVersion !== plan.publication?.version || candidate.sourceConflicts?.length || candidate.review)
        throw new CrmError("state_conflict", "须在当前客群版本核定候选，并接入原业务查重");
      await store.verificationBasis(candidate);
      const fields = verification.fields, points: CrmDuplicateQuery["points"] = [];
      if (fields.email) points.push({ kind: "email", value: fields.email });
      if (fields.phone) points.push({ kind: "phone", value: fields.phone });
      const page = await this.input.duplicates(tx, principal, { name: fields.name, kind: fields.kind, points,
        ...(query.after ? { after: query.after } : {}), limit: query.limit });
      const latest = await this.candidate(store, planId, candidateId, principal.subjectId);
      if (requestFingerprint(latest) !== requestFingerprint(candidate)) throw new CrmError("revision_conflict", "查重期间原候选已变化");
      return CrmAcquisitionDuplicatePageSchema.parse({ candidateId, candidateRevision: candidate.revision,
        verificationHash: requestFingerprint(verification), page });
    });
  }
  private definition(value: CrmAcquisitionDefinition, now: Date, current?: CrmAcquisitionPlan) {
    if (new Date(value.expiresAt).toISOString() !== value.expiresAt || Date.parse(value.expiresAt) <= now.getTime()
      || Date.parse(value.expiresAt) > now.getTime() + 366 * 86400000 || value.reportLimit < value.candidateLimit
      || current && (value.candidateLimit < current.candidateCount || value.reportLimit < current.reportCount))
      throw new CrmError("state_conflict", "获客期限或累计数量上限不可用，额度不能随重发布清零");
    for (const list of Object.values(value.target).filter(Array.isArray))
      if (new Set(list.map(item => item.normalize("NFKC").trim().toLocaleLowerCase("en-US"))).size !== list.length)
        throw new CrmError("state_conflict", "客群条件不能重复");
    if (value.scoring) requireCrmAcquisitionScoring(value.scoring);
  }
  private revision(current: { revision: number }, expected: number) {
    if (current.revision !== expected || current.revision >= Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "原获客修订已变化，请重新读取");
  }
  private admissionData(plan: CrmAcquisitionPlan, proof: CrmAcquisitionProof) {
    if (plan.admissionsStarted && !proof.admissionAvailable) throw new CrmError("denied", "当前绑定不可修改已有接纳原账的计划");
    if (plan.discoveryStarted && !proof.discoveryAvailable) throw new CrmError("denied", "当前绑定不可修改已有发现原账的计划");
  }
  private async mutableCandidate(tx: Tx, proof: CrmAcquisitionProof, candidate: CrmAcquisitionCandidate) {
    if (!candidate.admissionRevision) return;
    if (!proof.admissionAvailable || candidate.ownerId !== proof.user.id) throw new CrmError("denied", "当前绑定不可修改已有接纳原账的候选");
    const row = await new PostgresCrmAcquisitionAdmissions(tx, proof.user.tenantId).read(candidate.planId, candidate.id, proof.user.id);
    if (!row || row.state !== "cancelled") throw new CrmError("state_conflict", "已接纳候选只读；待分配须先明确取消原接纳意图");
  }
  private async previous(store: PostgresCrmAcquisition<Tx>, principal: CorePrincipal, operationId: string, fingerprint: string) {
    const original = await store.originalOperation(operationId); if (!original) return;
    if (original.actorId !== principal.subjectId || original.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "原获客操作键已用于其他请求");
    await this.plan(store, original.result.planId, principal.subjectId); return original.result;
  }
  private async write(principal: CorePrincipal, action: CrmAcquisitionAction, operationId: string, fingerprint: string,
    work: (store: PostgresCrmAcquisition<Tx>, tx: Tx, proof: CrmAcquisitionProof) => Promise<CrmAcquisitionReceipt>, finalize?: () => Promise<void>) {
    const previous = await this.run(principal, "read", "original_receipt", store => this.previous(store, principal, operationId, fingerprint)); if (previous) return previous;
    return this.run(principal, action, "business", async (store, tx, proof) => {
      const original = await this.previous(store, principal, operationId, fingerprint); if (original) return original;
      const result = CrmAcquisitionReceiptSchema.parse(await work(store, tx, proof)); await store.saveOperation(principal.subjectId, fingerprint, result);
      await finalize?.(); return result;
    });
  }
  create(principal: CorePrincipal, input: unknown) {
    const command = CreateCrmAcquisitionPlanSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId,principal.subjectId,"acquisition.create",command]);
    return this.write(principal,"manage",command.operationId,fingerprint,async (store,tx,proof) => {
      const now = await databaseClock(tx); this.definition(command.definition, now);
      if (command.definition.scoring && !proof.scoringAvailable) throw new CrmError("denied", "当前绑定尚未提供规则评分");
      const value = CrmAcquisitionPlanSchema.parse({ id: this.id(), ownerId: principal.subjectId, revision: 1, state: "draft", draft: command.definition,
        draftHash: requestFingerprint(command.definition), publication: null, candidateCount: 0, reportCount: 0, createdAt: now.toISOString(), updatedAt: now.toISOString() });
      await store.insertPlan(value); await store.version("plan",value,"created",principal.subjectId,now);
      return { operationId: command.operationId, planId: value.id, candidateId: null, revision: value.revision, action: "created" };
    });
  }
  save(principal: CorePrincipal, planId: string, input: unknown) {
    CrmIdSchema.parse(planId); const command = SaveCrmAcquisitionPlanSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId,principal.subjectId,"acquisition.save",planId,command]);
    return this.write(principal,"manage",command.operationId,fingerprint,async (store,tx,proof) => {
      const current = await this.plan(store,planId,principal.subjectId), now = await databaseClock(tx); this.revision(current,command.expectedRevision);
      this.admissionData(current, proof);
      if (!["draft","paused"].includes(current.state)) throw new CrmError("state_conflict", "已发布获客范围须先暂停，不能修改历史版本");
      this.definition(command.definition,now,current);
      if (command.definition.scoring && !proof.scoringAvailable) throw new CrmError("denied", "当前绑定尚未提供规则评分");
      const value = CrmAcquisitionPlanSchema.parse({ ...current, revision: current.revision + 1, draft: command.definition, draftHash: requestFingerprint(command.definition), updatedAt: now.toISOString() });
      await store.updatePlan(current,value); await store.version("plan",value,"saved",principal.subjectId,now,command.reason);
      return { operationId: command.operationId, planId, candidateId: null, revision: value.revision, action: "saved" };
    });
  }
  publish(principal: CorePrincipal, planId: string, input: unknown) {
    CrmIdSchema.parse(planId); const command = PublishCrmAcquisitionPlanSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId,principal.subjectId,"acquisition.publish",planId,command]);
    return this.write(principal,"publish",command.operationId,fingerprint,async (store,tx,proof) => {
      const current = await this.plan(store,planId,principal.subjectId), now = await databaseClock(tx); this.revision(current,command.expectedRevision);
      this.admissionData(current, proof);
      if (!this.configured() || !proof.delegationHash || !["draft","paused"].includes(current.state) || current.draftHash !== command.draftHash
        || current.publication && current.publication.version >= Number.MAX_SAFE_INTEGER) throw new CrmError("state_conflict", "当前来源、草稿或发布范围不可用");
      this.definition(current.draft,now,current);
      if (current.draft.scoring && !proof.scoringAvailable) throw new CrmError("denied", "当前绑定不可发布规则评分");
      if (current.candidateCount >= current.draft.candidateLimit || current.reportCount >= current.draft.reportLimit)
        throw new CrmError("state_conflict", "原累计获客额度已用完，须明确修订上限而不能重置计数");
      const publication = CrmAcquisitionPublicationSchema.parse({ planId, version: (current.publication?.version ?? 0) + 1, definition: current.draft,
        definitionHash: current.draftHash, delegationHash: proof.delegationHash, at: now.toISOString(), publishedBy: principal.subjectId });
      const value = CrmAcquisitionPlanSchema.parse({ ...current, revision: current.revision + 1, state: "published", publication, updatedAt: now.toISOString() });
      await store.insertPublication(publication); await store.updatePlan(current,value); await store.version("plan",value,"published",principal.subjectId,now,command.reason);
      return { operationId: command.operationId, planId, candidateId: null, revision: value.revision, action: "published" };
    });
  }
  control(principal: CorePrincipal, planId: string, input: unknown) {
    CrmIdSchema.parse(planId); const command = ControlCrmAcquisitionPlanSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId,principal.subjectId,"acquisition.control",planId,command]);
    return this.write(principal,"control",command.operationId,fingerprint,async (store,tx,proof) => {
      const current = await this.plan(store,planId,principal.subjectId), now = await databaseClock(tx); this.revision(current,command.expectedRevision);
      this.admissionData(current, proof);
      if (command.action === "pause" && !["published","running"].includes(current.state)
        || command.action === "complete" && !["published","running","paused"].includes(current.state)
        || command.action === "archive" && !["draft","completed"].includes(current.state)) throw new CrmError("state_conflict", "当前获客状态不接受本次控制");
      const state = ({ pause: "paused", complete: "completed", archive: "archived" } as const)[command.action];
      if (state === "archived" && current.admissionsStarted
        && await new PostgresCrmAcquisitionAdmissions(tx, principal.tenantId).pending(planId, principal.subjectId))
        throw new CrmError("state_conflict", "请先处理或明确取消原待分配/待核候选，不能用归档丢弃接纳意图");
      if (state === "archived" && current.discoveryStarted
        && (await new PostgresCrmAcquisitionDiscovery(tx, principal.tenantId).blockers(planId)).active)
        throw new CrmError("state_conflict", "请先停止原发现委托并核定原未决查询，不能用归档丢弃围栏");
      const value = CrmAcquisitionPlanSchema.parse({ ...current,revision:current.revision+1,state,updatedAt:now.toISOString() });
      await store.updatePlan(current,value); await store.version("plan",value,state,principal.subjectId,now,command.reason);
      return { operationId:command.operationId,planId,candidateId:null,revision:value.revision,action:state };
    });
  }
  review(principal: CorePrincipal, planId: string, candidateId: string, input: unknown) {
    CrmIdSchema.parse(planId); CrmIdSchema.parse(candidateId);
    const command = ReviewCrmAcquisitionCandidateSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId,principal.subjectId,"acquisition.review",planId,candidateId,command]);
    return this.write(principal,"review",command.operationId,fingerprint,async (store,tx,proof) => {
      const plan = await this.plan(store,planId,principal.subjectId), current = await this.candidate(store,planId,candidateId,principal.subjectId);
      this.revision(current,command.expectedRevision);
      if (plan.state === "archived") throw new CrmError("state_conflict", "归档计划的原候选只读");
      if (current.score && !proof.scoringAvailable) throw new CrmError("denied", "当前绑定不可修改已评分候选");
      await this.mutableCandidate(tx, proof, current);
      const now = await databaseClock(tx), value = CrmAcquisitionCandidateSchema.parse({ ...current, revision: current.revision + 1,
        state: command.action === "exclude" ? "excluded" : "requires_review", review: { action: command.action, reason: command.reason, actorId: principal.subjectId, at: now.toISOString() }, updatedAt: now.toISOString() });
      await store.updateCandidate(current,value); await store.version("candidate",value,command.action,principal.subjectId,now,command.reason);
      return { operationId:command.operationId,planId,candidateId,revision:value.revision,action:command.action === "exclude" ? "excluded" : "held" };
    });
  }
  verify(principal: CorePrincipal, planId: string, candidateId: string, input: unknown) {
    CrmIdSchema.parse(planId); CrmIdSchema.parse(candidateId);
    const command = VerifyCrmAcquisitionCandidateSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId,
      "acquisition.verify", planId, candidateId, command]);
    return this.write(principal, "verify", command.operationId, fingerprint, async (store, tx, proof) => {
      const plan = await this.plan(store, planId, principal.subjectId), current = await this.candidate(store, planId, candidateId, principal.subjectId);
      this.revision(current, command.expectedRevision);
      if (!proof.verificationAvailable || plan.state === "archived" || !plan.publication || command.reportId !== current.latestReportId)
        throw new CrmError("state_conflict", "核定须使用当前本人候选的最新报告和原客群版本");
      if (current.score && !proof.scoringAvailable) throw new CrmError("denied", "当前绑定不可修改已评分候选");
      await this.mutableCandidate(tx, proof, current);
      const report = await store.readReport(planId, candidateId, command.reportId, principal.subjectId);
      if (!report) throw new CrmError("state_conflict", "原来源报告尚不可核定");
      const assessment = assessCrmAcquisitionValues(plan.publication.definition, command.fields);
      if (assessment.match !== "matched") throw new CrmError("state_conflict", "核定资料未满足当前客群或缺少必要字段，不能放行接纳");
      const now = await databaseClock(tx), verification = CrmAcquisitionVerificationSchema.parse({ reportId: report.id,
        reportHash: crmAcquisitionReportFingerprint(principal.tenantId, report.source.serviceId, report.input), publishedVersion: plan.publication.version,
        fields: command.fields, fieldsHash: requestFingerprint(command.fields), overrides: crmAcquisitionManualOverrides(report.input.fields, command.fields),
        reason: command.reason, verifiedBy: principal.subjectId, at: now.toISOString() });
      const { score: _oldScore, ...retained } = current;
      const value = CrmAcquisitionCandidateSchema.parse({ ...retained, revision: current.revision + 1, state: "verified", review: null,
        verification, sourceConflicts: [], updatedAt: now.toISOString() });
      await store.updateCandidate(current, value); await store.version("candidate", value, "verified", principal.subjectId, now, command.reason);
      return { operationId: command.operationId, planId, candidateId, revision: value.revision, action: "verified" };
    });
  }
  score(principal: CorePrincipal, planId: string, candidateId: string, input: unknown) {
    CrmIdSchema.parse(planId); CrmIdSchema.parse(candidateId);
    const command = ScoreCrmAcquisitionCandidateSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId,
      "acquisition.score", planId, candidateId, command]);
    return this.write(principal, "score", command.operationId, fingerprint, async (store, tx, proof) => {
      const plan = await this.plan(store, planId, principal.subjectId), current = await this.candidate(store, planId, candidateId, principal.subjectId);
      this.revision(current, command.expectedRevision);
      const verification = current.verification, publication = plan.publication, rule = publication?.definition.scoring;
      await this.mutableCandidate(tx, proof, current);
      if (!proof.scoringAvailable || plan.state === "archived" || !["verified", "ready"].includes(current.state)
        || !verification || !publication || !rule || verification.publishedVersion !== publication.version)
        throw new CrmError("state_conflict", "须按当前已发布规则和已核定字段计算评分");
      await store.verificationBasis(current);
      const now = await databaseClock(tx), score = CrmAcquisitionScoreSchema.parse({ ...scoreCrmAcquisitionFields(rule, publication.definition.target, verification.fields),
        publishedVersion: publication.version, ruleVersion: rule.version, ruleHash: requestFingerprint(rule), verificationHash: requestFingerprint(verification),
        calculatedBy: principal.subjectId, at: now.toISOString() });
      const value = CrmAcquisitionCandidateSchema.parse({ ...current, revision: current.revision + 1, score,
        state: score.eligible ? "ready" : "verified", updatedAt: now.toISOString() });
      await store.updateCandidate(current, value); await store.version("candidate", value, "scored", principal.subjectId, now);
      return { operationId: command.operationId, planId, candidateId, revision: value.revision, action: "scored" };
    });
  }
  private basisCurrent(plan: CrmAcquisitionPlan, candidate: CrmAcquisitionCandidate, admission?: CrmAcquisitionAdmission) {
    const verification = candidate.verification, score = candidate.score, publication = plan.publication, rule = publication?.definition.scoring;
    return Boolean(verification && score?.eligible && publication && rule && !candidate.sourceConflicts?.length && !candidate.review
      && ["ready", "pending_assignment", "admitted"].includes(candidate.state) && verification.publishedVersion === publication.version
      && score.ruleHash === requestFingerprint(rule)
      && (!admission || requestFingerprint(admission.intent.verification) === requestFingerprint(verification)
        && requestFingerprint(admission.intent.score) === requestFingerprint(score)));
  }
  admission(principal: CorePrincipal, planId: string, candidateId: string) {
    return this.run(principal, "read", "original_receipt", async (store, tx, proof) => {
      const plan = await this.plan(store, CrmIdSchema.parse(planId), principal.subjectId), candidate = await this.candidate(store, planId, candidateId, principal.subjectId);
      const row = proof.admissionAvailable ? await new PostgresCrmAcquisitionAdmissions(tx, principal.tenantId).read(planId, candidateId, principal.subjectId) : undefined;
      if (row && candidate.admissionRevision !== row.revision) throw new CrmError("state_conflict", "候选原接纳修订不一致");
      return CrmAcquisitionAdmissionLookupSchema.parse({ admission: row ?? null,
        available: proof.admissionAvailable && Boolean(this.input.leadParticipant), basisCurrent: this.basisCurrent(plan, candidate, row) });
    });
  }
  admissionOptions(principal: CorePrincipal, planId: string) {
    return this.run(principal, "admit", "business", async (store, tx, proof) => {
      await this.plan(store, planId, principal.subjectId);
      if (!proof.admissionAvailable || !this.input.leadParticipant) throw new CrmError("denied", "当前宿主尚未装配原线索接纳");
      const participant = this.input.leadParticipant(tx, await databaseClock(tx), principal), value = await participant.options(principal);
      await participant.revalidate(); return value;
    });
  }
  assignmentCandidates(principal: CorePrincipal, planId: string, input: unknown) {
    const query = CrmAcquisitionAssignmentCandidateQuerySchema.parse(input);
    return this.run(principal, "admit", "business", async (store, tx, proof) => {
      await this.plan(store, planId, principal.subjectId);
      if (!proof.admissionAvailable || !this.input.leadParticipant) throw new CrmError("denied", "当前宿主尚未装配原线索分配");
      const participant = this.input.leadParticipant(tx, await databaseClock(tx), principal), rows = await participant.candidates(principal, query);
      await participant.revalidate(); return CrmAcquisitionAssignmentCandidatesSchema.parse(rows);
    });
  }
  assignments(principal: CorePrincipal, input: unknown) {
    const query = CrmAcquisitionAssignmentQuerySchema.parse(input);
    return this.run(principal, "read", "original_receipt", async (store, tx, proof) => {
      if (!proof.admissionAvailable) return CrmAcquisitionAssignmentPageSchema.parse({ rows: [], next: null, available: false });
      if (query.planId) await this.plan(store, query.planId, principal.subjectId);
      const values = await new PostgresCrmAcquisitionAdmissions(tx, principal.tenantId).query(principal.subjectId, query), rows = [];
      for (const value of values.slice(0,query.limit)) {
        const plan = await this.plan(store, value.planId, principal.subjectId), candidate = await this.candidate(store, value.planId, value.candidateId, principal.subjectId);
        if (candidate.admissionRevision !== value.revision) throw new CrmError("state_conflict", "原待分配与候选修订不一致");
        rows.push({ planId: value.planId, candidateId: value.candidateId, name: value.intent.verification.fields.name,
          revision: value.revision, candidateRevision: candidate.revision, requestedOwnerId: value.intent.ownerId,
          pendingReason: value.pendingReason!, basisCurrent: this.basisCurrent(plan, candidate, value), updatedAt: value.updatedAt });
      }
      const last = rows.at(-1);
      return CrmAcquisitionAssignmentPageSchema.parse({ rows, next: values.length > query.limit && last
        ? { candidateId: last.candidateId, updatedAt: last.updatedAt } : null, available: Boolean(this.input.leadParticipant) });
    });
  }
  admit(principal: CorePrincipal, planId: string, candidateId: string, input: unknown) {
    CrmIdSchema.parse(planId); CrmIdSchema.parse(candidateId);
    const command = AdmitCrmAcquisitionCandidateSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId,
      "acquisition.admit", planId, candidateId, command]); let participant: CrmAcquisitionLeadParticipant | undefined;
    return this.write(principal, "admit", command.operationId, fingerprint, async (store, tx, proof) => {
      const plan = await this.plan(store, planId, principal.subjectId), candidate = await this.candidate(store, planId, candidateId, principal.subjectId);
      this.revision(candidate, command.expectedRevision);
      if (!proof.admissionAvailable || !this.input.leadParticipant || !["published", "running", "completed"].includes(plan.state)
        || !["ready", "pending_assignment"].includes(candidate.state) || !this.basisCurrent(plan, candidate))
        throw new CrmError("state_conflict", "须在未暂停的原计划内，按当前核定与合格评分明确接纳");
      const admissions = new PostgresCrmAcquisitionAdmissions(tx, principal.tenantId), previous = await admissions.read(planId, candidateId, principal.subjectId);
      if (previous?.state === "admitted" || previous && previous.revision >= Number.MAX_SAFE_INTEGER)
        throw new CrmError("state_conflict", "该候选已有唯一接纳结果或修订已达上限，请核对原记录");
      const now = await databaseClock(tx);
      if (new Date(command.task.dueAt).toISOString() !== command.task.dueAt || Date.parse(command.task.dueAt) <= now.getTime()
        || command.task.remindAt && (new Date(command.task.remindAt).toISOString() !== command.task.remindAt || Date.parse(command.task.remindAt) <= now.getTime()))
        throw new CrmError("state_conflict", "请明确选择未来的首次跟进与提醒时间，不补排过期意图");
      await this.input.authorization.requireNewBusiness(tx, principal.tenantId);
      const intent = CrmAcquisitionAdmissionIntentSchema.parse({ ...command, verification: candidate.verification, score: candidate.score, requestedAt: now.toISOString() });
      participant = this.input.leadParticipant(tx, now, principal);
      const receiver = await participant.prepare(principal, intent), fields = intent.verification.fields, points: CrmDuplicateQuery["points"] = [];
      if (fields.email) points.push({ kind: "email", value: fields.email }); if (fields.phone) points.push({ kind: "phone", value: fields.phone });
      const criteria: CrmDuplicateQuery = { name: fields.name, kind: fields.kind, points, limit: 1 };
      const duplicates = await participant.duplicates(principal, criteria), suspect = duplicates.rows.length > 0 || await participant.suspect(criteria);
      // 隐藏和可见的疑似重复都回同一种待核状态。关联/合并须另经原对象权威明确办理。
      const pendingReason = suspect ? "review_required" as const : !receiver ? "receiver_unavailable" as const : undefined;
      const result = pendingReason ? undefined : await participant.create(principal, candidateId, intent);
      const row = CrmAcquisitionAdmissionSchema.parse({ planId, candidateId, ownerId: principal.subjectId, revision: (previous?.revision ?? 0) + 1,
        candidateRevision: candidate.revision + 1, state: result ? "admitted" : "pending", intent,
        ...(pendingReason ? { pendingReason } : {}), ...(result ? { result } : {}), createdAt: previous?.createdAt ?? now.toISOString(), updatedAt: now.toISOString() });
      const value = CrmAcquisitionCandidateSchema.parse({ ...candidate, revision: candidate.revision + 1, admissionRevision: row.revision,
        state: result ? "admitted" : pendingReason === "receiver_unavailable" ? "pending_assignment" : "requires_review", updatedAt: now.toISOString() });
      await admissions.save(previous, row); await store.updateCandidate(candidate, value);
      await store.version("candidate", value, result ? "admitted" : "assignment_queued", principal.subjectId, now, command.reason, row);
      if (!plan.admissionsStarted) {
        this.revision(plan, plan.revision);
        const next = CrmAcquisitionPlanSchema.parse({ ...plan, admissionsStarted: true, revision: plan.revision + 1, updatedAt: now.toISOString() });
        await store.updatePlan(plan, next); await store.version("plan", next, "admission_started", principal.subjectId, now);
      }
      return { operationId: command.operationId, planId, candidateId, revision: value.revision,
        action: result ? "admitted" : "assignment_queued", ...(result ? { leadId: result.lead.leadId, taskId: result.task.taskId } : {}) };
    }, () => participant?.revalidate() ?? Promise.resolve());
  }
  cancelAdmission(principal: CorePrincipal, planId: string, candidateId: string, input: unknown) {
    CrmIdSchema.parse(planId); CrmIdSchema.parse(candidateId);
    const command = CancelCrmAcquisitionAdmissionSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId,
      "acquisition.cancel-admission", planId, candidateId, command]);
    return this.write(principal, "admit", command.operationId, fingerprint, async (store, tx, proof) => {
      const plan = await this.plan(store, planId, principal.subjectId), candidate = await this.candidate(store, planId, candidateId, principal.subjectId);
      this.revision(candidate, command.expectedRevision);
      if (!proof.admissionAvailable) throw new CrmError("denied", "当前绑定不可处理原接纳意图");
      const admissions = new PostgresCrmAcquisitionAdmissions(tx, principal.tenantId), previous = await admissions.read(planId, candidateId, principal.subjectId);
      if (!previous || previous.state !== "pending" || previous.revision >= Number.MAX_SAFE_INTEGER)
        throw new CrmError("state_conflict", "仅待分配/待核意图可以取消，不能撤销已接纳线索");
      const now = await databaseClock(tx), { pendingReason: _pending, ...retained } = previous;
      const row = CrmAcquisitionAdmissionSchema.parse({ ...retained, state: "cancelled", revision: previous.revision + 1,
        candidateRevision: candidate.revision + 1, cancellation: { reason: command.reason, at: now.toISOString() }, updatedAt: now.toISOString() });
      const current = this.basisCurrent(plan, candidate), value = CrmAcquisitionCandidateSchema.parse({ ...candidate,
        state: current ? "ready" : "requires_review", revision: candidate.revision + 1, admissionRevision: row.revision, updatedAt: now.toISOString() });
      await admissions.save(previous, row); await store.updateCandidate(candidate, value);
      await store.version("candidate", value, "admission_cancelled", principal.subjectId, now, command.reason, row);
      return { operationId: command.operationId, planId, candidateId, revision: value.revision, action: "admission_cancelled" };
    });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    CrmIdSchema.parse(operationId); return this.run(principal,"read","original_receipt",async store => {
      const original = await store.originalOperation(operationId);
      if (!original || original.actorId !== principal.subjectId) return CrmAcquisitionReceiptLookupSchema.parse({ status:"unavailable" });
      await this.plan(store,original.result.planId,principal.subjectId); return CrmAcquisitionReceiptLookupSchema.parse({ status:"recorded",receipt:original.result });
    });
  }
  async receiveDiscovery(tx: Tx, lease: ServiceIdentityLease, input: CrmAcquisitionReportInput): Promise<CrmAcquisitionIngressReceipt> {
    const report = ReceiveCrmAcquisitionCandidateSchema.parse(input);
    if (!this.input.discoveryConfigured?.() || !("coreId" in lease.scope)) throw new CrmError("denied", "主动发现来源未实际装配");
    validScope(lease.scope); await lease.revalidate(); await this.services.authority.assertCurrent(tx,lease.principal,lease.scope,target(report));
    const result = await this.receive(tx,lease.principal,report,()=>this.input.discoveryConfigured?.()===true);
    await lease.revalidate(); return result;
  }
  private async receive(tx: Tx, principal: ServicePrincipal, report: CrmAcquisitionReportInput,
    configured: () => boolean = () => this.configured()): Promise<CrmAcquisitionIngressReceipt> {
    return this.input.authorization.member(tx,principal.tenantId,principal.ownerUserId,"receive","original_receipt",async () => {
      await this.lock(tx,principal.tenantId); const store = this.store(tx,principal.tenantId);
      const original = await store.originalReport(principal.serviceId,report.sourceEventId);
      if (original) {
        if (original.source.ownerUserId !== principal.ownerUserId || original.input.planId !== report.planId
          || crmAcquisitionReportFingerprint(principal.tenantId,principal.serviceId,original.input) !== crmAcquisitionReportFingerprint(principal.tenantId,principal.serviceId,report))
          throw new CrmError("operation_conflict", "原来源事件已有其他输入或计划，不能重复造候选");
        return original.receipt;
      }
      return this.input.authorization.member(tx,principal.tenantId,principal.ownerUserId,"receive","business",async proof => {
        if (!configured()) throw new CrmError("denied", "当前获客来源已停用");
        await this.input.authorization.requireNewBusiness(tx,principal.tenantId);
        const current = await this.plan(store,report.planId,principal.ownerUserId), publication = current.publication, now = await databaseClock(tx);
        this.admissionData(current, proof);
        if (!publication || !["published","running"].includes(current.state) || publication.version !== report.publishedVersion
          || publication.delegationHash !== proof.delegationHash || Date.parse(publication.definition.expiresAt) <= now.getTime()
          || current.reportCount >= publication.definition.reportLimit || current.revision >= Number.MAX_SAFE_INTEGER)
          throw new CrmError("state_conflict", "原获客版本、委托、期限或额度已停止，须明确重新发布未来接入");
        if (publication.definition.scoring && !proof.scoringAvailable) throw new CrmError("denied", "当前绑定不可接纳带规则评分的版本");
        if (new Date(report.observedAt).toISOString() !== report.observedAt || Date.parse(report.observedAt) > now.getTime()
          || Date.parse(report.observedAt) < Date.parse(publication.at) || Object.values(report.fields).some(field => field
            && (new Date(field.obtainedAt).toISOString() !== field.obtainedAt || Date.parse(field.obtainedAt) > Date.parse(report.observedAt))))
          throw new CrmError("state_conflict", "来源取得时间不可核定，重新发布不补接过期积压");
        const reportId = `ar${crmAcquisitionEventKey(principal.tenantId,principal.serviceId,report.sourceEventId).slice(0,32)}`;
        const source = { kind:"service" as const, serviceId:principal.serviceId, ownerUserId:principal.ownerUserId, authentication:principal.authentication };
        const external = await store.external(principal.serviceId,report.externalId); let candidate: CrmAcquisitionCandidate | undefined;
        if (!external) {
          if (current.candidateCount >= publication.definition.candidateLimit) throw new CrmError("state_conflict", "原计划候选额度已用完");
          const assessment = assessCrmAcquisitionCandidate(publication.definition,report.fields);
          candidate = CrmAcquisitionCandidateSchema.parse({ id:`ac${crmAcquisitionExternalKey(principal.tenantId,principal.serviceId,report.externalId).slice(0,32)}`,
            planId:current.id,publishedVersion:publication.version,ownerId:principal.ownerUserId,revision:1,state:assessment.match === "excluded" ? "excluded" : "needs_verification",
            externalId:report.externalId,source,initialReportId:reportId,latestReportId:reportId,initialFields:report.fields,assessment,reportCount:1,review:null,
            createdAt:now.toISOString(),updatedAt:now.toISOString() });
          await store.insertCandidate(candidate);
        } else if (external.ownerId === principal.ownerUserId && external.planId === current.id) {
          const previous = await this.candidate(store,current.id,external.id,principal.ownerUserId);
          if (previous.reportCount >= 100 || previous.revision >= Number.MAX_SAFE_INTEGER) throw new CrmError("state_conflict", "该来源候选的原报告容量或修订已达上限");
          const assessment = assessCrmAcquisitionCandidate(publication.definition,report.fields);
          if (previous.verification && !proof.verificationAvailable) throw new CrmError("denied", "当前绑定不可修改已核定候选");
          if (previous.score && !proof.scoringAvailable) throw new CrmError("denied", "当前绑定不可修改已评分候选");
          if (previous.admissionRevision && !proof.admissionAvailable) throw new CrmError("denied", "当前绑定不可追加已有接纳映射的候选");
          const basis = previous.verification ? await store.verificationBasis(previous) : undefined;
          // 已出现的来源差异须明确重新核定；后续来源改回旧值也不能自动解除待核。
          const sourceConflicts = basis ? [...new Set([...(previous.sourceConflicts ?? []), ...crmAcquisitionSourceConflicts(basis.input.fields, report.fields)])] : [];
          const state = previous.state === "admitted" ? "admitted" : previous.review ? previous.state : previous.verification
            ? sourceConflicts.length || previous.verification.publishedVersion !== publication.version ? "requires_review"
              : previous.score?.eligible && previous.score.publishedVersion === publication.version
                && previous.score.verificationHash === requestFingerprint(previous.verification)
                && publication.definition.scoring && previous.score.ruleHash === requestFingerprint(publication.definition.scoring)
                  ? previous.state === "pending_assignment" || previous.state === "requires_review" && previous.admissionRevision
                    ? previous.state : "ready" : "verified"
            : assessment.match === "excluded" ? "excluded" : "needs_verification";
          candidate = CrmAcquisitionCandidateSchema.parse({ ...previous,revision:previous.revision+1,latestReportId:reportId,assessment,
            state, ...(basis ? { sourceConflicts } : {}), reportCount:previous.reportCount+1,updatedAt:now.toISOString() });
          await store.updateCandidate(previous,candidate);
        }
        // 其他计划的同源外部ID只返回处理结果，不释放该候选标识、归属或字段，也不自动合并。
        const receipt = CrmAcquisitionIngressReceiptSchema.parse({ reportId,planId:current.id,status:candidate ? "candidate_recorded" : "duplicate_source",
          candidateId:candidate?.id ?? null,candidateRevision:candidate?.revision ?? null });
        await store.insertReport(CrmAcquisitionReportSchema.parse({ id:reportId,source,input:report,recordedAt:now.toISOString(),receipt }));
        if (candidate) await store.version("candidate",candidate,external ? "source_reported" : "discovered",null,now);
        const candidateCount = current.candidateCount + (external ? 0 : 1), reportCount = current.reportCount + 1;
        const next = CrmAcquisitionPlanSchema.parse({ ...current,revision:current.revision+1,candidateCount,reportCount,
          state:candidateCount >= publication.definition.candidateLimit || reportCount >= publication.definition.reportLimit ? "completed" : "running",updatedAt:now.toISOString() });
        await store.updatePlan(current,next); await store.version("plan",next,"source_received",null,now);
        await serviceAudit(tx,principal.tenantId,null,"crm.acquisition.source-received",principal.serviceId,
          { planId:current.id,reportId,candidateId:receipt.candidateId,ownerUserId:principal.ownerUserId,publishedVersion:publication.version,
            fingerprint:crmAcquisitionReportFingerprint(principal.tenantId,principal.serviceId,report),status:receipt.status });
        const latest = await this.plan(store,current.id,principal.ownerUserId);
        if (!configured() || requestFingerprint(latest) !== requestFingerprint(next)
          || Date.parse(publication.definition.expiresAt) <= (await databaseClock(tx)).getTime()) throw new CrmError("denied", "来源提交前的计划或期限已变化");
        await proof.revalidate(); return receipt;
      });
    });
  }
}
