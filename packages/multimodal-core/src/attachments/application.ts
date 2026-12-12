/** 普通文件办理薄入口：只委托公共上传/冻结/原号/审计下载。unknown不自动换session或幂等键。 */
import type { FileStorageAuthority } from "@rental-os/platform-server/files";
import type { FileDownloadUrlSummary, FileUploadSessionSummary } from "@rental-os/platform-contracts/files";
import { ATTACHMENT_BINDINGS, AttachmentCompletion, AttachmentDownload, AttachmentOriginalUpload, AttachmentOriginalUploadKey, AttachmentUpload, attachmentBusinessId, type AttachmentTarget } from "./contracts";
import type { createAttachmentListReader } from "./ledger";
import type { AttachmentContexts, AttachmentFileApplication, AttachmentFiles, AttachmentOwner } from "./ports";
import { attachmentDenied, attachmentSnapshot, attachmentTarget, attachmentUnavailable, currentAttachmentActor, inspectAttachmentIn } from "./shared";

function protectedUrl(raw: string) {
  let url: URL; try { url = new URL(raw); } catch { return attachmentDenied("原文件返回了无效地址"); }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || /[\u0000-\u0020\u007f\\]/.test(raw)) return attachmentDenied("仅返回公共存储核准的HTTPS引用");
  return raw;
}
function receipt(value: FileUploadSessionSummary) {
  if (value.mode !== "provider" || value.provider === "local_mock") return attachmentUnavailable("真实公共文件存储");
  if (value.uploadUrl && value.status !== "pending_upload") return attachmentDenied("原上传已派发冻结，不能再发放PUT");
  return { sessionId: value.sessionId, fileAssetId: value.fileAssetId, provider: value.provider, mode: value.mode, status: value.status, expiresAt: value.expiresAt,
    ...(value.uploadUrl ? { uploadUrl: protectedUrl(value.uploadUrl), uploadHeaders: value.uploadHeaders } : {}) };
}
export class MultimodalAttachmentApplication<Native> {
  constructor(readonly contexts: AttachmentContexts<Native>, readonly files: AttachmentFiles<Native>,
    readonly application: AttachmentFileApplication, readonly authorities: readonly FileStorageAuthority<AttachmentOwner, Native>[], readonly clock = () => new Date(),
    readonly listFiles?: ReturnType<typeof createAttachmentListReader<Native>>) {}
  list(input: unknown) { return this.listFiles ? this.listFiles(input) : attachmentUnavailable("原文件完整范围分页"); }
  private authority(target: AttachmentTarget) {
    const binding = ATTACHMENT_BINDINGS[target.scene], authority = this.authorities.find(a => attachmentSnapshot(a.binding) === attachmentSnapshot(binding));
    if (!authority) return attachmentUnavailable(`文件场景 ${target.scene}`);
    return authority;
  }
  private owner(target: AttachmentTarget): AttachmentOwner {
    return { businessType: ATTACHMENT_BINDINGS[target.scene].businessType, businessId: attachmentBusinessId(target), uploadScene: ATTACHMENT_BINDINGS[target.scene].uploadScene };
  }
  async createUpload(input: unknown) {
    const command = AttachmentUpload.parse(input);
    const prepared = await this.contexts.withActor(undefined, true, async context => {
      currentAttachmentActor(context);
      const { target, ...fields } = command, request = { ...fields, ...ATTACHMENT_BINDINGS[target.scene], businessId: attachmentBusinessId(target) };
      const owner = { ...this.owner(target), actorUserId: context.access.userId };
      await this.authority(target).assertUpload({ tenantId: context.tenantId, request, owner }, context.native);
      return { tenantId: context.tenantId, request, owner };
    });
    // 公共生命周期自行使用宿主已有短事务；不把对象存储等待包在另一个Core事务里。
    return receipt(await this.application.createUploadSession(prepared.tenantId, prepared.request, prepared.owner));
  }
  async readUpload(input: unknown) {
    const { target, sessionId } = AttachmentOriginalUpload.parse(input);
    const prepared = await this.contexts.withActor(undefined, false, async context => {
      currentAttachmentActor(context); this.authority(target);
      return { tenantId: context.tenantId, owner: { ...this.owner(target), actorUserId: context.access.userId } };
    });
    const original = await this.application.observeUpload(prepared.tenantId, { sessionId }, prepared.owner);
    return original ? receipt(original) : attachmentDenied("原上传会话不存在或不可见");
  }
  async readUploadKey(input: unknown) {
    const { target, idempotencyKey } = AttachmentOriginalUploadKey.parse(input);
    const prepared = await this.contexts.withActor(undefined, false, async context => {
      currentAttachmentActor(context); this.authority(target);
      return { tenantId: context.tenantId, owner: { ...this.owner(target), actorUserId: context.access.userId } };
    });
    const original = await this.application.observeUpload(prepared.tenantId, { idempotencyKey }, prepared.owner);
    return original ? receipt(original) : undefined;
  }
  async completeUpload(input: unknown) {
    const { target, sessionId, checksum } = AttachmentCompletion.parse(input);
    const authority = this.authority(target);
    const prepared = await this.contexts.withActor(undefined, true, async context => {
      currentAttachmentActor(context);
      return { tenantId: context.tenantId, owner: { ...this.owner(target), actorUserId: context.access.userId } };
    });
    const value = await this.application.completeUpload(prepared.tenantId, sessionId, { ...(checksum ? { checksum } : {}) }, prepared.owner);
    return this.contexts.withActor(undefined, false, async context => {
      currentAttachmentActor(context);
      if (context.tenantId !== prepared.tenantId || context.access.userId !== prepared.owner.actorUserId) return attachmentDenied();
      const { proof } = await inspectAttachmentIn(this.files, context, value.id, async asset => {
        if (attachmentSnapshot(attachmentTarget(asset)) !== attachmentSnapshot(target)) return attachmentDenied();
        await authority.assertAsset({ tenantId: context.tenantId, asset, owner: prepared.owner, operation: "receipt" }, context.native);
      });
      return { status: "active" as const, proof };
    });
  }
  inspect(input: unknown) {
    const { target, fileId, selection } = AttachmentDownload.parse(input), authority = this.authority(target);
    return this.contexts.withActor(undefined, false, async context => {
      currentAttachmentActor(context);
      const { proof } = await inspectAttachmentIn(this.files, context, fileId, async asset => {
        if (attachmentSnapshot(attachmentTarget(asset)) !== attachmentSnapshot(target)) return attachmentDenied();
        await authority.assertAsset({ tenantId: context.tenantId, asset, owner: { ...this.owner(target), ...selection }, operation: "receipt" }, context.native);
      });
      return proof;
    });
  }
  async download(input: unknown): Promise<FileDownloadUrlSummary> {
    const { target, fileId, selection } = AttachmentDownload.parse(input), authority = this.authority(target);
    if (target.scene === "portal_content") return attachmentUnavailable("门户当前受众文件传输，禁止签发脱离撤回校验的对象地址");
    // actorUserId只用于上传归属；同事凭原对象授权下载，不被强制解释为原上传人。
    const owner = { ...this.owner(target), ...selection };
    const inspect = () => this.contexts.withActor(undefined, false, async context => {
      currentAttachmentActor(context);
      const { asset, proof } = await inspectAttachmentIn(this.files, context, fileId, async asset => {
        if (attachmentSnapshot(attachmentTarget(asset)) !== attachmentSnapshot(target)) return attachmentDenied();
        await authority.assertAsset({ tenantId: context.tenantId, asset, owner, operation: "download" }, context.native);
      });
      return { tenantId: context.tenantId, actor: context.principal, fingerprint: attachmentSnapshot({ asset, proof }), key: authority.authorityKey(context.tenantId) };
    });
    const before = await inspect(), reference = await this.application.downloadUrl(before.tenantId, fileId, owner), after = await inspect();
    if (reference.fileAssetId !== fileId || reference.mode !== "provider" || reference.provider === "local_mock" || !reference.expiresAt
      || !Number.isFinite(Date.parse(reference.expiresAt)) || Date.parse(reference.expiresAt) <= this.clock().getTime()
      || attachmentSnapshot(before) !== attachmentSnapshot(after)) return attachmentDenied("下载期间原文件、身份或权限已变化");
    return { fileAssetId: reference.fileAssetId, provider: reference.provider, mode: reference.mode, downloadUrl: protectedUrl(reference.downloadUrl), expiresAt: reference.expiresAt };
  }
}
