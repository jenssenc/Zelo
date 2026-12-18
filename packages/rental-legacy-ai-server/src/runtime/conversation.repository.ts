/** Operator-owned conversation metadata and atomic original-request admission.
 * No message/body copy, model call, plan publication or budget reset. Delete
 * hides history only; original Task/Artifact, holds and business receipts stay.
 * An occupied turn cannot be replaced without a separate trusted completion. */
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { randomUUID } from 'node:crypto';
import { prismaRuntime } from '@rental-os/platform-server/prisma-runtime';
import type { Prisma, PrismaClient } from '@prisma/client';
import { AI_CONVERSATION_DRAFT_VERSION as version, AI_CONVERSATION_UNSTARTED_DRAFT_VERSION, AI_SCENE_REQUEST_DRAFT_VERSION,
  type AiConversationUnstartedReceiptDraft, type AiQuoteDeliverableDraft,
  AI_TASK_CENTER_ENTRY_PERMISSIONS, type AiSceneCode, type AiConversationObservationDraft,
  type AiConversationOperationObservationDraft, type AiConversationTurnObservationDraft,
  type AiConversationListResponseDraft, type AiConversationTurnPageDraft, type AiConversationAdmissionResponseDraft,
  type AiConversationModelResultResponseDraft } from '@rental-os/shared';
import type { AiConversationCreateDraft, AiConversationTurnAdmissionDraft, AiConversationTurnReferenceDraft,
  AiSceneRequestBody, AiSceneRequestReceiptDraft } from '@rental-os/shared';
import type { AiConversationModelsResponseDraft } from '@rental-os/shared';
import { AiScopeRepository } from './ai-scope.repository';
import { AiTaskCurrentIdentityAuthority } from './task-current-identity.authority';
import { AiTaskRepositoryError } from './ai-task.repository';
import { originalIdentityHash } from './task-request/original-request.authority';
import { PrismaOriginalRequestRepository, AiOriginalRequestResultUnknownError } from './task-request/prisma-original-request.repository';
import type { AiOriginalSceneDependencies } from './scenes/original-scenes.composition';
import { conversationCommand } from './conversation-contract';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { aiTaskHasUnresolvedEffects } from './task-unresolved-effects';
import { validateAiSceneModelObservation } from './scenes/scene-observation-contracts';
import { originalRequestReferenceSchema, freezeOriginalInput, parseOriginalRequest, parseStoredOriginalRequest,
  originalBody } from './task-request/original-request.validation';
import { beginConversationTransaction } from './conversation-transactions';
import { createOriginalConversationResultRead } from './original-result-reads';
import { requireConversationBindingIn } from './core-conversation-bindings';
import { CoreAiConversationBindingSchema, CoreAiConversationPresetSchema } from '@rental-os/core-contracts/ai';
import { readCoreConversationModelsIn, unavailableConversationModels, modelAdmissionRejectionKey,
  AiModelAdmissionRejectedError } from './conversation-model-catalogue';
import { hasRentalBusinessTenantFence } from '@rental-os/rental-core/postgres-business-fence';
import { assertConversationDraftAttachmentsIn, conversationFileCapability, observeOriginalConversationAttachmentsIn,
  createConversationDraftFiles, issueConversationFileDownload, readHistoricalConversationDraftFileIn,
  type AiConversationDraftFileBoundary, type AiConversationFileDraftReference, type ConversationFileDownloadAudit } from './conversation-draft-files';
import { readOriginalConversationAttachmentText } from './conversation-attachment-text';
import { assertConversationAttachmentMaterial } from './conversation-attachment-material';
import type { AiConversationFileDownloadDraft, AiConversationFileReadDraft, AiConversationOriginalFilesReadDraft,
  AiConversationOriginalFilesObservationDraft, AiTaskAttachmentReferenceDraft } from '@rental-os/platform-contracts/ai-original-result';
import type { TenantIntegrationService } from '@rental-os/platform-server/tenant-integration';

const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const boundPreset = (value: unknown) => {
  const result = CoreAiConversationBindingSchema.safeParse(value);
  if (!result.success) throw unavailable();
  const { coreId, presetId, templateVersion, templateDigest } = result.data;
  return CoreAiConversationPresetSchema.parse({ coreId, presetId, templateVersion, templateDigest });
};
type Conversation = Prisma.AiConversationGetPayload<{}>;
type Turn = Prisma.AiConversationTurnGetPayload<{}>;
type Operation = Prisma.AiConversationOperationGetPayload<{}>;
type Session = { scopeId: string; ownerId: string; tenantId: string; workspaceId: string; binding: string };
type LinkedRequestSource = { receipt: AiSceneRequestReceiptDraft; request: AiSceneRequestBody };
type LinkedReadDatabase = Pick<Prisma.TransactionClient, '$queryRaw' | 'aiConversationTurn' | 'aiConversationOperation' | 'aiTaskOriginalRequest'>;
const transaction = { isolationLevel: prismaRuntime.TransactionIsolationLevel.Serializable, maxWait: 2500, timeout: 5000 };

export class AiConversationRepository {
  private readonly scopes: AiScopeRepository;
  private readonly clock: () => Date;
  private readonly capabilities: readonly string[];
  private readonly db: PrismaClient;
  constructor(private readonly input: AiOriginalSceneDependencies, private readonly originals: PrismaOriginalRequestRepository) {
    this.clock = input.clock ?? (() => new Date()); this.db = input.db;
    this.scopes = new AiScopeRepository(input.db, new AiTaskCurrentIdentityAuthority(input.auth, input.credentials, this.clock), this.clock);
    this.capabilities = input.creationRules.filter(rule => rule.audiences.includes('operator')).map(rule => rule.sceneCode);
  }
  private now() {
    const at = this.clock();
    if (!(at instanceof Date) || !Number.isFinite(at.getTime())) throw unavailable();
    return at;
  }
  private async current(): Promise<Session> {
    const { context, scope } = await this.scopes.resolveCurrent();
    if (context.audience !== 'operator' || context.actor.kind !== 'user' || context.scope.kind !== 'workspace'
      || !('access' in context) || !AI_TASK_CENTER_ENTRY_PERMISSIONS.some(code => hasEffectivePermission(context.access.permissions, code))) throw denied();
    return { scopeId: scope.id, ownerId: context.actor.userId, tenantId: context.scope.tenantId,
      workspaceId: context.scope.workspaceId, binding: originalIdentityHash(context) };
  }
  private owner(session: Session) { return { scopeId: session.scopeId, ownerId: session.ownerId }; }
  private async lockHead(native: Prisma.TransactionClient, session: Session, conversationId: string) {
    const rows = await native.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM ai_conversations WHERE id=${conversationId} AND "scopeId"=${session.scopeId} AND "ownerId"=${session.ownerId} FOR UPDATE`;
    if (!Array.isArray(rows) || rows.length !== 1 || rows[0].id !== conversationId) throw unavailable();
  }
  private async modelRejection(db: Pick<Prisma.TransactionClient, 'aiConversationOperation'>, session: Session,
    conversationId: string, admissionKey: string) {
    const row = await db.aiConversationOperation.findFirst({ where: { ...this.owner(session), conversationId,
      operationKey: modelAdmissionRejectionKey(conversationId, admissionKey), operation: 'reject_model' } });
    if (!row) return null;
    if (row.conversationId !== conversationId || row.scopeId !== session.scopeId || row.ownerId !== session.ownerId
      || row.operationKey !== modelAdmissionRejectionKey(conversationId, admissionKey) || row.operation !== 'reject_model'
      || !/^[a-f0-9]{64}$/u.test(row.inputHash) || !Number.isSafeInteger(row.revision) || row.revision < 1 || row.revision > 4294967294)
      throw unavailable();
    return row;
  }
  private transaction<T>(session: Session, consume: (tx: Prisma.TransactionClient, acceptingNewWork: boolean) => Promise<T>,
    purpose: 'new_work' | 'task_control' = 'task_control') {
    return this.db.$transaction(async tx => {
      const lease = await beginConversationTransaction(this.input, tx, session, purpose);
      try {
        const result = await consume(tx, lease?.acceptingNewWork === true);
        await lease?.revalidate();
        return result;
      } finally { lease?.close(); }
    }, transaction);
  }
  private async check(session: Session) {
    const current = await this.current();
    if (requestFingerprint(session) !== requestFingerprint(current)) throw denied();
  }
  private async row(db: Pick<Prisma.TransactionClient, 'aiConversation'>, session: Session, id: string) {
    const row = await db.aiConversation.findFirst({ where: { ...this.owner(session), id } });
    if (!row || row.id !== id || row.scopeId !== session.scopeId || row.ownerId !== session.ownerId
      || row.deletedAt || !['active', 'archived'].includes(row.status) || !this.capabilities.includes(row.capabilityCode)) throw unavailable();
    return row;
  }

  /** A held original draft head is the only scope for an attachment upload.
   * Every file lifecycle transaction borrows the original Auth/Tenant/Core
   * order. A held, archived, rejected or advanced head is no longer writable. */
  private async fileDraftBoundary(target: AiConversationFileDraftReference): Promise<AiConversationDraftFileBoundary> {
    if (!hasRentalBusinessTenantFence()) throw unavailable();
    const { conversationId, admissionKey, expectedRevision } = target, session = await this.current();
    const participant = this.input.transactions?.coreConversationBindings;
    if (!participant) throw unavailable();
    const read = async (native: Prisma.TransactionClient) => {
      if (!hasRentalBusinessTenantFence()) throw denied();
      await this.lockHead(native, session, conversationId);
      const head = await this.row(native, session, conversationId);
      if (head.status !== 'active' || head.activeTurnId || head.revision !== expectedRevision || head.revision >= 4294967294) throw conflict();
      if (!head.capabilityVersion || head.coreAiBinding == null) throw unavailable();
      await participant.requireConversationIn(native, { ...session, conversationId, sceneCode: head.capabilityCode,
        sceneVersion: head.capabilityVersion });
      if (await this.modelRejection(native, session, conversationId, admissionKey) || await native.aiConversationTurn.findFirst({
        where: { ...this.owner(session), conversationId, admissionKey }, select: { id: true } })) throw conflict();
      return conversationFileCapability(session, head).digest;
    };
    const transaction = <T>(work: (native: Prisma.TransactionClient) => Promise<T>) => this.transaction(session, work, 'new_work');
    const capabilityBinding = await transaction(read);
    return { owner: { tenantId: session.tenantId, workspaceId: session.workspaceId,
      scopeId: session.scopeId, ownerId: session.ownerId, conversationId, admissionKey, expectedRevision, capabilityBinding },
    store: this.db, transaction, assertDraftIn: async native => { if (await read(native) !== capabilityBinding) throw conflict(); } };
  }
  async filesForDraft(target: AiConversationFileDraftReference,
    integrations: Pick<TenantIntegrationService, 'runtimeConfig' | 'assertEnabledInTransaction'>) {
    return createConversationDraftFiles(await this.fileDraftBoundary(target), integrations);
  }
  /** Reconcile the original draft upload. Only its still-writable head under
   * accepting deployment may proceed to the separate URL renewal fence. */
  async readDraftFileReceipt(value: AiConversationFileReadDraft,
    integrations: Pick<TenantIntegrationService, 'runtimeConfig' | 'assertEnabledInTransaction'>) {
    if (!hasRentalBusinessTenantFence()) throw unavailable();
    const request = conversationCommand('AiConversationFileReadDraft', value), session = await this.current();
    const participant = this.input.transactions?.coreConversationBindings;
    if (!participant) throw unavailable();
    const locator = 'sessionId' in request && request.sessionId !== undefined
      ? { sessionId: request.sessionId } : { uploadKey: request.uploadKey };
    const outcome = await this.transaction(session, async (native, acceptingNewWork) => {
      if (!hasRentalBusinessTenantFence()) throw denied();
      const heads = await native.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM ai_conversations WHERE id=${request.conversationId} AND "scopeId"=${session.scopeId}
        AND "ownerId"=${session.ownerId} FOR SHARE`;
      if (heads.length !== 1 || heads[0].id !== request.conversationId) throw unavailable();
      const head = await this.row(native, session, request.conversationId);
      if (!head.capabilityVersion || head.coreAiBinding == null) throw unavailable();
      if (request.expectedRevision > head.revision) throw conflict();
      await participant.requireConversationIn(native, { ...session, conversationId: head.id,
        sceneCode: head.capabilityCode, sceneVersion: head.capabilityVersion });
      const capabilityBinding = conversationFileCapability(session, head).digest;
      const writable = acceptingNewWork && head.status === 'active' && !head.activeTurnId && head.revision === request.expectedRevision
        && head.revision < 4294967294
        && !(await this.modelRejection(native, session, head.id, request.admissionKey))
        && !(await native.aiConversationTurn.findFirst({
          where: { ...this.owner(session), conversationId: head.id, admissionKey: request.admissionKey }, select: { id: true } }));
      return readHistoricalConversationDraftFileIn(native, {
        tenantId: session.tenantId, workspaceId: session.workspaceId, scopeId: session.scopeId, ownerId: session.ownerId,
        conversationId: request.conversationId, admissionKey: request.admissionKey, expectedRevision: request.expectedRevision,
        capabilityBinding }, locator, writable);
    });
    await this.check(session);
    if (outcome.status === 'needs_upload_url') return (await this.filesForDraft(request, integrations)).read(locator);
    return outcome;
  }
  /** Both list and download prove the retained original before disclosing file metadata. */
  private async originalFilesIn(native: Prisma.TransactionClient, session: Session, request: AiConversationOriginalFilesReadDraft,
    reference?: AiTaskAttachmentReferenceDraft) {
    const participant = this.input.transactions?.coreConversationBindings;
    if (!participant) throw unavailable();
    const heads = await native.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM ai_conversations WHERE id=${request.conversationId} AND "scopeId"=${session.scopeId}
      AND "ownerId"=${session.ownerId} FOR SHARE`;
    if (heads.length !== 1 || heads[0].id !== request.conversationId) throw unavailable();
    const head = await this.row(native, session, request.conversationId);
    if (!head.capabilityVersion) throw unavailable();
    await participant.requireConversationIn(native, { ...session, conversationId: head.id,
      sceneCode: head.capabilityCode, sceneVersion: head.capabilityVersion });
    const turn = await native.aiConversationTurn.findFirst({ where: { ...this.owner(session), conversationId: head.id,
      admissionKey: request.admissionKey, originalRequestId: request.originalInputRef } });
    if (!turn || turn.conversationId !== head.id || turn.admissionKey !== request.admissionKey
      || turn.originalRequestId !== request.originalInputRef) throw denied();
    const original = await this.originals.readHistorical({ draftVersion: AI_SCENE_REQUEST_DRAFT_VERSION, inputRef: turn.originalRequestId }, native);
    if (original.receipt.state === 'revoked' || originalIdentityHash(original.context) !== session.binding
      || turn.scopeId !== session.scopeId || turn.ownerId !== session.ownerId || turn.originalRequestKey !== original.receipt.requestKey
      || turn.inputHash !== requestFingerprint(original.request) || turn.capabilityCode !== head.capabilityCode
      || turn.capabilityVersion !== head.capabilityVersion || head.revision <= turn.admissionRevision
      || original.receipt.sceneCode !== turn.capabilityCode || original.receipt.sceneVersion !== turn.capabilityVersion) throw denied();
    return observeOriginalConversationAttachmentsIn(native, session, original.receipt, original.request, reference);
  }
  async originalFiles(value: AiConversationOriginalFilesReadDraft): Promise<AiConversationOriginalFilesObservationDraft> {
    if (!hasRentalBusinessTenantFence()) throw unavailable();
    const request = conversationCommand('AiConversationOriginalFilesReadDraft', value), session = await this.current();
    const files = await this.transaction(session, async native => {
      const proof = await this.originalFilesIn(native, session, request);
      return (proof?.files ?? []).map(({ asset, reference }) => ({ reference,
        fileName: asset.fileName, mimeType: asset.mimeType, sizeBytes: asset.sizeBytes }));
    });
    await this.check(session);
    return { request, files, material: 'metadata_only' };
  }
  async downloadAttachment(value: AiConversationFileDownloadDraft,
    integrations: Pick<TenantIntegrationService, 'runtimeConfig' | 'assertEnabledInTransaction'>, audit: ConversationFileDownloadAudit) {
    const request = conversationCommand('AiConversationFileDownloadDraft', value);
    if (!hasRentalBusinessTenantFence() || typeof audit !== 'function') throw unavailable();
    if (request.source === 'draft') {
      const boundary = await this.fileDraftBoundary(request);
      return issueConversationFileDownload({ ...boundary, observeIn: async native => {
        await boundary.assertDraftIn(native);
        return (await assertConversationDraftAttachmentsIn(native, boundary.owner, [request.reference]))[0].asset;
      } }, request, integrations, audit);
    }
    const session = await this.current();
    return issueConversationFileDownload({ owner: session, store: this.db,
      transaction: work => this.transaction(session, work), observeIn: async native => {
        const proof = await this.originalFilesIn(native, session, request, request.reference);
        if (!proof || proof.files.length !== 1) throw denied();
        return proof.files[0].asset;
      } }, request, integrations, audit);
  }
  /** Private input preparation only. Keep storage transport outside the Native
   * and re-open the same original proof in short transactions around reads. */
  async readAttachmentText(value: unknown, integrations: Pick<TenantIntegrationService, 'runtimeConfig'>, signal?: AbortSignal) {
    if (!hasRentalBusinessTenantFence() || !this.input.transactions?.coreConversationBindings) throw unavailable();
    const reference = originalRequestReferenceSchema.safeParse(structuredClone(value));
    if (!reference.success) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const session = await this.current();
    return readOriginalConversationAttachmentText(active => this.transaction(session, native =>
      this.originals.withCurrentInputIn(native, reference.data, async (original, proof) => {
        if (!proof || original.scopeId !== session.scopeId || originalIdentityHash(original.context) !== session.binding) throw denied();
        return proof;
      }, active), 'new_work'), integrations, () => this.now(), signal);
  }
  /** Reuse the admission's current source proof for a previously frozen model
   * input. This cannot read object bytes or authorize their external transfer. */
  async revalidateAttachmentMaterial(value: unknown, material: unknown, signal = new AbortController().signal) {
    if (!hasRentalBusinessTenantFence() || !this.input.transactions?.coreConversationBindings) throw unavailable();
    const reference = originalRequestReferenceSchema.safeParse(structuredClone(value));
    if (!reference.success) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const session = await this.current();
    return this.transaction(session, native => this.originals.withCurrentInputIn(native, reference.data, async (original, proof) => {
      if (!proof || original.scopeId !== session.scopeId || originalIdentityHash(original.context) !== session.binding) throw denied();
      return assertConversationAttachmentMaterial(proof, material);
    }, signal), 'new_work');
  }
  /** A saved result needs current file/read authority, without renewing the
   * original request's execution policy or requiring its expiry to be future. */
  async revalidateAttachmentObservation(value: unknown, material: unknown, signal = new AbortController().signal) {
    if (!hasRentalBusinessTenantFence() || !this.input.transactions?.coreConversationBindings) throw unavailable();
    const reference = originalRequestReferenceSchema.safeParse(structuredClone(value));
    if (!reference.success) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const session = await this.current();
    const checked = await this.transaction(session, async native => {
      if (signal.aborted) throw denied();
      const turns = await native.aiConversationTurn.findMany({ where: { ...this.owner(session),
        originalRequestId: reference.data.inputRef }, take: 2 });
      if (turns.length !== 1) throw unavailable();
      const turn = turns[0];
      const proof = await this.originalFilesIn(native, session, { draftVersion: version,
        conversationId: turn.conversationId, admissionKey: turn.admissionKey, originalInputRef: reference.data.inputRef });
      if (!proof || signal.aborted) throw denied();
      return assertConversationAttachmentMaterial(proof, material);
    });
    if (signal.aborted) throw denied();
    await this.check(session);
    return checked;
  }
  private summary(row: Conversation, session: Session) {
    let preset: Pick<AiConversationObservationDraft, 'capabilityBinding' | 'capabilityVersion'> = {};
    if (row.coreAiBinding != null) {
      const binding = CoreAiConversationBindingSchema.safeParse(row.coreAiBinding);
      if (!binding.success || binding.data.tenantId !== session.tenantId || binding.data.subjectId !== session.ownerId
        || binding.data.subjectId !== row.ownerId || binding.data.audience !== 'operator' || !row.capabilityVersion) throw unavailable();
      preset = { capabilityBinding: CoreAiConversationPresetSchema.parse({ coreId: binding.data.coreId, presetId: binding.data.presetId,
        templateVersion: binding.data.templateVersion, templateDigest: binding.data.templateDigest }), capabilityVersion: row.capabilityVersion };
    }
    return { conversationId: row.id, revision: row.revision, capabilityCode: row.capabilityCode as AiSceneCode,
      status: row.status as 'active' | 'archived', createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), ...preset };
  }
  private operation(row: Operation): AiConversationOperationObservationDraft {
    if (row.operation === 'close_unstarted') return { draftVersion: AI_CONVERSATION_UNSTARTED_DRAFT_VERSION,
      operationKey: row.operationKey, retryable: false, status: 'observed', conversationId: row.conversationId, revision: row.revision,
      operation: 'close_unstarted', creation: 'permanently_closed', task: 'not_created', taskCancellation: 'not_requested', businessRecords: 'not_modified' };
    if (!['create', 'archive', 'delete', 'release_turn'].includes(row.operation)) throw unavailable();
    return { draftVersion: version, operationKey: row.operationKey, retryable: false, status: 'observed', conversationId: row.conversationId,
      revision: row.revision, operation: row.operation as 'create' | 'archive' | 'delete' | 'release_turn', taskCancellation: 'not_requested', businessRecords: 'not_modified' };
  }
  async readOperation(value: unknown): Promise<AiConversationOperationObservationDraft> {
    const command = conversationCommand('AiConversationOperationRequestDraft', value), session = await this.current();
    const row = await this.db.aiConversationOperation.findFirst({ where: { ...this.owner(session), operationKey: command.operationKey } });
    await this.check(session);
    if (!row) return { draftVersion: version, operationKey: command.operationKey, retryable: false, status: 'not_observed',
      nextAction: 'read_original_operation', absence: 'not_proof_of_no_commit' };
    return this.operation(row);
  }
  async models(value: unknown): Promise<AiConversationModelsResponseDraft> {
    const command = conversationCommand('AiConversationModelsReadDraft', value), session = await this.current();
    const bindings = this.input.transactions?.coreConversationBindings;
    if (!bindings || typeof bindings.readPresetIn !== 'function' || typeof bindings.readConversationSelectionIn !== 'function'
      || typeof bindings.modelPolicyBounds !== 'function') return { request: command,
      catalogue: unavailableConversationModels('runtime_unavailable', this.clock) };
    const before = await this.originals.readScenePolicy(command.capabilityCode);
    if (before.scopeId !== session.scopeId || originalIdentityHash(before.context) !== session.binding
      || before.sceneVersion !== command.capabilityVersion) throw denied();
    const catalogue = await this.transaction(session, async native => {
      const owner = { ...session, sceneCode: command.capabilityCode, sceneVersion: command.capabilityVersion };
      let selection;
      if (command.capabilityPreset) {
        const preset = command.capabilityPreset;
        selection = await bindings.readPresetIn(native, owner, { coreId: preset.coreId, presetId: preset.presetId, templateVersion: preset.templateVersion });
        if (selection.binding.templateDigest !== preset.templateDigest) throw conflict();
      } else {
        if (!command.conversationId) throw denied();
        const conversation = await this.row(native, session, command.conversationId);
        if (conversation.status !== 'active') return unavailableConversationModels('runtime_unavailable', this.clock);
        selection = await bindings.readConversationSelectionIn(native, { ...owner, conversationId: conversation.id });
      }
      const result = await readCoreConversationModelsIn(this.db, native, owner, selection, id => bindings.modelPolicyBounds(id), this.clock);
      await this.check(session);
      return result;
    }, 'new_work');
    const after = await this.originals.readScenePolicy(command.capabilityCode);
    if (after.scopeId !== before.scopeId || originalIdentityHash(after.context) !== session.binding
      || after.policyHash !== before.policyHash || after.sceneVersion !== before.sceneVersion) throw conflict();
    await this.check(session);
    return { request: command, catalogue };
  }
  /** Shared native creation algorithm. Its caller owns the original transaction
   * and observes COMMIT; this helper never starts another transaction or Task. */
  private async createIn(tx: Prisma.TransactionClient, session: Session, command: AiConversationCreateDraft,
    beforeWrite: () => void = () => undefined): Promise<AiConversationOperationObservationDraft> {
    if (!this.capabilities.includes(command.capabilityCode)) throw unavailable();
    const inputHash = requestFingerprint({ operation: 'create', command });
    const key = { ...this.owner(session), operationKey: command.operationKey };
    const existing = await tx.aiConversationOperation.findFirst({ where: key });
    if (existing) { if (existing.inputHash !== inputHash || existing.operation !== 'create') throw conflict(); await this.check(session); return this.operation(existing); }
    const at = this.now(), id = randomUUID();
    const bindings = this.input.transactions?.coreConversationBindings;
    if (command.capabilityPreset && !bindings) throw unavailable();
    if (bindings && !command.capabilityPreset) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const rules = this.input.creationRules.filter(rule => rule.sceneCode === command.capabilityCode && rule.audiences.includes('operator'));
    if (bindings && rules.length !== 1) throw unavailable();
    const persistBinding = bindings ? await bindings.prepareCreateIn(tx, { ...session, conversationId: id,
      sceneCode: command.capabilityCode, sceneVersion: rules[0].sceneVersion }, command.capabilityPreset) : undefined;
    await this.check(session); beforeWrite();
    await tx.aiConversation.create({ data: { ...this.owner(session), id, capabilityCode: command.capabilityCode,
      status: 'active', revision: 1, activeTurnId: null, deletedAt: null, createdAt: at, updatedAt: at } });
    await persistBinding?.();
    const receipt = await tx.aiConversationOperation.create({ data: { ...key, conversationId: id, operation: 'create', inputHash, revision: 1, createdAt: at } });
    await this.check(session);
    return this.operation(receipt);
  }
  /** Verify immutable predecessor metadata without renewing its lifetime or
   * requiring today's model. New-work checks belong to the native association. */
  private async linkedRequest(db: LinkedReadDatabase, session: Session, source: LinkedRequestSource,
    request: AiSceneRequestBody, receipt: AiSceneRequestReceiptDraft, operationKey: string) {
    const previous = originalRequestReferenceSchema.parse({ draftVersion: AI_SCENE_REQUEST_DRAFT_VERSION, inputRef: source.receipt.inputRef });
    const command = parseOriginalRequest({ draftVersion: AI_SCENE_REQUEST_DRAFT_VERSION, requestKey: receipt.requestKey,
      previousInputRef: previous.inputRef, ...structuredClone(request) }, true);
    const body = originalBody(command);
    if (receipt.previousInputRef !== previous.inputRef || receipt.inputRef === previous.inputRef
      || receipt.sceneCode !== source.receipt.sceneCode || receipt.sceneCode !== body.sceneCode
      || source.request.sceneCode !== source.receipt.sceneCode
      || requestFingerprint(source.request.modelSelection ?? null) !== requestFingerprint(body.modelSelection ?? null)) throw conflict();
    if (source.request.sceneCode === 'quote_clarification' && (body.sceneCode !== 'quote_clarification'
      || source.request.input.deliverable !== body.input.deliverable)) throw conflict();
    const original = await db.aiTaskOriginalRequest.findFirst({ where: { ...this.owner(session), id: previous.inputRef,
      audience: 'OPERATOR', ownerKind: 'USER' } });
    if (!original || original.id !== previous.inputRef || original.scopeId !== session.scopeId || original.ownerId !== session.ownerId
      || original.sceneCode !== source.receipt.sceneCode || original.sceneVersion !== source.receipt.sceneVersion
      || original.requestKey !== source.receipt.requestKey || original.contentHash !== source.receipt.contentHash
      || original.status === 'REVOKED' || original.erasedAt
      || requestFingerprint(originalBody(parseStoredOriginalRequest(original))) !== requestFingerprint(source.request)) throw unavailable();
    const turns = await db.aiConversationTurn.findMany({ where: { scopeId: session.scopeId, originalRequestId: previous.inputRef }, take: 2 });
    if (!turns.length) {
      if (source.request.modelSelection) throw unavailable();
      return null;
    }
    if (turns.length !== 1) throw unavailable();
    const turn = turns[0];
    if (turn.scopeId !== session.scopeId || turn.ownerId !== session.ownerId || turn.originalRequestId !== previous.inputRef
      || turn.originalRequestKey !== source.receipt.requestKey || turn.inputHash !== requestFingerprint(source.request)
      || turn.capabilityCode !== source.receipt.sceneCode || turn.capabilityVersion !== source.receipt.sceneVersion
      || receipt.sceneVersion !== turn.capabilityVersion) throw unavailable();
    const head = await this.linkedHead(db, session, turn.conversationId, source.receipt);
    const digest = requestFingerprint({ kind: 'linked-conversation-1', ...this.owner(session),
      previousInputRef: previous.inputRef, requestKey: command.requestKey, operationKey });
    const capabilityPreset = head.coreAiBinding == null ? undefined : boundPreset(head.coreAiBinding);
    const create = conversationCommand('AiConversationCreateDraft', { draftVersion: version, operationKey: `linked-create:${digest}`,
      capabilityCode: receipt.sceneCode, ...(capabilityPreset ? { capabilityPreset: { coreId: capabilityPreset.coreId,
        presetId: capabilityPreset.presetId, templateVersion: capabilityPreset.templateVersion } } : {}) });
    return { predecessorId: turn.conversationId, body, create, admissionKey: `linked-admission:${digest}`, capabilityPreset };
  }
  private async linkedHead(db: Pick<Prisma.TransactionClient, '$queryRaw'>, session: Session, conversationId: string,
    receipt: Pick<AiSceneRequestReceiptDraft, 'sceneCode' | 'sceneVersion'>) {
    // Read raw optional metadata so an older Client cannot hide a stored binding.
    // Archive/delete changes visibility, not this original Task association.
    const rows = await db.$queryRaw<Conversation[]>`
      SELECT * FROM ai_conversations WHERE id=${conversationId} AND "scopeId"=${session.scopeId} AND "ownerId"=${session.ownerId}`;
    const head = Array.isArray(rows) && rows.length === 1 ? rows[0] : undefined;
    if (!head || head.id !== conversationId || head.scopeId !== session.scopeId || head.ownerId !== session.ownerId
      || head.capabilityCode !== receipt.sceneCode || head.capabilityVersion != null && head.capabilityVersion !== receipt.sceneVersion) throw unavailable();
    if (head.coreAiBinding != null) {
      let binding;
      try { binding = CoreAiConversationBindingSchema.parse(typeof head.coreAiBinding === 'string'
        ? JSON.parse(head.coreAiBinding) : head.coreAiBinding); } catch { throw unavailable(); }
      if (binding.tenantId !== session.tenantId || binding.subjectId !== session.ownerId || binding.audience !== 'operator'
        || head.capabilityVersion !== receipt.sceneVersion) throw denied();
      return { ...head, coreAiBinding: binding };
    }
    return head;
  }
  /** Server-only metadata participant in the original request transaction.
   * A separate original head/turn preserves the occupied predecessor and all
   * old approvals. Missing standard ancestry is never backfilled. */
  async associateReissuedRequestIn(native: Prisma.TransactionClient, source: LinkedRequestSource,
    request: AiSceneRequestBody, receipt: AiSceneRequestReceiptDraft, operationKey: string): Promise<AiConversationTurnReferenceDraft | null> {
    if (!native || '$transaction' in native) throw unavailable();
    source = freezeOriginalInput(structuredClone(source)); request = freezeOriginalInput(structuredClone(request));
    receipt = freezeOriginalInput(structuredClone(receipt));
    const session = await this.current(), linked = await this.linkedRequest(native, session, source, request, receipt, operationKey);
    const bindings = this.input.transactions?.coreConversationBindings;
    if (!linked) { if (bindings) throw unavailable(); await this.check(session); return null; }
    if ((linked.capabilityPreset && !bindings) || (bindings && (!linked.capabilityPreset || !linked.body.modelSelection))) throw unavailable();
    if (bindings) {
      const selected = await bindings.readConversationSelectionIn(native, { ...session, conversationId: linked.predecessorId,
        sceneCode: receipt.sceneCode, sceneVersion: receipt.sceneVersion });
      if (requestFingerprint(boundPreset(selected.binding)) !== requestFingerprint(linked.capabilityPreset)) throw conflict();
    }
    const prior = await native.aiConversationOperation.findFirst({ where: { ...this.owner(session), operationKey: linked.create.operationKey } });
    // A committed head without this transaction's request marker is not a
    // licence to attach an old unbound input or repair another operation.
    if (prior) throw conflict();
    const created = await this.createIn(native, session, linked.create);
    if (created.status !== 'observed' || created.operation !== 'create' || created.revision !== 1) throw unavailable();
    const admission = conversationCommand('AiConversationTurnAdmissionDraft', { draftVersion: version,
      conversationId: created.conversationId, admissionKey: linked.admissionKey, expectedRevision: 1, request: linked.body });
    await this.associateRequestIn(native, session, admission, receipt);
    await this.check(session);
    return { draftVersion: version, conversationId: created.conversationId, admissionKey: linked.admissionKey };
  }
  /** Original linked-operation evidence only. No current-model admission,
   * new head/turn, task creation or repair is performed by recovery reads. */
  async requireReissuedRequestAssociation(db: LinkedReadDatabase, source: LinkedRequestSource,
    request: AiSceneRequestBody, receipt: AiSceneRequestReceiptDraft, operationKey: string,
    reference: AiConversationTurnReferenceDraft | null): Promise<void> {
    source = freezeOriginalInput(structuredClone(source)); request = freezeOriginalInput(structuredClone(request));
    receipt = freezeOriginalInput(structuredClone(receipt)); reference = freezeOriginalInput(structuredClone(reference));
    const session = await this.current(), linked = await this.linkedRequest(db, session, source, request, receipt, operationKey);
    if (!linked) { if (reference !== null) throw unavailable(); await this.check(session); return; }
    if (!reference) throw unavailable();
    const ref = conversationCommand('AiConversationTurnReferenceDraft', reference);
    if (ref.admissionKey !== linked.admissionKey || ref.conversationId === linked.predecessorId) throw unavailable();
    const operation = await db.aiConversationOperation.findFirst({ where: { ...this.owner(session), operationKey: linked.create.operationKey } });
    if (!operation || operation.operation !== 'create' || operation.conversationId !== ref.conversationId || operation.revision !== 1
      || operation.inputHash !== requestFingerprint({ operation: 'create', command: linked.create })) throw unavailable();
    const head = await this.linkedHead(db, session, ref.conversationId, receipt);
    if (!Number.isSafeInteger(head.revision) || head.revision < 2 || (head.coreAiBinding == null) !== (linked.capabilityPreset === undefined)
      || head.coreAiBinding != null && requestFingerprint(boundPreset(head.coreAiBinding)) !== requestFingerprint(linked.capabilityPreset)) throw unavailable();
    const turns = await db.aiConversationTurn.findMany({ where: { scopeId: session.scopeId, originalRequestId: receipt.inputRef }, take: 2 });
    const turn = turns.length === 1 ? turns[0] : undefined;
    if (!turn || turn.scopeId !== session.scopeId || turn.ownerId !== session.ownerId || turn.originalRequestId !== receipt.inputRef
      || turn.conversationId !== ref.conversationId || turn.admissionKey !== ref.admissionKey
      || turn.admissionRevision !== 1 || turn.inputHash !== requestFingerprint(linked.body) || turn.originalRequestKey !== receipt.requestKey
      || turn.capabilityCode !== receipt.sceneCode || turn.capabilityVersion !== receipt.sceneVersion) throw unavailable();
    await this.check(session);
  }
  async create(value: unknown): Promise<AiConversationOperationObservationDraft> {
    const command = conversationCommand('AiConversationCreateDraft', value), session = await this.current();
    let attempted = false;
    try {
      const result = await this.transaction(session, tx => this.createIn(tx, session, command, () => { attempted = true; }), 'new_work');
      await this.check(session);
      return result;
    } catch (error) {
      if (attempted) throw new AiOriginalRequestResultUnknownError();
      throw error;
    }
  }
  async mutate(value: unknown, operation: 'archive' | 'delete'): Promise<AiConversationOperationObservationDraft> {
    const command = conversationCommand('AiConversationMutationDraft', value), session = await this.current();
    if (!['archive', 'delete'].includes(operation)) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const inputHash = requestFingerprint({ operation, command });
    let attempted = false;
    try {
      const result = await this.transaction(session, async tx => {
        const key = { ...this.owner(session), operationKey: command.operationKey };
        const existing = await tx.aiConversationOperation.findFirst({ where: key });
        if (existing) { if (existing.inputHash !== inputHash) throw conflict(); await this.check(session); return this.operation(existing); }
        const row = await this.row(tx, session, command.conversationId);
        if (row.revision !== command.expectedRevision || row.revision >= 4294967294) throw conflict();
        const at = this.now(); await this.check(session);
        const changed = await tx.aiConversation.updateMany({ where: { ...this.owner(session), id: row.id, revision: row.revision, deletedAt: null },
          data: { revision: { increment: 1 }, status: operation === 'delete' ? 'deleted' : 'archived', updatedAt: at,
            ...(operation === 'delete' ? { deletedAt: at } : {}) } });
        if (changed.count !== 1) throw conflict(); attempted = true;
        const receipt = await tx.aiConversationOperation.create({ data: { ...key, conversationId: row.id, operation, inputHash,
          revision: row.revision + 1, createdAt: at } });
        await this.check(session); return this.operation(receipt);
      });
      await this.check(session); return result;
    } catch (error) { if (attempted) throw new AiOriginalRequestResultUnknownError(); throw error; }
  }
  /** Release only an observed terminal original task with no unresolved effect
   * or accounting hold. Timeout/absence/expiry never frees the conversation. */
  async releaseTurn(value: unknown): Promise<AiConversationOperationObservationDraft> {
    const command = conversationCommand('AiConversationMutationDraft', value), session = await this.current();
    const inputHash = requestFingerprint({ operation: 'release_turn', command });
    const key = { ...this.owner(session), operationKey: command.operationKey };
    const existing = await this.db.aiConversationOperation.findFirst({ where: key });
    if (existing) { if (existing.inputHash !== inputHash) throw conflict(); await this.check(session); return this.operation(existing); }
    let attempted = false;
    try {
      const result = await this.transaction(session, async tx => {
        // A competing same-key release can commit after the first receipt read.
        // Return that original fact before inspecting the now-changed head.
        const replay = await tx.aiConversationOperation.findFirst({ where: key });
        if (replay) { if (replay.inputHash !== inputHash) throw conflict(); await this.check(session); return this.operation(replay); }
        const row = await this.row(tx, session, command.conversationId);
        if (!row.activeTurnId || row.revision !== command.expectedRevision || row.revision >= 4294967294) throw conflict();
        const turn = await tx.aiConversationTurn.findFirst({ where: { ...this.owner(session), conversationId: row.id, id: row.activeTurnId } });
        if (!turn) throw unavailable();
        const before = await this.turn(turn);
        if (!before.task) throw unavailable();
        const taskId = before.task.taskId;
        const task = await tx.aiTask.findFirst({ where: { ...this.owner(session), id: taskId, ownerKind: 'USER', audience: 'OPERATOR',
          scopeKind: 'WORKSPACE', inputRef: turn.originalRequestId, archivedAt: null } });
        if (!task || !['SUCCEEDED', 'PARTIALLY_SUCCEEDED', 'FAILED', 'CANCELLED'].includes(task.status)
          || await aiTaskHasUnresolvedEffects(tx, session.scopeId, taskId, { tenantId: session.tenantId, workspaceId: session.workspaceId })) throw unavailable();
        await this.check(session);
        const changed = await tx.aiConversation.updateMany({ where: { ...this.owner(session), id: row.id, revision: row.revision,
          activeTurnId: turn.id, deletedAt: null }, data: { activeTurnId: null, revision: { increment: 1 }, updatedAt: this.now() } });
        if (changed.count !== 1) throw conflict(); attempted = true;
        const receipt = await tx.aiConversationOperation.create({ data: { ...key, conversationId: row.id, operation: 'release_turn',
          inputHash, revision: row.revision + 1, createdAt: this.now() } });
        await this.check(session); return this.operation(receipt);
      });
      await this.check(session); return result;
    } catch (error) { if (attempted) throw new AiOriginalRequestResultUnknownError(); throw error; }
  }
  /** Explicit closure of an admitted request that never created a Task. Does
   * not infer rollback from TTL; closure and the creation fence commit together. */
  async closeUnstarted(value: unknown): Promise<AiConversationUnstartedReceiptDraft> {
    const command = conversationCommand('AiConversationUnstartedCloseDraft', value), session = await this.current();
    const inputHash = requestFingerprint({ operation: 'close_unstarted', command });
    const key = { ...this.owner(session), operationKey: command.operationKey };
    const original = (row: Operation) => {
      if (row.operation !== 'close_unstarted' || row.inputHash !== inputHash || row.conversationId !== command.conversationId) throw conflict();
      return this.operation(row) as AiConversationUnstartedReceiptDraft;
    };
    let attempted = false;
    try {
      const result = await this.transaction(session, async tx => {
        // Task creation/upsert and retention take the scope first. Keep that
        // order before conversation/original locks to avoid a lock inversion.
        const scopes = await tx.$queryRaw<Array<{ id: string }>>(prismaRuntime.sql`SELECT id FROM ai_scopes WHERE id = ${session.scopeId}
          AND kind = 'workspace' AND "tenantId" = ${session.tenantId} AND "workspaceId" = ${session.workspaceId} FOR UPDATE`);
        if (scopes.length !== 1 || scopes[0].id !== session.scopeId) throw unavailable();
        await tx.$queryRaw(prismaRuntime.sql`SELECT id FROM ai_conversations WHERE "scopeId" = ${session.scopeId} AND "ownerId" = ${session.ownerId} AND id = ${command.conversationId} FOR UPDATE`);
        const replay = await tx.aiConversationOperation.findFirst({ where: key });
        if (replay) { await this.check(session); return original(replay); }
        const row = await this.row(tx, session, command.conversationId);
        if (row.revision !== command.expectedRevision || row.activeTurnId !== command.turnId || row.revision >= 4294967294) throw conflict();
        const turn = await tx.aiConversationTurn.findFirst({ where: { ...this.owner(session), conversationId: row.id, id: command.turnId,
          originalRequestId: command.originalInputRef } });
        if (!turn || turn.id !== command.turnId || turn.originalRequestId !== command.originalInputRef
          || turn.scopeId !== session.scopeId || turn.ownerId !== session.ownerId || turn.conversationId !== row.id
          || turn.capabilityCode !== row.capabilityCode) throw unavailable();
        await this.check(session);
        const closed = await this.originals.closeUnstartedCreation(tx, turn.originalRequestId, command.operationKey, () => { attempted = true; });
        if (closed.requestKey !== turn.originalRequestKey || closed.sceneCode !== turn.capabilityCode || closed.sceneVersion !== turn.capabilityVersion
          || closed.admissionHash !== null && closed.admissionHash !== turn.inputHash) throw conflict();
        const changed = await tx.aiConversation.updateMany({ where: { ...this.owner(session), id: row.id, revision: row.revision,
          activeTurnId: turn.id, deletedAt: null }, data: { activeTurnId: null, revision: { increment: 1 }, updatedAt: closed.closedAt } });
        if (changed.count !== 1) throw conflict();
        const receipt = await tx.aiConversationOperation.create({ data: { ...key, conversationId: row.id, operation: 'close_unstarted',
          inputHash, revision: row.revision + 1, createdAt: closed.closedAt } });
        await this.check(session); return original(receipt);
      });
      await this.check(session); return result;
    } catch (error) { if (attempted) throw new AiOriginalRequestResultUnknownError(); throw error; }
  }
  async list(value: unknown): Promise<AiConversationListResponseDraft> {
    const command = conversationCommand('AiConversationListDraft', value), session = await this.current();
    if (command.capabilityCode && !this.capabilities.includes(command.capabilityCode)) throw unavailable();
    // Filtering a client page loses matching history and can expose retired capabilities.
    // Keep the current registered set in the owned database query, including legacy lists.
    const reference = command.capabilityPreset;
    const where = { ...this.owner(session), status: command.status, deletedAt: null,
      capabilityCode: command.capabilityCode ?? { in: [...this.capabilities] }, ...(reference ? { AND: [
        { coreAiBinding: { path: ["coreId"], equals: reference.coreId } },
        { coreAiBinding: { path: ["presetId"], equals: reference.presetId } },
        { coreAiBinding: { path: ["templateVersion"], equals: reference.templateVersion } },
      ] } : {}) };
    const anchor = command.beforeId && await this.db.aiConversation.findFirst({ where: { ...where, id: command.beforeId }, select: { id: true, createdAt: true } });
    if (command.beforeId && !anchor) throw unavailable();
    const rows = await this.db.aiConversation.findMany({ where: { ...where, ...(anchor ? { OR: [{ createdAt: { lt: anchor.createdAt } },
      { createdAt: anchor.createdAt, id: { lt: anchor.id } }] } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: command.limit + 1 });
    await this.check(session);
    return { draftVersion: version, items: rows.slice(0, command.limit).map(row => this.summary(row, session)),
      nextBeforeId: rows.length > command.limit ? rows[command.limit - 1].id : null, coverage: 'page_not_total' };
  }
  private async turn(row: Turn): Promise<AiConversationTurnObservationDraft> {
    const reference = { draftVersion: AI_SCENE_REQUEST_DRAFT_VERSION, inputRef: row.originalRequestId };
    const closed = await this.originals.readCreationClosure(reference);
    if (closed) {
      if (closed.receipt.inputRef !== row.originalRequestId || closed.receipt.requestKey !== row.originalRequestKey
        || closed.receipt.sceneCode !== row.capabilityCode || closed.receipt.sceneVersion !== row.capabilityVersion
        || closed.material === 'retained' && requestFingerprint(closed.request) !== row.inputHash) throw unavailable();
      const where = { scopeId: row.scopeId, ownerId: row.ownerId, operationKey: closed.operationKey,
        conversationId: row.conversationId, operation: 'close_unstarted' };
      const receipt = await this.db.aiConversationOperation.findFirst({ where });
      if (!receipt || Object.entries(where).some(([key, value]) => receipt[key as keyof Operation] !== value)
        || !Number.isSafeInteger(receipt.revision) || receipt.revision > 4294967294
        || receipt.createdAt.getTime() !== closed.closedAt.getTime() || receipt.revision <= row.admissionRevision
        || receipt.inputHash !== requestFingerprint({ operation: 'close_unstarted', command: {
          draftVersion: AI_CONVERSATION_UNSTARTED_DRAFT_VERSION, conversationId: row.conversationId, operationKey: closed.operationKey,
          expectedRevision: receipt.revision - 1, turnId: row.id, originalInputRef: row.originalRequestId } })) throw unavailable();
      const after = await this.originals.readCreationClosure(reference);
      const latest = await this.db.aiConversationOperation.findFirst({ where });
      if (!after || after.operationKey !== closed.operationKey || after.closedAt.getTime() !== closed.closedAt.getTime()
        || after.material !== closed.material || requestFingerprint(after.receipt) !== requestFingerprint(closed.receipt)
        || !latest || Object.entries(where).some(([key, value]) => latest[key as keyof Operation] !== value)
        || latest.inputHash !== receipt.inputHash || latest.revision !== receipt.revision
        || latest.createdAt.getTime() !== receipt.createdAt.getTime()) throw conflict();
      return { admissionKey: row.admissionKey, turnId: row.id, originalRequestKey: row.originalRequestKey, requestHash: row.inputHash,
        capabilityCode: row.capabilityCode as AiSceneCode, capabilityVersion: row.capabilityVersion, createdAt: row.createdAt.toISOString(),
        automaticRetry: false, status: 'original_bound', original: reference, execution: 'not_inferred_from_association',
        material: closed.material, task: null, creation: 'permanently_closed', closeOperationKey: closed.operationKey };
    }
    const locator = await this.originals.readTaskLocator(reference);
    if (locator.receipt.state === 'revoked') throw denied();
    if (locator.receipt.inputRef !== row.originalRequestId || locator.receipt.requestKey !== row.originalRequestKey
      || locator.receipt.sceneCode !== row.capabilityCode || locator.receipt.sceneVersion !== row.capabilityVersion) throw unavailable();
    let quoteDeliverable: AiQuoteDeliverableDraft | undefined;
    if (locator.material === 'retained') {
      const original = await this.originals.readHistorical(reference);
      if (requestFingerprint(original.receipt) !== requestFingerprint(locator.receipt)
        || requestFingerprint(original.request) !== row.inputHash) throw unavailable();
      if (original.request.sceneCode === 'quote_clarification') quoteDeliverable = original.request.input.deliverable;
    }
    // Erasure has its own validated receipt and current task-read policy. It
    // attests only the original locator, never the missing body or a new grant.
    const common = { admissionKey: row.admissionKey, turnId: row.id, originalRequestKey: row.originalRequestKey, requestHash: row.inputHash,
      capabilityCode: row.capabilityCode as AiSceneCode, capabilityVersion: row.capabilityVersion, createdAt: row.createdAt.toISOString(), automaticRetry: false as const,
      status: 'original_bound' as const, original: reference, execution: 'not_inferred_from_association' as const };
    const receipt = locator.task;
    if (locator.material === 'erased') {
      if (receipt.state !== 'observed') throw unavailable();
      return { ...common, material: 'erased', task: { taskId: receipt.taskId, runId: receipt.runId } };
    }
    return { ...common, material: 'retained', ...(quoteDeliverable === undefined ? {} : { quoteDeliverable }),
      task: receipt.state === 'observed' ? { taskId: receipt.taskId, runId: receipt.runId } : null };
  }
  async read(value: unknown): Promise<AiConversationObservationDraft> {
    const command = conversationCommand('AiConversationReferenceDraft', value), session = await this.current();
    const row = await this.row(this.db, session, command.conversationId);
    const turn = row.activeTurnId ? await this.db.aiConversationTurn.findFirst({ where: { ...this.owner(session), conversationId: row.id, id: row.activeTurnId } }) : null;
    if (row.activeTurnId && !turn) throw unavailable();
    const currentTurn = turn ? await this.turn(turn) : null;
    let closedTurn: AiConversationObservationDraft['closedTurn'];
    if (command.includeClosedTurn && row.status === 'active' && !turn && row.revision >= 3) {
      const history = { ...this.owner(session), conversationId: row.id };
      const previous = await this.db.aiConversationTurn.findFirst({ where: { ...history, admissionRevision: row.revision - 2 } });
      const closure = await this.db.aiConversationOperation.findFirst({ where: { ...history, revision: row.revision, operation: { in: ['release_turn', 'close_unstarted'] } } });
      if (previous && closure) {
        const unstarted = closure.operation === 'close_unstarted';
        const command = { draftVersion: unstarted ? AI_CONVERSATION_UNSTARTED_DRAFT_VERSION : version, conversationId: row.id,
          operationKey: closure.operationKey, expectedRevision: row.revision - 1, ...(unstarted ? { turnId: previous.id, originalInputRef: previous.originalRequestId } : {}) };
        if (closure.inputHash !== requestFingerprint({ operation: closure.operation, command })) throw unavailable();
        closedTurn = { operationKey: closure.operationKey, turnId: previous.id, admissionKey: previous.admissionKey,
          originalInputRef: previous.originalRequestId, requestHash: previous.inputHash };
      }
    }
    const after = await this.row(this.db, session, row.id);
    if (row.revision !== after.revision) throw conflict(); await this.check(session);
    return { draftVersion: version, ...this.summary(row, session), currentTurn, ...(closedTurn ? { closedTurn } : {}), taskCancellation: 'separate_original_operation', businessRecords: 'not_modified' };
  }
  async turns(value: unknown): Promise<AiConversationTurnPageDraft> {
    const command = conversationCommand('AiConversationTurnListDraft', value), session = await this.current();
    const row = await this.row(this.db, session, command.conversationId);
    const where = { ...this.owner(session), conversationId: row.id };
    const anchor = command.beforeId && await this.db.aiConversationTurn.findFirst({ where: { ...where, id: command.beforeId }, select: { id: true, admissionRevision: true } });
    if (command.beforeId && !anchor) throw unavailable();
    const turns = await this.db.aiConversationTurn.findMany({ where: { ...where, ...(anchor ? { OR: [{ admissionRevision: { lt: anchor.admissionRevision } },
      { admissionRevision: anchor.admissionRevision, id: { lt: anchor.id } }] } : {}) }, orderBy: [{ admissionRevision: 'desc' }, { id: 'desc' }], take: command.limit + 1 });
    const items = [];
    for (const turn of turns.slice(0, command.limit)) items.push(await this.turn(turn));
    const after = await this.row(this.db, session, row.id); if (row.revision !== after.revision) throw conflict(); await this.check(session);
    return { draftVersion: version, conversationId: row.id, items, nextBeforeId: turns.length > command.limit ? turns[command.limit - 1].id : null,
      coverage: 'page_not_total', execution: 'not_started_by_read' };
  }
  /** Internal context locator only. Sequence comes from immutable admission
   * revisions, never UUID ordering. Overflow is explicit; no earlier constraint
   * is silently dropped. Body/Task permissions still belong to original readers. */
  async readContextHistory(value: unknown, limit = 8) {
    const original = originalRequestReferenceSchema.safeParse(structuredClone(value));
    if (!original.success || !Number.isSafeInteger(limit) || limit < 1 || limit > 8)
      throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const session = await this.current(), owner = this.owner(session);
    const matches = await this.db.aiConversationTurn.findMany({ where: { ...owner, originalRequestId: original.data.inputRef }, take: 2 });
    if (!matches.length) { await this.check(session); return undefined; }
    if (matches.length !== 1) throw unavailable();
    const target = matches[0], conversation = await this.row(this.db, session, target.conversationId);
    if (!Number.isSafeInteger(conversation.revision) || conversation.revision < 1 || conversation.revision > 4294967294) throw unavailable();
    const metadata = (turn: Turn) => {
      const id = (input: unknown) => typeof input === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(input);
      if (turn.scopeId !== session.scopeId || turn.ownerId !== session.ownerId || turn.conversationId !== conversation.id
        || turn.capabilityCode !== conversation.capabilityCode || !id(turn.id) || !id(turn.admissionKey)
        || !id(turn.originalRequestKey) || !id(turn.capabilityVersion) || !/^[a-f0-9]{64}$/u.test(turn.inputHash)
        || !Number.isSafeInteger(turn.admissionRevision) || turn.admissionRevision < 1 || turn.admissionRevision >= conversation.revision
        || !(turn.createdAt instanceof Date) || !Number.isFinite(turn.createdAt.getTime()) || turn.createdAt > this.now()) throw unavailable();
      const reference = originalRequestReferenceSchema.safeParse({ draftVersion: AI_SCENE_REQUEST_DRAFT_VERSION, inputRef: turn.originalRequestId });
      if (!reference.success) throw unavailable();
      return { turnId: turn.id, admissionRevision: turn.admissionRevision, admissionKey: turn.admissionKey,
        original: reference.data, originalRequestKey: turn.originalRequestKey, requestHash: turn.inputHash,
        capabilityCode: turn.capabilityCode as AiSceneCode, capabilityVersion: turn.capabilityVersion,
        createdAt: turn.createdAt.toISOString() };
    };
    const selected = metadata(target);
    if (target.originalRequestId !== original.data.inputRef) throw unavailable();
    const prior = await this.db.aiConversationTurn.findMany({ where: { ...owner, conversationId: conversation.id,
      admissionRevision: { lt: target.admissionRevision } }, orderBy: [{ admissionRevision: 'asc' }, { id: 'asc' }], take: limit + 1 });
    if (prior.length > limit) throw Object.assign(unavailable(), {
      reason: 'history_limit_exceeded', nextAction: 'narrow_goal_or_new_conversation' });
    const earlier = [];
    let previous = 0;
    for (const turn of prior) {
      const item = metadata(turn);
      if (item.admissionRevision <= previous || item.admissionRevision >= target.admissionRevision
        || item.capabilityVersion !== selected.capabilityVersion || item.createdAt > selected.createdAt)
        throw unavailable();
      previous = item.admissionRevision;
      earlier.push({ ...item, observation: await this.turn(turn) });
    }
    const observation = await this.turn(target), after = await this.row(this.db, session, conversation.id);
    const currentTarget = await this.db.aiConversationTurn.findFirst({ where: { ...owner, conversationId: conversation.id, id: target.id } });
    if (!currentTarget || requestFingerprint(metadata(currentTarget)) !== requestFingerprint(selected)
      || after.revision !== conversation.revision || after.status !== conversation.status || after.activeTurnId !== conversation.activeTurnId)
      throw conflict();
    await this.check(session);
    return freezeOriginalInput({ session, conversation: { id: conversation.id, revision: conversation.revision,
      status: conversation.status as 'active' | 'archived', activeTurnId: conversation.activeTurnId },
      target: { ...selected, observation }, earlier });
  }
  async readAdmission(value: unknown): Promise<AiConversationAdmissionResponseDraft> {
    const command = conversationCommand('AiConversationTurnReferenceDraft', value), session = await this.current();
    const row = await this.row(this.db, session, command.conversationId);
    const turn = await this.db.aiConversationTurn.findFirst({ where: { ...this.owner(session), conversationId: row.id, admissionKey: command.admissionKey } });
    const result = turn ? await this.turn(turn) : null;
    const rejection = await this.modelRejection(this.db, session, row.id, command.admissionKey);
    if (rejection && turn) throw unavailable();
    const after = await this.row(this.db, session, row.id); if (row.revision !== after.revision) throw conflict(); await this.check(session);
    return { draftVersion: version, conversationId: row.id, admissionKey: command.admissionKey, result,
      absence: 'not_proof_of_no_commit' as const, retryable: false as const,
      ...(rejection ? { rejection: { kind: 'model_selection' as const, requestHash: rejection.inputHash,
        expectedRevision: rejection.revision, admission: 'permanently_rejected' as const,
        task: 'not_created_from_this_admission' as const, nextAction: 'refresh_models_and_select' as const } } : {}) };
  }
  /** Fixed existing artifact reader supplied by server composition. Recheck the
   * original admission after it returns; no execution or reader name from wire. */
  async modelResult(value: unknown, reader: { readModelResult(value: unknown): Promise<unknown> },
    signal = new AbortController().signal): Promise<AiConversationModelResultResponseDraft> {
    const command = conversationCommand('AiConversationModelResultReadDraft', value);
    if (signal.aborted) throw denied();
    const session = await this.current();
    const read = createOriginalConversationResultRead({
      assertCurrent: () => this.check(session), readAdmission: reference => this.readAdmission(reference),
      readModelResult: async reference => validateAiSceneModelObservation(await reader.readModelResult(reference))
    });
    return read(command, signal);
  }
  /** The original admission CAS, model refusal fence and turn association are
   * shared by normal sends and explicit linked requests. No Task is created. */
  private async associateRequestIn(tx: Prisma.TransactionClient, session: Session, command: AiConversationTurnAdmissionDraft,
    receipt: AiSceneRequestReceiptDraft) {
    const inputHash = requestFingerprint(command.request);
    if (receipt.sceneCode !== command.request.sceneCode) throw conflict();
    if (command.request.modelSelection) await this.lockHead(tx, session, command.conversationId);
    const refusal = await this.modelRejection(tx, session, command.conversationId, command.admissionKey);
    if (refusal) {
      if (refusal.inputHash !== inputHash || refusal.revision !== command.expectedRevision) throw conflict();
      throw new AiModelAdmissionRejectedError();
    }
    const current = await this.row(tx, session, command.conversationId);
    const existing = await tx.aiConversationTurn.findFirst({ where: { ...this.owner(session), conversationId: current.id, admissionKey: command.admissionKey } });
    if (existing) {
      if (existing.inputHash !== inputHash || existing.admissionRevision !== command.expectedRevision || existing.originalRequestId !== receipt.inputRef
        || existing.originalRequestKey !== receipt.requestKey || existing.capabilityCode !== receipt.sceneCode || existing.capabilityVersion !== receipt.sceneVersion) throw conflict();
      await this.check(session); return;
    }
    if (current.capabilityCode !== receipt.sceneCode || current.status !== 'active' || current.revision !== command.expectedRevision
      || current.activeTurnId || current.revision >= 4294967294) throw conflict();
    await requireConversationBindingIn(tx, { ...session, conversationId: current.id,
      sceneCode: receipt.sceneCode, sceneVersion: receipt.sceneVersion }, this.input.transactions?.coreConversationBindings);
    if (command.request.modelSelection) {
      const bindings = this.input.transactions?.coreConversationBindings;
      if (!bindings || typeof bindings.assertModelSelectionIn !== 'function') throw unavailable();
      await bindings.assertModelSelectionIn(tx, { ...session, conversationId: current.id,
        sceneCode: receipt.sceneCode, sceneVersion: receipt.sceneVersion }, command.request.modelSelection);
    }
    if (command.request.attachments) {
      const admission = this.input.attachmentAdmission;
      if (!hasRentalBusinessTenantFence() || typeof admission?.assertIn !== 'function') throw unavailable();
      const capability = conversationFileCapability(session, current);
      if (capability.sceneCode !== receipt.sceneCode || capability.sceneVersion !== receipt.sceneVersion) throw conflict();
      const owner = Object.freeze({ tenantId: session.tenantId, workspaceId: session.workspaceId,
        scopeId: session.scopeId, ownerId: session.ownerId, conversationId: current.id, admissionKey: command.admissionKey,
        expectedRevision: command.expectedRevision, capabilityBinding: capability.digest });
      await admission.assertIn(tx, owner, freezeOriginalInput(capability), freezeOriginalInput(command.request));
      await assertConversationDraftAttachmentsIn(tx, owner, command.request.attachments);
    }
    const id = randomUUID(), at = this.now(); await this.check(session);
    const changed = await tx.aiConversation.updateMany({ where: { ...this.owner(session), id: current.id, status: 'active',
      revision: command.expectedRevision, activeTurnId: null, deletedAt: null }, data: { activeTurnId: id, revision: { increment: 1 }, updatedAt: at } });
    if (changed.count !== 1) throw conflict();
    await tx.aiConversationTurn.create({ data: { ...this.owner(session), id, conversationId: current.id, admissionKey: command.admissionKey,
      admissionRevision: command.expectedRevision, inputHash, originalRequestId: receipt.inputRef, originalRequestKey: receipt.requestKey,
      capabilityCode: receipt.sceneCode, capabilityVersion: receipt.sceneVersion, createdAt: at } });
    await this.check(session);
  }
  async admit(value: unknown): Promise<AiConversationAdmissionResponseDraft> {
    const command = conversationCommand('AiConversationTurnAdmissionDraft', value), session = await this.current();
    const row = await this.row(this.db, session, command.conversationId);
    if (row.capabilityCode !== command.request.sceneCode) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const inputHash = requestFingerprint(command.request);
    const prior = await this.db.aiConversationTurn.findFirst({ where: { ...this.owner(session), conversationId: row.id, admissionKey: command.admissionKey } });
    if (prior) {
      if (prior.inputHash !== inputHash || prior.admissionRevision !== command.expectedRevision) throw conflict();
      return this.readAdmission({ draftVersion: version, conversationId: row.id, admissionKey: command.admissionKey });
    }
    const rejected = await this.modelRejection(this.db, session, row.id, command.admissionKey);
    if (rejected) {
      if (rejected.inputHash !== inputHash || rejected.revision !== command.expectedRevision) throw conflict();
      return this.readAdmission({ draftVersion: version, conversationId: row.id, admissionKey: command.admissionKey });
    }
    if (row.status !== 'active' || row.revision !== command.expectedRevision || row.activeTurnId || row.revision >= 4294967294) throw conflict();
    if (command.request.attachments && (!hasRentalBusinessTenantFence()
      || typeof this.input.attachmentAdmission?.assertIn !== 'function')) throw unavailable();
    // Fast rejection when the Client exposes the binding. The native check below
    // also reads stored metadata, including fields omitted by a stale Client.
    if (Reflect.get(row, 'coreAiBinding') != null && !this.input.transactions?.coreConversationBindings) throw unavailable();
    if (this.input.transactions?.coreConversationBindings && !command.request.modelSelection)
      throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    if (command.request.modelSelection && !this.input.transactions?.coreConversationBindings) throw unavailable();
    if (command.request.modelSelection) {
      const bindings = this.input.transactions?.coreConversationBindings;
      if (!bindings || typeof bindings.assertModelSelectionIn !== 'function') throw unavailable();
      let writingRejection = false;
      let disposition: 'ready' | 'recorded';
      try {
        disposition = await this.transaction(session, async native => {
          // Both a durable refusal and original association serialize on this
          // same head. Another same-key request cannot cross a committed refusal.
          await this.lockHead(native, session, row.id);
          const existing = await native.aiConversationTurn.findFirst({ where: { ...this.owner(session), conversationId: row.id,
            admissionKey: command.admissionKey } });
          if (existing) {
            if (existing.inputHash !== inputHash || existing.admissionRevision !== command.expectedRevision) throw conflict();
            return 'recorded';
          }
          const refusal = await this.modelRejection(native, session, row.id, command.admissionKey);
          if (refusal) {
            if (refusal.inputHash !== inputHash || refusal.revision !== command.expectedRevision) throw conflict();
            return 'recorded';
          }
          const head = await this.row(native, session, row.id);
          if (head.status !== 'active' || head.revision !== command.expectedRevision || head.activeTurnId) throw conflict();
          const rules = this.input.creationRules.filter(rule => rule.sceneCode === command.request.sceneCode && rule.audiences.includes('operator'));
          if (rules.length !== 1) throw unavailable();
          try { await bindings.assertModelSelectionIn(native, { ...session, conversationId: head.id,
            sceneCode: command.request.sceneCode, sceneVersion: rules[0].sceneVersion }, command.request.modelSelection!); }
          catch (error) {
            if (!(error instanceof AiTaskRepositoryError) || error.code !== 'AI_REVISION_CONFLICT') throw error;
            await this.check(session); writingRejection = true;
            await native.aiConversationOperation.create({ data: { ...this.owner(session), conversationId: head.id,
              operationKey: modelAdmissionRejectionKey(head.id, command.admissionKey), operation: 'reject_model',
              inputHash, revision: command.expectedRevision, createdAt: this.now() } });
            return 'recorded';
          }
          return 'ready';
        }, 'new_work');
      } catch (error) {
        if (writingRejection) throw new AiOriginalRequestResultUnknownError();
        throw error;
      }
      if (disposition === 'recorded') {
        try { return await this.readAdmission({ draftVersion: version, conversationId: row.id, admissionKey: command.admissionKey }); }
        catch { throw new AiOriginalRequestResultUnknownError(); }
      }
    }
    const requestKey = `conversation:${requestFingerprint({ ...this.owner(session), conversationId: row.id, admissionKey: command.admissionKey })}`;
    try { await this.originals.saveConversation({ draftVersion: AI_SCENE_REQUEST_DRAFT_VERSION, requestKey, ...command.request },
      (tx, receipt) => this.associateRequestIn(tx, session, command, receipt)); } catch (error) {
      if (!(error instanceof AiModelAdmissionRejectedError)) throw error;
      // The refusal is its original committed record; rollback/error alone
      // never releases a journal. Read that exact record before returning it.
      try { return await this.readAdmission({ draftVersion: version, conversationId: row.id, admissionKey: command.admissionKey }); }
      catch { throw new AiOriginalRequestResultUnknownError(); }
    }
    // A read failure after the atomic request/admission commit is unknown, not
    // a safe-to-replace send. Creating its Task remains an explicit next step.
    try { return await this.readAdmission({ draftVersion: version, conversationId: row.id, admissionKey: command.admissionKey }); }
    catch { throw new AiOriginalRequestResultUnknownError(); }
  }
}
