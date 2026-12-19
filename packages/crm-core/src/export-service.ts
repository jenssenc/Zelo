/** 导出准备和控制沿原主体事务。派发围栏持久化在PUT前，unknown只完成原文件，不能新键重传。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError, CrmIdSchema } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmExportRepository } from "./export-postgres";
import { assertCrmExportReferences, readCrmExportSource } from "./export-source-postgres";
import { renderCrmExportCsv } from "./export-csv";
import { CRM_EXPORT_MAX_AGE_MS, PrepareCrmExportSchema, GenerateCrmExportSchema, CancelCrmExportSchema, CrmExportQuerySchema,
  CrmExportJobSchema, CrmExportPageSchema, CrmExportReceiptSchema, CrmExportReceiptLookupSchema, CrmExportSnapshotSchema,
  type CrmStoredExportJob, type CrmExportReceipt, type CrmExportSelection, type CrmExportFileSchema } from "./export-contracts";
import type { z } from "zod";
import type { CrmExportAuthorize, CrmExportPurpose, CrmExportAccess } from "./export-platform";

export class CrmExportService<Tx extends PlatformCoreTransaction> {
  constructor(private readonly input: { database: CoreHostSqlClient<Tx>; authorize: CrmExportAuthorize<Tx>; audit: PlatformCoreBusinessAudit<Tx> },
    readonly clock: () => Date = () => new Date(), private readonly id: () => string = randomUUID) {}
  run<T>(principal: CorePrincipal, work: (tx: Tx, store: PostgresCrmExportRepository<Tx>, access: CrmExportAccess) => Promise<T>,
    purpose: CrmExportPurpose = "business", selection?: CrmExportSelection) {
    return this.input.database.$transaction(tx => this.within(tx, principal, work, purpose, selection), { isolationLevel: "ReadCommitted", timeout: 30_000 });
  }
  async within<T>(tx: Tx, principal: CorePrincipal, work: (tx: Tx, store: PostgresCrmExportRepository<Tx>, access: CrmExportAccess) => Promise<T>,
    purpose: CrmExportPurpose = "business", selection?: CrmExportSelection) {
    const access = await this.input.authorize(tx, principal, purpose, selection);
    if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId) throw new CrmError("denied", "导出与当前原主体不一致");
    await new PostgresCrmRepository(tx, access.tenantId, async () => { throw Error("Export cannot write CRM settings"); }).lockSettings();
    const result = await work(tx, new PostgresCrmExportRepository(tx, access.tenantId, access.userId), access);
    await access.revalidate(); return result;
  }
  private async previous(store: PostgresCrmExportRepository<Tx>, operationId: string, fingerprint: string) {
    const original = await store.original(operationId); if (!original) return;
    if (original.actorId !== store.userId || original.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "原导出请求号已用于其他内容，先核原收据");
    await store.job(original.receipt.jobId); return original.receipt;
  }
  async audit(tx: Tx, job: CrmStoredExportJob, operationId: string, state: string) {
    await this.input.audit.recordCoreBusinessReceipt(tx, { coreId: CRM_CORE_ID, tenantId: job.tenantId, userId: job.ownerId,
      targetType: "crm-export-job", targetId: job.id, operationId, revision: job.revision, state,
      fingerprint: requestFingerprint([job.id, job.snapshot, job.dispatch ?? null, job.file ?? null, state]) });
  }
  private async record(tx: Tx, store: PostgresCrmExportRepository<Tx>, job: CrmStoredExportJob, receipt: CrmExportReceipt, fingerprint: string) {
    const value = CrmExportReceiptSchema.parse(receipt); await store.record(value, fingerprint); await this.audit(tx, job, value.operationId, value.action); return value;
  }
  prepare(principal: CorePrincipal, value: unknown) {
    const command = PrepareCrmExportSchema.parse(value), selection = command.selection;
    if (new Set(selection.fields).size !== selection.fields.length || selection.filters.ids && new Set(selection.filters.ids).size !== selection.filters.ids.length)
      throw new CrmError("state_conflict", "导出字段和明确对象不能重复");
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "export.prepare", command]);
    return this.run(principal, async (tx, store, access) => {
      const previous = await this.previous(store, command.operationId, fingerprint); if (previous) return previous;
      const rows = await readCrmExportSource(tx, selection, access), content = renderCrmExportCsv(selection, rows), at = this.clock();
      const snapshot = CrmExportSnapshotSchema.parse({ selection, observedAt: at.toISOString(), authorization: access.authorization,
        contentHash: content.contentHash, sizeBytes: content.sizeBytes, rowCount: rows.length, references: rows.map(row => row.reference) });
      const job: CrmStoredExportJob = { id: CrmIdSchema.parse(this.id()), tenantId: access.tenantId, ownerId: access.userId,
        revision: 1, recordType: selection.recordType, state: "prepared", snapshot, createdAt: at.toISOString(), updatedAt: at.toISOString(),
        expiresAt: new Date(at.getTime() + CRM_EXPORT_MAX_AGE_MS).toISOString() };
      await store.create(job); return this.record(tx, store, job, { operationId: command.operationId, jobId: job.id, revision: job.revision, action: "prepared" }, fingerprint);
    }, "business", selection);
  }
  async source(tx: Tx, principal: CorePrincipal, job: CrmStoredExportJob, unchanged: boolean) {
    const access = await this.input.authorize(tx, principal, "business", job.snapshot.selection);
    if (unchanged && access.authorization !== job.snapshot.authorization) throw new CrmError("revision_conflict", "导出准备时的读取范围已变化，请重新准备");
    const rows = await readCrmExportSource(tx, job.snapshot.selection, access, unchanged ? undefined : job.snapshot.references);
    assertCrmExportReferences(job.snapshot.references, rows.map(row => row.reference), unchanged);
    await access.revalidate(); return rows;
  }
  private async project(tx: Tx, principal: CorePrincipal, job: CrmStoredExportJob) {
    let accessible = true;
    try { await this.source(tx, principal, job, false); }
    catch (error) {
      if (!(error instanceof CrmError) || !["denied", "not_found", "revision_conflict"].includes(error.code)) throw error;
      accessible = false;
    }
    const expired = Date.parse(job.expiresAt) <= this.clock().getTime(), canControl = !job.dispatch && job.state !== "cancelled" && job.state !== "ready";
    return CrmExportJobSchema.parse({ id: job.id, revision: job.revision, recordType: job.recordType, state: job.state,
      createdAt: job.createdAt, updatedAt: job.updatedAt, expiresAt: job.expiresAt, expired, accessible,
      canGenerate: accessible && !expired && canControl, canCancel: canControl, canReconcile: Boolean(job.dispatch) && ["generating", "unknown"].includes(job.state),
      ...(accessible ? { selection: job.snapshot.selection, observedAt: job.snapshot.observedAt, rowCount: job.snapshot.rowCount,
        sizeBytes: job.snapshot.sizeBytes, ...(job.file ? { file: job.file } : {}) } : {}) });
  }
  read(principal: CorePrincipal, jobId: string) {
    CrmIdSchema.parse(jobId); return this.run(principal, async (tx, store) => this.project(tx, principal, await store.job(jobId)));
  }
  list(principal: CorePrincipal, value: unknown) {
    const query = CrmExportQuerySchema.parse(value); return this.run(principal, async (tx, store) => {
      const result = await store.list(query.after, query.limit), rows = [];
      for (const job of result.rows) rows.push(await this.project(tx, principal, job)); return CrmExportPageSchema.parse({ ...result, rows });
    });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    CrmIdSchema.parse(operationId); return this.run(principal, async (_tx, store) => {
      const original = await store.original(operationId); if (!original || original.actorId !== store.userId) return { status: "unavailable" as const };
      await store.job(original.receipt.jobId); return CrmExportReceiptLookupSchema.parse({ status: "recorded", receipt: original.receipt });
    }, "original_receipt");
  }
  begin(principal: CorePrincipal, jobId: string, value: unknown) {
    CrmIdSchema.parse(jobId); const command = GenerateCrmExportSchema.parse(value), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "export.generate", jobId, command]);
    return this.run(principal, async (tx, store) => {
      const previous = await this.previous(store, command.operationId, fingerprint); if (previous) return { receipt: previous };
      const original = await store.job(jobId);
      if (original.revision !== command.expectedRevision) throw new CrmError("revision_conflict", "原导出控制修订已变化");
      if (original.dispatch || !["prepared", "generating", "unknown"].includes(original.state) || Date.parse(original.expiresAt) <= this.clock().getTime())
        throw new CrmError("state_conflict", "原文件可能已派发、已结束或已过期；只能核原目标，不能重传");
      const rows = await this.source(tx, principal, original, true), content = renderCrmExportCsv(original.snapshot.selection, rows);
      if (content.contentHash !== original.snapshot.contentHash || content.sizeBytes !== original.snapshot.sizeBytes)
        throw new CrmError("revision_conflict", "来源内容已变化，请重新准备导出，不改写旧文件");
      const job = { ...original, state: "generating" as const, claimId: command.operationId, revision: original.revision + 1, updatedAt: this.clock().toISOString() };
      await store.update(original, job);
      const receipt = await this.record(tx, store, job, { operationId: command.operationId, jobId, revision: job.revision, action: "generation_requested" }, fingerprint);
      await this.source(tx, principal, job, true);
      return { receipt, job, bytes: content.bytes };
    });
  }
  dispatch(principal: CorePrincipal, jobId: string, claimId: string, session: { sessionId: string; fileAssetId: string }) {
    return this.run(principal, async (tx, store) => {
      const original = await store.job(jobId);
      if (original.claimId !== claimId || original.dispatch || original.state !== "generating" || Date.parse(original.expiresAt) <= this.clock().getTime())
        throw new CrmError("state_conflict", "原文件派发已占用、停止或过期，不能再次PUT");
      await this.source(tx, principal, original, true);
      const job = { ...original, dispatch: { ...session, at: this.clock().toISOString() }, revision: original.revision + 1, updatedAt: this.clock().toISOString() };
      await store.update(original, job); await this.audit(tx, job, claimId, "upload_dispatched");
      await this.source(tx, principal, job, true); return job;
    });
  }
  unknown(principal: CorePrincipal, jobId: string, claimId: string) {
    return this.run(principal, async (tx, store) => {
      const original = await store.job(jobId); if (original.claimId !== claimId || !["generating", "unknown"].includes(original.state)) return;
      if (original.state === "unknown") return;
      const job = { ...original, state: "unknown" as const, revision: original.revision + 1, updatedAt: this.clock().toISOString() };
      await store.update(original, job); await this.audit(tx, job, claimId, "upload_unknown");
    }, "original_receipt");
  }
  async finish(tx: Tx, principal: CorePrincipal, jobId: string, file: z.infer<typeof CrmExportFileSchema>) {
    return this.within(tx, principal, async (transaction, store) => {
      const original = await store.job(jobId);
      if (!original.dispatch || original.dispatch.fileAssetId !== file.fileAssetId || original.dispatch.sessionId !== file.sessionId
        || original.snapshot.contentHash !== file.contentHash || original.snapshot.sizeBytes !== file.sizeBytes)
        throw new CrmError("state_conflict", "冻结的导出文件与原派发观察不一致");
      await this.source(transaction, principal, original, false);
      if (original.state === "ready") { if (requestFingerprint(original.file) !== requestFingerprint(file)) throw new CrmError("state_conflict", "原生成文件已变化"); return; }
      if (!["generating", "unknown"].includes(original.state)) throw new CrmError("state_conflict", "原生成已停止");
      const job = { ...original, file, state: "ready" as const, revision: original.revision + 1, updatedAt: this.clock().toISOString() };
      await store.update(original, job); await this.audit(transaction, job, file.sessionId, "file_generated");
      await this.source(transaction, principal, job, false);
    });
  }
  cancel(principal: CorePrincipal, jobId: string, value: unknown) {
    const command = CancelCrmExportSchema.parse(value), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "export.cancel", jobId, command]);
    return this.run(principal, async (tx, store) => {
      const previous = await this.previous(store, command.operationId, fingerprint); if (previous) return previous;
      const original = await store.job(CrmIdSchema.parse(jobId));
      if (original.revision !== command.expectedRevision) throw new CrmError("revision_conflict", "导出控制修订已变化");
      if (original.dispatch || original.state === "ready" || original.state === "cancelled") throw new CrmError("state_conflict", "原文件可能已派发，只能核原结果，不能据取消判定未上传");
      const job = { ...original, state: "cancelled" as const, revision: original.revision + 1, updatedAt: this.clock().toISOString() };
      await store.update(original, job); return this.record(tx, store, job, { operationId: command.operationId, jobId, revision: job.revision, action: "cancelled" }, fingerprint);
    }, "original_receipt");
  }
}
