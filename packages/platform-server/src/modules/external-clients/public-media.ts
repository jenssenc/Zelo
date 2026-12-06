/** 公开发布证明接原文件下载内核；不上传、不读S3字节、不使用FileAsset.publicUrl或私有文件兜底。 */
import { ConflictException, ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import { z } from "zod";
import type { CorePublicMediaParticipant, CorePublicContext } from "@rental-os/core-contracts/public-portal";
import { frozenFileContentHash } from "@rental-os/platform-contracts/file-content-binding";
import { TENANT_INTEGRATION_PROVIDERS, type TenantIntegrationProvider } from "@rental-os/platform-contracts/tenant-integrations";
import type { TenantIntegrationRuntimeConfig } from "../integrations/tenant-integration.service";
import { FileStoragePrimitives } from "../files/file-storage-primitives";
import { issueFileDownloadReference } from "../files/file-download";
import type { StoredFileAsset } from "../files/file-storage.store";
import { lockClientTenant, type ExternalClientDatabase, type ExternalClientTransaction } from "./store";
import type { PublicPortalService, TrustedPublicRequest } from "./public-portal";
const text = (max: number) => z.string().min(1).max(max);
export const publicMediaQuery = z.object({ coreId: text(128), objectType: text(80), objectId: text(191), version: text(191), mediaId: text(191) }).strict();
export const publicMediaResponse = z.object({ mediaId: text(191), version: text(191), downloadUrl: text(8192), expiresAt: text(40) }).strict();
export interface PublicMediaStorage<Tx> {
  runtimeConfig(tenantId: string, provider: TenantIntegrationProvider): Promise<TenantIntegrationRuntimeConfig | undefined>;
  assertEnabled(tx: Tx, tenantId: string, config: TenantIntegrationRuntimeConfig): Promise<void>;
}
export class PublicMediaService<Tx extends ExternalClientTransaction> extends FileStoragePrimitives {
  private readonly publications: ReadonlyMap<string, CorePublicMediaParticipant<Tx>>;
  constructor(private readonly input: { database: ExternalClientDatabase<Tx>; portal: PublicPortalService<Tx>;
    publications: readonly CorePublicMediaParticipant<Tx>[]; storage?: PublicMediaStorage<Tx>;
    requireCore(tx: Tx, tenantId: string, coreId: string, purpose: "business" | "original_receipt", startsNewBusiness: boolean): Promise<void> }) {
    super();
    if (new Set(input.publications.map(value => value.coreId)).size !== input.publications.length) throw new Error("公开文件Core参加者不能重复");
    for (const value of input.publications) if (!value.bindings.length || typeof value.resolvePublished !== "function"
      || value.bindings.some(binding => !binding.businessModule || !binding.businessType || !binding.uploadScene)) throw new Error("公开文件发布参加者不完整");
    this.publications = new Map(input.publications.map(value => [value.coreId, value]));
  }
  async download(http: TrustedPublicRequest, value: unknown) {
    const parsed = publicMediaQuery.safeParse(value);
    if (!parsed.success) throw new ForbiddenException("公开素材定位不符合合同");
    const reference = Object.freeze(parsed.data), publication = this.publications.get(reference.coreId), storage = this.input.storage;
    if (!publication || !storage) throw new ServiceUnavailableException("该Core未装配公开文件发布权威或原文件服务");
    const { site, tenantId } = await this.input.portal.site(http);
    await this.input.portal.limitMedia(http, tenantId);
    const context: CorePublicContext = Object.freeze({ tenantId, siteId: site.id, coreId: reference.coreId, purpose: "anonymous_read" });
    // 首次定位只为选原存储提供方；网络地址检查在事务外，第二次事务重新裁定全部发布依据。
    const prepared = await this.input.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); await this.input.requireCore(tx, tenantId, reference.coreId, "business", false);
      const binding = await publication.resolvePublished(tx, context, reference);
      if (!binding?.fileAssetId || !binding.bindingRevision || binding.bindingRevision.length > 191)
        throw new ForbiddenException("素材未发布、已撤回或版本已变化");
      const rows = await tx.$queryRaw<StoredFileAsset[]>`SELECT * FROM FileAsset WHERE tenantId=${tenantId} AND id=${binding.fileAssetId}`;
      const asset = rows.length === 1 ? rows[0] : undefined;
      if (!asset || !publication.bindings.some(allowed => allowed.businessModule === asset.businessModule && allowed.businessType === asset.businessType
        && allowed.uploadScene === asset.uploadScene)) throw new ForbiddenException("素材文件不属于该Core登记的公开场景");
      const provider = TENANT_INTEGRATION_PROVIDERS.find(value => value.capability === "file" && value.provider === asset.storageProvider)?.provider;
      if (!provider) throw new ServiceUnavailableException("公开素材没有已登记的正式存储提供方");
      return { binding, provider };
    }, { isolationLevel: "ReadCommitted" });
    const config = await storage.runtimeConfig(tenantId, prepared.provider);
    if (!config) throw new ServiceUnavailableException("公开素材需要已启用的原文件存储");
    return this.input.database.$transaction(async tx => {
      await lockClientTenant(tx, tenantId); await this.input.requireCore(tx, tenantId, reference.coreId, "business", false);
      const binding = await publication.resolvePublished(tx, context, reference);
      if (binding?.fileAssetId !== prepared.binding.fileAssetId || binding.bindingRevision !== prepared.binding.bindingRevision)
        throw new ConflictException("公开素材发布或绑定已变化");
      const read = async () => {
        const rows = await tx.$queryRaw<StoredFileAsset[]>`SELECT * FROM FileAsset WHERE tenantId=${tenantId} AND id=${binding.fileAssetId} FOR UPDATE`;
        return rows.length === 1 ? rows[0] : null;
      };
      const asset = await read();
      if (!asset || !publication.bindings.some(allowed => allowed.businessModule === asset.businessModule && allowed.businessType === asset.businessType
        && allowed.uploadScene === asset.uploadScene)) throw new ForbiddenException("素材文件不属于该Core登记的公开场景");
      const metadata = asset.metadata as Record<string, unknown> | null;
      if (asset.storageProvider !== prepared.provider || metadata?.fileUploadVersion !== 2 || !frozenFileContentHash(asset, config))
        throw new ServiceUnavailableException("公开素材需要原文件存储及已冻结的正式内容版本");
      const assertRead = async () => {
        await this.input.requireCore(tx, tenantId, reference.coreId, "business", false);
        const current = await publication.resolvePublished(tx, context, reference);
        if (current?.fileAssetId !== binding.fileAssetId || current.bindingRevision !== binding.bindingRevision)
          throw new ConflictException("公开素材发布或绑定已变化");
        await storage.assertEnabled(tx, tenantId, config);
      };
      const result = await issueFileDownloadReference({ tenantId, fileAssetId: asset.id, asset }, {
        access: { authorityKey: () => JSON.stringify([site.id, reference, binding]), assertRead }, readAsset: read,
        runtimeConfig: async () => config, allowSimulation: false,
        signGet: (original, key, mimeType, expiresAt) => this.presign(original, "GET", key, mimeType, expiresAt),
        recordAudit: audit => tx.$executeRaw`INSERT INTO OperationLog (id,tenantId,action,detail,createdAt)
          VALUES (UUID(),${tenantId},${audit.action},${JSON.stringify({ targetType: audit.targetType, targetId: audit.targetId,
            ...audit.metadata, coreId: reference.coreId, publicationVersion: reference.version })},NOW(3))`
      });
      if (result.mode !== "provider" || !result.expiresAt) throw new ServiceUnavailableException("公开素材没有正式短时读取引用");
      return { mediaId: reference.mediaId, version: reference.version, downloadUrl: result.downloadUrl, expiresAt: result.expiresAt };
    }, { isolationLevel: "ReadCommitted" });
  }
}
