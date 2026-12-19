/** 原文件元数据、上传会话和原键回执的持久实现。调用方供给原同一事务及已授权事实。
 * 这里只负责原文件表，不从businessId、workspaceId或metadata授予业务权限。 */
import { BadRequestException } from "@nestjs/common";
import type { CreateFileUploadSessionRequest, FileAssetQuery, FileAssetSummary } from "@rental-os/platform-contracts/files";
import type { PlatformJsonValue } from "../platform/platform-auth-data-store";
import type { FileAssetListQuery, FileStorageOwner, FileStorageTransaction, StoredFileAsset } from "./file-storage.store";

const fileListFields = {
  id: true, businessModule: true, businessType: true, businessId: true,
  fileName: true, fileExt: true, mimeType: true, sizeBytes: true, storageProvider: true,
  uploadScene: true, status: true, uploadedBy: true, createdAt: true
} as const;
type FileListRow = Pick<StoredFileAsset, keyof typeof fileListFields>;
type FileReader = Pick<FileStorageTransaction, "fileUploadSession"> & {
  fileAsset: { findMany(query: FileAssetListQuery & { select: typeof fileListFields }): PromiseLike<FileListRow[]> };
};
import type { FileActivationTransaction } from "./file-storage.application-store";

/** 平台文件核验窄端口：L1 可由宿主沿原事务委派 readStoredFileAsset，L2/L3 分库由宿主桥接远端平台核验；Core 不得直查 FileAsset 表。 */
export interface FileAssetVerificationPort<Tx = unknown> {
  findAsset(transaction: Tx, query: { tenantId: string; id: string; status?: "active" }): Promise<StoredFileAsset | null>;
}

/** 平台挂起上传（pending_upload）占用只读窄端口；供删除/合并预检在 L2/L3 下跨库查询，避免 Core 连接池直查 FileAsset。 */
export interface PendingFileUploadReadPort<Tx = unknown> {
  hasPendingUploads(transaction: Tx, query: { tenantId: string; businessModule: string; businessType: string; businessIds: readonly string[] }): Promise<boolean>;
  listPendingUploadTargets(transaction: Tx, query: { tenantId: string; businessModule: string; take?: number }): Promise<Array<{ objectType: string; objectId: string | null }>>;
}

export interface PendingFileUploadTransaction {
  fileAsset: {
    findFirst(query: {
      where: { tenantId: string; businessModule: string; businessType: string; businessId: { in: string[] }; status: "pending_upload" };
      select: { id: true };
    }): PromiseLike<{ id: string } | null>;
    findMany(query: {
      where: { tenantId: string; businessModule: string; status: "pending_upload" };
      select: { businessType: true; businessId: true };
      orderBy: { id: "asc" };
      take: number;
    }): PromiseLike<Array<{ businessType: string; businessId: string | null }>>;
  };
}

/** 平台文件单条元数据的唯一受控只读入口；缺租户、缺文件号或事务不含 fileAsset 委托一律拒绝。 */
export async function readStoredFileAsset(
  transaction: Pick<FileActivationTransaction, "fileAsset">,
  query: { tenantId: string; id: string; status?: "active" }
): Promise<StoredFileAsset | null> {
  if (!query.tenantId || !query.id) throw new BadRequestException("文件核验缺少当前租户或文件标识");
  if (!transaction || !transaction.fileAsset || typeof transaction.fileAsset.findFirst !== "function")
    throw new BadRequestException("当前事务未提供平台文件读取能力，请注入独立 FileAssetVerificationPort");
  return transaction.fileAsset.findFirst({
    where: { id: query.id, tenantId: query.tenantId, ...(query.status ? { status: query.status } : {}) }
  });
}

/** 受控查询目标业务对象集合是否存在尚未完成冻结的 pending_upload 占用；缺平台文件委托一律 fail closed。 */
export async function hasPendingFileUploads(
  transaction: PendingFileUploadTransaction,
  query: { tenantId: string; businessModule: string; businessType: string; businessIds: readonly string[] }
): Promise<boolean> {
  if (!query.tenantId || !query.businessModule || !query.businessType) throw new BadRequestException("挂起上传核验缺少租户或模块标识");
  if (!transaction || !transaction.fileAsset || typeof transaction.fileAsset.findFirst !== "function")
    throw new BadRequestException("当前事务未提供平台挂起上传读取能力，请注入独立 PendingFileUploadReadPort");
  if (!query.businessIds.length) return false;
  return Boolean(await transaction.fileAsset.findFirst({
    where: { tenantId: query.tenantId, businessModule: query.businessModule, businessType: query.businessType,
      businessId: { in: [...query.businessIds] }, status: "pending_upload" },
    select: { id: true }
  }));
}

/** 受控枚举本模块全部挂起上传（pending_upload）目标对象；缺平台文件委托一律 fail closed。 */
export async function listPendingFileUploadTargets(
  transaction: PendingFileUploadTransaction,
  query: { tenantId: string; businessModule: string; take?: number }
): Promise<Array<{ objectType: string; objectId: string | null }>> {
  if (!query.tenantId || !query.businessModule) throw new BadRequestException("挂起上传枚举缺少租户或模块标识");
  if (!transaction || !transaction.fileAsset || typeof transaction.fileAsset.findMany !== "function")
    throw new BadRequestException("当前事务未提供平台挂起上传读取能力，请注入独立 PendingFileUploadReadPort");
  const rows = await transaction.fileAsset.findMany({
    where: { tenantId: query.tenantId, businessModule: query.businessModule, status: "pending_upload" },
    select: { businessType: true, businessId: true },
    orderBy: { id: "asc" },
    take: query.take ?? 501
  });
  return rows.map(asset => ({ objectType: asset.businessType, objectId: asset.businessId }));
}

export interface FileUploadFacts {
  input: CreateFileUploadSessionRequest;
  owner?: FileStorageOwner;
  assetId: string;
  sessionId: string;
  expiresAt: Date;
  provider: string;
  storageKey: string;
  mode: "provider" | "simulation";
  mimeType: string;
}

export class FileStorageRepository {
  constructor(private readonly database: FileReader) {}

  async listFiles(tenantId: string, query: FileAssetQuery = {}, excludedScene?: string): Promise<FileAssetSummary[]> {
    if (!tenantId) throw new BadRequestException("文件读取缺少当前租户");
    const rows = await this.database.fileAsset.findMany({ where: { tenantId, businessModule: query.businessModule,
      businessType: query.businessType, businessId: query.businessId, uploadScene: query.uploadScene, status: query.status,
      ...(excludedScene ? { NOT: { uploadScene: excludedScene } } : {}) }, orderBy: { createdAt: "desc" },
      select: fileListFields, take: Math.min(Math.max(Number(query.limit ?? 80), 1), 200) });
    return rows.map(fileAssetSummary);
  }

  findUploadSession(tenantId: string, reference: { id: string } | { idempotencyKey: string }) {
    if (!tenantId) throw new BadRequestException("上传观察缺少当前租户");
    return this.database.fileUploadSession.findFirst({ where: { tenantId, ...reference } });
  }

  /** 供同一读取事务逐页完整枚举；这些仍是候选，须经FileLedgerAuthority逐件复权。 */
  async scanFiles(tenantId: string, query: FileAssetQuery, afterId: string | undefined, excludedScene?: string): Promise<FileAssetSummary[]> {
    if (!tenantId) throw new BadRequestException("文件读取缺少当前租户");
    const rows = await this.database.fileAsset.findMany({ where: { tenantId, businessModule: query.businessModule,
      businessType: query.businessType, businessId: query.businessId, uploadScene: query.uploadScene, status: query.status,
      ...(afterId ? { id: { gt: afterId } } : {}), ...(excludedScene ? { NOT: { uploadScene: excludedScene } } : {}) },
      orderBy: { id: "asc" }, select: fileListFields, take: 200 });
    return rows.map(fileAssetSummary);
  }

  async persistUploadFacts(tx: FileStorageTransaction, tenantId: string, facts: FileUploadFacts, metadata: Record<string, unknown>) {
    if (!tenantId) throw new BadRequestException("上传事实缺少当前租户");
    const { input, owner, assetId, sessionId, expiresAt, provider, storageKey, mimeType } = facts;
    const asset = await tx.fileAsset.create({ data: { id: assetId, tenantId, businessModule: input.businessModule.trim(),
      businessType: input.businessType.trim(), businessId: input.businessId.trim(), fileName: input.fileName.trim().slice(0, 180),
      fileExt: input.fileName.includes(".") ? input.fileName.split(".").pop()?.slice(0, 20) ?? null : null,
      mimeType, sizeBytes: input.sizeBytes, storageProvider: provider, storageKey, publicUrl: null, uploadScene: input.uploadScene.trim(),
      status: "pending_upload", uploadedBy: owner?.actorUserId ?? null,
      // metadata沿原调用方的JSON对象交给同一ORM验证，不在迁移层重序列化或改写历史值。
      metadata: metadata as { [key: string]: PlatformJsonValue | undefined } } });
    const session = await tx.fileUploadSession.create({ data: { id: sessionId, tenantId, fileAssetId: asset.id, provider, storageKey,
      status: "pending_upload", idempotencyKey: input.idempotencyKey.trim(), expiresAt } });
    return { asset, session };
  }
}

/** 原API文件投影仅释放文件事实。读取ACL在投影之后继续按当前业务范围过滤。 */
export function fileAssetSummary(row: FileListRow): FileAssetSummary {
  return { id: row.id, businessModule: row.businessModule, businessType: row.businessType, businessId: row.businessId ?? undefined,
    fileName: row.fileName, fileExt: row.fileExt ?? undefined, mimeType: row.mimeType, sizeBytes: row.sizeBytes,
    storageProvider: row.storageProvider,
    uploadScene: row.uploadScene, status: row.status, uploadedBy: row.uploadedBy ?? undefined, createdAt: row.createdAt.toISOString() };
}
