/** The composer retains original upload locators in memory. Provider URLs
 * are used only by the active transfer and are never kept with the draft. */
import { AI_CONVERSATION_FILE_SCHEMAS, AI_TASK_ATTACHMENT_LIMIT, type AiConversationFileDraft,
  type AiConversationFileReceipt, type AiConversationOriginalFilesObservationDraft,
  type AiTaskAttachmentReferenceDraft } from '@rental-os/platform-contracts/ai-original-result';
import type { PlatformAgentChatProps } from '@rental-os/platform-admin/application';
import type { AiConversationDraftFilesApi } from '../api/aiConversationDraftFiles';
import { originalEvidencePutTarget } from '../../orders/original-exchange-inspection-media';

type DraftFields = ReturnType<NonNullable<PlatformAgentChatProps['contextDraft']>['read']>;
const fileLimit = AI_CONVERSATION_FILE_SCHEMAS.AiConversationFileBeginDraft.properties?.sizeBytes?.maximum;
export const draftAttachmentMaxBytes = typeof fileLimit === 'number' ? fileLimit : 0;
export type DraftAttachmentAction = 'upload' | 'check' | 'recover';
type Observation = AiConversationFileReceipt['status'];
export type DraftAttachment = { uploadKey: string; fileName: string; mimeType: string; sizeBytes: number; file?: File;
  attempt?: 'begin' | 'put' | 'complete'; observed?: Observation; sessionId?: string; fileAssetId?: string;
  reference?: AiTaskAttachmentReferenceDraft; boundToOriginal?: true };
export type DraftAttachments = { scope?: AiConversationFileDraft; items: readonly DraftAttachment[] };

// A late refusal can retire the exact row even after the draft is parked. A
// fresh original read replaces the row, and clearing the draft releases it.
const withdrawnReceipts = new WeakSet<DraftAttachment>();
const receiptListeners = new Set<() => void>();
export function subscribeDraftAttachmentReceipts(listener: () => void) {
  receiptListeners.add(listener);
  return () => { receiptListeners.delete(listener); };
}
export function withdrawDraftAttachmentReceipt(item: DraftAttachment) {
  if (withdrawnReceipts.has(item)) return;
  withdrawnReceipts.add(item);
  receiptListeners.forEach(listener => listener());
}
export const draftAttachmentReceiptWithdrawn = (item: DraftAttachment) => withdrawnReceipts.has(item);

export function readDraftAttachments(value: DraftFields, scene: string | undefined): DraftAttachments | undefined {
  return scene && value?.scene === scene ? value.draftAttachments as DraftAttachments | undefined : undefined;
}

export function writeDraftAttachments(value: DraftFields, scene: string, draft: DraftAttachments): DraftFields {
  const fields = value?.scene === scene ? value : undefined;
  if (draft.items.length) return { ...fields, scene, draftAttachments: draft.items.some(item => item.attempt)
    ? draft : { items: draft.items } };
  const { draftAttachments: _removed, scene: _scene, ...rest } = fields ?? {};
  return Object.keys(rest).length ? { scene, ...rest } : undefined;
}

export function addDraftAttachments(existing: readonly DraftAttachment[], files: readonly File[], key: () => string) {
  if (existing.length + files.length > AI_TASK_ATTACHMENT_LIMIT) throw Error('AI_DRAFT_FILE_LIMIT');
  return [...existing, ...files.map(file => {
    const fileName = file.name.trim();
    if (!fileName || fileName.length > 180 || /[\\/\u0000-\u001f\u007f]/u.test(fileName) || !file.type || file.type.length > 127
      || file.size < 1 || file.size > draftAttachmentMaxBytes) throw Error('AI_DRAFT_FILE_INVALID');
    return { uploadKey: key(), fileName, mimeType: file.type, sizeBytes: file.size, file };
  })];
}

const hasOriginalCompletion = (item: DraftAttachment) => Boolean(item.reference || item.boundToOriginal);

export const canUploadDraftAttachment = (item: DraftAttachment) => Boolean(item.file && !hasOriginalCompletion(item) && !draftAttachmentReceiptWithdrawn(item)
  && (!item.attempt || item.attempt === 'begin' && item.observed === 'pending_upload'));

export const canPrepareFailedDraftAttachment = (item: DraftAttachment): item is DraftAttachment & { file: File } =>
  Boolean(item.file && item.attempt && item.observed === 'failed' && !hasOriginalCompletion(item) && !draftAttachmentReceiptWithdrawn(item));

export const canRecoverDraftAttachment = (item: DraftAttachment): item is DraftAttachment & { sessionId: string } =>
  Boolean(item.attempt && item.sessionId && item.observed === 'freeze_pending' && !hasOriginalCompletion(item)
    && !draftAttachmentReceiptWithdrawn(item));

/** Removing a row and clearing a draft share the same original-receipt fence.
 * A stopped transfer must not discard its only upload key/session locator. */
export function draftAttachmentNeedsReconciliation(item: DraftAttachment) {
  const settled = item.observed === 'completed'
    || !hasOriginalCompletion(item) && (item.observed === 'expired' || item.observed === 'failed');
  return Boolean(item.attempt && (draftAttachmentReceiptWithdrawn(item) || !settled));
}

/** The original turn proves completion only for the rows it actually binds.
 * File names alone cannot settle an unobserved upload. */
export function observeBoundDraftAttachments(draft: DraftAttachments, files: AiConversationOriginalFilesObservationDraft['files']) {
  const withdrawn: DraftAttachment[] = [];
  const items = draft.items.map(item => {
    if (!item.attempt) return item;
    const bound = files.find(file => file.reference.uploadSessionId === item.sessionId || file.reference.fileAssetId === item.fileAssetId);
    if (!bound || bound.reference.uploadSessionId !== item.sessionId || bound.reference.fileAssetId !== item.fileAssetId
      || bound.fileName !== item.fileName || bound.mimeType !== item.mimeType || bound.sizeBytes !== item.sizeBytes
      || item.reference && item.reference.contentHash !== bound.reference.contentHash) {
      if (bound || item.boundToOriginal) withdrawn.push(item);
      return item;
    }
    // A new authorized read owns its own row. A late refusal of an earlier
    // check can only withdraw the older observation.
    return { ...item, observed: 'completed' as const, boundToOriginal: true as const, reference: bound.reference, file: undefined };
  });
  return { draft: items.some((item, index) => item !== draft.items[index]) ? { ...draft, items } : draft, withdrawn };
}

type FileOperation = { api: AiConversationDraftFilesApi; action: DraftAttachmentAction; scope: AiConversationFileDraft;
  item: DraftAttachment; signal: AbortSignal; update(previous: DraftAttachment, value: DraftAttachment): void };

export async function operateDraftAttachment({ api, action, scope, item, signal, update }: FileOperation) {
  const advance = (next: DraftAttachment) => { signal.throwIfAborted(); update(item, next); item = next; };
  const observe = (receipt: AiConversationFileReceipt) => {
    if (receipt.status === 'not_observed') {
      advance({ ...item, observed: receipt.status });
      return;
    }
    if (receipt.fileName !== item.fileName || receipt.mimeType !== item.mimeType || receipt.sizeBytes !== item.sizeBytes
      || item.sessionId && item.sessionId !== receipt.sessionId || item.fileAssetId && item.fileAssetId !== receipt.fileAssetId
      || item.reference && receipt.status === 'completed' && item.reference.contentHash !== receipt.reference.contentHash) {
      withdrawDraftAttachmentReceipt(item);
      throw Error('AI_REVISION_CONFLICT');
    }
    advance({ ...item, sessionId: receipt.sessionId, fileAssetId: receipt.fileAssetId, observed: receipt.status,
      file: receipt.status === 'completed' || receipt.status === 'expired' ? undefined : item.file,
      // A later uncertain status still carries the original checksum for comparison.
      reference: receipt.status === 'completed' ? receipt.reference : item.reference });
  };
  const read = () => api.read({ ...scope, ...(item.sessionId ? { sessionId: item.sessionId } : { uploadKey: item.uploadKey }) }, signal);

  if (action === 'check') {
    if (!item.attempt) throw Error('AI_INVALID_INPUT');
    observe(await read());
    return;
  }
  if (action === 'recover') {
    if (!canRecoverDraftAttachment(item)) throw Error('AI_RESULT_UNKNOWN');
    const { sessionId } = item;
    advance({ ...item, attempt: 'complete', observed: undefined });
    const receipt = await api.complete({ ...scope, sessionId, recover: true }, signal);
    observe(receipt);
    if (receipt.status !== 'completed') throw Error('AI_RESULT_UNKNOWN');
    return;
  }

  const file = item.file;
  if (!file || !canUploadDraftAttachment(item)) throw Error('AI_RESULT_UNKNOWN');
  // A resumed begin uses the already-observed original session and a fresh
  // URL. It is allowed only while this browser has never tried its PUT.
  const resuming = item.attempt === 'begin';
  advance({ ...item, attempt: 'begin', observed: undefined });
  const receipt = resuming ? await read() : await api.begin({ ...scope, uploadKey: item.uploadKey,
    fileName: item.fileName, mimeType: item.mimeType, sizeBytes: item.sizeBytes }, signal);
  observe(receipt);
  if (receipt.status === 'completed') return;
  if (receipt.status !== 'pending_upload' || Date.parse(receipt.expiresAt) <= Date.now()) throw Error('AI_RESULT_UNKNOWN');
  const target = originalEvidencePutTarget(receipt.uploadUrl, receipt.uploadHeaders, item.mimeType);
  advance({ ...item, attempt: 'put', observed: undefined });
  const uploaded = await fetch(target.url, { method: 'PUT', body: file, headers: target.headers, signal,
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
  if (!uploaded.ok) throw Error('AI_RESULT_UNKNOWN');
  advance({ ...item, attempt: 'complete' });
  const completed = await api.complete({ ...scope, sessionId: receipt.sessionId }, signal);
  observe(completed);
  if (completed.status !== 'completed') throw Error('AI_RESULT_UNKNOWN');
}
