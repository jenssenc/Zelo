/** Keeps the original knowledge document and upload authority around the
 * shared frozen file reader. Pending upload inspection is a separate path. */
import { isDeepStrictEqual } from 'node:util';
import type { PrismaClient } from '@prisma/client';
import { assertOutboundUrl } from '@rental-os/platform-server/outbound-url';
import type { TenantIntegrationRuntimeConfig, TenantIntegrationService } from '@rental-os/platform-server/tenant-integration';
import { readExactFileObject, readWorkspaceFrozenFileContent, s3ObjectReadRequest, withinFileContentRead,
  type FileContentReadWindow } from '@rental-os/platform-server/files';

export type KnowledgeObjectReference = { tenantId: string; workspaceId: string; documentId: string; fileAssetId: string };
/** Server-injected bounded, DNS-pinned signed GET. No ambient fetch fallback. */
export interface KnowledgeObjectTransport {
  get(input: { url: string; headers: Readonly<Record<string, string>>; signal: AbortSignal; maxResponseBytes: number }):
    Promise<{ status: number; bytes: Uint8Array; headers: Readonly<Record<string, string>> }>;
}
const unavailable = () => new Error('Knowledge object storage unavailable');
const acceptsText = (type: string) => /^(text\/plain|text\/markdown)(?:;\s*charset=utf-8)?$/u.test(type);
const binding = { businessModule: 'ai-native', businessType: 'ai_knowledge_document', uploadScene: 'ai-knowledge' } as const;
const requireReadLimit = (limit: number) => { if (!Number.isSafeInteger(limit) || limit < 1 || limit > 262144) throw unavailable(); };

export class TenantKnowledgeObjectReader {
  constructor(private readonly db: Pick<PrismaClient, 'fileAsset' | 'aiKnowledgeDocument'>,
    private readonly integrations: Pick<TenantIntegrationService, 'runtimeConfig'>,
    private readonly transport?: KnowledgeObjectTransport | typeof fetch,
    private readonly egress: typeof assertOutboundUrl = assertOutboundUrl,
    private readonly clock: () => Date = () => new Date()) {}

  async read(input: KnowledgeObjectReference, maxBytes: number, signal?: AbortSignal, checkAccess?: () => Promise<void>) {
    requireReadLimit(maxBytes);
    const { tenantId, workspaceId, documentId, fileAssetId } = structuredClone(input);
    return readWorkspaceFrozenFileContent({ tenantId, workspaceId, fileAssetId, businessId: documentId, ...binding }, maxBytes, {
      observe: async (reference, window) => {
        const [asset, head] = await Promise.all([
          window.wait(() => this.asset(reference, 'active')),
          window.wait(() => this.db.aiKnowledgeDocument.findFirst({ where: { id: documentId, tenantId, workspaceId } }))
        ]);
        const metadata = asset?.metadata, state = head?.state;
        if (!asset || asset.storageProvider !== 's3_compatible' || !metadata || typeof metadata !== 'object' || Array.isArray(metadata)
          || metadata.knowledgeUploadVersion !== 1 || typeof metadata.knowledgeContentHash !== 'string'
          || metadata.knowledgeContentHash !== asset.checksum || !head || head.id !== documentId || head.tenantId !== tenantId
          || head.workspaceId !== workspaceId || !['draft', 'published'].includes(head.status) || !state || typeof state !== 'object'
          || Array.isArray(state) || !state.document || typeof state.document !== 'object' || Array.isArray(state.document)
          || state.document.attachmentId !== asset.id) throw unavailable();
        const revision = metadata.knowledgeRevision;
        if (revision !== undefined && (!revision || typeof revision !== 'object' || Array.isArray(revision)
          || revision.targetVersion !== state.document.documentVersion)) throw unavailable();
        return { asset, session: asset.uploadSession, bindingRevision: head, configuration: await this.configuration(tenantId, window) };
      },
      open: (configuration, key, size, window) => this.openObject(configuration, key, size, window, checkAccess),
      acceptsMediaType: acceptsText,
    }, signal);
  }

  /** Internal upload-completion reader. The caller must authorize the original
   * upload/actor before entering; this supplies bytes evidence, never a grant. */
  async readUpload(input: KnowledgeObjectReference, maxBytes: number, signal?: AbortSignal) {
    requireReadLimit(maxBytes);
    const ref = structuredClone(input);
    return withinFileContentRead(signal, async window => {
      const load = () => this.asset({ ...ref, businessId: ref.documentId }, 'pending_upload');
      const asset = structuredClone(await window.wait(load));
      const metadata = asset?.metadata;
      if (!asset || asset.id !== ref.fileAssetId || asset.tenantId !== ref.tenantId || asset.businessId !== ref.documentId
        || asset.businessType !== binding.businessType || asset.businessModule !== binding.businessModule || asset.uploadScene !== binding.uploadScene
        || asset.status !== 'pending_upload' || asset.storageProvider !== 's3_compatible' || !metadata || typeof metadata !== 'object'
        || Array.isArray(metadata) || metadata.workspaceId !== ref.workspaceId || metadata.knowledgeUploadVersion !== 1 || metadata.fileUploadVersion !== 2
        || !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 1 || asset.sizeBytes > maxBytes
        || asset.uploadSession?.status !== 'pending_upload' || asset.uploadSession.fileAssetId !== asset.id
        || asset.uploadSession.tenantId !== ref.tenantId || asset.uploadSession.storageKey !== asset.storageKey
        || asset.uploadSession.provider !== asset.storageProvider) throw unavailable();
      const config = await this.configuration(ref.tenantId, window);
      const result = await readExactFileObject(window, { sizeBytes: asset.sizeBytes, mimeType: asset.mimeType, acceptsMediaType: acceptsText },
        () => this.openObject(config, `${asset.storageKey}.pending-upload`, asset.sizeBytes, window));
      if (!isDeepStrictEqual(asset, structuredClone(await window.wait(load)))
        || !isDeepStrictEqual(config, await this.configuration(ref.tenantId, window))) throw unavailable();
      return result;
    });
  }

  private asset(ref: Pick<KnowledgeObjectReference, 'fileAssetId' | 'tenantId'> & { businessId: string }, status: 'active' | 'pending_upload') {
    return this.db.fileAsset.findFirst({ where: { id: ref.fileAssetId, tenantId: ref.tenantId, businessId: ref.businessId,
      ...binding, status }, include: { uploadSession: true } });
  }

  private async configuration(tenantId: string, window: FileContentReadWindow) {
    const config = structuredClone(await window.wait(() => this.integrations.runtimeConfig('file', tenantId, 's3_compatible')));
    if (!config) throw unavailable();
    return config;
  }

  private async openObject(config: TenantIntegrationRuntimeConfig, key: string, size: number, window: FileContentReadWindow,
    checkAccess?: () => Promise<void>) {
    const transport = this.transport;
    if (!transport) throw unavailable();
    const request = s3ObjectReadRequest(config, key, this.clock());
    const url = await window.wait(() => this.egress(request.url, '知识正文对象地址', { allowQuery: false }));
    if (checkAccess) await window.wait(checkAccess);
    const { signal } = window;
    signal.throwIfAborted();
    // The selected host supplies a bounded transport with a pinned socket
    // lookup. The fetch-shaped compatibility seam remains explicitly injected.
    if (typeof transport === 'function') return transport(url, { method: 'GET', headers: request.headers, redirect: 'error', signal });
    const result = await transport.get({ url: url.toString(), headers: request.headers, signal, maxResponseBytes: size });
    if (result.bytes.byteLength !== size) throw unavailable();
    return new Response(Uint8Array.from(result.bytes), { status: result.status, headers: result.headers });
  }
}
