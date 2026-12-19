/** 门户原媒体的实际传输：每个请求重新复权，读取前后新开短事务，公共文件内核处理受控字节与审计。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { FileContentReader, readStoredFileAsset } from "@rental-os/platform-server/files";
import type { MultimodalFileHost } from "../attachment-platform";
import type { MultimodalSqlTransaction } from "../postgres";
import type { PortalPublicService } from "../portal/public";
import type { PortalAttachmentDelivery, createPortalAttachmentSources } from "./portal";
import type { AttachmentContexts } from "./ports";
import { PortalMediaRequest } from "./media-http";
import { attachmentDenied, attachmentSnapshot, attachmentUnavailable, currentAttachmentActor } from "./shared";

export function createPortalMediaTransport(input: {
  contexts: AttachmentContexts<MultimodalSqlTransaction>; host: MultimodalFileHost;
  publicContent: PortalPublicService;
  currentMediaIn: ReturnType<typeof createPortalAttachmentSources<MultimodalSqlTransaction>>["currentMediaIn"];
}) {
  const reader = new FileContentReader();
  const delivery: PortalAttachmentDelivery<MultimodalSqlTransaction> = {
    async referenceIn(context, request, authorize) {
      if (!context.read.actor || context.read.actor.principal.audience !== "client") return;
      await authorize();
      const { content } = await input.publicContent.currentIn(context.read, request.contentId, "readable");
      const index = content.media.findIndex(media => attachmentSnapshot(media) === attachmentSnapshot(request.media));
      if (content.revision !== request.contentRevision || index < 0) return attachmentDenied();
      return { path: `/my/portal/content/${content.id}/versions/${content.revision}/media/${index}` };
    }
  };
  return { delivery, async read(principal: CorePrincipal, raw: unknown) {
    const request = PortalMediaRequest.parse(raw);
    if (principal.audience !== "client") return attachmentDenied();
    return reader.read({ recordAudit: audit => input.host.recordAudit(audit),
      snapshot: () => input.contexts.withActor(undefined, false, async context => {
        currentAttachmentActor(context);
        if (attachmentSnapshot(context.principal) !== attachmentSnapshot(principal)) return attachmentDenied();
        const read = { tenantId: context.tenantId, store: context.store, actor: context };
        const { content } = await input.publicContent.currentIn(read, request.id, "readable"), media = content.media[request.index];
        if (content.revision !== request.revision || !media) return attachmentDenied();
        const proof = await input.currentMediaIn({ native: context.native, read }, content, media);
        const tx = input.host.transaction(context.native);
        if (!input.host.readFileAssetIn && tx !== context.native) return attachmentDenied("文件读取必须沿原Native");
        const asset = input.host.readFileAssetIn
          ? await input.host.readFileAssetIn(context.native, context.tenantId, proof.fileId)
          : await readStoredFileAsset(tx, { tenantId: context.tenantId, id: proof.fileId });
        if (!asset || asset.id !== proof.fileId || asset.tenantId !== context.tenantId) return attachmentDenied();
        const config = await input.host.runtimeConfig(context.tenantId, asset.storageProvider, { requireLiveTest: false });
        if (!config) return attachmentUnavailable("原文件当前配置");
        await input.host.assertEnabled(tx, context.tenantId, config);
        const after = await input.currentMediaIn({ native: context.native, read }, content, media);
        if (attachmentSnapshot(proof) !== attachmentSnapshot(after)) return attachmentDenied();
        return { asset, config, authorityKey: attachmentSnapshot({ current: input.contexts.authorityKey(context.tenantId),
          access: context.access, contentId: content.id, revision: content.revision, media, proof }) };
      }) });
  } };
}
