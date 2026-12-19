/** 固定场景登记原FileStorageApplication；每次上传/恢复/冻结/下载都从当前原上下文重核对象权限。 */
import type { FileStorageAuthority, StoredFileAsset } from "@rental-os/platform-server/files";
import { ATTACHMENT_BINDINGS, type AttachmentScene, type AttachmentTarget } from "./contracts";
import type { AttachmentContext, AttachmentContexts, AttachmentOwner } from "./ports";
import { attachmentDenied, attachmentTarget, attachmentUnavailable, currentAttachmentActor } from "./shared";
export interface AttachmentSceneAuthority<Native> {
  authorizeTargetIn(context: AttachmentContext<Native>, target: AttachmentTarget, write: boolean): Promise<void>;
  assertAssetIn(context: AttachmentContext<Native>, asset: StoredFileAsset, operation: "receipt" | "complete" | "download", owner?: AttachmentOwner): Promise<void>;
}
export function createAttachmentAuthority<Native>(scene: Exclude<AttachmentScene, "merchant">, contexts: AttachmentContexts<Native>, domain: AttachmentSceneAuthority<Native>): FileStorageAuthority<AttachmentOwner, Native> {
  const binding = ATTACHMENT_BINDINGS[scene];
  return { binding, authorityKey: tenant => contexts.authorityKey(tenant), isTenantSharedBinding: () => false,
    validateConfiguration(_context, config) {
      if (!config) return attachmentUnavailable("已核准的真实公共文件存储配置");
    },
    async assertUpload({ tenantId, request, owner }, native) {
      const target = attachmentTarget(request);
      if (target.scene !== scene) return attachmentDenied();
      await contexts.withActor(native, true, async context => {
        currentAttachmentActor(context);
        if (context.tenantId !== tenantId || native !== undefined && context.native !== native || !owner?.actorUserId || owner.actorUserId !== context.access.userId) return attachmentDenied("上传须由原会话绑定原上传人");
        await domain.authorizeTargetIn(context, target, true);
      }, true);
    },
    async assertAsset({ tenantId, asset, operation, owner }, native) {
      if (attachmentTarget(asset).scene !== scene || asset.tenantId !== tenantId) return attachmentDenied();
      if (asset.storageProvider === "local_mock") return attachmentUnavailable("真实公共文件原收据");
      // 可撤回内容不从通用预签名接口发放离开原当前受众检查的GET引用。
      if (scene === "portal_content" && operation === "download") return attachmentDenied("官网媒体须经每次复权的原文件传输入口");
      await contexts.withActor(native, operation === "complete", async context => {
        currentAttachmentActor(context);
        if (context.tenantId !== tenantId || native !== undefined && context.native !== native) return attachmentDenied();
        await domain.assertAssetIn(context, asset, operation, owner);
      });
    }
  };
}
