/** The original result supplies the source reference. Reopening it uses the
 * same guarded source reader for current and saved results. */
import { useCallback, useRef } from 'react';
import type { AiTaskModelObservationDraft } from '@rental-os/shared';
import { TaskModelSources, type TaskModelSourceReader } from '@rental-os/rental-legacy-ai-admin/source/ai-native/TaskModelSources';
import { useRentalAssistant } from '../host';
import { conversationReadAccessDenied } from './conversation-read-errors';

export function ConversationResultSources({ result, current, onUnavailable }: {
  result: AiTaskModelObservationDraft; current(): boolean; onUnavailable(): void;
}) {
  const { aiTaskCenterApi, currentSessionSignal } = useRentalAssistant();
  const signal = currentSessionSignal();
  const scope = useRef({ result, current, onUnavailable });
  scope.current = { result, current, onUnavailable };
  const read = useCallback<TaskModelSourceReader>(async (reference, sourceSignal) => {
    const owns = () => !signal.aborted && currentSessionSignal() === signal && scope.current.result === result;
    const live = () => owns() && !sourceSignal.aborted && !document.hidden && scope.current.current();
    if (!live() || reference.taskId !== result.taskId || reference.resultId !== result.resultId
      || !result.sources.some(source => source.kind === reference.source.kind && source.index === reference.source.index
        && source.referenceHash === reference.source.referenceHash)) throw Error('AI_SCOPE_CHANGED');
    try {
      const value = await aiTaskCenterApi.source(reference, AbortSignal.any([sourceSignal, signal]));
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      return value;
    } catch (failure) {
      const error = failure as { message?: string; code?: string; response?: { data?: { code?: string } } } | null;
      const replaced = [error?.message, error?.code, error?.response?.data?.code].includes('AI_REVISION_CONFLICT');
      if (owns() && (conversationReadAccessDenied(failure, live()) || replaced)) scope.current.onUnavailable();
      throw failure;
    }
  }, [result, aiTaskCenterApi, currentSessionSignal, signal]);
  return result.status === 'available' && result.sources.length > 0 ? <TaskModelSources result={result} read={read} /> : null;
}
