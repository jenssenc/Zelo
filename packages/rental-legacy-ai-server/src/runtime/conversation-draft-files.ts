/** A conversation draft uses the platform's original FileAsset and upload
 * receipt. The host holds the actual conversation and current authority; a
 * receipt or a file name is not a grant to use bytes or dispatch a model. */
import { isDeepStrictEqual } from 'node:util';
import type { Prisma, PrismaClient } from '@prisma/client';
import { FileStorageApplication, MAX_FILE_BYTES, type FileDownloadAudit, type FileStorageOwner } from '@rental-os/platform-server/files';
import type { TenantIntegrationRuntimeConfig, TenantIntegrationService } from '@rental-os/platform-server/tenant-integration';
import { prismaRuntime } from '@rental-os/platform-server/prisma-runtime';
import { frozenFileContentHash } from '@rental-os/platform-contracts/file-content-binding';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_TASK_ATTACHMENT_LIMIT, AI_CONVERSATION_FILE_DOWNLOAD_TTL_MS, AI_CONVERSATION_FILE_PROVIDERS, isAiTaskAttachmentReferences,
  type AiConversationFileDownloadDraft, type AiConversationFileDownloadObservationDraft,
  type AiConversationFileReceipt, type AiTaskAttachmentReferenceDraft } from '@rental-os/platform-contracts/ai-original-result';
import { CONVERSATION_DRAFT_FILE_BINDING as binding, type FileUploadSessionSummary } from '@rental-os/platform-contracts/files';
import { CoreAiConversationBindingSchema, type CoreAiConversationPreset } from '@rental-os/core-contracts/ai';
import type { AiConversationRequestBodyDraft, AiSceneRequestReceiptDraft } from '@rental-os/shared';
import { AiTaskRepositoryError } from './ai-task.repository';
import type { AiCoreConversationOwner } from './core-conversation-bindings';

const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const invalid = () => new AiTaskRepositoryError('AI_INVALID_INPUT');
const id = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$(?![\s\S])/u;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$(?![\s\S])/u;
const hash = /^[a-f0-9]{64}$(?![\s\S])/u;
const validateUuid = (value: string) => { if (typeof value !== 'string' || !uuid.test(value)) throw invalid(); };
const uploadIdempotencyKey = (target: ReturnType<typeof route>, uploadKey: string) => {
  if (typeof uploadKey !== 'string' || !id.test(uploadKey)) throw invalid();
  return `agent-material:${requestFingerprint([target.businessId, uploadKey])}`;
};

export interface AiConversationFileDraftReference { conversationId: string; admissionKey: string; expectedRevision: number }
export type AiConversationFileDraftOwner = AiCoreConversationOwner & AiConversationFileDraftReference & {
  /** Digest of the exact server-owned Core/preset/version identity. */
  capabilityBinding: string;
};
/** Supplied by an installed material consumer, never derived from draftFiles,
 * a model catalogue entry or a client's upload proof. No host defaults to it. */
export interface AiConversationAttachmentAdmission {
  assertIn(native: Prisma.TransactionClient, owner: Readonly<AiConversationFileDraftOwner>,
    capability: Readonly<ReturnType<typeof conversationFileCapability>>,
    request: Extract<AiConversationRequestBodyDraft, { attachments: unknown }>): Promise<void>;
}
export interface AiConversationDraftFileBoundary {
  owner: AiConversationFileDraftOwner;
  store: PrismaClient;
  /** Holds the original Auth/Tenant/Core and conversation head in this Native. */
  transaction<T>(work: (native: Prisma.TransactionClient) => Promise<T>): Promise<T>;
  assertDraftIn(native: Prisma.TransactionClient): Promise<void>;
}
type Integration = Pick<TenantIntegrationService, 'runtimeConfig' | 'assertEnabledInTransaction'>;
type FileAsset = Prisma.FileAssetGetPayload<{ include: { uploadSession: true } }>;
type Locator = { sessionId: string; uploadKey?: never } | { uploadKey: string; sessionId?: never };
type Begin = { uploadKey: string; fileName: string; mimeType: string; sizeBytes: number };
type Complete = { sessionId: string; checksum?: string; recover?: true };

export function conversationFileCapability(owner: AiCoreConversationOwner, head: { capabilityCode: string;
  capabilityVersion: string | null; coreAiBinding: unknown }) {
  const selected = CoreAiConversationBindingSchema.safeParse(head.coreAiBinding);
  if (!selected.success || selected.data.tenantId !== owner.tenantId || selected.data.subjectId !== owner.ownerId
    || selected.data.audience !== 'operator' || !head.capabilityVersion) throw denied();
  const { coreId, presetId, templateVersion, templateDigest } = selected.data;
  const preset = { coreId, presetId, templateVersion, templateDigest } satisfies CoreAiConversationPreset;
  return { preset, sceneCode: head.capabilityCode, sceneVersion: head.capabilityVersion,
    digest: requestFingerprint([preset, head.capabilityCode, head.capabilityVersion]) };
}

function route(owner: AiConversationFileDraftOwner) {
  const { tenantId, workspaceId, ownerId, scopeId, conversationId, admissionKey, expectedRevision, capabilityBinding } = owner;
  if (![tenantId, workspaceId, ownerId, scopeId, conversationId, admissionKey].every(value => typeof value === 'string' && id.test(value))
    || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1 || expectedRevision >= 4294967294
    || !hash.test(capabilityBinding)) throw invalid();
  const head = requestFingerprint(['ai-conversation-material-1', tenantId, workspaceId, ownerId, scopeId,
    conversationId, expectedRevision, capabilityBinding]);
  const businessId = `draft:${head}:${requestFingerprint(admissionKey)}`;
  return { ...binding, businessId };
}

const matches = (row: Pick<FileAsset, 'businessModule' | 'businessType' | 'businessId' | 'uploadScene'>, expected: ReturnType<typeof route>) =>
  row.businessModule === expected.businessModule && row.businessType === expected.businessType && row.businessId === expected.businessId
    && row.uploadScene === expected.uploadScene;

function assertOwner(owner: AiConversationFileDraftOwner, file: Pick<FileAsset, 'tenantId' | 'businessId' | 'businessModule'
  | 'businessType' | 'uploadScene' | 'uploadedBy' | 'metadata'>) {
  const metadata = file.metadata;
  if (file.tenantId !== owner.tenantId || !matches(file, route(owner)) || file.uploadedBy !== owner.ownerId
    || !metadata || typeof metadata !== 'object' || Array.isArray(metadata) || metadata.workspaceId !== owner.workspaceId) throw denied();
}

function observed(owner: AiConversationFileDraftOwner, file: FileAsset): AiTaskAttachmentReferenceDraft {
  assertOwner(owner, file);
  const session = file.uploadSession, contentHash = frozenFileContentHash(file);
  if (file.status !== 'active' || file.storageProvider === 'local_mock' || !contentHash
    || !session || session.status !== 'completed' || !(session.completedAt instanceof Date) || !Number.isFinite(session.completedAt.getTime())
    || session.fileAssetId !== file.id || session.tenantId !== file.tenantId || session.provider !== file.storageProvider
    || session.storageKey !== file.storageKey || !Number.isSafeInteger(file.sizeBytes) || file.sizeBytes < 1 || file.sizeBytes > MAX_FILE_BYTES) throw conflict();
  const reference = { fileAssetId: file.id, uploadSessionId: session.id, contentHash };
  if (!isAiTaskAttachmentReferences([reference])) throw conflict();
  return reference;
}

/** Called from the original admission Native, after its conversation lock.
 * Match all files in stable session order and hold the receipt before its
 * FileAsset, as the platform upload/cleanup transactions do. */
export async function assertConversationDraftAttachmentsIn(native: Prisma.TransactionClient, owner: AiConversationFileDraftOwner,
  references: readonly AiTaskAttachmentReferenceDraft[]) {
  if ('$transaction' in native || !isAiTaskAttachmentReferences(references)) throw invalid();
  const target = route(owner);
  const files = new Map<string, FileAsset>();
  for (const ref of [...references].sort((left, right) => left.uploadSessionId.localeCompare(right.uploadSessionId))) {
    const receipts = await native.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM file_upload_sessions WHERE id=${ref.uploadSessionId} AND tenantId=${owner.tenantId}
      AND fileAssetId=${ref.fileAssetId} LOCK IN SHARE MODE`;
    if (receipts.length !== 1 || receipts[0].id !== ref.uploadSessionId) throw denied();
    const assets = await native.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM FileAsset WHERE id=${ref.fileAssetId} AND tenantId=${owner.tenantId} AND businessId=${target.businessId} LOCK IN SHARE MODE`;
    if (assets.length !== 1 || assets[0].id !== ref.fileAssetId) throw denied();
    const row = await native.fileAsset.findFirst({ where: { id: ref.fileAssetId, tenantId: owner.tenantId, ...target },
      include: { uploadSession: true } });
    if (!row) throw denied();
    const proof = observed(owner, row);
    if (proof.fileAssetId !== ref.fileAssetId || proof.uploadSessionId !== ref.uploadSessionId || proof.contentHash !== ref.contentHash) throw conflict();
    files.set(ref.fileAssetId, row);
  }
  return references.map(reference => ({ reference, asset: files.get(reference.fileAssetId)! }));
}

/** Reconstruct the draft namespace from the persisted original turn. The
 * caller has already checked current Core authority on this same transaction. */
export async function observeOriginalConversationAttachmentsIn(native: Prisma.TransactionClient, owner: AiCoreConversationOwner,
  receipt: Pick<AiSceneRequestReceiptDraft, 'inputRef' | 'requestKey' | 'sceneCode' | 'sceneVersion'>,
  request: AiConversationRequestBodyDraft, reference?: AiTaskAttachmentReferenceDraft) {
  if (!request.attachments) return;
  if ('$transaction' in native) throw denied();
  const where = { scopeId: owner.scopeId, ownerId: owner.ownerId, originalRequestId: receipt.inputRef };
  const turn = await native.aiConversationTurn.findFirst({ where, include: { conversation: true } });
  if (!turn || turn.scopeId !== owner.scopeId || turn.ownerId !== owner.ownerId || turn.originalRequestId !== receipt.inputRef
    || turn.originalRequestKey !== receipt.requestKey || turn.capabilityCode !== receipt.sceneCode
    || turn.capabilityVersion !== receipt.sceneVersion || turn.inputHash !== requestFingerprint(request)) throw denied();
  const head = turn.conversation;
  if (!head || head.id !== turn.conversationId || head.scopeId !== owner.scopeId || head.ownerId !== owner.ownerId
    || head.capabilityCode !== receipt.sceneCode || head.capabilityVersion !== receipt.sceneVersion
    || head.revision <= turn.admissionRevision) throw denied();
  const { digest } = conversationFileCapability(owner, head);
  const draft = { ...owner, conversationId: turn.conversationId,
    admissionKey: turn.admissionKey, expectedRevision: turn.admissionRevision, capabilityBinding: digest };
  const selected = reference ? request.attachments.filter(item => item.fileAssetId === reference.fileAssetId
    && item.uploadSessionId === reference.uploadSessionId && item.contentHash === reference.contentHash) : request.attachments;
  if (!selected.length) throw denied();
  const files = await assertConversationDraftAttachmentsIn(native, draft, selected);
  return { receipt, binding: { tenantId: owner.tenantId, workspaceId: owner.workspaceId, ...route(draft) }, files };
}

export type OriginalConversationAttachmentProof = NonNullable<Awaited<ReturnType<typeof observeOriginalConversationAttachmentsIn>>>;

async function readBoundDraftUploadIn(native: Prisma.TransactionClient, owner: AiConversationFileDraftOwner,
  target: ReturnType<typeof route>, locator: Locator) {
  const where = locator.sessionId === undefined ? { idempotencyKey: uploadIdempotencyKey(target, locator.uploadKey) }
    : { id: locator.sessionId };
  const session = await native.fileUploadSession.findFirst({ where: { tenantId: owner.tenantId, ...where } });
  if (!session) return null;
  const row = await native.fileAsset.findFirst({ where: { id: session.fileAssetId, tenantId: owner.tenantId,
    uploadedBy: owner.ownerId, ...target }, include: { uploadSession: true } });
  if (!row) return null;
  if (row.id !== session.fileAssetId || row.uploadSession?.id !== session.id || session.tenantId !== owner.tenantId
    || (where.id !== undefined ? session.id !== where.id : session.idempotencyKey !== where.idempotencyKey)
    || session.provider !== row.storageProvider || session.storageKey !== row.storageKey) throw denied();
  assertOwner(owner, row);
  return { session, row };
}

function draftUploadDescription({ session, row }: NonNullable<Awaited<ReturnType<typeof readBoundDraftUploadIn>>>) {
  return { sessionId: session.id, fileAssetId: row.id, fileName: row.fileName, mimeType: row.mimeType,
    sizeBytes: row.sizeBytes, expiresAt: session.expiresAt.toISOString(), material: 'not_read' as const };
}

/** Inspect the original upload in the held conversation read transaction. */
export async function readHistoricalConversationDraftFileIn(
  native: Prisma.TransactionClient,
  owner: AiConversationFileDraftOwner,
  locator: Locator,
  allowPendingUploadRefresh = false,
): Promise<AiConversationFileReceipt | { status: 'needs_upload_url' }> {
  if ('$transaction' in native) throw denied();
  if (locator.sessionId !== undefined) validateUuid(locator.sessionId);
  const loaded = await readBoundDraftUploadIn(native, owner, route(owner), locator);
  if (!loaded) return { status: 'not_observed', absence: 'not_proof_of_no_commit', retryable: false };
  const { session, row } = loaded, file = draftUploadDescription(loaded);
  if (session.status === 'completed') {
    const reference = observed(owner, row);
    await assertConversationDraftAttachmentsIn(native, owner, [reference]);
    return { ...file, status: 'completed', reference };
  }
  if (session.status === 'freeze_pending' || session.status === 'failed') return { ...file, status: session.status };
  if (session.status !== 'pending_upload' || row.status !== 'pending_upload') throw conflict();
  if (session.expiresAt.getTime() <= Date.now()) return { ...file, status: 'expired' };
  return allowPendingUploadRefresh ? { status: 'needs_upload_url' } : { ...file, status: 'upload_unavailable' };
}

export type ConversationFileDownloadAudit = (entry: FileDownloadAudit) => Promise<unknown>;
type DownloadBoundary = {
  owner: Pick<AiCoreConversationOwner, 'tenantId' | 'workspaceId' | 'ownerId'>;
  store: PrismaClient;
  transaction<T>(work: (native: Prisma.TransactionClient) => Promise<T>): Promise<T>;
  observeIn(native: Prisma.TransactionClient): Promise<FileAsset>;
};

/** The original file application signs and audits the GET. The bound source
 * is checked again around signing/audit, even after a completed upload. */
export async function issueConversationFileDownload(boundary: DownloadBoundary, request: AiConversationFileDownloadDraft,
  integrations: Integration, audit: ConversationFileDownloadAudit): Promise<AiConversationFileDownloadObservationDraft> {
  const { tenantId, workspaceId, ownerId } = boundary.owner;
  const reference = request.reference;
  if (!isAiTaskAttachmentReferences([reference])) throw invalid();
  const first = await boundary.transaction(boundary.observeIn);
  const provider = AI_CONVERSATION_FILE_PROVIDERS.find(value => value === first.storageProvider);
  if (!provider || first.id !== reference.fileAssetId || first.tenantId !== tenantId || first.uploadedBy !== ownerId
    || first.businessType !== binding.businessType || first.uploadScene !== binding.uploadScene || !first.businessId
    || frozenFileContentHash(first) !== reference.contentHash) throw denied();
  let configuration: TenantIntegrationRuntimeConfig | undefined;
  const owner: FileStorageOwner = { businessType: first.businessType, businessId: first.businessId,
    uploadScene: first.uploadScene, workspaceId, actorUserId: ownerId };
  const storage = new FileStorageApplication<FileStorageOwner, Prisma.TransactionClient>({
    store: boundary.store, transaction: work => boundary.transaction(work),
    runtimeConfig: async (scope, selected) => {
      if (scope !== tenantId || selected !== provider) throw denied();
      const current = await integrations.runtimeConfig('file', tenantId, provider);
      if (!current?.revision || current.capability !== 'file' || current.provider !== provider) throw unavailable();
      configuration = current;
      return current;
    },
    assertEnabled: (native, scope, config) => integrations.assertEnabledInTransaction(native, scope, 'file', config.provider,
      { configRevision: config.revision }),
    recordAudit: async entry => {
      if (!('targetId' in entry) || entry.action !== 'file.download-url.issue' || entry.tenantId !== tenantId
        || entry.targetId !== first.id || entry.userId !== ownerId) throw denied();
      await audit(entry);
    },
    downloadTtlMs: AI_CONVERSATION_FILE_DOWNLOAD_TTL_MS,
    excludedUploadScene: binding.uploadScene, allowSimulation: false, isUniqueConflict: () => false,
  }, [{ binding, isTenantSharedBinding: () => false, assertUpload: async () => { throw denied(); },
    authorityKey: scope => {
      if (scope !== tenantId) throw denied();
      return requestFingerprint([tenantId, workspaceId, ownerId, first.businessId, reference]);
    },
    assertAsset: async ({ tenantId: scope, asset, owner: supplied, operation }) => {
      if (scope !== tenantId || operation !== 'download' || supplied?.actorUserId !== ownerId || asset.id !== first.id
        || asset.storageKey !== first.storageKey || asset.storageProvider !== provider || asset.updatedAt.getTime() !== first.updatedAt.getTime()
        || frozenFileContentHash(asset) !== reference.contentHash) throw denied();
      await boundary.transaction(async native => {
        if (!isDeepStrictEqual(first, await boundary.observeIn(native))) throw conflict();
        if (configuration) await integrations.assertEnabledInTransaction(native, tenantId, 'file', provider,
          { configRevision: configuration.revision });
      });
    },
  }]);
  const result = await storage.downloadUrl(tenantId, first.id, owner);
  if (result.mode !== 'provider' || result.fileAssetId !== reference.fileAssetId || result.provider !== provider || !result.expiresAt) throw unavailable();
  return { request, provider, fileName: first.fileName, downloadUrl: result.downloadUrl, expiresAt: result.expiresAt };
}

/** This is the original draft upload/receipt application. It never creates an
 * admission or Task. A recovered completion can use only its existing freeze. */
export function createConversationDraftFiles(boundary: AiConversationDraftFileBoundary, integrations: Integration) {
  const owner = Object.freeze({ ...boundary.owner }), target = Object.freeze(route(owner));
  const inDraft = <T>(work: (native: Prisma.TransactionClient) => Promise<T>, native?: Prisma.TransactionClient) => {
    const check = async (tx: Prisma.TransactionClient) => { await boundary.assertDraftIn(tx); return work(tx); };
    return native ? check(native) : boundary.transaction(check);
  };
  const uploadOwner: FileStorageOwner = Object.freeze({ businessType: target.businessType, businessId: target.businessId,
    uploadScene: target.uploadScene, workspaceId: owner.workspaceId, actorUserId: owner.ownerId });
  const key = (uploadKey: string) => uploadIdempotencyKey(target, uploadKey);
  const readRows = (native: Prisma.TransactionClient, locator: Locator) => readBoundDraftUploadIn(native, owner, target, locator);
  const storage = new FileStorageApplication<FileStorageOwner, Prisma.TransactionClient>({ store: boundary.store,
    transaction: work => inDraft(work), runtimeConfig: async (tenantId, provider, options) => {
      if (tenantId !== owner.tenantId) throw denied();
      if (provider === undefined) return integrations.runtimeConfig('file', tenantId, undefined, { requireDefault: true });
      if (!['s3_compatible', 'aliyun_oss', 'tencent_cos'].includes(provider)) throw unavailable();
      return integrations.runtimeConfig('file', tenantId, provider as 's3_compatible' | 'aliyun_oss' | 'tencent_cos', options);
    },
    assertEnabled: async (native, tenantId, config) => {
      if (tenantId !== owner.tenantId || !config.revision || config.capability !== 'file') throw denied();
      await integrations.assertEnabledInTransaction(native, tenantId, 'file', config.provider, { configRevision: config.revision });
    }, excludedUploadScene: undefined, allowSimulation: false,
    isUniqueConflict: error => error instanceof prismaRuntime.PrismaClientKnownRequestError && error.code === 'P2002',
  }, [{ binding, authorityKey: () => { throw denied(); }, isTenantSharedBinding: () => false,
    assertUpload: ({ tenantId, request, owner: supplied }, native) => inDraft(async tx => {
      if (tenantId !== owner.tenantId || supplied?.actorUserId !== owner.ownerId || !matches(request, target)) throw denied();
      const same = await tx.fileUploadSession.findFirst({ where: { tenantId, idempotencyKey: request.idempotencyKey }, select: { id: true } });
      if (same) return; // The original upload application checks replay equivalence.
      // Alternative client keys cannot multiply the file allowance of one head revision.
      const count = await tx.fileAsset.count({ where: { tenantId, ...target, businessId: { startsWith: target.businessId.slice(0, -64) },
        status: { in: ['active', 'pending_upload'] } } });
      if (count >= AI_TASK_ATTACHMENT_LIMIT) throw conflict();
    }, native),
    assertAsset: ({ tenantId, asset, owner: supplied, operation }, native) => inDraft(async () => {
      if (tenantId !== owner.tenantId || supplied?.actorUserId !== owner.ownerId || operation === 'download') throw denied();
      assertOwner(owner, asset);
    }, native),
  }]);
  const validateId = validateUuid;
  const project = async (receipt: FileUploadSessionSummary): Promise<AiConversationFileReceipt> => inDraft(async native => {
    const loaded = await readRows(native, { sessionId: receipt.sessionId });
    if (!loaded || loaded.row.id !== receipt.fileAssetId || loaded.session.provider !== receipt.provider || receipt.mode !== 'provider') throw conflict();
    const { row, session } = loaded;
    const file = draftUploadDescription(loaded);
    if (session.status === 'completed') {
      const reference = observed(owner, row);
      await assertConversationDraftAttachmentsIn(native, owner, [reference]);
      return { ...file, status: 'completed', reference };
    }
    if (session.status === 'freeze_pending' || session.status === 'failed') return { ...file, status: session.status };
    if (session.status !== 'pending_upload' || row.status !== 'pending_upload') throw conflict();
    if (session.expiresAt.getTime() <= Date.now()) return { ...file, status: 'expired' };
    if (receipt.status !== session.status || receipt.expiresAt !== file.expiresAt || !receipt.uploadUrl) throw conflict();
    return { ...file, status: 'pending_upload', uploadUrl: receipt.uploadUrl, uploadHeaders: receipt.uploadHeaders ?? {} };
  });
  return Object.freeze({
    async begin(input: Begin) {
      const { fileName, mimeType, sizeBytes, uploadKey } = structuredClone(input);
      if (typeof fileName !== 'string' || !fileName.trim() || fileName.trim().length > 180 || /[\\/\u0000-\u001f\u007f]/u.test(fileName)
        || typeof mimeType !== 'string' || mimeType !== mimeType.toLowerCase() || !Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > MAX_FILE_BYTES) throw invalid();
      return project(await storage.createUploadSession(owner.tenantId, { ...target, fileName, mimeType, sizeBytes, idempotencyKey: key(uploadKey) }, uploadOwner));
    },
    async read(locator: Locator) {
      if (locator.sessionId !== undefined) validateId(locator.sessionId);
      const original = await inDraft(tx => readRows(tx, locator));
      if (!original) return { status: 'not_observed' as const, absence: 'not_proof_of_no_commit' as const, retryable: false as const };
      return project(await storage.readUploadReceipt(owner.tenantId, original.session.id, uploadOwner));
    },
    async complete({ sessionId, checksum, recover }: Complete) {
      validateId(sessionId);
      if (checksum !== undefined && !hash.test(checksum) || recover !== undefined && recover !== true) throw invalid();
      const original = await inDraft(tx => readRows(tx, { sessionId }));
      if (!original || recover && !['freeze_pending', 'completed'].includes(original.session.status)) throw conflict();
      await storage.completeUpload(owner.tenantId, sessionId, checksum === undefined ? {} : { checksum }, uploadOwner);
      return project(await storage.readUploadReceipt(owner.tenantId, sessionId, uploadOwner));
    },
  });
}
