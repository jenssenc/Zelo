import { crmPlatformData } from "./platform-data-port";
/** 有界逐行执行：委托与占用先持久化，原领域结果与行结果同事务。
 * 取消和失权持久停止；unknown只核原收据并在原行锁内撤销旧占用，明确未提交才允许人工继续。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { HttpException } from "@nestjs/common";
import { empty, sqltag as sql } from "@prisma/client/runtime/library";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError } from "./contracts";
import { CRM_IMPORT_EXECUTION_VERSION, ControlCrmImportExecutionSchema, ReconcileCrmImportExecutionSchema, StartCrmImportExecutionSchema,
  type CrmImportBatch, type CrmImportStoredRow, type CrmImportStopReasonSchema, type CrmImportRow } from "./import-contracts";
import { CrmImportExecutionSchema, type CrmImportExecution, type CrmImportExecutionCandidate, type CrmImportExecutionRow,
  type CrmImportWorkerLease } from "./import-execution-contracts";
import { PostgresCrmImportExecutionRepository, crmImportExecutionSummary, crmImportExecutionBatchState } from "./import-execution-postgres";
import type { createCrmImportDomainParticipant, CrmImportWorkerAuthorize } from "./import-execution-platform";
import type { CrmImportBatchService } from "./import-service";
import { PostgresCrmImportRepository } from "./import-postgres";
import { PostgresCrmImportRevisionRepository, crmImportCorrectionSummary, crmImportDependenciesMatch } from "./import-revision-postgres";
import type { CrmImportStoredRowRevision } from "./import-revision-contracts";
import type { z } from "zod";

type StopReason = z.infer<typeof CrmImportStopReasonSchema>;
type Domain = ReturnType<typeof createCrmImportDomainParticipant<PlatformCoreTransaction>>;
export type CrmImportSourceGuard<Tx> = (tx: Tx, batch: CrmImportBatch, run: CrmImportExecution) => Promise<void>;
type Context<Tx extends PlatformCoreTransaction> = { tx: Tx; store: PostgresCrmImportRepository<Tx>; repo: PostgresCrmImportExecutionRepository<Tx>;
  batch: CrmImportBatch; run: CrmImportExecution; lease: CrmImportWorkerLease; domain: Domain };
const factOperation = (id: string, state: string) => "ir_" + createHash("sha256").update(JSON.stringify([id, state])).digest("hex").slice(0, 32);
class CrmImportVersionMismatch extends Error {}

export class CrmImportExecutionService<Tx extends PlatformCoreTransaction> {
  constructor(private readonly input: { database: CoreHostSqlClient<Tx> & Pick<Tx, "$queryRaw">; batches: CrmImportBatchService<Tx>;
    authorize: CrmImportWorkerAuthorize<Tx>; domain(tx: Tx, run: Pick<CrmImportExecution, "tenantId" | "ownerId">, lease: CrmImportWorkerLease): Domain;
    audit: PlatformCoreBusinessAudit<Tx> }, private readonly clock: () => Date = () => new Date(), private readonly id: () => string = randomUUID) {}
  private async originals(context: Context<Tx>) {
    const { store, batch, run } = context, preview = await store.preview(batch.id, run.previewId);
    if (!batch.source || !batch.preview || batch.preview.id !== run.previewId || preview.contentHash !== run.contentHash
      || preview.mappingHash !== run.mappingHash || preview.fileAssetId !== batch.source.fileAssetId
      || batch.source.contentHash !== run.contentHash || requestFingerprint(batch.execution) !== requestFingerprint(crmImportExecutionSummary(run)))
      throw new CrmError("state_conflict", "导入执行已不属于原冻结预览");
    const values = await store.rows(batch.id, run.previewId, 0, 500);
    if (values.next || values.rows.length !== preview.rowCount) throw new CrmError("state_conflict", "导入原预览行不完整");
    for (const [index, row] of values.rows.entries()) {
      if (row.rowNumber !== index + 1 || row.intent && row.fingerprint !== requestFingerprint({ batchId: batch.id,
        sourceHash: run.contentHash, mappingHash: run.mappingHash, rowNumber: row.rowNumber, rowKey: row.rowKey ?? null, intent: row.intent }))
        throw new CrmError("state_conflict", "导入原行意图与冻结指纹不一致");
    }
    return values.rows;
  }
  private async facts(context: Context<Tx>, originals: CrmImportStoredRow[]) {
    const values = await context.repo.rows(context.run.id);
    if (values.length !== originals.length || values.some((row, index) => row.rowNumber !== originals[index].rowNumber
      || row.operationId !== originals[index].operationId || row.fingerprint !== originals[index].fingerprint))
      throw new CrmError("state_conflict", "执行行与原预览操作不一致");
    return values;
  }
  private async effective(context: Context<Tx>, originals: CrmImportStoredRow[], facts?: CrmImportExecutionRow[]) {
    const resolved = context.lease.revisionDataAvailable
      ? await new PostgresCrmImportRevisionRepository(context.tx, context.run.tenantId, context.batch.id, context.run.ownerId).effective(context.run.previewId, originals)
      : { rows: originals, revisions: new Map<number, CrmImportStoredRowRevision>() };
    if (facts?.some(row => row.correctionId !== resolved.revisions.get(row.rowNumber)?.id))
      throw new CrmError("state_conflict", "执行行修订指针与当前原行修订不一致");
    return resolved;
  }
  /** 报告与修正使用同一原行/结果观察；不依赖worker、文件运输或伪造执行实例。 */
  async snapshot(tx: Tx, store: PostgresCrmImportRepository<Tx>, lease: CrmImportWorkerLease, batch: CrmImportBatch, previewId: string) {
    const preview = await store.preview(batch.id, previewId), found = await store.rows(batch.id, previewId, 0, 500), originals = found.rows;
    if (found.next || originals.length !== preview.rowCount || originals.some((row, index) => row.rowNumber !== index + 1
      || row.intent && row.fingerprint !== requestFingerprint({ batchId: batch.id, sourceHash: preview.contentHash,
        mappingHash: preview.mappingHash, rowNumber: row.rowNumber, rowKey: row.rowKey ?? null, intent: row.intent })))
      throw new CrmError("state_conflict", "原预览行或冻结意图不完整");
    const domain = this.input.domain(tx, { tenantId: batch.tenantId, ownerId: batch.ownerId }, lease);
    if (!batch.execution || batch.execution.previewId !== previewId) {
      const resolved = lease.revisionDataAvailable
        ? await new PostgresCrmImportRevisionRepository(tx, batch.tenantId, batch.id, batch.ownerId).effective(previewId, originals)
        : { rows: originals, revisions: new Map<number, CrmImportStoredRowRevision>() };
      return { preview, originals, ...resolved, facts: undefined, run: undefined, domain };
    }
    const run = await new PostgresCrmImportExecutionRepository(tx, batch.tenantId, batch.id, lease.userId).run(batch.execution.id);
    const context = this.context(tx, store, batch, run, lease); await this.originals(context);
    const facts = await this.facts(context, originals), resolved = await this.effective(context, originals, facts);
    return { preview, originals, ...resolved, facts, run, domain };
  }
  private context(tx: Tx, store: PostgresCrmImportRepository<Tx>, batch: CrmImportBatch, run: CrmImportExecution, lease: CrmImportWorkerLease): Context<Tx> {
    if (run.tenantId !== lease.tenantId || run.ownerId !== lease.userId || run.batchId !== batch.id || run.ownerId !== batch.ownerId)
      throw new CrmError("denied", "导入执行与当前委托主体不一致");
    return { tx, store, batch, run, lease, repo: new PostgresCrmImportExecutionRepository(tx, run.tenantId, run.batchId, run.ownerId),
      domain: this.input.domain(tx, run, lease) };
  }
  private async sync(context: Context<Tx>, value = context.run) {
    const counts = await context.repo.counts(value.id, context.batch.preview!.rowCount), now = this.clock().toISOString();
    let run = { ...value, counts, updatedAt: now };
    if (run.state === "active" && !counts.pending && !counts.processing && !counts.unknown)
      run = { ...run, state: "complete", revision: run.revision + 1 };
    run = CrmImportExecutionSchema.parse(run);
    await context.repo.updateRun(context.run, run);
    const batch = { ...context.batch, revision: context.batch.revision + 1, execution: crmImportExecutionSummary(run),
      state: crmImportExecutionBatchState(run), updatedAt: now };
    await context.store.update(context.batch, batch); context.batch = batch; context.run = run; return batch;
  }
  private async rowAudit(context: Context<Tx>, row: CrmImportExecutionRow, operationId: string, state: string) {
    await this.input.audit.recordCoreBusinessReceipt(context.tx, { tenantId: context.run.tenantId, userId: context.run.ownerId,
      coreId: CRM_CORE_ID, targetType: "crm-import-row", targetId: context.run.id, operationId, revision: row.revision,
      fingerprint: requestFingerprint([context.run.id, row.rowNumber, row.operationId, row.fingerprint, row.correctionId ?? null, state]), state });
  }
  private async control(context: Context<Tx>, operationId: string, state: string, reason: string, executor: "operator" | "crm-import-worker") {
    await context.repo.control(context.run.id, operationId, context.run.revision, { executionId: context.run.id, revision: context.run.revision,
      state, reason, executor, ownerId: context.run.ownerId, at: this.clock().toISOString(), bindingRevision: context.run.bindingRevision });
  }
  async startWithin(tx: Tx, principal: CorePrincipal, batchId: string, input: unknown) {
    const command = StartCrmImportExecutionSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "import.start", batchId, command]);
    return this.input.batches.within(tx, principal, async (_same, store, access) => {
      const original = await this.input.batches.previous(store, command.operationId, fingerprint); if (original) return original;
      const batch = await store.batch(batchId);
      if (!access.executionDataAvailable || batch.state !== "validated" || batch.execution || !batch.source || !batch.preview
        || batch.preview.id !== command.previewId || batch.revision !== command.expectedRevision)
        throw new CrmError("revision_conflict", "导入批次尚未就绪或原预览已变化");
      const now = this.clock().toISOString(); let run = CrmImportExecutionSchema.parse({ tenantId: batch.tenantId, batchId, ownerId: batch.ownerId,
        id: this.id(), previewId: batch.preview.id, revision: 1, version: CRM_IMPORT_EXECUTION_VERSION, state: "active",
        contentHash: batch.source.contentHash, mappingHash: batch.preview.mappingHash, submittedOperationId: command.operationId,
        bindingId: access.bindingId, bindingRevision: access.bindingRevision, counts: batch.preview.counts, startedAt: now, updatedAt: now });
      const pending = { ...batch, execution: crmImportExecutionSummary(run) }, context = this.context(tx, store, pending, run, access);
      const originals = await this.originals(context), resolved = await this.effective(context, originals), rows = resolved.rows;
      const counts = { pending: 0, processing: 0, committed: 0, rejected: 0, dependency_unmet: 0, unknown: 0, cancelled: 0 };
      for (const row of rows) ++counts[row.state];
      run = CrmImportExecutionSchema.parse({ ...run, counts }); context.run = run;
      if (!rows.some(row => row.state === "pending") || rows.some(row => row.state === "pending" && (row.recordType === "invalid"
        || !access.canRead[row.recordType] || row.intent?.kind !== "customer-reference" && !access.canCreate[row.recordType])))
        throw new CrmError("denied", "原预览没有当前可提交的本人行或领域资格已变化");
      await context.repo.create(run, originals, rows, new Map([...resolved.revisions].map(([number, value]) => [number, value.id])));
      const changed = { ...batch, execution: crmImportExecutionSummary(run), state: "running" as const, revision: batch.revision + 1, updatedAt: now };
      await store.update(batch, changed); context.batch = changed;
      await this.control(context, command.operationId, "started", "明确提交原冻结预览", "operator");
      return this.input.batches.record(tx, store, { operationId: command.operationId, action: "started", batchId,
        revision: changed.revision, previewId: run.previewId, executionId: run.id }, fingerprint);
    });
  }
  cancel(principal: CorePrincipal, batchId: string, input: unknown) {
    const command = ControlCrmImportExecutionSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "import.cancel", batchId, command]);
    return this.input.batches.run(principal, async (tx, store, access) => {
      const original = await this.input.batches.previous(store, command.operationId, fingerprint); if (original) return original;
      const batch = await store.batch(batchId), repo = new PostgresCrmImportExecutionRepository(tx, batch.tenantId, batchId, batch.ownerId), run = await repo.run(command.executionId);
      if (batch.execution?.id !== run.id || run.state === "complete" || run.revision !== command.expectedRevision)
        throw new CrmError("revision_conflict", "原导入控制已变化或已经完成");
      const context = this.context(tx, store, batch, run, access), originals = await this.originals(context), facts = await this.facts(context, originals);
      await this.effective(context, originals, facts);
      for (const row of facts) if (row.state === "pending") await repo.updateRow(run.id, row, { ...row, state: "cancelled", revision: row.revision + 1,
        notCommitted: "not_dispatched", updatedAt: this.clock().toISOString() });
      await this.sync(context, { ...run, state: "stopped", stopReason: "cancelled", revision: run.revision + 1 });
      await this.control(context, command.operationId, "cancelled", command.reason, "operator");
      return this.input.batches.record(tx, store, { operationId: command.operationId, action: "cancelled", batchId,
        revision: context.batch.revision, previewId: run.previewId, executionId: run.id }, fingerprint);
    }, "original_receipt");
  }
  async continueWithin(tx: Tx, principal: CorePrincipal, batchId: string, input: unknown) {
    const command = ControlCrmImportExecutionSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "import.continue", batchId, command]);
    return this.input.batches.within(tx, principal, async (_same, store, access) => {
      const original = await this.input.batches.previous(store, command.operationId, fingerprint); if (original) return original;
      const batch = await store.batch(batchId), repo = new PostgresCrmImportExecutionRepository(tx, batch.tenantId, batchId, batch.ownerId), run = await repo.run(command.executionId);
      if (!access.executionDataAvailable || batch.execution?.id !== run.id || run.state !== "stopped" || run.revision !== command.expectedRevision
        || run.version !== CRM_IMPORT_EXECUTION_VERSION || run.bindingId !== access.bindingId)
        throw new CrmError("revision_conflict", "导入继续需要原停止委托和兼容的当前绑定");
      const context = this.context(tx, store, batch, run, access), originals = await this.originals(context), facts = await this.facts(context, originals);
      const resolved = await this.effective(context, originals, facts), effective = resolved.rows;
      if (facts.some(row => ["processing", "unknown"].includes(row.state))) throw new CrmError("state_conflict", "先核对原处理中或未知行，不能重新派发");
      const reset = facts.filter(row => row.state === "cancelled" && Boolean(row.notCommitted)
        || row.state === "rejected" && row.notCommitted === "transaction_fenced");
      for (const row of reset) {
        const source = effective[row.rowNumber - 1];
        if (source.state !== "pending") throw new CrmError("state_conflict", "原拒绝预览行不能以继续改写");
        await repo.updateRow(run.id, row, { ...row, state: "pending", revision: row.revision + 1, issues: [], notCommitted: undefined,
          action: undefined, claimId: undefined, recoverAfter: undefined, updatedAt: this.clock().toISOString() });
      }
      const latest = await repo.rows(run.id), byKey = new Map(effective.filter(row => row.rowKey).map(row => [row.rowKey!, row.rowNumber]));
      for (const row of latest) if (row.state === "dependency_unmet" && effective[row.rowNumber - 1].state === "pending" && !row.action
        && crmImportDependenciesMatch(effective[row.rowNumber - 1], originals, effective, resolved.revisions.get(row.rowNumber))
        && effective[row.rowNumber - 1].dependencies.every(key => ["pending", "committed"].includes(latest[(byKey.get(key) ?? 0) - 1]?.state)))
        await repo.updateRow(run.id, row, { ...row, state: "pending", revision: row.revision + 1, issues: [], updatedAt: this.clock().toISOString() });
      const resumed = await repo.rows(run.id);
      if (!resumed.some(row => row.state === "pending")) throw new CrmError("state_conflict", "没有可明确继续的未提交原行");
      for (const row of resumed) if (row.state === "pending") {
        const source = effective[row.rowNumber - 1];
        if (source.recordType === "invalid" || !access.canRead[source.recordType] || source.intent?.kind !== "customer-reference" && !access.canCreate[source.recordType])
          throw new CrmError("denied", "待继续原行的当前领域资格不足");
      }
      await this.sync(context, { ...run, state: "active", stopReason: undefined, revision: run.revision + 1, bindingRevision: access.bindingRevision });
      await this.control(context, command.operationId, "continued", command.reason, "operator");
      return this.input.batches.record(tx, store, { operationId: command.operationId, action: "continued", batchId,
        revision: context.batch.revision, previewId: run.previewId, executionId: run.id }, fingerprint);
    });
  }
  private async recover(context: Context<Tx>, facts: CrmImportExecutionRow[], force = false) {
    const row = facts.find(value => value.state === "unknown" || value.state === "processing"
      && (force || value.recoverAfter && new Date(value.recoverAfter) <= this.clock())); if (!row) return false;
    if (!row.action || !row.claimId) throw new CrmError("state_conflict", "未知原行缺少原派发占用");
    const result = await context.domain.lookup(row.action), now = this.clock().toISOString();
    // 原领域写入必持该行锁且与 committed 行一起提交。此锁等待原事务结束，撤销占用后迟到派发只能拒绝。
    // “原账无记录＋撤销原行占用”是本数据库的确定未提交证据，不是以租约、TTL或超时判断未提交。
    await context.repo.resolveClaim(context.run.id, row, result ? "committed" : "not_committed", now);
    const changed: CrmImportExecutionRow = { ...row, revision: row.revision + 1, claimId: undefined, recoverAfter: undefined, updatedAt: now,
      state: result ? "committed" : context.run.stopReason === "cancelled" ? "cancelled" : "rejected", result,
      notCommitted: result ? undefined : "transaction_fenced", issues: result ? [] : [{ code: "execution_uncommitted", message: "原行占用已撤销且无原提交；须显式继续" }] };
    await context.repo.updateRow(context.run.id, row, changed);
    let run = context.run;
    if (!result && run.state === "active") run = { ...run, state: "stopped", stopReason: "interrupted", revision: run.revision + 1 };
    await this.sync(context, run);
    await this.rowAudit(context, changed, factOperation(row.claimId, "reconciled"), result ? "committed" : "not-committed-fenced");
    return true;
  }
  reconcile(principal: CorePrincipal, batchId: string, input: unknown) {
    const command = ReconcileCrmImportExecutionSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "import.reconcile", batchId, command]);
    return this.input.batches.run(principal, async (tx, store, access) => {
      const original = await this.input.batches.previous(store, command.operationId, fingerprint); if (original) return original;
      const batch = await store.batch(batchId), run = await new PostgresCrmImportExecutionRepository(tx, batch.tenantId, batchId, batch.ownerId).run(command.executionId);
      if (batch.execution?.id !== run.id || run.version !== CRM_IMPORT_EXECUTION_VERSION) throw new CrmError("state_conflict", "原执行版本或批次已变化");
      const context = this.context(tx, store, batch, run, access), originals = await this.originals(context);
      const facts = await this.facts(context, originals); await this.effective(context, originals, facts); await this.recover(context, facts, true);
      return this.input.batches.record(tx, store, { operationId: command.operationId, action: "reconciled", batchId,
        revision: context.batch.revision, previewId: run.previewId, executionId: run.id }, fingerprint);
    }, "original_receipt");
  }
  async project(tx: Tx, principal: CorePrincipal, store: PostgresCrmImportRepository<Tx>, lease: CrmImportWorkerLease,
    batch: CrmImportBatch, previewId: string, rows: CrmImportStoredRow[]): Promise<CrmImportRow[]> {
    if (lease.userId !== principal.subjectId || batch.ownerId !== principal.subjectId) throw new CrmError("denied", "报告只属于当前本人批次");
    const snapshot = await this.snapshot(tx, store, lease, batch, previewId), effective = snapshot.rows;
    const visible = async (row: CrmImportStoredRow) => {
      const fact = snapshot.facts?.[row.rowNumber - 1];
      if (!(await snapshot.domain.visibleIntent(row)) || fact?.result && !(await snapshot.domain.visible(fact.result.value))) return false;
      for (const key of row.dependencies) {
        const parent = effective.find(value => value.rowKey === key), result = parent && snapshot.facts?.[parent.rowNumber - 1]?.result;
        if (parent && (!(await snapshot.domain.visibleIntent(parent)) || result && !(await snapshot.domain.visible(result.value)))) return false;
      }
      return true;
    };
    return Promise.all(rows.map(async row => {
      const fact = snapshot.facts?.[row.rowNumber - 1], sourceRow = effective[row.rowNumber - 1], allowed = await visible(sourceRow);
      const correction = snapshot.revisions.get(row.rowNumber);
      const { intent: _intent, ...source } = row;
      return { ...source, name: sourceRow.name, dependencies: sourceRow.dependencies, state: fact?.state ?? sourceRow.state,
        correction: correction ? crmImportCorrectionSummary(correction, allowed) : undefined,
        issues: fact?.issues ?? sourceRow.issues, ...(allowed ? { result: fact?.result?.value } : {
        result: undefined, name: undefined, dependencies: [], issues: [{ code: "domain_unavailable" as const, message: "当前对象或领域资格不足，行正文已隐藏" }], redacted: true }) };
    }));
  }
  candidates(after?: CrmImportExecutionCandidate) {
    return this.input.database.$queryRaw<CrmImportExecutionCandidate[]>(sql`SELECT "tenant_id" AS "tenantId","batch_id" AS "batchId",id AS "executionId","owner_id" AS "ownerId"
      FROM "crm_import_executions" e WHERE (state='active' OR EXISTS (SELECT 1 FROM "crm_import_execution_rows" r
        WHERE r."tenant_id"=e."tenant_id" AND r."batch_id"=e."batch_id" AND r."execution_id"=e.id AND r.state IN ('processing','unknown')))
      ${after ? sql`AND ("tenant_id">${after.tenantId} OR "tenant_id"=${after.tenantId} AND ("batch_id">${after.batchId}
        OR "batch_id"=${after.batchId} AND id>${after.executionId}))` : empty} ORDER BY "tenant_id","batch_id",id LIMIT 25`);
  }
  async fileId(candidate: CrmImportExecutionCandidate) {
    const [row] = await this.input.database.$queryRaw<Array<{ fileId: string }>>`
      SELECT p."file_asset_id" AS "fileId" FROM "crm_import_executions" e
      INNER JOIN "crm_import_previews" p ON p."tenant_id"=e."tenant_id" AND p."batch_id"=e."batch_id" AND p.id=e."preview_id"
      WHERE e."tenant_id"=${candidate.tenantId} AND e."batch_id"=${candidate.batchId} AND e.id=${candidate.executionId} AND e."owner_id"=${candidate.ownerId}`;
    if (!row) throw new CrmError("not_found", "原导入执行的冻结文件不可核定"); return row.fileId;
  }
  inspectSource<T>(candidate: CrmImportExecutionCandidate,
    inspect: (tx: Tx, store: PostgresCrmImportRepository<Tx>, batch: CrmImportBatch, run: CrmImportExecution) => Promise<T>) {
    return this.worker(candidate, "business", async context => {
      if (context.run.state !== "active") throw new CrmError("state_conflict", "停止的原导入不能读取源或派发");
      await this.originals(context); return inspect(context.tx, context.store, context.batch, context.run);
    });
  }
  private worker<T>(candidate: CrmImportExecutionCandidate, purpose: "business" | "original_receipt", work: (context: Context<Tx>) => Promise<T>) {
    return this.input.database.$transaction(async tx => {
      const lease = await this.input.authorize(tx, candidate, purpose);
      const store = new PostgresCrmImportRepository(tx, lease.tenantId, lease.userId), batch = await store.batch(candidate.batchId);
      const run = await new PostgresCrmImportExecutionRepository(tx, lease.tenantId, batch.id, lease.userId).run(candidate.executionId);
      if (run.version !== CRM_IMPORT_EXECUTION_VERSION) throw new CrmImportVersionMismatch("导入执行版本不兼容");
      if (purpose === "business" && (lease.bindingId !== run.bindingId || lease.bindingRevision !== run.bindingRevision))
        throw new CrmError("denied", "导入原委托的绑定已变化，须显式继续");
      const result = await work(this.context(tx, store, batch, run, lease)); await lease.revalidate(); return result;
    }, { isolationLevel: "ReadCommitted", timeout: 30_000 });
  }
  private async stop(candidate: CrmImportExecutionCandidate, reason: StopReason) {
    return this.input.database.$transaction(async tx => {
      // 系统仅持久停止这个已登记委托，不能借失权处理读取行正文或执行领域写入。
      await crmPlatformData(tx).lockTenant([candidate.tenantId]);
      const store = new PostgresCrmImportRepository(tx, candidate.tenantId, candidate.ownerId), batch = await store.batch(candidate.batchId);
      const repo = new PostgresCrmImportExecutionRepository(tx, candidate.tenantId, candidate.batchId, candidate.ownerId), run = await repo.run(candidate.executionId);
      if (run.state !== "active") return;
      if (!batch.preview || batch.execution?.id !== run.id) throw new CrmError("state_conflict", "系统停止只允许当前原批次委托");
      await tx.$executeRaw`UPDATE "crm_import_execution_rows" SET value="jsonb_set"("jsonb_set"(value, '{state}', "to_jsonb"('unknown'::text), TRUE), '{revision}', "to_jsonb"(revision+1), TRUE),
        revision=revision+1,state='unknown'
        WHERE "tenant_id"=${run.tenantId} AND "batch_id"=${run.batchId} AND "execution_id"=${run.id} AND state='processing'`;
      const counts = await repo.counts(run.id, batch.preview.rowCount), now = this.clock().toISOString(), next = { ...run, counts,
        state: "stopped" as const, stopReason: reason, revision: run.revision + 1, updatedAt: now };
      await repo.updateRun(run, next); await store.update(batch, { ...batch, execution: crmImportExecutionSummary(next),
        state: crmImportExecutionBatchState(next), revision: batch.revision + 1, updatedAt: now });
      const operationId = factOperation(run.id, `stop:${next.revision}`);
      await repo.control(run.id, operationId, next.revision, { executor: "crm-import-worker", state: "stopped", reason, at: now });
      await this.input.audit.recordCoreBusinessReceipt(tx, { tenantId: run.tenantId, userId: run.ownerId, coreId: CRM_CORE_ID,
        targetType: "crm-import-execution", targetId: run.id, operationId, revision: next.revision,
        fingerprint: requestFingerprint([run.id, next.revision, reason]), state: `system-stopped:${reason}` });
    }, { isolationLevel: "ReadCommitted", timeout: 30_000 });
  }
  async advance(candidate: CrmImportExecutionCandidate, prepareSource: () => Promise<CrmImportSourceGuard<Tx>>) {
    let recovered = false, active = false, claim: { id: string; rowNumber: number; revision: number } | undefined;
    try {
      await this.worker(candidate, "original_receipt", async context => {
        const originals = await this.originals(context), facts = await this.facts(context, originals);
        await this.effective(context, originals, facts);
        recovered = await this.recover(context, facts);
        active = context.run.state === "active" && facts.some(row => row.state === "pending");
      });
      if (recovered || !active) return;
      const source = await prepareSource();
      await this.worker(candidate, "business", async context => {
        if (context.run.state !== "active") return; await source(context.tx, context.batch, context.run);
        const originals = await this.originals(context), facts = await this.facts(context, originals), resolved = await this.effective(context, originals, facts);
        const effective = resolved.rows, byKey = new Map(effective.filter(row => row.rowKey).map(row => [row.rowKey!, row.rowNumber]));
        for (const row of facts) if (row.state === "pending") {
          const original = effective[row.rowNumber - 1], parents = original.dependencies.map(key => facts[(byKey.get(key) ?? 0) - 1]);
          if (!crmImportDependenciesMatch(original, originals, effective, resolved.revisions.get(row.rowNumber))) {
            await context.repo.updateRow(context.run.id, row, { ...row, revision: row.revision + 1, state: "dependency_unmet", updatedAt: this.clock().toISOString(),
              issues: [{ code: "dependency_unmet", message: "父行意图已有修订，须明确修正此关联行后再执行" }] }); await this.sync(context); return;
          }
          if (parents.some(parent => !parent || ["rejected", "dependency_unmet", "cancelled"].includes(parent.state))) {
            await context.repo.updateRow(context.run.id, row, { ...row, revision: row.revision + 1, state: "dependency_unmet", updatedAt: this.clock().toISOString(),
              issues: [{ code: "dependency_unmet", message: "原父行未确认成功，不执行关联行" }] }); await this.sync(context); return;
          }
          if (parents.some(parent => parent.state !== "committed")) continue;
          let action;
          try { action = await context.domain.prepare(original, effective, facts); }
          catch (error) {
            if (error instanceof CrmError && ["state_conflict", "revision_conflict", "not_found"].includes(error.code)) {
              await context.repo.updateRow(context.run.id, row, { ...row, revision: row.revision + 1, state: "rejected", updatedAt: this.clock().toISOString(),
                notCommitted: "not_dispatched",
                issues: [{ code: "target_unavailable", message: "原行来源或引用已变化；未派发，须修正为有来源的新行修订" }] }); await this.sync(context); return;
            }
            throw error;
          }
          const changed = { ...row, action, revision: row.revision + 1, state: "processing" as const, claimId: this.id(),
            recoverAfter: new Date(this.clock().getTime() + 60_000).toISOString(), updatedAt: this.clock().toISOString() };
          await context.repo.updateRow(context.run.id, row, changed); await context.repo.claim(context.run.id, changed); await this.sync(context);
          await this.rowAudit(context, changed, changed.claimId, "claimed"); claim = { id: changed.claimId, rowNumber: row.rowNumber, revision: context.run.revision }; return;
        }
        await this.sync(context);
      });
      if (!claim) return;
      const originalClaim = claim;
      await this.worker(candidate, "business", async context => {
        const row = await context.repo.row(context.run.id, originalClaim.rowNumber);
        if (row.state !== "processing" || row.claimId !== originalClaim.id || !row.action) return;
        if (context.run.state !== "active" || context.run.revision !== originalClaim.revision) return;
        await source(context.tx, context.batch, context.run); const originals = await this.originals(context), facts = await this.facts(context, originals);
        const resolved = await this.effective(context, originals, facts), original = resolved.rows[row.rowNumber - 1];
        if (!crmImportDependenciesMatch(original, originals, resolved.rows, resolved.revisions.get(row.rowNumber)))
          throw new CrmError("revision_conflict", "原派发关联的修订已变化");
        const current = await context.domain.prepare(original, resolved.rows, facts);
        if (requestFingerprint(current) !== requestFingerprint(row.action)) throw new CrmError("revision_conflict", "原派发引用已变化");
        const result = await context.domain.execute(row.action), now = this.clock().toISOString();
        const changed = { ...row, result, state: "committed" as const, claimId: undefined, recoverAfter: undefined, revision: row.revision + 1, issues: [], updatedAt: now };
        await context.repo.resolveClaim(context.run.id, row, "committed", now); await context.repo.updateRow(context.run.id, row, changed); await this.sync(context);
        await this.rowAudit(context, changed, factOperation(originalClaim.id, "committed"), "committed"); await source(context.tx, context.batch, context.run);
      });
    } catch (error) {
      const authority = error instanceof CrmError && error.code === "denied" || error instanceof HttpException && [401, 403].includes(error.getStatus());
      await this.stop(candidate, authority ? "authority" : error instanceof CrmImportVersionMismatch ? "version"
        : error instanceof HttpException && error.getStatus() === 503 ? "source"
          : error instanceof CrmError && error.code === "state_conflict" ? "integrity" : "interrupted");
      // 旧占用保留为unknown；下一次只核原键和原行锁，不由本catch重发。
      throw error;
    }
  }
}
