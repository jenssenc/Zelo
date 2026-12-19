/** Retire observations before a batched hide/show or verification loss can
 * restore the same apparent member. A fresh lifetime still needs original ACLs. */
import { useLayoutEffect, useRef, useState } from 'react';
import type { AdminRuntime } from '../runtime';

type Session = Pick<AdminRuntime, 'getSession' | 'subscribe'>;

function verified(runtime: Session) {
  try { return runtime.getSession().sessionVerified === true; }
  catch { return false; }
}

export function watchOriginalTaskReadInvalidation(runtime: Session, retire: () => void) {
  let checked = verified(runtime);
  const unsubscribe = runtime.subscribe(() => {
    const before = checked;
    checked = verified(runtime);
    if (before && !checked) retire();
  });
  document.addEventListener('visibilitychange', retire);
  return () => { unsubscribe(); document.removeEventListener('visibilitychange', retire); };
}

export function useOriginalTaskReadLifetime(runtime: Session) {
  const generation = useRef(0);
  const [page, setPage] = useState(() => ({ visible: !document.hidden, revision: 0 }));
  useLayoutEffect(() => watchOriginalTaskReadInvalidation(runtime,
    () => setPage({ visible: !document.hidden, revision: ++generation.current })), [runtime]);
  return { ...page, current: () => generation.current === page.revision && !document.hidden && verified(runtime) };
}
