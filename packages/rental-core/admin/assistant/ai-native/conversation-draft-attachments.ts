/** The composer retains original upload locators in memory. Provider URLs
 * are used only by the active transfer and are never kept with the draft. */
import { AI_CONVERSATION_FILE_SCHEMAS, AI_TASK_ATTACHMENT_LIMIT, type AiConversationFileDraft,
  type AiConversationFileReceipt, type AiTaskAttachmentReferenceDraft } from '@rental-os/platform-contracts/ai-original-result';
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
  checksum?: string; reference?: AiTaskAttachmentReferenceDraft };
export type DraftAttachments = { scope?: AiConversationFileDraft; items: readonly DraftAttachment[] };

export function readDraftAttachments(value: DraftFields, scene: string | undefined): DraftAttachments | undefined {
  return scene && value?.scene === scene ? value.draftAttachments as DraftAttachments | undefined : undefined;
}

export function writeDraftAttachments(value: DraftFields, scene: string, draft: DraftAttachments): DraftFields {
  const fields = value?.scene === scene ? value : undefined;
  if (draft.items.length) return { ...fields, scene, draftAttachments: draft };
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

export const canUploadDraftAttachment = (item: DraftAttachment) => Boolean(item.file
  && (!item.attempt || item.attempt === 'begin' && item.observed === 'pending_upload'));

/** Removing a row and clearing a draft share the same original-receipt fence.
 * A stopped transfer must not discard its only upload key/session locator. */
export const draftAttachmentNeedsReconciliation = (item: DraftAttachment) => Boolean(item.attempt
  && item.observed !== 'completed' && item.observed !== 'expired' && item.observed !== 'failed');

type FileOperation = { api: AiConversationDraftFilesApi; action: DraftAttachmentAction; scope: AiConversationFileDraft;
  item: DraftAttachment; signal: AbortSignal; update(previous: DraftAttachment, value: DraftAttachment): void };

export async function operateDraftAttachment({ api, action, scope, item, signal, update }: FileOperation) {
  const advance = (next: DraftAttachment) => { signal.throwIfAborted(); update(item, next); item = next; };
  const observe = (receipt: AiConversationFileReceipt) => {
    if (receipt.status === 'not_observed') {
      advance({ ...item, observed: receipt.status, reference: undefined });
      return;
    }
    if (receipt.fileName !== item.fileName || receipt.mimeType !== item.mimeType || receipt.sizeBytes !== item.sizeBytes
      || receipt.status === 'completed' && item.checksum && receipt.reference.contentHash !== item.checksum
      || item.sessionId && item.sessionId !== receipt.sessionId || item.fileAssetId && item.fileAssetId !== receipt.fileAssetId)
      throw Error('AI_REVISION_CONFLICT');
    advance({ ...item, sessionId: receipt.sessionId, fileAssetId: receipt.fileAssetId, observed: receipt.status,
      file: receipt.status === 'pending_upload' || receipt.status === 'upload_unavailable' ? item.file : undefined,
      reference: receipt.status === 'completed' ? receipt.reference : undefined });
  };
  const read = () => api.read({ ...scope, ...(item.sessionId ? { sessionId: item.sessionId } : { uploadKey: item.uploadKey }) }, signal);

  if (action === 'check') {
    if (!item.attempt) throw Error('AI_INVALID_INPUT');
    advance({ ...item, observed: undefined, reference: undefined });
    observe(await read());
    return;
  }
  if (action === 'recover') {
    const sessionId = item.sessionId;
    if (!sessionId || item.observed !== 'freeze_pending') throw Error('AI_RESULT_UNKNOWN');
    advance({ ...item, attempt: 'complete', observed: undefined, reference: undefined });
    const receipt = await api.complete({ ...scope, sessionId, recover: true, ...(item.checksum && { checksum: item.checksum }) }, signal);
    observe(receipt);
    if (receipt.status !== 'completed') throw Error('AI_RESULT_UNKNOWN');
    return;
  }

  const file = item.file;
  if (!file || !canUploadDraftAttachment(item)) throw Error('AI_RESULT_UNKNOWN');
  // 首次请求前固定用户选中的字节。即使 PUT 或完成应答失联，仍能核对原文件。
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
  const checksum = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  if (item.checksum && item.checksum !== checksum) throw Error('AI_REVISION_CONFLICT');
  // A resumed begin uses the already-observed original session and a fresh
  // URL. It is allowed only while this browser has never tried its PUT.
  const resuming = item.attempt === 'begin';
  advance({ ...item, checksum, attempt: 'begin', observed: undefined, reference: undefined });
  const receipt = resuming ? await read() : await api.begin({ ...scope, uploadKey: item.uploadKey,
    fileName: item.fileName, mimeType: item.mimeType, sizeBytes: item.sizeBytes }, signal);
  observe(receipt);
  if (receipt.status === 'completed') return;
  if (receipt.status !== 'pending_upload' || Date.parse(receipt.expiresAt) <= Date.now()) throw Error('AI_RESULT_UNKNOWN');
  const target = originalEvidencePutTarget(receipt.uploadUrl, receipt.uploadHeaders, item.mimeType);
  advance({ ...item, attempt: 'put', observed: undefined, file: undefined });
  const uploaded = await fetch(target.url, { method: 'PUT', body: file, headers: target.headers, signal,
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer' });
  if (!uploaded.ok) throw Error('AI_RESULT_UNKNOWN');
  advance({ ...item, attempt: 'complete' });
  const completed = await api.complete({ ...scope, sessionId: receipt.sessionId, checksum }, signal);
  observe(completed);
  if (completed.status !== 'completed') throw Error('AI_RESULT_UNKNOWN');
}
