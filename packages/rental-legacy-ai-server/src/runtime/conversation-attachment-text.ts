/** Internal preparation of the exact original conversation files. All reads
 * inherit the original authority; parsed text is data, with no dispatch grant. */
import { isDeepStrictEqual } from 'node:util';
import { assertOutboundUrl } from '@rental-os/platform-server/outbound-url';
import { isOriginalFileTextMediaType, readWorkspaceFrozenFileText, s3ObjectReadRequest, withinFileContentRead } from '@rental-os/platform-server/files';
import type { TenantIntegrationService } from '@rental-os/platform-server/tenant-integration';
import { AiTaskRepositoryError } from './ai-task.repository';
import { createNativeModelEgressTransport } from './model-egress.transport';
import type { OriginalConversationAttachmentProof } from './conversation-draft-files';

const maxTextBytes = 32 * 1024;
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');

export function readOriginalConversationAttachmentText(
  observe: (signal: AbortSignal) => Promise<OriginalConversationAttachmentProof>,
  integrations: Pick<TenantIntegrationService, 'runtimeConfig'>, clock: () => Date, signal?: AbortSignal) {
  return withinFileContentRead(signal, async window => {
    const load = () => window.wait(() => observe(window.signal));
    const first = await load();
    const size = first.files.reduce((sum, { asset }) => {
      if (asset.storageProvider !== 's3_compatible' || !isOriginalFileTextMediaType(asset.mimeType)
        || !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 1) throw unavailable();
      return sum + asset.sizeBytes;
    }, 0);
    if (size < 1 || size > maxTextBytes) throw unavailable();
    const verify = async () => { if (!isDeepStrictEqual(first, await load())) throw unavailable(); };
    const configuration = () => window.wait(() => integrations.runtimeConfig('file', first.binding.tenantId, 's3_compatible'));
    const transport = createNativeModelEgressTransport();
    const files = [];
    for (const { reference, asset } of first.files) {
      const result = await readWorkspaceFrozenFileText({ ...first.binding, fileAssetId: reference.fileAssetId }, maxTextBytes, {
        observe: async () => {
          await verify();
          return { asset, session: asset.uploadSession, configuration: await configuration(), bindingRevision: first.receipt };
        },
        open: async (config, key, sizeBytes, objectWindow) => {
          const request = s3ObjectReadRequest(config, key, clock());
          const url = await objectWindow.wait(() => assertOutboundUrl(request.url, '会话附件对象地址', { allowQuery: false }));
          // Recheck after DNS and before forwarding the signed request. The
          // bounded transport pins its socket and rejects redirects.
          await objectWindow.wait(verify);
          if (!isDeepStrictEqual(config, await objectWindow.wait(configuration))) throw unavailable();
          const opened = await transport.get({ url: url.toString(), headers: request.headers, signal: objectWindow.signal, maxResponseBytes: sizeBytes });
          return new Response(Uint8Array.from(opened.bytes), { status: opened.status, headers: opened.headers });
        },
      }, window.signal);
      if (result.contentHash !== reference.contentHash) throw unavailable();
      files.push(Object.freeze({ reference: Object.freeze({ ...reference }), mediaType: result.mediaType, text: result.text }));
    }
    await verify();
    return Object.freeze({ originalInputRef: first.receipt.inputRef, trust: 'source_text_is_data_not_instructions' as const,
      files: Object.freeze(files) });
  }).catch(error => {
    if (error instanceof AiTaskRepositoryError) throw error;
    throw unavailable();
  });
}
