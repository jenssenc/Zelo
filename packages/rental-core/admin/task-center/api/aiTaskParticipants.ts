/** Original Task participant management uses the current Rental browser
 * session. In particular, authentication refresh must never replay a write. */
import { AI_TASK_PARTICIPANT_HTTP, AI_TASK_PARTICIPANT_MANAGE_PERMISSION, isAiTaskParticipantValue,
  type AiTaskParticipantCommand, type AiTaskParticipantOperation, type AiTaskParticipantOperationQuery,
  type AiTaskParticipantQuery } from '@rental-os/platform-contracts';
import type { ApiResult } from '@rental-os/shared';
import type { RentalBrowserAdminSession } from '../../browser';
import { createRentalTaskReadFence } from '../../assistant/agent-task-read-fence';

export function participantReceiptMatches(result: AiTaskParticipantOperation, command: AiTaskParticipantCommand) {
  return result.operationId === command.operationId && (result.state === 'not_observed' ||
    result.participant.taskId === command.taskId && result.participant.subjectId === command.subjectId
    && result.participant.state === command.state && result.participant.revision === (command.expectedRevision ?? 0) + 1
    && (command.state === 'revoked' || Date.parse(result.participant.expiresAt) === Date.parse(command.expiresAt)));
}

export function createAiTaskParticipantsApi(session: RentalBrowserAdminSession) {
  const fence = createRentalTaskReadFence(session);
  const post = (action: 'read' | 'replace' | 'operation', body: AiTaskParticipantQuery,
    signal: AbortSignal, current: () => boolean) => fence.read(signal,
    () => current() && session.useAuthStore.getState().user?.permissions?.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION) === true,
    async active => {
      const response = await session.http.post<ApiResult<unknown>>(`/${AI_TASK_PARTICIPANT_HTTP.basePath}/${AI_TASK_PARTICIPANT_HTTP[action]}`,
        body, { signal: active, timeout: 12000, ...(action === 'replace' ? { _authRetry: true } : {}) });
      return response.data.data;
    });
  return Object.freeze({
    async read(query: AiTaskParticipantQuery, signal: AbortSignal, current: () => boolean) {
      if (!isAiTaskParticipantValue('AiTaskParticipantQuery', query)) throw Error('AI_INVALID_INPUT');
      const value = await post('read', query, signal, current);
      if (!isAiTaskParticipantValue('AiTaskParticipantObservation', value) || value.state === 'observed'
        && (value.participant.taskId !== query.taskId || value.participant.subjectId !== query.subjectId)) throw Error('AI_RESOURCE_UNAVAILABLE');
      return value;
    },
    async replace(command: AiTaskParticipantCommand, signal: AbortSignal, current: () => boolean) {
      if (!isAiTaskParticipantValue('AiTaskParticipantCommand', command)) throw Error('AI_INVALID_INPUT');
      const result = await post('replace', command, signal, current);
      if (!isAiTaskParticipantValue('AiTaskParticipantOperation', result) || result.state !== 'committed'
        || !participantReceiptMatches(result, command)) throw Error('AI_RESULT_UNKNOWN');
      return result;
    },
    async operation(query: AiTaskParticipantOperationQuery, signal: AbortSignal, current: () => boolean) {
      if (!isAiTaskParticipantValue('AiTaskParticipantOperationQuery', query)) throw Error('AI_INVALID_INPUT');
      const value = await post('operation', query, signal, current);
      if (!isAiTaskParticipantValue('AiTaskParticipantOperation', value) || value.operationId !== query.operationId
        || value.state === 'committed' && (value.participant.taskId !== query.taskId || value.participant.subjectId !== query.subjectId))
        throw Error('AI_RESOURCE_UNAVAILABLE');
      return value;
    },
  });
}

/** Only an explicit precommit rejection frees the key. Lost, generic or
 * malformed replies keep the original reference available for lookup. */
export function taskParticipantRejected(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { code?: unknown } } } | undefined)?.response;
  const code = response?.data?.code, status = response?.status;
  return status === 400 && code === 'AI_INVALID_INPUT' || status === 403 && code === 'AI_ACCESS_DENIED'
    || status === 409 && code === 'AI_REVISION_CONFLICT';
}
