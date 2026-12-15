/** Read exact original file bytes with a short deadline. A frozen workspace
 * read requires the original upload receipt and current domain binding, and
 * returns no storage location or signed URL to its caller. */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { frozenFileContentHash } from '@rental-os/platform-contracts/file-content-binding';
import type { TenantIntegrationRuntimeConfig } from '../integrations/tenant-integration.service';
import type { FileStorageBinding } from './file-storage-authority';
import { MAX_FILE_BYTES } from './file-storage-primitives';
import type { StoredFileAsset, StoredFileUploadSession } from './file-storage.store';

const unavailable = () => new Error('Original file content unavailable');
const mimeBase = (type: string) => type.split(';', 1)[0].trim().toLowerCase();

export interface FileContentReadWindow {
  signal: AbortSignal;
  /** A thunk lets the caller avoid starting I/O after the window has closed. */
  wait<T>(work: () => PromiseLike<T>): Promise<T>;
}

export async function withinFileContentRead<T>(signal: AbortSignal | undefined, read: (window: FileContentReadWindow) => Promise<T>) {
  const controller = new AbortController();
  const active = AbortSignal.any([controller.signal, AbortSignal.timeout(8000), ...(signal ? [signal] : [])]);
  const wait: FileContentReadWindow['wait'] = async work => {
    active.throwIfAborted();
    let abort = () => {};
    const ended = new Promise<never>((_, reject) => { abort = () => reject(unavailable()); });
    active.addEventListener('abort', abort, { once: true });
    try {
      const result = await Promise.race([Promise.resolve().then(() => { active.throwIfAborted(); return work(); }), ended]);
      active.throwIfAborted();
      return result;
    } finally { active.removeEventListener('abort', abort); }
  };
  try {
    return await wait(() => read({ signal: active, wait }));
  } finally { controller.abort(); }
}

/** Shared bounded transport for a caller-selected original object. Only the
 * frozen reader below adds completed-upload and immutable-byte evidence. */
export async function readExactFileObject(window: FileContentReadWindow,
  expected: { sizeBytes: number; mimeType: string; acceptsMediaType?(value: string): boolean },
  open: () => Promise<Response>) {
  if (!Number.isSafeInteger(expected.sizeBytes) || expected.sizeBytes < 1 || expected.sizeBytes > MAX_FILE_BYTES
    || !mimeBase(expected.mimeType)) throw unavailable();
  window.signal.throwIfAborted();
  let response: Response | undefined, reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const received = await window.wait<Response>(() => open().then(result => {
      if (window.signal.aborted) {
        if (result.body) void result.body.cancel().catch(() => undefined);
      } else response = result;
      return result;
    }));
    const mediaType = (received.headers.get('content-type') ?? '').trim().toLowerCase();
    const encoding = received.headers.get('content-encoding');
    if (received.status !== 200 || !received.body || received.headers.get('content-range') !== null
      || encoding !== null && encoding.trim().toLowerCase() !== 'identity'
      || received.headers.get('content-length') !== String(expected.sizeBytes) || mimeBase(mediaType) !== mimeBase(expected.mimeType)
      || expected.acceptsMediaType?.(mediaType) === false) throw unavailable();
    const stream = received.body.getReader();
    reader = stream;
    const bytes = Buffer.allocUnsafe(expected.sizeBytes), hash = createHash('sha256');
    let offset = 0;
    for (;;) {
      const next = await window.wait(() => stream.read());
      if (next.done) break;
      if (!(next.value instanceof Uint8Array) || next.value.byteLength > bytes.length - offset) throw unavailable();
      bytes.set(next.value, offset);
      hash.update(next.value);
      offset += next.value.byteLength;
    }
    if (offset !== bytes.length) throw unavailable();
    return { mediaType, bytes, contentHash: hash.digest('hex') };
  } finally {
    if (reader) { void reader.cancel().catch(() => undefined); reader.releaseLock(); }
    else if (response?.body) void response.body.cancel().catch(() => undefined);
  }
}

export interface WorkspaceFrozenFileReference extends FileStorageBinding {
  tenantId: string;
  workspaceId: string;
  fileAssetId: string;
  businessId: string;
}
type OriginalFileAsset = Pick<StoredFileAsset, 'id' | 'tenantId' | 'status' | 'businessModule' | 'businessType' | 'businessId'
  | 'uploadScene' | 'storageProvider' | 'storageKey' | 'sizeBytes' | 'mimeType' | 'checksum' | 'metadata' | 'updatedAt'>;
type OriginalFileSession = Pick<StoredFileUploadSession, 'id' | 'tenantId' | 'fileAssetId' | 'status' | 'provider' | 'storageKey' | 'completedAt' | 'updatedAt'>;

export interface WorkspaceFrozenFileReadParticipants {
  /** Resolve the exact original domain binding and authoritatively current
   * scope. Supply a revision/proof of that binding, never a client grant. */
  observe(reference: Readonly<WorkspaceFrozenFileReference>, window: FileContentReadWindow): Promise<{
    asset: OriginalFileAsset;
    session: OriginalFileSession | null;
    configuration: TenantIntegrationRuntimeConfig | undefined;
    bindingRevision: unknown;
  }>;
  /** This port resolves the original signed object through the host's bounded
   * transport and current access checks. It receives no user-selected URL. */
  open(configuration: TenantIntegrationRuntimeConfig, storageKey: string, sizeBytes: number, window: FileContentReadWindow): Promise<Response>;
  acceptsMediaType?(value: string): boolean;
}

export function readWorkspaceFrozenFileContent(reference: WorkspaceFrozenFileReference, maxBytes: number,
  participants: WorkspaceFrozenFileReadParticipants, signal?: AbortSignal) {
  const ref = Object.freeze({ ...reference });
  if ([ref.tenantId, ref.workspaceId, ref.fileAssetId, ref.businessId, ref.businessModule, ref.businessType, ref.uploadScene]
    .some(value => !value?.trim()) || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_FILE_BYTES) throw unavailable();
  return withinFileContentRead(signal, async window => {
    const observe = () => window.wait(async () => structuredClone(await participants.observe(ref, window)));
    const original = await observe(), { asset, session, configuration } = original;
    const metadata = asset.metadata;
    if (asset.id !== ref.fileAssetId || asset.tenantId !== ref.tenantId || asset.status !== 'active'
      || !metadata || typeof metadata !== 'object' || Array.isArray(metadata) || metadata.workspaceId !== ref.workspaceId || asset.businessModule !== ref.businessModule
      || asset.businessType !== ref.businessType || asset.businessId !== ref.businessId || asset.uploadScene !== ref.uploadScene
      || !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 1 || asset.sizeBytes > maxBytes
      || !session || session.status !== 'completed' || !(session.completedAt instanceof Date) || !Number.isFinite(session.completedAt.getTime())
      || session.fileAssetId !== asset.id || session.tenantId !== ref.tenantId || session.provider !== asset.storageProvider
      || session.storageKey !== asset.storageKey || configuration?.capability !== 'file' || asset.storageProvider === 'local_mock'
      || original.bindingRevision == null) throw unavailable();
    const hash = frozenFileContentHash(asset, configuration);
    if (!hash) throw unavailable();
    const result = await readExactFileObject(window, { sizeBytes: asset.sizeBytes, mimeType: asset.mimeType,
      acceptsMediaType: participants.acceptsMediaType }, () => participants.open(configuration, asset.storageKey, asset.sizeBytes, window));
    if (result.contentHash !== hash || !isDeepStrictEqual(original, await observe())) throw unavailable();
    return result;
  });
}
