/** 唯一宿主文件装配：复用公共原上传/冻结/观察/审计和原Native；本模块不拥有存储配置或业务文件账。 */
import { FileStorageApplication, FileStorageRepository, holdActiveFileVersionIn, readStoredFileAsset, type FileStorageApplicationParticipants,
  type FileStorageApplicationTransaction, type FileActiveVersionTransaction, type StoredFileAsset } from "@rental-os/platform-server/files";
import type { MultimodalService, MultimodalRepository, MultimodalAccess } from "./service";
import { multimodalNative, type MultimodalSqlTransaction } from "./postgres";
import type { AttachmentContexts, AttachmentContext, AttachmentOwner } from "./attachments/ports";
import { attachmentDenied } from "./attachments/shared";
import { PlatformOperationLogService, type PlatformOperationLogStorage } from "@rental-os/platform-server/operation-log";
import type { TenantIntegrationService } from "@rental-os/platform-server/tenant-integration";
import type { TenantIntegrationTransaction } from "@rental-os/platform-server/integration-store";
import { createPortalMediaTransport } from "./attachments/media";
import { createPortalPublicMediaSource } from "./portal/public-media-source";

type FileNative = MultimodalSqlTransaction & FileStorageApplicationTransaction & FileActiveVersionTransaction;
export interface MultimodalFileHost {
  store: FileStorageApplicationTransaction;
  transaction(native: MultimodalSqlTransaction): FileNative;
  readFileAssetIn?(native: MultimodalSqlTransaction, tenantId: string, fileId: string): Promise<StoredFileAsset | null>;
  runtimeConfig: FileStorageApplicationParticipants<FileNative>["runtimeConfig"];
  assertEnabled: FileStorageApplicationParticipants<FileNative>["assertEnabled"];
  recordAudit: NonNullable<FileStorageApplicationParticipants<FileNative>["recordAudit"]>;
  isUniqueConflict(error: unknown): boolean;
}
/** 两个正式宿主共用原公共配置与审计服务；构造不读配置、不连接存储。 */
export function createMultimodalFileHost<Tx extends FileNative & TenantIntegrationTransaction>(
  database: FileStorageApplicationTransaction & PlatformOperationLogStorage,
  integrations: () => Pick<TenantIntegrationService, "runtimeConfig" | "assertEnabledInTransaction">
): MultimodalFileHost {
  const audit = new PlatformOperationLogService(database);
  return { store: database, transaction: native => native as Tx,
    runtimeConfig: (tenantId, provider, options) => {
      if (provider !== undefined && provider !== "s3_compatible" && provider !== "aliyun_oss" && provider !== "tencent_cos") return Promise.resolve(undefined);
      return integrations().runtimeConfig("file", tenantId, provider, options);
    },
    assertEnabled: (native, tenantId, config) => integrations().assertEnabledInTransaction(native as Tx, tenantId, "file", config.provider,
      { requireLiveTest: false, configRevision: config.revision }),
    recordAudit: input => audit.record({ ...input, requireSuccess: true }),
    isUniqueConflict: error => typeof error === "object" && error !== null && "code" in error && error.code === "P2002" };
}

export function connectMultimodalFileHost(service: MultimodalService, contexts: AttachmentContexts<MultimodalSqlTransaction>, host: MultimodalFileHost) {
  const transaction = (native: MultimodalSqlTransaction) => {
    const value = host.transaction(native);
    if (value !== native) return attachmentDenied("公共文件必须使用原业务事务");
    return value;
  };
  const domainContext = (store: MultimodalRepository, access: MultimodalAccess, write: boolean): AttachmentContext<MultimodalSqlTransaction> => {
    if (!access.principal) return attachmentDenied("原领域文件缺少当前主体");
    return { native: multimodalNative(store), tenantId: access.tenantId, principal: access.principal, store, access, write };
  };
  let connected: ReturnType<MultimodalService["connectAttachments"]>;
  const portal = createPortalMediaTransport({ contexts, host, publicContent: service.portal.publicContent,
    currentMediaIn: (context, content, media) => connected.portal.currentMediaIn(context, content, media) });
  connected = service.connectAttachments({ contexts, portalDelivery: portal.delivery, readPortalMedia: portal.read, files: { transaction,
      readFileAssetIn: (native, tenantId, fileId) => host.readFileAssetIn
        ? host.readFileAssetIn(native, tenantId, fileId)
        : readStoredFileAsset(transaction(native), { tenantId, id: fileId }),
      scanFilesIn: (native, tenantId, query, afterId) => new FileStorageRepository(transaction(native)).scanFiles(tenantId, query, afterId),
      holdActiveFileVersionIn: (native, tenantId, expected) => holdActiveFileVersionIn(transaction(native), tenantId, expected) },
    financeContextIn: (store, access, write) => domainContext(store as MultimodalRepository, access as MultimodalAccess, write),
    portalContextIn: (context, use) => ({ ...domainContext(context.store as MultimodalRepository, context.access as MultimodalAccess, true), principal: context.principal, use }),
    portalReadContextIn: read => ({ read, native: multimodalNative(read.store as MultimodalRepository) }),
    delivery: {
      nativeIn: original => multimodalNative(original.store as MultimodalRepository),
      contextIn: (original, write) => {
        // 两份领域窄视图保持原对象引用；主身份、权限和Native只能来自宿主原请求。
        const store = original.store as MultimodalRepository, access = original.access as MultimodalAccess;
        return { attachment: { ...domainContext(store, access, write), principal: original.principal },
          delivery: { store, access, principal: original.principal } };
      }
    },
    weighing: {
      nativeIn: original => multimodalNative(original.store as MultimodalRepository),
      contextIn: (original, write) => {
        const store = original.store as MultimodalRepository, access = original.access as MultimodalAccess;
        return { attachment: { ...domainContext(store, access, write), principal: original.principal },
          handovers: { store, access, principal: original.principal } };
      }
    },
    support: {
      nativeIn: original => multimodalNative(original.store as MultimodalRepository),
      contextIn: (original, write) => {
        const store = original.store as MultimodalRepository, access = original.access as MultimodalAccess;
        return { attachment: { ...domainContext(store, access, write), principal: original.principal },
          communication: { store, access, principal: original.principal } };
      }
    },
    application: authorities => new FileStorageApplication<AttachmentOwner, FileNative>({
      store: host.store, transaction: work => contexts.withActor(undefined, true, context => work(transaction(context.native))),
      runtimeConfig: host.runtimeConfig, assertEnabled: host.assertEnabled, recordAudit: host.recordAudit,
      isUniqueConflict: host.isUniqueConflict, allowSimulation: false, excludedUploadScene: undefined
    }, authorities) });
  return { ...connected, publicMedia: createPortalPublicMediaSource({ publicContent: service.portal.publicContent,
    currentMediaIn: (context, content, media) => connected.portal.currentMediaIn(context, content, media) }) };
}
