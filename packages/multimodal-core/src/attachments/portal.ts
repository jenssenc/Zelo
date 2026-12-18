/** 官网文件沿原当前发布指针/客户范围；私有合作材料不因同一合作机会而向其他申请人开放。 */
import type { StoredFileAsset } from "@rental-os/platform-server/files";
import type { PortalContent, PortalMedia } from "../portal/contracts";
import type { PortalContext, PortalFileUse, PortalReadContext, PortalSources } from "../portal/ports";
import type { PortalPublicService } from "../portal/public";
import type { PortalRuntime } from "../portal/runtime";
import type { AttachmentProof, AttachmentTarget } from "./contracts";
import type { AttachmentContext, AttachmentFiles, AttachmentOwner, AttachmentPortalContext } from "./ports";
import { attachmentDenied, attachmentSnapshot, attachmentTarget, attachmentUnavailable, currentAttachmentActor, inspectAttachmentIn } from "./shared";

export interface PortalAttachmentDelivery<Native> {
  /** 仅由已注册的原文件受保护传输供给。每次打开须重调authorize；不返回外部预签名对象地址。 */
  referenceIn(context: AttachmentPortalContext<Native>, input: { contentId: string; contentRevision: number; media: PortalMedia; proof: AttachmentProof },
    authorize: () => Promise<AttachmentProof>): Promise<{ path: string } | undefined>;
}
export interface PortalAttachmentDependencies<Native> {
  runtime: Pick<PortalRuntime, "require" | "enterprise" | "get" | "now">;
  publicContent: Pick<PortalPublicService, "currentIn">;
  contextIn(context: PortalContext, use: PortalFileUse): AttachmentContext<Native>;
  readContextIn(context: PortalReadContext): AttachmentPortalContext<Native>;
  delivery?: PortalAttachmentDelivery<Native>;
}
const sameMedia = (a: PortalMedia, b: PortalMedia) => attachmentSnapshot(a) === attachmentSnapshot(b);
const matchesKind = (asset: StoredFileAsset, media: PortalMedia) => media.kind === "image" || media.kind === "chart"
  ? ["image/jpeg", "image/png", "image/gif", "image/webp"].includes(asset.mimeType)
  : media.kind === "video" ? ["video/mp4", "video/webm"].includes(asset.mimeType) : asset.mimeType === "application/pdf";
export function createPortalAttachmentSources<Native>(files: AttachmentFiles<Native>, input: PortalAttachmentDependencies<Native>) {
  async function authorizeTargetIn(context: AttachmentContext<Native>, target: AttachmentTarget, write: boolean) {
    currentAttachmentActor(context);
    if (write && context.access.supervisionRead) return attachmentDenied("政府监管身份不能代办官网材料");
    if (target.scene === "portal_content") {
      if (context.principal.audience !== "operator") return attachmentDenied();
      const content = await input.runtime.get(context, "content", target.id);
      input.runtime.require(context, content.enterpriseId && write ? "portal-enterprise:manage" : write ? "portal:manage" : "portal:read");
      if (content.enterpriseId) await input.runtime.enterprise(context, content.enterpriseId, write, !write);
      if (write && ["in_review", "deleted"].includes(content.state)) return attachmentDenied("审核中或已删除原稿不能上传附件");
      if (content.state === "deleted") return attachmentDenied();
      return;
    }
    if (target.scene === "portal_application") {
      // 已提交申请的材料读取沿原申请；机会撤回不切断申请人自己的历史材料。
      if (!write && context.selection?.cooperationId) {
        input.runtime.require(context, context.principal.audience === "client" ? "portal:self" : "portal-cooperation:manage");
        const cooperation = await input.runtime.get(context, "cooperation", context.selection.cooperationId);
        if (cooperation.opportunity.id !== target.id) return attachmentDenied();
        return;
      }
      input.runtime.require(context, "portal:self");
      const { content } = await input.publicContent.currentIn({ tenantId: context.tenantId, store: context.store, actor: context }, target.id);
      if (content.data.kind !== "opportunity" || write && Date.parse(content.data.deadline) <= Date.parse(input.runtime.now())) return attachmentDenied();
      return;
    }
    if (target.scene !== "portal_cooperation") return attachmentDenied();
    input.runtime.require(context, context.principal.audience === "client" ? "portal:self" : "portal-cooperation:manage");
    const cooperation = await input.runtime.get(context, "cooperation", target.id);
    if (write && ["completed", "rejected", "withdrawn"].includes(cooperation.state)) return attachmentDenied("原合作申请已结束");
  }
  async function cooperationMedia(context: AttachmentContext<Native>, id: string, asset: StoredFileAsset) {
    input.runtime.require(context, context.principal.audience === "client" ? "portal:self" : "portal-cooperation:manage");
    const record = await input.runtime.get(context, "cooperation", id);
    const target = attachmentTarget(asset);
    if (target.scene === "portal_application" && record.opportunity.id !== target.id || target.scene === "portal_cooperation" && record.id !== target.id) return attachmentDenied();
    return [...record.materials.flatMap(m => m.files), ...(record.agreement?.evidence ?? []), ...record.tasks.flatMap(t => t.files)]
      .some(file => file.fileId === asset.id && file.version === asset.updatedAt.toISOString() && matchesKind(asset, file));
  }
  async function assertAssetIn(context: AttachmentContext<Native>, asset: StoredFileAsset, operation: "receipt" | "complete" | "download", owner?: AttachmentOwner) {
    const target = attachmentTarget(asset);
    if (asset.tenantId !== context.tenantId) return attachmentDenied();
    // 已归入申请的原材料可在机会撤回后按申请本人范围读取，不以机会公开权授予他人访问。
    const cooperationId = owner?.cooperationId ?? context.selection?.cooperationId;
    if (target.scene === "portal_application" && operation !== "complete" && asset.status === "active" && cooperationId) {
      currentAttachmentActor(context);
      if (!await cooperationMedia(context, cooperationId, asset)) return attachmentDenied();
      return;
    }
    await authorizeTargetIn(context, target, operation === "complete");
    if (operation === "complete" || asset.status !== "active" || target.scene === "portal_application") {
      if (asset.uploadedBy !== context.access.userId) return attachmentDenied("文件须属于当前原上传人");
      return;
    }
    if (asset.uploadedBy === context.access.userId) return;
    if (target.scene === "portal_content") {
      const record = await input.runtime.get(context, "content", target.id);
      if (record.media.some(m => m.fileId === asset.id && m.version === asset.updatedAt.toISOString() && matchesKind(asset, m))) return;
    } else if (target.scene === "portal_cooperation" && await cooperationMedia(context, target.id, asset)) return;
    return attachmentDenied("原资料未包含此文件版本");
  }
  async function currentMediaIn(context: AttachmentPortalContext<Native>, content: Pick<PortalContent, "id" | "revision">, media: PortalMedia) {
    const { read } = context, { content: effective } = await input.publicContent.currentIn(read, content.id, "readable");
    if (effective.tenantId !== read.tenantId || effective.id !== content.id || effective.revision !== content.revision || !effective.media.some(m => sameMedia(m, media))) return attachmentDenied();
    const { proof } = await inspectAttachmentIn(files, { native: context.native, tenantId: read.tenantId }, media.fileId, async asset => {
      const target = attachmentTarget(asset);
      if (target.scene !== "portal_content" || target.id !== effective.id || asset.updatedAt.toISOString() !== media.version || !matchesKind(asset, media)) return attachmentDenied();
      const latest = await input.publicContent.currentIn(read, content.id, "readable");
      if (attachmentSnapshot(latest.content) !== attachmentSnapshot(effective)) return attachmentDenied("当前发布内容或受众已变化");
    });
    return proof;
  }
  const source: NonNullable<PortalSources["files"]> = {
    async assertIn(original, media, purpose, audience, requestedUse) {
      if (!requestedUse) return attachmentUnavailable("原官网调用的准确文件使用对象");
      const context = input.contextIn(original, requestedUse);
      if (context.store !== original.store || context.access !== original.access || context.principal !== original.principal || !context.write
        || attachmentSnapshot(context.use) !== attachmentSnapshot(requestedUse)) return attachmentDenied("官网文件须参加原对象写入调用");
      currentAttachmentActor(context);
      const use = context.use;
      if (!use || purpose === "cooperation" && !["portal_application", "portal_cooperation"].includes(use.scene)
        || purpose !== "cooperation" && use.scene !== "portal_content") return attachmentUnavailable("原官网调用的准确文件使用对象 context.use");
      if (purpose === "publish" || purpose === "review") {
        input.runtime.require(context, purpose === "review" ? "portal:review" : "portal:publish");
        if (context.access.supervisionRead) return attachmentDenied();
        const content = await input.runtime.get(context, "content", use.id);
        if (!audience || attachmentSnapshot(audience) !== attachmentSnapshot(content.audience)
          || !(purpose === "review" ? ["in_review"] : ["approved", "published"]).includes(content.state)) return attachmentDenied("文件须匹配当前审核或发布阶段的原稿与受众");
      } else await authorizeTargetIn(context, use, true);
      for (const item of media) {
        await inspectAttachmentIn(files, context, item.fileId, async asset => {
          const target = attachmentTarget(asset);
          const priorApplication = use.scene === "portal_cooperation" && target.scene === "portal_application"
            && await cooperationMedia(context, use.id, asset);
          if (attachmentSnapshot(target) !== attachmentSnapshot(use) && !priorApplication || asset.updatedAt.toISOString() !== item.version || !matchesKind(asset, item)) return attachmentDenied("媒体不是本次原对象的准确版本");
          // 发布引用必须已在已审稿中；不能仅凭发布权限向原稿注入新文件。
          if (purpose === "publish" || purpose === "review") {
            const content = await input.runtime.get(context, "content", use.id);
            if (!content.media.some(m => sameMedia(m, item))) return attachmentDenied();
          } else await assertAssetIn(context, asset, "receipt", priorApplication ? { cooperationId: use.id } : undefined);
        }, true);
      }
    },
    async readIn(read, content, media) {
      const context = input.readContextIn(read);
      if (context.read !== read) return attachmentDenied("须沿原CustomerWebsite和客户会话读取媒体");
      const proof = await currentMediaIn(context, content, media);
      if (!input.delivery) return { status: "unavailable" };
      const reference = await input.delivery.referenceIn(context, { contentId: content.id, contentRevision: content.revision, media, proof },
        () => currentMediaIn(context, content, media));
      if (!reference || !/^\/(?!\/)/.test(reference.path) || /[\u0000-\u0020\u007f\\?#%]/.test(reference.path)) return { status: "unavailable" };
      await currentMediaIn(context, content, media);
      return { status: "available", path: reference.path };
    }
  };
  return { authorizeTargetIn, assertAssetIn, currentMediaIn, source };
}
