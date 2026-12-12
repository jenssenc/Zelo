/** 当前业务授权下读取原冻结字节；短事务快照由宿主供给，网络等待不持有业务事务。
 * 审计只证明服务端读取，不证明浏览器已完成下载；不返回对象地址、配置或凭据。 */
import { createHash } from "node:crypto";
import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { frozenFileContentHash } from "@rental-os/platform-contracts/file-content-binding";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { getRequestIdentity } from "../../common/request-identity";
import type { TenantIntegrationRuntimeConfig } from "../integrations/tenant-integration.service";
import type { StoredFileAsset } from "./file-storage.store";
import { FileStoragePrimitives } from "./file-storage-primitives";

export interface FileContentReadSnapshot { asset: StoredFileAsset; config: TenantIntegrationRuntimeConfig; authorityKey: string }
export interface FileContentReadAudit {
  tenantId: string; action: "file.content.read"; targetType: "file"; targetId: string; detail: string; requireSuccess: true; userId?: string;
  metadata: { audience: string; actorId?: string; sizeBytes: number; sha256: string; businessType: string; businessId: string | null };
}
export interface FileContentReadResult { content: Buffer; fileAssetId: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string }
export interface FileContentReadParticipants {
  /** 每次调用新建短事务，核当前主体/对象/发布范围、原文件及原配置锁；不能复用上次事务。 */
  snapshot(): Promise<FileContentReadSnapshot>;
  recordAudit(input: FileContentReadAudit): Promise<unknown>;
}
const fingerprint = (value: FileContentReadSnapshot) => requestFingerprint(JSON.parse(JSON.stringify(value)));
export class FileContentReader extends FileStoragePrimitives {
  async read(participants: FileContentReadParticipants): Promise<FileContentReadResult> {
    if (!participants.snapshot || !participants.recordAudit) throw new ServiceUnavailableException("文件读取权威或成功审计未配置");
    const original = await participants.snapshot(), { asset, config } = original;
    const sha256 = frozenFileContentHash(asset, config);
    if (!original.authorityKey || asset.status !== "active" || asset.storageProvider === "local_mock"
      || config.capability !== "file" || config.provider !== asset.storageProvider || !sha256)
      throw new ConflictException("原文件冻结内容或存储来源无法核实");
    const expected = fingerprint(original);
    const recheck = async () => {
      if (fingerprint(await participants.snapshot()) !== expected) throw new ConflictException("当前文件、配置或业务授权已变化");
    };
    const content = await this.readObjectContent(config, asset.storageKey, asset.mimeType, asset.sizeBytes);
    if (content.length !== asset.sizeBytes || createHash("sha256").update(content).digest("hex") !== sha256)
      throw new ConflictException("原文件字节与冻结证明不符");
    await recheck();
    const actor = getRequestIdentity();
    await participants.recordAudit({ tenantId: asset.tenantId, action: "file.content.read", targetType: "file", targetId: asset.id,
      detail: "读取当前获权的原冻结文件字节", requireSuccess: true,
      ...(actor?.audience !== "client" && actor?.userId ? { userId: actor.userId } : {}),
      metadata: { audience: actor?.audience ?? "public", actorId: actor?.userId, sizeBytes: content.length, sha256,
        businessType: asset.businessType, businessId: asset.businessId } });
    await recheck();
    return { content, fileAssetId: asset.id, fileName: asset.fileName, mimeType: asset.mimeType, sizeBytes: content.length, sha256 };
  }
}
