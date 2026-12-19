/** Redraw retained original observations at their local monotonic deadline. The
 * caller owns the current source and may recheck only that still-open view. */
import { useEffect, useRef, useState } from 'react';

/** Maximum visible lifetime of an explicitly selected original detail. */
export const ORIGINAL_TASK_DETAIL_READ_WINDOW_MS = 30_000;

export function useAgentTaskReadExpiry(deadline: number, onExpire: (deadline: number) => void) {
  const notify = useRef(onExpire);
  notify.current = onExpire;
  const [, update] = useState(0);
  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    let timer: number | undefined;
    const check = () => {
      const remaining = deadline - performance.now();
      if (remaining > 0) timer = window.setTimeout(check, Math.min(2147483647, Math.max(1, Math.ceil(remaining))));
      else {
        update(value => value + 1);
        notify.current(deadline);
      }
    };
    check();
    return () => { if (timer !== undefined) window.clearTimeout(timer); };
  }, [deadline]);
}
