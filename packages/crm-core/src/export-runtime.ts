/** 原公共文件会话负责一次上传/冻结。CRM只保存派发围栏、来源ACL和受控字节释放，不返回存储签名。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { frozenFileContentHash } from "@rental-os/platform-contracts/file-content-binding";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { FileStorageApplication, FileStoragePrimitives, readStoredFileAsset, uploadOriginalFileBuffer, type FileAssetVerificationPort, type FileStorageApplicationTransaction,
  type FileStorageAuthority, type StoredFileAsset } from "@rental-os/platform-server/files";
import type { FileUploadSessionSummary } from "@rental-os/platform-contracts/files";
import { ServiceUnavailableException } from "@nestjs/common";
import { CRM_CORE_ID, CrmError, CrmIdSchema } from "./contracts";
import { CRM_EXPORT_MAX_AGE_MS, CRM_EXPORT_MAX_ROWS, CRM_EXPORT_MAX_BYTES, CRM_EXPORT_SCENE, CrmExportOptionsSchema,
  type CrmStoredExportJob, type CrmExportFileSchema } from "./export-contracts";
import type { z } from "zod";
import type { CrmImportFiles } from "./import-runtime";
import type { CrmExportService } from "./export-service";
import type { PostgresCrmExportRepository } from "./export-postgres";
type TxWithFiles = PlatformCoreTransaction & FileStorageApplicationTransaction;
type Owner = { businessType: "export-job"; businessId: string; uploadScene: typeof CRM_EXPORT_SCENE; principal: CorePrincipal; actorUserId: string; claimId: string };
type FileConfig = NonNullable<Awaited<ReturnType<CrmImportFiles<TxWithFiles>["runtimeConfig"]>>>;
class ExportBytes extends FileStoragePrimitives {
  put(session: FileUploadSessionSummary, bytes: Uint8Array) {
    if (!session.uploadUrl || session.mode !== "provider") throw new ServiceUnavailableException("原导出文件上传能力不可用");
    return this.objectRequest(session.uploadUrl, { method: "PUT", headers: session.uploadHeaders, body: new Uint8Array(bytes) });
  }
  read(config: FileConfig, asset: StoredFileAsset) { return this.readObjectContent(config, asset.storageKey, asset.mimeType, asset.sizeBytes); }
}
export function createCrmExportRuntime<Tx extends TxWithFiles>(input: { jobs: CrmExportService<Tx>; files?: CrmImportFiles<Tx>; fileAssets?: FileAssetVerificationPort<Tx> }) {
  const jobs = input.jobs, bytes = new ExportBytes(); let active = 0;
  const findActiveAsset = (tx: Tx, tenantId: string, id: string) =>
    input.fileAssets ? input.fileAssets.findAsset(tx, { tenantId, id, status: "active" }) : readStoredFileAsset(tx, { tenantId, id, status: "active" });
  const fileName = (job: CrmStoredExportJob) => `crm-${job.recordType}-${job.id}.csv`;
  const owner = (principal: CorePrincipal, job: CrmStoredExportJob): Owner => {
    if (!job.claimId) throw new CrmError("state_conflict", "导出尚无原生成请求");
    return { principal, businessType: "export-job", businessId: job.id, uploadScene: CRM_EXPORT_SCENE, actorUserId: principal.subjectId, claimId: job.claimId };
  };
  const inJob = (who: Owner, work: (tx: Tx, store: PostgresCrmExportRepository<Tx>) => Promise<void>, tx?: Tx) => tx
    ? jobs.within(tx, who.principal, work) : jobs.run(who.principal, work);
  const requireOwner = (tenantId: string, who: Owner | undefined, target: { businessModule: string; businessType: string; businessId: string | null; uploadScene: string }) => {
    if (!who || who.principal.audience !== "operator" || who.principal.tenantId !== tenantId || who.actorUserId !== who.principal.subjectId
      || target.businessModule !== CRM_CORE_ID || target.businessType !== "export-job" || target.businessId !== who.businessId || target.uploadScene !== CRM_EXPORT_SCENE)
      throw new CrmError("not_found", "导出文件不在当前本人原任务范围"); return who;
  };
  const authority: FileStorageAuthority<Owner, Tx> = {
    binding: { businessModule: CRM_CORE_ID, businessType: "export-job", uploadScene: CRM_EXPORT_SCENE },
    authorityKey: () => { throw Error("CRM export only uses authenticated byte delivery"); }, isTenantSharedBinding: () => true,
    assertUpload: ({ tenantId, owner: current, request }, tx) => {
      const who = requireOwner(tenantId, current, request); return inJob(who, async (transaction, store) => {
        const job = await store.job(who.businessId);
        if (job.claimId !== who.claimId || job.state !== "generating" || job.dispatch || Date.parse(job.expiresAt) <= jobs.clock().getTime()
          || request.idempotencyKey !== `crm-export:${job.id}` || request.fileName !== fileName(job) || request.mimeType !== "text/csv" || request.sizeBytes !== job.snapshot.sizeBytes)
          throw new CrmError("state_conflict", "导出原请求、来源、文件或生成围栏已变化");
        await jobs.source(transaction, who.principal, job, true);
      }, tx);
    },
    assertAsset: ({ tenantId, owner: current, asset, operation }, tx) => {
      const who = requireOwner(tenantId, current, asset);
      if (asset.uploadedBy !== who.actorUserId || operation !== "receipt" && operation !== "complete") throw new CrmError("denied", "只允许核对或完成原导出文件");
      return inJob(who, async (transaction, store) => {
        const job = await store.job(who.businessId);
        if (job.claimId !== who.claimId || !["generating", "unknown", "ready"].includes(job.state) || asset.fileName !== fileName(job)
          || asset.mimeType !== "text/csv" || asset.sizeBytes !== job.snapshot.sizeBytes || job.dispatch && job.dispatch.fileAssetId !== asset.id
          || operation === "complete" && !job.dispatch) throw new CrmError("state_conflict", "导出原文件或派发依据不可核定");
        await jobs.source(transaction, who.principal, job, false);
      }, tx);
    },
    afterActivate: async ({ tenantId, asset, owner: current, contentHash, session }, tx) => {
      const who = requireOwner(tenantId, current, asset);
      if (!contentHash || frozenFileContentHash(asset) !== contentHash) throw new CrmError("state_conflict", "导出没有真实冻结的字节依据");
      await jobs.finish(tx, who.principal, who.businessId, { fileAssetId: asset.id, sessionId: session.id, fileName: asset.fileName, sizeBytes: asset.sizeBytes, contentHash });
    }
  };
  const files = input.files && new FileStorageApplication({ ...input.files, allowSimulation: false, excludedUploadScene: undefined }, [authority]);
  const requireFiles = () => {
    if (!files || !input.files) throw new ServiceUnavailableException("当前宿主尚未装配真实导出文件能力"); return { files, participants: input.files };
  };
  const checked = async (principal: CorePrincipal, jobId: string) => jobs.run(principal, async (tx, store) => {
    const job = await store.job(CrmIdSchema.parse(jobId));
    if (job.state !== "ready" || !job.file || !job.dispatch || Date.parse(job.expiresAt) <= jobs.clock().getTime())
      throw new CrmError("state_conflict", "导出文件未生成或已过期，请核原结果或重新准备");
    await jobs.source(tx, principal, job, false);
    const asset = await findActiveAsset(tx, job.tenantId, job.file.fileAssetId);
    if (!asset || asset.uploadedBy !== job.ownerId || asset.id !== job.file.fileAssetId || asset.fileName !== job.file.fileName
      || asset.sizeBytes !== job.file.sizeBytes || asset.mimeType !== "text/csv" || frozenFileContentHash(asset) !== job.file.contentHash)
      throw new CrmError("not_found", "原导出文件及冻结依据不可读取");
    requireOwner(job.tenantId, owner(principal, job), asset); return { job, asset, file: job.file };
  });
  return {
    read: (principal: CorePrincipal, id: string) => jobs.read(principal, id),
    list: (principal: CorePrincipal, value: unknown) => jobs.list(principal, value),
    receipt: (principal: CorePrincipal, id: string) => jobs.receipt(principal, id),
    cancel: (principal: CorePrincipal, id: string, value: unknown) => jobs.cancel(principal, id, value),
    async options(principal: CorePrincipal) {
      let available = false; if (input.files) { try { available = Boolean(await input.files.runtimeConfig(principal.tenantId)); } catch { /* 能力故障不冒充真实存储已接通。 */ } }
      return jobs.run(principal, async (_tx, _store, access) => CrmExportOptionsSchema.parse({ fileAvailable: available,
        maxRows: CRM_EXPORT_MAX_ROWS, maxBytes: CRM_EXPORT_MAX_BYTES, maxAgeSeconds: CRM_EXPORT_MAX_AGE_MS / 1000,
        recordTypes: access.recordTypes, contactValuesAvailable: access.contactValuesAvailable, amountAvailable: access.amountAvailable, probabilityAvailable: access.probabilityAvailable }));
    },
    async prepare(principal: CorePrincipal, value: unknown) {
      const { participants } = requireFiles(); if (!(await participants.runtimeConfig(principal.tenantId))) throw new ServiceUnavailableException("当前对象存储不可用");
      return jobs.prepare(principal, value);
    },
    async generate(principal: CorePrincipal, jobId: string, value: unknown) {
      const runtime = requireFiles(); if (active >= 2) throw new ServiceUnavailableException("导出文件处理繁忙，请稍后重试"); ++active;
      let claim: CrmStoredExportJob | undefined;
      try {
        const result = await jobs.begin(principal, jobId, value); if (!result.job || !result.bytes) return result.receipt;
        claim = result.job; const who = owner(principal, claim), request = { businessModule: CRM_CORE_ID, businessType: "export-job", businessId: claim.id,
          uploadScene: CRM_EXPORT_SCENE, fileName: fileName(claim), mimeType: "text/csv", sizeBytes: claim.snapshot.sizeBytes, idempotencyKey: `crm-export:${claim.id}` };
        await uploadOriginalFileBuffer(request, result.bytes, {
          createUpload: () => runtime.files.createUploadSession(principal.tenantId, request, who),
          assertDispatch: async session => { await jobs.dispatch(principal, claim!.id, who.claimId, { sessionId: session.sessionId, fileAssetId: session.fileAssetId }); },
          put: (session, content) => bytes.put(session, content), fail: async () => { await jobs.unknown(principal, claim!.id, who.claimId); },
          complete: (sessionId, checksum) => runtime.files.completeUpload(principal.tenantId, sessionId, { checksum }, who)
        });
        return result.receipt;
      } catch (error) {
        if (claim) { try { await jobs.unknown(principal, claim.id, claim.claimId!); } catch { /* 失权不能以特权补写；原派发围栏仍阻止重传。 */ } }
        throw error;
      } finally { --active; }
    },
    async reconcile(principal: CorePrincipal, jobId: string) {
      const runtime = requireFiles(); if (active >= 2) throw new ServiceUnavailableException("导出文件处理繁忙，请稍后重试"); ++active;
      try {
        const original = await jobs.run(principal, async (tx, store) => {
          const job = await store.job(CrmIdSchema.parse(jobId)); if (!job.dispatch || !job.claimId) throw new CrmError("state_conflict", "尚无已派发原文件，只能明确继续未派发的原生成");
          await jobs.source(tx, principal, job, false); return job;
        });
        // 不重新派发原上传或创建另一会话；pending_upload/freeze_pending沿公共冻结流程完成同一原文件。
        await runtime.files.completeUpload(principal.tenantId, original.dispatch!.sessionId, { checksum: original.snapshot.contentHash }, owner(principal, original));
        return jobs.read(principal, jobId);
      } finally { --active; }
    },
    async download(principal: CorePrincipal, jobId: string, deliver: (content: Buffer, file: z.infer<typeof CrmExportFileSchema>) => Promise<void>) {
      const { participants } = requireFiles(); if (active >= 2) throw new ServiceUnavailableException("导出文件处理繁忙，请稍后重试"); ++active;
      try {
        const original = await checked(principal, jobId), config = await participants.runtimeConfig(principal.tenantId, original.asset.storageProvider);
        if (!config || frozenFileContentHash(original.asset, config) !== original.file.contentHash) throw new ServiceUnavailableException("原导出存储配置不可用");
        let content: Buffer; try { content = await bytes.read(config, original.asset); } catch { throw new ServiceUnavailableException("原导出字节暂不可读"); }
        if (content.byteLength !== original.file.sizeBytes || createHash("sha256").update(content).digest("hex") !== original.file.contentHash)
          throw new CrmError("state_conflict", "原导出字节长度或摘要不一致");
        const file = await jobs.run(principal, async (tx, store) => {
          await participants.assertEnabled(tx, principal.tenantId, config);
          const job = await store.job(jobId); if (job.state !== "ready" || Date.parse(job.expiresAt) <= jobs.clock().getTime()
            || requestFingerprint(job.file) !== requestFingerprint(original.file) || requestFingerprint(job.snapshot) !== requestFingerprint(original.job.snapshot))
            throw new CrmError("revision_conflict", "读取期间原导出已变化或过期");
          await jobs.source(tx, principal, job, false);
          const current = await findActiveAsset(tx, principal.tenantId, original.asset.id);
          if (!current || current.updatedAt.getTime() !== original.asset.updatedAt.getTime() || current.storageKey !== original.asset.storageKey
            || frozenFileContentHash(current, config) !== original.file.contentHash || current.uploadedBy !== job.ownerId
            || current.mimeType !== "text/csv" || current.fileName !== original.file.fileName || current.sizeBytes !== original.file.sizeBytes)
            throw new CrmError("state_conflict", "读取期间原导出文件依据已变化");
          requireOwner(job.tenantId, owner(principal, job), current); await jobs.audit(tx, job, randomUUID(), "downloaded");
          await jobs.source(tx, principal, job, false); return original.file;
        });
        await deliver(content, file);
      } finally { --active; }
    }
  };
}
export type CrmExportRuntime = ReturnType<typeof createCrmExportRuntime>;
