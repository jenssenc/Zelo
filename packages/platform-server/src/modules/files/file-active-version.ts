/** 在所属业务已授权的原事务中持有准确冻结版本；沿Session→File锁序直到外层提交，不写状态或触发存储。 */
import { ConflictException } from "@nestjs/common";
import type { Sql } from "@prisma/client/runtime/library";
import { frozenFileContentHash } from "@rental-os/platform-contracts/file-content-binding";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { prismaRuntime } from "../../prisma-runtime";
import type { StoredFileAsset, StoredFileUploadSession } from "./file-storage.store";

export interface FileActiveVersionTransaction {
  $queryRaw<T>(query: Sql): PromiseLike<T>;
  fileAsset: { findFirst(query: { where: { id: string; tenantId: string } }): PromiseLike<StoredFileAsset | null> };
  fileUploadSession: { findFirst(query: { where: { id: string; tenantId: string } }): PromiseLike<StoredFileUploadSession | null> };
}

export async function holdActiveFileVersionIn(tx: FileActiveVersionTransaction, tenantId: string, value: StoredFileAsset): Promise<void> {
  const expected = structuredClone(value);
  const changed = () => new ConflictException("原文件冻结版本已变化，不能保存业务引用");
  const snapshot = (row: unknown) => requestFingerprint(JSON.parse(JSON.stringify(row)));
  if (!tenantId || expected.tenantId !== tenantId || expected.status !== "active"
    || expected.storageProvider === "local_mock" || !frozenFileContentHash(expected)) throw changed();
  // fileAssetId在原会话表中唯一。共享锁与清理/激活写锁互斥，不用同值UPDATE制造持有。
  const sessions = await tx.$queryRaw<Array<{ id: string }>>(prismaRuntime.sql`
    SELECT id FROM file_upload_sessions WHERE tenantId=${tenantId} AND fileAssetId=${expected.id} LOCK IN SHARE MODE`);
  if (sessions.length !== 1) throw changed();
  const assets = await tx.$queryRaw<Array<{ id: string }>>(prismaRuntime.sql`
    SELECT id FROM FileAsset WHERE tenantId=${tenantId} AND id=${expected.id} LOCK IN SHARE MODE`);
  if (assets.length !== 1 || assets[0].id !== expected.id) throw changed();
  const session = await tx.fileUploadSession.findFirst({ where: { id: sessions[0].id, tenantId } });
  const asset = await tx.fileAsset.findFirst({ where: { id: expected.id, tenantId } });
  if (!session || session.tenantId !== tenantId || session.fileAssetId !== expected.id || session.status !== "completed"
    || session.provider !== expected.storageProvider || session.storageKey !== expected.storageKey
    || !session.completedAt || !asset || snapshot(asset) !== snapshot(expected)) throw changed();
}
