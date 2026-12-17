/** Retire observations on browser navigation, hide/show or verification loss.
 * A new read lifetime still needs the original ACLs. */
import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation, type Location } from 'react-router-dom';
import type { AdminRuntime } from '../runtime';

type Session = Pick<AdminRuntime, 'getSession' | 'subscribe'>;

function verified(runtime: Session) {
  try { return runtime.getSession().sessionVerified === true; }
  catch { return false; }
}

export function isCurrentOriginalTaskReadAddress({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>) {
  const current = window.location;
  return current.pathname === pathname && current.search === search && current.hash === hash;
}

export function watchOriginalTaskReadInvalidation(runtime: Session, retire: () => void) {
  let checked = verified(runtime);
  const unsubscribe = runtime.subscribe(() => {
    const before = checked;
    checked = verified(runtime);
    if (before && !checked) retire();
  });
  document.addEventListener('visibilitychange', retire);
  window.addEventListener('popstate', retire);
  return () => { unsubscribe(); document.removeEventListener('visibilitychange', retire); window.removeEventListener('popstate', retire); };
}

export function useOriginalTaskReadLifetime(runtime: Session) {
  const location = useLocation();
  const generation = useRef(0);
  const [page, setPage] = useState(() => ({ visible: !document.hidden, revision: 0 }));
  useLayoutEffect(() => watchOriginalTaskReadInvalidation(runtime,
    () => setPage({ visible: !document.hidden, revision: ++generation.current })), [runtime]);
  return { ...page, current: () => generation.current === page.revision && !document.hidden
    && isCurrentOriginalTaskReadAddress(location) && verified(runtime) };
}
