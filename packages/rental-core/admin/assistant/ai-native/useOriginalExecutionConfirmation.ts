import { useRef } from 'react';
import { conversationPresentationInterrupted } from './conversation-read-errors';

/** ConfirmAction dispatches the latest callback. Consume the exact material
 * reviewed at the prompt once, before an operation can record its locator. */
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

export function useOriginalExecutionConfirmation<T extends { ready: boolean; busy: boolean }>(
  preparation: T, snapshot: () => T, current: () => boolean,
) {
  return useOriginalMaterialConfirmation(preparation, snapshot, () => preparation.ready && !preparation.busy && current());
}
