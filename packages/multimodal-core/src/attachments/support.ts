/** 客服工单受控附件参加者；沿原工单当前读/写权限与同一Native持有公共active版本，不泄漏内部意见附件。 */
import type { StoredFileAsset } from "@rental-os/platform-server/files";
import type { SupportCase } from "../communications/contracts";
import type { CommunicationContext, CommunicationSources } from "../communications/ports";
import { createAttachmentAuthority } from "./authority";
import { AttachmentTarget, type AttachmentTarget as Target } from "./contracts";
import type { AttachmentContext, AttachmentContexts, AttachmentFiles, SupportAttachmentDependencies } from "./ports";
import { attachmentDenied, attachmentSnapshot, attachmentTarget, currentAttachmentActor, frozenAttachmentProof, inspectAttachmentIn } from "./shared";

const mimes: readonly string[] = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
type SupportTarget = Extract<Target, { scene: "support_case" }>;

export function createSupportAttachmentParticipants<Native>(contexts: AttachmentContexts<Native>, files: AttachmentFiles<Native>, input: SupportAttachmentDependencies<Native>) {
  const communications = input.communications;
  function joined(original: AttachmentContext<Native> | CommunicationContext, write: boolean) {
    const native = input.nativeIn(original), pair = input.contextIn(original, write), context = pair.attachment, domain = pair.communication;
    const fixed = attachmentSnapshot({ principal: original.principal, access: original.access });
    const repositories = { communications: domain.store.communications, directory: domain.store.directory };
    const assert = () => {
      currentAttachmentActor(context);
      if (!native || typeof native !== "object" || "$transaction" in native || input.nativeIn(original) !== native || context.native !== native
        || "native" in original && original.native !== native || context.write !== write
        || !Object.is(context.store, original.store) || !Object.is(domain.store, original.store)
        || !Object.is(context.access, original.access) || !Object.is(domain.access, original.access)
        || !Object.is(context.principal, original.principal) || !Object.is(domain.principal, original.principal)
        || domain.access.tenantId !== context.tenantId || domain.access.userId !== context.principal.subjectId
        || domain.store.communications !== repositories.communications || domain.store.directory !== repositories.directory
        || attachmentSnapshot({ principal: original.principal, access: original.access }) !== fixed)
        return attachmentDenied("客服附件须保留原工单主体、当前权限、仓储及同一Native");
    };
    assert();
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    return { context, domain, read, assert };
  }
  type Joined = ReturnType<typeof joined>;
  async function basis(scope: Joined, target: SupportTarget, write: boolean, allowClosedWrite = false) {
    const { domain, read } = scope;
    const value = await read(() => domain.store.communications.support(target.id));
    if (!value || value.id !== target.id || value.tenantId !== scope.context.tenantId) return attachmentDenied("客服工单不存在或不可见");
    const role = await read(() => communications.assertSupport(domain, value, false));
    if (write) {
      if (!allowClosedWrite && value.state === "closed") return attachmentDenied("已关闭工单须先重新开启后再上传附件");
      if (role === "requester") {
        if (!domain.access.communicationPermissions.includes("support:create")) return attachmentDenied("当前提交人缺少客服回复或附件办理权限");
      } else if (role === "staff") {
        await read(() => communications.assertSupport(domain, value, true));
      } else {
        return attachmentDenied("监管或待接手身份不能向工单上传或附带文件");
      }
    }
    return { value, role };
  }
  async function authorizeTargetIn(context: AttachmentContext<Native>, target: Target, write: boolean) {
    if (target.scene !== "support_case") return attachmentDenied();
    const scope = joined(context, write); await basis(scope, target, write); scope.assert();
  }
  async function canReadReferencedAsset(scope: Joined, value: SupportCase, role: "requester" | "staff" | "supervisor" | "handoff", assetId: string) {
    const entries = await scope.read(() => scope.domain.store.communications.entries(value.id));
    const referenced = entries.filter(entry => entry.attachments.includes(assetId));
    if (!referenced.length) return { referenced: false, shared: false };
    const shared = referenced.some(entry => entry.visibility === "shared");
    if (shared) return { referenced: true, shared: true };
    if (role === "requester" || role === "handoff") return { referenced: false, shared: false };
    if (role === "supervisor" && scope.domain.access.supervisionRead && scope.domain.access.dataScope === "all") return { referenced: true, shared: false };
    for (const entry of referenced) {
      const enterpriseId = entry.responsibilityEnterpriseId !== undefined ? entry.responsibilityEnterpriseId
        : (await scope.read(() => scope.domain.store.communications.supportVersion(value.id, entry.revision)))?.enterpriseId;
      if (enterpriseId === undefined) continue;
      if (!enterpriseId) {
        if (scope.domain.access.dataScope === "all" && scope.domain.access.communicationPermissions.includes("support:assign")) return { referenced: true, shared: false };
        continue;
      }
      const enterprise = await scope.read(() => scope.domain.store.find(enterpriseId));
      if (!enterprise || enterprise.tenantId !== scope.context.tenantId) continue;
      const access = scope.domain.access;
      const inScope = access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId
        || access.dataScope === "organization" && access.organizationId !== null && enterprise.organizationId === access.organizationId;
      const member = (await scope.read(() => scope.domain.store.members(enterpriseId))).some(row => row.active && row.userId === access.userId);
      if (inScope && member) return { referenced: true, shared: false };
    }
    return { referenced: false, shared: false };
  }
  async function assertAssetIn(context: AttachmentContext<Native>, asset: StoredFileAsset, operation: "receipt" | "complete" | "download") {
    const target = attachmentTarget(asset);
    if (target.scene !== "support_case" || asset.tenantId !== context.tenantId || !mimes.includes(asset.mimeType)) return attachmentDenied("客服附件格式或绑定不符");
    const scope = joined(context, operation === "complete"), facts = await basis(scope, target, operation === "complete");
    if (operation === "complete" || asset.status !== "active") {
      if (asset.uploadedBy !== scope.domain.access.userId) return attachmentDenied("仅原上传人可观察或完成原上传会话");
      return;
    }
    frozenAttachmentProof(asset);
    if (asset.uploadedBy === scope.domain.access.userId) return;
    const access = await canReadReferencedAsset(scope, facts.value, facts.role, asset.id);
    if (!access.referenced) return attachmentDenied("该客服附件尚未在当前可读办理记录中引用");
  }
  const domain = { authorizeTargetIn, assertAssetIn }, baseAuthority = createAttachmentAuthority("support_case", contexts, domain);
  const authority = { ...baseAuthority, async assertUpload(...args: Parameters<typeof baseAuthority.assertUpload>) {
    if (!mimes.includes(args[0].request.mimeType)) return attachmentDenied("客服附件仅接受 JPEG、PNG、WebP 或 PDF 原文件");
    return baseAuthority.assertUpload(...args);
  } };
  const attachments: NonNullable<CommunicationSources["attachments"]> = async (original: CommunicationContext, rawCase: SupportCase, fileIds: readonly string[]) => {
    if (!fileIds.length) return;
    if (fileIds.length > 10 || new Set(fileIds).size !== fileIds.length) return attachmentDenied("工单附件数量超限或包含重复原文件");
    const scope = joined(original, true), target = AttachmentTarget.parse({ scene: "support_case", id: rawCase.id });
    if (target.scene !== "support_case") return attachmentDenied();
    const current = await scope.read(() => scope.domain.store.communications.support(rawCase.id));
    if (!current || attachmentSnapshot(current) !== attachmentSnapshot(rawCase)) return attachmentDenied("原客服工单版本在核验附件期间已变化");
    const facts = await basis(scope, target, true, true);
    for (const fileId of fileIds) {
      let fileSnapshot: string | undefined;
      const { asset, proof } = await inspectAttachmentIn(files, scope.context, fileId, async asset => {
        scope.assert();
        const fixed = attachmentSnapshot(asset);
        if (fileSnapshot !== undefined && fileSnapshot !== fixed) return attachmentDenied("原客服附件版本在核验期间变化");
        fileSnapshot = fixed;
        if (attachmentSnapshot(attachmentTarget(asset)) !== attachmentSnapshot(target) || !mimes.includes(asset.mimeType))
          return attachmentDenied("附件未绑定本工单或格式不受支持");
        if (asset.uploadedBy !== scope.domain.access.userId) {
          const ref = await canReadReferencedAsset(scope, facts.value, facts.role, asset.id);
          if (!ref.shared) return attachmentDenied("只能附带本人已归档文件或本工单既有共享附件");
        }
        if (attachmentSnapshot(asset) !== fixed) return attachmentDenied("原客服附件在权限复核期间变化");
        scope.assert();
      }, true);
      if (attachmentSnapshot(asset) !== fileSnapshot || attachmentSnapshot(frozenAttachmentProof(asset)) !== attachmentSnapshot(proof))
        return attachmentDenied("原客服附件冻结证明与持有版本不一致");
    }
    const latest = await scope.read(() => scope.domain.store.communications.support(rawCase.id));
    if (!latest || attachmentSnapshot(latest) !== attachmentSnapshot(rawCase)) return attachmentDenied("原客服工单在附件核验期间已变化");
    scope.assert();
  };
  return { ...domain, authority, attachments };
}
