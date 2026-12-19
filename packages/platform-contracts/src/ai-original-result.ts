/** Original result locators are transport-neutral. They carry no requester, scope or authority. */
import { leafClosed, leafEnum, leafId, leafInt, leafList, leafText, leafTime } from './ai-leaf-schema';
import { validateAiLeafSchemaValue } from './ai-leaf-schema-validation';
import { AI_TASK_STATUSES_DRAFT, AI_STEP_STATUSES_DRAFT, type AiTaskStatusDraft, type AiStepStatusDraft } from './ai-task';

export const AI_CONVERSATION_DRAFT_VERSION = 'ain-conversation-draft-2' as const;
export const AI_SCENE_REQUEST_DRAFT_VERSION = 'ain-scene-request-draft-1' as const;

export interface AiConversationReferenceDraft { draftVersion: typeof AI_CONVERSATION_DRAFT_VERSION; conversationId: string }
export interface AiConversationTurnReferenceDraft extends AiConversationReferenceDraft { admissionKey: string }
/** An attachment locates one completed upload and its exact frozen content.
 * Scope, upload ownership and transfer permission are verified by the host. */
export interface AiTaskAttachmentReferenceDraft {
  fileAssetId: string;
  uploadSessionId: string;
  contentHash: string;
}
export const AI_TASK_ATTACHMENT_LIMIT = 4;
const attachmentUuid = '^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$(?![\\s\\S])';
const attachmentAssetId = '^file_[a-f0-9]{12}4[a-f0-9]{3}[89ab][a-f0-9]{15}$(?![\\s\\S])';
const attachmentHash = '^[a-f0-9]{64}$(?![\\s\\S])';
const attachmentReference = leafClosed({
  fileAssetId: { type: 'string', pattern: attachmentAssetId }, uploadSessionId: { type: 'string', pattern: attachmentUuid },
  contentHash: { type: 'string', pattern: attachmentHash },
});
export const AI_TASK_ATTACHMENT_REFERENCES_SCHEMA = { ...leafList(attachmentReference, AI_TASK_ATTACHMENT_LIMIT, 1), uniqueItems: true };
const attachmentAssetPattern = new RegExp(attachmentAssetId, 'u'), attachmentUuidPattern = new RegExp(attachmentUuid, 'u'),
  attachmentHashPattern = new RegExp(attachmentHash, 'u');

export function isAiTaskAttachmentReferences(value: unknown): value is AiTaskAttachmentReferenceDraft[] {
  if (!Array.isArray(value) || !value.length || value.length > AI_TASK_ATTACHMENT_LIMIT) return false;
  const files = new Set<string>(), sessions = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || Object.keys(item).length !== 3
      || !['fileAssetId', 'uploadSessionId', 'contentHash'].every(key => Object.hasOwn(item, key))) return false;
    const { fileAssetId, uploadSessionId, contentHash } = item as Record<string, unknown>;
    if (typeof fileAssetId !== 'string' || !attachmentAssetPattern.test(fileAssetId) || files.has(fileAssetId)
      || typeof uploadSessionId !== 'string' || !attachmentUuidPattern.test(uploadSessionId) || sessions.has(uploadSessionId)
      || typeof contentHash !== 'string' || !attachmentHashPattern.test(contentHash)) return false;
    files.add(fileAssetId); sessions.add(uploadSessionId);
  }
  return true;
}
export interface AiConversationFileDraft extends AiConversationTurnReferenceDraft { expectedRevision: number }
export interface AiConversationFileBeginDraft extends AiConversationFileDraft {
  uploadKey: string; fileName: string; mimeType: string; sizeBytes: number;
}
export type AiConversationFileReadDraft = AiConversationFileDraft & (
  { sessionId: string; uploadKey?: never } | { uploadKey: string; sessionId?: never });
export interface AiConversationFileCompleteDraft extends AiConversationFileDraft {
  sessionId: string; checksum?: string; recover?: true;
}
export const AI_CONVERSATION_FILE_STATES = ['pending_upload', 'upload_unavailable', 'expired', 'freeze_pending', 'completed', 'failed'] as const;
type FileReceiptFields = { sessionId: string; fileAssetId: string; fileName: string; mimeType: string;
  sizeBytes: number; expiresAt: string; material: 'not_read' };
export type AiConversationFileReceipt =
  | { status: 'not_observed'; absence: 'not_proof_of_no_commit'; retryable: false }
  | (FileReceiptFields & (({ status: 'completed'; reference: AiTaskAttachmentReferenceDraft })
    | { status: 'pending_upload'; uploadUrl: string; uploadHeaders: Record<string, string> }
    | { status: 'upload_unavailable' | 'expired' | 'freeze_pending' | 'failed' }));
export interface AiConversationFileObservationDraft extends AiConversationFileDraft { receipt: AiConversationFileReceipt }
export interface AiConversationOriginalFilesReadDraft extends AiConversationTurnReferenceDraft { originalInputRef: string }
export interface AiConversationOriginalFilesObservationDraft {
  request: AiConversationOriginalFilesReadDraft;
  files: { reference: AiTaskAttachmentReferenceDraft; fileName: string; mimeType: string; sizeBytes: number }[];
  material: 'metadata_only';
}
export type AiConversationFileDownloadDraft = { reference: AiTaskAttachmentReferenceDraft } & (
  (AiConversationFileDraft & { source: 'draft' }) |
  (AiConversationOriginalFilesReadDraft & { source: 'original' }));
export const AI_CONVERSATION_FILE_DOWNLOAD_TTL_MS = 60_000;
export const AI_CONVERSATION_FILE_PROVIDERS = ['s3_compatible', 'aliyun_oss', 'tencent_cos'] as const;
export interface AiConversationFileDownloadObservationDraft {
  request: AiConversationFileDownloadDraft;
  fileName: string;
  provider: typeof AI_CONVERSATION_FILE_PROVIDERS[number];
  downloadUrl: string;
  expiresAt: string;
}

/** Source for the browser and the original selected conversation host. Importing
 * the declaration neither registers the endpoints nor enables draft files. */
export const AI_CONVERSATION_FILE_HTTP_DRAFT = Object.freeze({ basePath: 'ai-native/conversations', operations: {
  'file-begin': { request: 'AiConversationFileBeginDraft', response: 'AiConversationFileObservationDraft', write: true },
  'file-read': { request: 'AiConversationFileReadDraft', response: 'AiConversationFileObservationDraft', write: false },
  'file-complete': { request: 'AiConversationFileCompleteDraft', response: 'AiConversationFileObservationDraft', write: true },
  'file-history': { request: 'AiConversationOriginalFilesReadDraft', response: 'AiConversationOriginalFilesObservationDraft', write: false },
  'file-download': { request: 'AiConversationFileDownloadDraft', response: 'AiConversationFileDownloadObservationDraft', write: false },
} } as const);

const uploadKey = { ...leafId(), maxLength: 128, pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\\s\\S])' };
const attachmentSessionId = { type: 'string', pattern: attachmentUuid };
const fileDescription = { fileName: leafText(180), mimeType: leafText(127), sizeBytes: leafInt(1, 20 * 1024 * 1024) };
const round = { draftVersion: leafEnum(AI_CONVERSATION_DRAFT_VERSION), conversationId: leafId(), admissionKey: uploadKey };
const draft = { ...round, expectedRevision: leafInt(1, 4294967293) };
const originalRound = { ...round, originalInputRef: { type: 'string', format: 'uuid' } };
const originalFilesObservation = leafClosed({ request: leafClosed(originalRound), material: leafEnum('metadata_only'),
  files: leafList(leafClosed({ ...fileDescription, reference: attachmentReference }), AI_TASK_ATTACHMENT_LIMIT) });
const fileDownload = { oneOf: [leafClosed({ ...draft, source: leafEnum('draft'), reference: attachmentReference }),
  leafClosed({ ...originalRound, source: leafEnum('original'), reference: attachmentReference })] };
const downloadObservation = leafClosed({ request: fileDownload, fileName: leafText(180),
  provider: leafEnum(...AI_CONVERSATION_FILE_PROVIDERS), downloadUrl: { ...leafText(8192), pattern: '^https://' }, expiresAt: leafTime });
const receiptFile = { ...fileDescription, sessionId: attachmentSessionId, fileAssetId: { type: 'string', pattern: attachmentAssetId },
  expiresAt: leafTime, material: leafEnum('not_read') };
export const AI_CONVERSATION_FILE_SCHEMAS = Object.freeze({
  AiConversationFileBeginDraft: leafClosed({ ...draft, uploadKey, ...fileDescription }),
  AiConversationFileReadDraft: { oneOf: [leafClosed({ ...draft, uploadKey }), leafClosed({ ...draft, sessionId: attachmentSessionId })] },
  AiConversationFileCompleteDraft: leafClosed({ ...draft, sessionId: attachmentSessionId, checksum: { type: 'string', pattern: attachmentHash },
    recover: { type: 'boolean', const: true } }, [...Object.keys(draft), 'sessionId']),
  AiConversationOriginalFilesReadDraft: leafClosed(originalRound),
  AiConversationOriginalFilesObservationDraft: originalFilesObservation,
  AiConversationFileDownloadDraft: fileDownload,
  AiConversationFileDownloadObservationDraft: downloadObservation,
  AiConversationFileObservationDraft: leafClosed({ ...draft, receipt: { oneOf: [
    leafClosed({ status: leafEnum('not_observed'), absence: leafEnum('not_proof_of_no_commit'), retryable: { type: 'boolean', const: false } }),
    leafClosed({ ...receiptFile, status: leafEnum('completed'), reference: attachmentReference }),
    leafClosed({ ...receiptFile, status: leafEnum('pending_upload'), uploadUrl: { ...leafText(8192), pattern: '^https?://' },
      uploadHeaders: { type: 'object', maxProperties: 12, additionalProperties: leafText(2048) } }),
    leafClosed({ ...receiptFile, status: leafEnum('upload_unavailable', 'expired', 'freeze_pending', 'failed') }),
  ] } }),
});

/** Only a verified response for this retained turn can supply download locators. */
export function isAiConversationOriginalFilesObservation(value: unknown,
  request: AiConversationOriginalFilesReadDraft): value is AiConversationOriginalFilesObservationDraft {
  if (!validateAiLeafSchemaValue(originalFilesObservation, value, {})) return false;
  const result = value as AiConversationOriginalFilesObservationDraft;
  return result.request.draftVersion === request.draftVersion && result.request.conversationId === request.conversationId
    && result.request.admissionKey === request.admissionKey && result.request.originalInputRef === request.originalInputRef
    && (result.files.length === 0 || isAiTaskAttachmentReferences(result.files.map(file => file.reference)));
}

/** Verify the exact authenticated response before using a short-lived URL. */
export function isAiConversationFileDownloadObservation(value: unknown, request: AiConversationFileDownloadDraft,
  now = Date.now()): value is AiConversationFileDownloadObservationDraft {
  if (!Number.isFinite(now) || !validateAiLeafSchemaValue(downloadObservation, value, {})) return false;
  const result = value as AiConversationFileDownloadObservationDraft, observed = result.request;
  if (observed.draftVersion !== request.draftVersion || observed.conversationId !== request.conversationId
    || observed.admissionKey !== request.admissionKey || observed.source !== request.source
    || observed.reference.fileAssetId !== request.reference.fileAssetId
    || observed.reference.uploadSessionId !== request.reference.uploadSessionId
    || observed.reference.contentHash !== request.reference.contentHash
    || (observed.source === 'draft' && request.source === 'draft' && observed.expectedRevision !== request.expectedRevision)
    || (observed.source === 'original' && request.source === 'original' && observed.originalInputRef !== request.originalInputRef)) return false;
  const remaining = Date.parse(result.expiresAt) - now;
  if (!Number.isFinite(remaining) || remaining <= 0 || remaining > AI_CONVERSATION_FILE_DOWNLOAD_TTL_MS
    || /[\u0000-\u0020\u007f]/u.test(result.downloadUrl)) return false;
  try {
    const url = new URL(result.downloadUrl);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password && !url.hash && !!url.search;
  } catch { return false; }
}
/** Explicit opt-in keeps old closed result responses unchanged. This flag is
 * only a read projection, never model selection or execution authority. */
export interface AiConversationTaskResultReadDraft extends AiConversationTurnReferenceDraft { includeModel?: true; includeLiveText?: true }
export const AI_LIVE_TEXT_PREVIEW_MAX_BYTES = 16_384;
export const AI_LIVE_TEXT_PREVIEW_MAX_REVISION = 4096;
export interface AiTaskLiveTextPreviewDraft {
  taskId: string;
  runId: string;
  revision: number;
  text: string;
  trust: 'provisional_model_text';
}
export const AI_TASK_LIVE_TEXT_PREVIEW_SCHEMA = leafClosed({ taskId: leafId(), runId: leafId(),
  revision: leafInt(1, AI_LIVE_TEXT_PREVIEW_MAX_REVISION), text: { type: 'string', minLength: 1, maxLength: AI_LIVE_TEXT_PREVIEW_MAX_BYTES },
  trust: leafEnum('provisional_model_text') });
export interface AiConversationModelResultReadDraft extends AiConversationTurnReferenceDraft { resultId: string }
export interface AiSceneRequestReadDraft { draftVersion: typeof AI_SCENE_REQUEST_DRAFT_VERSION; inputRef: string }
export type AiSceneTaskReceiptDraft =
  | { state: 'not_observed'; retryable: false }
  | { state: 'observed'; taskId: string; runId: string; status: AiTaskStatusDraft; revision: number;
      plan: 'stored' | 'not_observed'; resultAvailable: boolean; execution: 'not_inferred_from_metadata' };
export interface AiSceneRecoveryStepDraft {
  stepId: string; runId: string; actionId: string; revision: number;
  status: AiStepStatusDraft; effect: 'none' | 'possible' | 'committed'; resultAvailable: boolean;
  nextAction: 'reconcile_original_action' | 'read_authorized_result' | 'runner_owned';
}
export type AiSceneRequestRecoveryDraft =
  | { task: Extract<AiSceneTaskReceiptDraft, { state: 'not_observed' }>; nextAction: 'reconcile_request_or_explicit_create_task'; automaticExecution: false }
  | { task: Extract<AiSceneTaskReceiptDraft, { state: 'observed' }>; steps: AiSceneRecoveryStepDraft[]; hasMore: boolean; automaticExecution: false;
      nextAction: 'host_plan_handoff' | 'existing_runner_recovery'; observedResults: 'preserved_even_if_task_cancelled'; snapshot: 'bounded_sequential_read' };

const conversation = { draftVersion: leafEnum(AI_CONVERSATION_DRAFT_VERSION), conversationId: leafId(),
  admissionKey: { ...leafId(), maxLength: 128 } };
export const AI_ORIGINAL_RESULT_LOCATOR_SCHEMAS = Object.freeze({
  AiConversationTurnReferenceDraft: leafClosed(conversation),
  AiConversationTaskResultReadDraft: leafClosed({ ...conversation, includeModel: { type: 'boolean', const: true },
    includeLiveText: { type: 'boolean', const: true } }, Object.keys(conversation)),
  AiConversationModelResultReadDraft: leafClosed({ ...conversation, resultId: leafId() }),
  AiSceneRequestReadDraft: leafClosed({ draftVersion: leafEnum(AI_SCENE_REQUEST_DRAFT_VERSION), inputRef: { type: 'string', format: 'uuid' } })
});

const uuid = { type: 'string', format: 'uuid' }, bool = { type: 'boolean' }, no = { ...bool, const: false };
const noTask = leafClosed({ state: leafEnum('not_observed'), retryable: no });
const observedTask = leafClosed({ state: leafEnum('observed'), taskId: uuid, runId: uuid, status: leafEnum(...AI_TASK_STATUSES_DRAFT),
  revision: leafInt(1, 4294967294), plan: leafEnum('stored', 'not_observed'), resultAvailable: bool, execution: leafEnum('not_inferred_from_metadata') });
const recoveryStep = leafClosed({ stepId: leafId(), runId: leafId(), actionId: leafId(), revision: leafInt(1, 4294967294), status: leafEnum(...AI_STEP_STATUSES_DRAFT),
  effect: leafEnum('none', 'possible', 'committed'), resultAvailable: bool, nextAction: leafEnum('reconcile_original_action', 'read_authorized_result', 'runner_owned') });
export const AI_ORIGINAL_TASK_RECOVERY_SCHEMAS = Object.freeze({
  AiSceneTaskReceiptDraft: { oneOf: [noTask, observedTask] },
  AiSceneRequestRecoveryDraft: { oneOf: [leafClosed({ task: noTask, nextAction: leafEnum('reconcile_request_or_explicit_create_task'), automaticExecution: no }),
    leafClosed({ task: observedTask, steps: leafList(recoveryStep, 50), hasMore: bool, automaticExecution: no,
      nextAction: leafEnum('host_plan_handoff', 'existing_runner_recovery'), observedResults: leafEnum('preserved_even_if_task_cancelled'),
      snapshot: leafEnum('bounded_sequential_read') })] }
});
