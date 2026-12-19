/** The explicit browser port for original conversation file receipts and downloads. */
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { AI_CONVERSATION_FILE_HTTP_DRAFT, AI_CONVERSATION_FILE_SCHEMAS, isAiConversationFileDownloadObservation,
  isAiConversationOriginalFilesObservation, isAiTaskAttachmentReferences,
  type AiConversationFileBeginDraft, type AiConversationFileCompleteDraft, type AiConversationFileObservationDraft,
  type AiConversationFileDownloadDraft, type AiConversationFileReadDraft,
  type AiConversationOriginalFilesReadDraft } from '@rental-os/platform-contracts/ai-original-result';
import type { ApiResult } from '@rental-os/shared';
import type { RentalAssistantTransport } from '../transport';

type UploadCommands = { 'file-begin': AiConversationFileBeginDraft; 'file-read': AiConversationFileReadDraft;
  'file-complete': AiConversationFileCompleteDraft };

export function createAiConversationDraftFilesApi({ session }: RentalAssistantTransport, enableDownload = false, enableOriginalFiles = false) {
  const { http, useAuthStore, currentSessionEpoch, currentSessionSignal } = session;
  const ajv = addFormats(new Ajv({ strict: false }));
  const routes = AI_CONVERSATION_FILE_HTTP_DRAFT;
  const validate = ajv.compile<AiConversationFileObservationDraft>(AI_CONVERSATION_FILE_SCHEMAS.AiConversationFileObservationDraft);
  const requests = {
    'file-begin': ajv.compile(AI_CONVERSATION_FILE_SCHEMAS.AiConversationFileBeginDraft),
    'file-read': ajv.compile(AI_CONVERSATION_FILE_SCHEMAS.AiConversationFileReadDraft),
    'file-complete': ajv.compile(AI_CONVERSATION_FILE_SCHEMAS.AiConversationFileCompleteDraft),
    'file-download': ajv.compile(AI_CONVERSATION_FILE_SCHEMAS.AiConversationFileDownloadDraft),
    'file-history': ajv.compile(AI_CONVERSATION_FILE_SCHEMAS.AiConversationOriginalFilesReadDraft),
  };
  async function send(action: keyof typeof requests, command: unknown, signal: AbortSignal) {
    if (!requests[action](command)) throw Error('AI_INVALID_INPUT');
    const epoch = currentSessionEpoch(), sessionSignal = currentSessionSignal();
    const active = AbortSignal.any([signal, sessionSignal]);
    const identity = (auth: ReturnType<typeof useAuthStore.getState>) => JSON.stringify([auth.user, auth.tenant?.tenantId, auth.currentWorkspaceId]);
    const owner = identity(useAuthStore.getState());
    const check = () => {
      const auth = useAuthStore.getState();
      if (active.aborted || epoch !== currentSessionEpoch() || sessionSignal !== currentSessionSignal() || !auth.sessionVerified
        || !auth.token || !auth.user || auth.user.isSaasAdmin || !auth.tenant?.tenantId || !auth.currentWorkspaceId || owner !== identity(auth))
        throw Error('AI_SCOPE_CHANGED');
    };
    check();
    const config = { signal: active, timeout: action === 'file-complete' ? 30_000 : 15_000,
      ...(routes.operations[action].write ? { _authRetry: true } : {}) };
    const response = await http.post<ApiResult<unknown>>(`/${routes.basePath}/${action}`, command, config);
    check();
    const value = response.data.data;
    if (new TextEncoder().encode(JSON.stringify(value)).byteLength > 65_536) throw Error('AI_RESOURCE_UNAVAILABLE');
    return value;
  }
  async function call<Action extends keyof UploadCommands>(action: Action, input: UploadCommands[Action], signal: AbortSignal) {
    const command = structuredClone(input);
    const value = await send(action, command, signal);
    if (!validate(value) || value.draftVersion !== command.draftVersion || value.conversationId !== command.conversationId
      || value.admissionKey !== command.admissionKey || value.expectedRevision !== command.expectedRevision) throw Error('AI_RESOURCE_UNAVAILABLE');
    const receipt = value.receipt;
    if (receipt.status !== 'not_observed' && ('sessionId' in command && command.sessionId !== undefined && receipt.sessionId !== command.sessionId
      || receipt.status === 'completed' && (!isAiTaskAttachmentReferences([receipt.reference])
        || receipt.reference.fileAssetId !== receipt.fileAssetId || receipt.reference.uploadSessionId !== receipt.sessionId)))
      throw Error('AI_REVISION_CONFLICT');
    return structuredClone(receipt);
  }
  async function download(input: AiConversationFileDownloadDraft, signal: AbortSignal) {
    const command = structuredClone(input);
    const value = await send('file-download', command, signal);
    if (!isAiConversationFileDownloadObservation(value, command)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return structuredClone(value);
  }
  async function originalFiles(input: AiConversationOriginalFilesReadDraft, signal: AbortSignal) {
    const command = structuredClone(input);
    const value = await send('file-history', command, signal);
    if (!isAiConversationOriginalFilesObservation(value, command)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return structuredClone(value);
  }
  async function downloadOriginal(input: Extract<AiConversationFileDownloadDraft, { source: 'original' }>, signal: AbortSignal) {
    if (input.source !== 'original') throw Error('AI_INVALID_INPUT');
    return download(input, signal);
  }
  return Object.freeze({
    begin: (input: AiConversationFileBeginDraft, signal: AbortSignal) => call('file-begin', input, signal),
    read: (input: AiConversationFileReadDraft, signal: AbortSignal) => call('file-read', input, signal),
    complete: (input: AiConversationFileCompleteDraft, signal: AbortSignal) => call('file-complete', input, signal),
    download: enableDownload ? download : undefined,
    originalFiles: enableOriginalFiles ? Object.freeze({ read: originalFiles, download: downloadOriginal }) : undefined,
  });
}

export type AiConversationDraftFilesApi = ReturnType<typeof createAiConversationDraftFilesApi>;
