/** 本人批次用例与原操作回读。公共主体租约、原修订、预览事实和审计必须同事务结束。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError, CrmIdSchema } from "./contracts";
import { CreateCrmImportBatchSchema, CrmImportBatchPageSchema, CrmImportBatchQuerySchema, CrmImportBatchSchema, CrmImportReceiptLookupSchema,
  CrmImportReceiptSchema, CrmImportRowPageSchema, CrmImportRowQuerySchema, CrmImportRowSchema,
  type CrmImportBatch, type CrmImportReceipt, type CrmImportRow, type CrmImportStoredRow } from "./import-contracts";
import type { CrmImportAccess, CrmImportAuthorize, CrmImportPurpose } from "./import-platform";
import { PostgresCrmImportRepository } from "./import-postgres";

export class CrmImportBatchService<Tx extends PlatformCoreTransaction> {
  constructor(private readonly input: { database: CoreHostSqlClient<Tx>; authorize: CrmImportAuthorize<Tx>; audit: PlatformCoreBusinessAudit<Tx> },
    readonly clock: () => Date = () => new Date(), private readonly id: () => string = randomUUID) {}
  run<T>(principal: CorePrincipal, work: (tx: Tx, store: PostgresCrmImportRepository<Tx>, access: CrmImportAccess) => Promise<T>, purpose: CrmImportPurpose = "business") {
    return this.input.database.$transaction(tx => this.within(tx, principal, work, purpose), { isolationLevel: "ReadCommitted", timeout: 30_000 });
  }
  async within<T>(tx: Tx, principal: CorePrincipal, work: (tx: Tx, store: PostgresCrmImportRepository<Tx>, access: CrmImportAccess) => Promise<T>, purpose: CrmImportPurpose = "business") {
    if (principal.audience !== "operator") throw new CrmError("denied", "导入批次需要租户后台身份");
    const lease = await this.input.authorize(tx, principal, purpose);
    if (lease.tenantId !== principal.tenantId || lease.userId !== principal.subjectId) throw new CrmError("denied", "导入与当前主体不一致");
    const result = await work(tx, new PostgresCrmImportRepository(tx, lease.tenantId, lease.userId), lease);
    await lease.revalidate(); return result;
  }
  async create(principal: CorePrincipal, value: unknown) {
    const command = CreateCrmImportBatchSchema.parse(value), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "import.create", command]);
    return this.run(principal, async (tx, store) => {
      const previous = await this.previous(store, command.operationId, fingerprint); if (previous) return previous;
      const now = this.clock().toISOString(), batch: CrmImportBatch = { tenantId: principal.tenantId, id: CrmIdSchema.parse(this.id()), ownerId: principal.subjectId,
        name: command.name, state: "draft", revision: 1, createdAt: now, updatedAt: now };
      await store.create(batch); return this.record(tx, store, { operationId: command.operationId, batchId: batch.id, action: "created", revision: 1 }, fingerprint);
    });
  }
  read(principal: CorePrincipal, batchId: string) {
    CrmIdSchema.parse(batchId); return this.run(principal, async (_tx, store) => CrmImportBatchSchema.parse(await store.batch(batchId)));
  }
  list(principal: CorePrincipal, value: unknown) {
    const query = CrmImportBatchQuerySchema.parse(value); return this.run(principal, async (_tx, store) => CrmImportBatchPageSchema.parse(await store.list(query.after, query.limit)));
  }
  rows(principal: CorePrincipal, batchId: string, value: unknown,
    project?: (tx: Tx, store: PostgresCrmImportRepository<Tx>, access: CrmImportAccess, batch: CrmImportBatch,
      previewId: string, rows: CrmImportStoredRow[]) => Promise<CrmImportRow[]>) {
    CrmIdSchema.parse(batchId); const query = CrmImportRowQuerySchema.parse(value);
    return this.run(principal, async (tx, store, access) => {
      const batch = await store.batch(batchId); await store.preview(batchId, query.previewId);
      const result = await store.rows(batchId, query.previewId, query.after, query.limit);
      const rows = project ? await project(tx, store, access, batch, query.previewId, result.rows) : result.rows.map(({ intent: _intent, ...row }) => access.canRead[row.recordType === "invalid" ? "customer" : row.recordType]
        && row.recordType !== "invalid" ? CrmImportRowSchema.parse(row) : CrmImportRowSchema.parse({ ...row, name: undefined, dependencies: [],
          issues: row.issues.length ? [{ code: "domain_unavailable", message: "当前领域资格不足，行正文已隐藏" }] : [], redacted: true }));
      return CrmImportRowPageSchema.parse({ previewId: query.previewId, ...result, rows });
    });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    CrmIdSchema.parse(operationId); return this.run(principal, async (_tx, store) => {
      const value = await store.original(operationId);
      if (!value || value.actorId !== store.userId) return { status: "unavailable" as const };
      await store.batch(value.receipt.batchId); return CrmImportReceiptLookupSchema.parse({ status: "recorded", receipt: value.receipt });
    }, "original_receipt");
  }
  async previous(store: PostgresCrmImportRepository<Tx>, operationId: string, fingerprint: string): Promise<CrmImportReceipt | undefined> {
    const original = await store.original(operationId); if (!original) return;
    if (original.actorId !== store.userId || original.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "原导入操作号已用于其他请求，先核原收据");
    await store.batch(original.receipt.batchId); return original.receipt;
  }
  async record(tx: Tx, store: PostgresCrmImportRepository<Tx>, value: CrmImportReceipt, fingerprint: string) {
    const receipt = CrmImportReceiptSchema.parse(value);
    await store.record({ receipt, fingerprint, actorId: store.userId });
    await this.input.audit.recordCoreBusinessReceipt(tx, { tenantId: store.tenantId, userId: store.userId, coreId: CRM_CORE_ID,
      targetType: "crm-import-batch", targetId: receipt.batchId, operationId: receipt.operationId, revision: receipt.revision, fingerprint, state: receipt.action });
    return receipt;
  }
  async recordSource(tx: Tx, store: PostgresCrmImportRepository<Tx>, batch: CrmImportBatch, operationId: string) {
    if (!batch.source) throw new CrmError("state_conflict", "CSV 源绑定审计缺冻结事实");
    await this.input.audit.recordCoreBusinessReceipt(tx, { tenantId: store.tenantId, userId: store.userId, coreId: CRM_CORE_ID,
      targetType: "crm-import-batch", targetId: batch.id, operationId, revision: batch.revision,
      fingerprint: requestFingerprint([batch.id, batch.source]), state: "source-bound" });
  }
}
