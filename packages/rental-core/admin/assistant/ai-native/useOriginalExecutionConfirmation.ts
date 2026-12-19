import { useRef } from 'react';
import { conversationPresentationInterrupted } from './conversation-read-errors';

/** Consume the exact material reviewed at the prompt before an operation can
 * record its locator. A local presentation change does not imply lost access. */
export function useOriginalMaterialConfirmation<T extends object>(material: T, snapshot: () => T, ready: () => boolean) {
  const opened = useRef<T | null>(null);
  return {
    onStateChange(next: string) {
      if (next === 'idle') opened.current = null;
      if (next === 'confirming') opened.current = ready() && material === snapshot() ? material : null;
    },
    requireCurrent() {
      const reviewed = opened.current;
      opened.current = null;
      if (!reviewed || reviewed !== snapshot() || !ready()) throw conversationPresentationInterrupted();
    },
  };
}

/** ConfirmAction dispatches the latest callback even if its prompt opened on
 * older material. Require the exact preparation visible when it was opened. */
export function useOriginalExecutionConfirmation<T extends { ready: boolean; busy: boolean }>(
  preparation: T, snapshot: () => T, current: () => boolean,
) {
  const opened = useRef<T | null>(null);
  return {
    onStateChange(next: string) {
      if (next === 'idle') opened.current = null;
      if (next === 'confirming') opened.current = preparation.ready && !preparation.busy && current() ? preparation : null;
    },
    requireCurrent() {
      const reviewed = opened.current;
      opened.current = null;
      if (!reviewed || reviewed !== snapshot() || !current()) throw Error('AI_SCOPE_CHANGED');
    },
  };
}
