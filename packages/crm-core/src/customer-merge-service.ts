/** 合并预览与提交复用原授权和事务。只迁当前引用，旧观察失权不释放正文；原历史、请求与结果保持。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import { CRM_CUSTOMER_MERGE_PREVIEW_AGE_MS, PrepareCrmCustomerMergeSchema, CrmCustomerMergePreviewSchema,
  CommitCrmCustomerMergeSchema, type CrmCustomerMergeCommitReceipt, type CrmCustomerMergeCommitLookup, type CrmStoredCustomerMergeResult,
  type CrmCustomerMergePreview, type CrmCustomerMergeReceipt, type CrmCustomerMergeReceiptLookup, type CrmStoredCustomerMergePreview } from "./customer-merge-contracts";
import { PostgresCrmCustomerMergeRepository } from "./customer-merge-postgres";
import { commitCrmCustomerReferences, readCrmCustomerMergeResult, verifyCrmMergeRetainedFacts } from "./customer-merge-commit-postgres";
import { validateCrmMergeDatePlan } from "./maintenance-date-merge";
import type { CrmCustomerMergeAuthorize, CrmCustomerMergePurpose } from "./customer-merge-platform";
export interface CrmCustomerMergeApplication {
  prepare(principal: CorePrincipal, value: unknown): Promise<CrmCustomerMergeReceipt>;
  read(principal: CorePrincipal, id: string): Promise<CrmCustomerMergePreview>;
  receipt(principal: CorePrincipal, id: string): Promise<CrmCustomerMergeReceiptLookup>;
  commit(principal: CorePrincipal, id: string, value: unknown): Promise<CrmCustomerMergeCommitReceipt>;
  commitReceipt(principal: CorePrincipal, operationId: string): Promise<CrmCustomerMergeCommitLookup>;
}
export class CrmCustomerMergeService<Tx extends CoreHostSqlTransaction> implements CrmCustomerMergeApplication {
  constructor(private readonly input: { database: CoreHostSqlClient<Tx>; authorize: CrmCustomerMergeAuthorize<Tx>;
    audit(tx: Tx, preview: CrmStoredCustomerMergePreview): Promise<void>;
    pendingCustomerUploads?(tx: Tx, tenantId: string, customerIds: string[]): Promise<boolean>;
    auditMerged?(tx: Tx, result: CrmStoredCustomerMergeResult): Promise<void> },
    private readonly clock: () => Date = () => new Date(), private readonly id: () => string = randomUUID) {}
  private run<T>(principal: CorePrincipal, purpose: CrmCustomerMergePurpose,
    work: (tx: Tx, store: PostgresCrmCustomerMergeRepository<Tx>, access: Awaited<ReturnType<CrmCustomerMergeAuthorize<Tx>>>) => Promise<T>) {
    return this.input.database.$transaction(async tx => {
      const access = await this.input.authorize(tx, principal, purpose);
      if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId) throw new CrmError("denied", "合并预览事务主体不一致");
      const result = await work(tx, new PostgresCrmCustomerMergeRepository(tx, access.tenantId, access.userId, this.input.pendingCustomerUploads), access);
      await access.revalidate(); return result;
    }, { isolationLevel: "ReadCommitted" });
  }
  prepare(principal: CorePrincipal, input: unknown): Promise<CrmCustomerMergeReceipt> {
    const command = PrepareCrmCustomerMergeSchema.parse(input);
    if (command.sourceId === command.targetId) throw new CrmError("state_conflict", "请选择另一条已核明为同一主体的客户");
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "customer.merge-preview", command]);
    return this.run(principal, "business", async (tx, store, access) => {
      const previous = await store.original(command.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "原请求号已用于其他合并预览");
        const preview = await store.preview(previous.previewId);
        if (preview.operationId !== command.operationId || preview.fingerprint !== fingerprint) throw new CrmError("state_conflict", "原合并预览和请求不一致");
        await store.canReadPair(command.sourceId, command.targetId); return previous.receipt;
      }
      const snapshot = await store.observe(command.sourceId, command.targetId, access);
      if (snapshot.source.revision !== command.sourceRevision || snapshot.target.revision !== command.targetRevision)
        throw new CrmError("revision_conflict", "客户资料或归属已变化，请重新读取两条记录");
      const created = this.clock(), preview: CrmStoredCustomerMergePreview = { id: CrmIdSchema.parse(this.id()), tenantId: access.tenantId,
        actorId: access.userId, operationId: command.operationId, fingerprint, createdAt: created.toISOString(),
        expiresAt: new Date(created.getTime() + CRM_CUSTOMER_MERGE_PREVIEW_AGE_MS).toISOString(), reason: command.reason, snapshot };
      const receipt: CrmCustomerMergeReceipt = { operationId: command.operationId, previewId: preview.id, action: "preview_prepared" };
      await store.create(preview, receipt); await this.input.audit(tx, preview);
      const final = await store.observe(command.sourceId, command.targetId, access);
      if (final.observationHash !== snapshot.observationHash) throw new CrmError("revision_conflict", "合并预览保存前引用已变化");
      return receipt;
    });
  }
  read(principal: CorePrincipal, id: string): Promise<CrmCustomerMergePreview> {
    CrmIdSchema.parse(id);
    return this.run(principal, "business", async (tx, store, access) => {
      const original = await store.preview(id), minimal = { id, createdAt: original.createdAt, expiresAt: original.expiresAt, commitAvailable: false as const };
      const result = access.resultsAvailable ? await readCrmCustomerMergeResult(tx, access.tenantId, { previewId: id }) : undefined;
      if (result) {
        try { await store.canReadPair(result.receipt.sourceId, result.receipt.targetId); }
        catch (error) { if (error instanceof CrmError && (error.code === "denied" || error.code === "not_found")) return CrmCustomerMergePreviewSchema.parse({ ...minimal, status: "restricted" }); throw error; }
        return CrmCustomerMergePreviewSchema.parse({ ...minimal, status: "merged", mergeId: result.receipt.mergeId, targetId: result.receipt.targetId });
      }
      if (Date.parse(original.expiresAt) <= this.clock().getTime()) return CrmCustomerMergePreviewSchema.parse({ ...minimal, status: "expired" });
      if (original.snapshot.authorization !== access.authorization) return CrmCustomerMergePreviewSchema.parse({ ...minimal, status: "restricted" });
      let observed;
      try { observed = await store.observe(original.snapshot.source.id, original.snapshot.target.id, access); }
      catch (error) {
        if (error instanceof CrmError && (error.code === "denied" || error.code === "not_found")) return CrmCustomerMergePreviewSchema.parse({ ...minimal, status: "restricted" });
        throw error;
      }
      if (observed.observationHash !== original.snapshot.observationHash) return CrmCustomerMergePreviewSchema.parse({ ...minimal, status: "stale" });
      const preferenceConflicts = access.points ? await store.pointConflicts(observed.source.id, observed.target.id) : [];
      await access.revalidate();
      const final = await store.observe(observed.source.id, observed.target.id, access);
      if (final.observationHash !== observed.observationHash) throw new CrmError("revision_conflict", "合并预览释放前引用已变化");
      if (Date.parse(original.expiresAt) <= this.clock().getTime()) return CrmCustomerMergePreviewSchema.parse({ ...minimal, status: "expired" });
      return CrmCustomerMergePreviewSchema.parse({ ...minimal, status: observed.blockers.length ? "blocked" : "current",
        commitAvailable: !observed.blockers.length && access.canCommit && Boolean(this.input.auditMerged && this.input.pendingCustomerUploads), preferenceConflicts,
        source: observed.source, target: observed.target, reason: original.reason, conflicts: observed.conflicts, blockers: observed.blockers,
        references: observed.references.map(({ contentHash: _hash, ...reference }) => reference) });
    });
  }
  receipt(principal: CorePrincipal, operationId: string): Promise<CrmCustomerMergeReceiptLookup> {
    CrmIdSchema.parse(operationId);
    return this.run(principal, "original_receipt", async (_tx, store, access) => {
      const original = await store.original(operationId);
      if (!original || original.actorId !== access.userId) return { status: "unavailable" };
      const preview = await store.preview(original.previewId);
      if (preview.operationId !== operationId || preview.fingerprint !== original.fingerprint) throw new CrmError("state_conflict", "原合并预览和收据不一致");
      try { await store.canReadPair(preview.snapshot.source.id, preview.snapshot.target.id); }
      catch (error) { if (error instanceof CrmError && (error.code === "denied" || error.code === "not_found")) return { status: "unavailable" }; throw error; }
      return { status: "recorded", receipt: original.receipt };
    });
  }
  commit(principal: CorePrincipal, previewId: string, input: unknown): Promise<CrmCustomerMergeCommitReceipt> {
    CrmIdSchema.parse(previewId); const parsed = CommitCrmCustomerMergeSchema.parse(input), { maintenancePlan, ...values } = parsed;
    // 无日期方案时维持旧请求指纹；重试原键不能因客户端补空数组而改变含义。
    const command = { ...values, ...(maintenancePlan?.dates.length ? { maintenancePlan } : {}) };
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "customer.merge", previewId, command]);
    return this.run(principal, "business", async (tx, store, access) => {
      if (!access.resultsAvailable) throw new CrmError("denied", "当前 CRM 数据尚未提供合并提交");
      const previous = await readCrmCustomerMergeResult(tx, access.tenantId, { operationId: command.operationId });
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint || previous.receipt.previewId !== previewId)
          throw new CrmError("operation_conflict", "原操作号已用于其他客户合并");
        await store.canReadPair(previous.receipt.sourceId, previous.receipt.targetId); return previous.receipt;
      }
      if (!access.canCommit || !this.input.auditMerged || !this.input.pendingCustomerUploads) throw new CrmError("denied", "当前账号或宿主尚未提供合并提交资格及原上传依赖观察");
      if (await readCrmCustomerMergeResult(tx, access.tenantId, { previewId })) throw new CrmError("operation_conflict", "原预览已提交，请核对原合并操作");
      const preview = await store.preview(previewId);
      if (preview.actorId !== access.userId || preview.snapshot.authorization !== access.authorization || Date.parse(preview.expiresAt) <= this.clock().getTime())
        throw new CrmError("revision_conflict", "合并预览已过期或当前资格发生变化，请重新准备");
      const current = await store.observe(preview.snapshot.source.id, preview.snapshot.target.id, access);
      if (current.observationHash !== preview.snapshot.observationHash || current.blockers.length)
        throw new CrmError("revision_conflict", "客户、引用或权限与原合并预览不一致");
      if (command.maintenancePlan && !access.maintenanceDateMergeAvailable) throw new CrmError("denied", "当前绑定尚未提供日期合并去向");
      validateCrmMergeDatePlan(preview, command);
      await access.revalidate();
      const result = await commitCrmCustomerReferences(tx, { tenantId: access.tenantId, userId: access.userId, preview, command, fingerprint,
        mergeId: CrmIdSchema.parse(this.id()), at: this.clock().toISOString() });
      const after = await store.observe(result.receipt.sourceId, result.receipt.targetId, access, true);
      await this.input.auditMerged(tx, result);
      await verifyCrmMergeRetainedFacts(tx, result);
      const final = await store.observe(result.receipt.sourceId, result.receipt.targetId, access, true);
      if (after.observationHash !== final.observationHash || requestFingerprint(await store.preview(previewId)) !== requestFingerprint(preview)
        || Date.parse(preview.expiresAt) <= this.clock().getTime()) throw new CrmError("revision_conflict", "合并提交前的引用、原预览或有效期已变化");
      const persisted = await readCrmCustomerMergeResult(tx, access.tenantId, { operationId: command.operationId });
      if (!persisted || requestFingerprint(persisted) !== requestFingerprint(result)) throw new CrmError("state_conflict", "合并原账与同事务结果不一致");
      return result.receipt;
    });
  }
  commitReceipt(principal: CorePrincipal, operationId: string): Promise<CrmCustomerMergeCommitLookup> {
    CrmIdSchema.parse(operationId);
    return this.run(principal, "original_receipt", async (tx, store, access) => {
      if (!access.resultsAvailable) return { status: "unavailable" };
      const result = await readCrmCustomerMergeResult(tx, access.tenantId, { operationId });
      if (!result || result.actorId !== access.userId) return { status: "unavailable" };
      try { await store.canReadPair(result.receipt.sourceId, result.receipt.targetId); }
      catch (error) { if (error instanceof CrmError && (error.code === "denied" || error.code === "not_found")) return { status: "unavailable" }; throw error; }
      return { status: "recorded", receipt: result.receipt };
    });
  }
}
