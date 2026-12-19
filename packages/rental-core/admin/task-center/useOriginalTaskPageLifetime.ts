/** Withdraw captured original readers as the browser or verification state
 * changes. The child reader still owns Task/source authority. */
import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import type { RentalBrowserAdminSession } from '../browser';

const pageLifetime = (revision: number) => ({ visible: !document.hidden, revision, abort: new AbortController() });

export function useOriginalTaskPageLifetime({ useAuthStore }: Pick<RentalBrowserAdminSession, 'useAuthStore'>) {
  const { pathname, search, hash } = useLocation();
  const [page, setPage] = useState(() => pageLifetime(0));
  const active = useRef(page), token = useAuthStore.getState().token;
  useLayoutEffect(() => {
    const retire = () => {
      const prior = active.current, next = pageLifetime(prior.revision + 1);
      active.current = next;
      prior.abort.abort();
      setPage(next);
    };
    if (active.current.abort.signal.aborted) retire();
    const unsubscribe = useAuthStore.subscribe((next, before) => {
      // Renewal can retain the same account, workspace and session epoch.
      if (before.token !== next.token || before.sessionVerified && !next.sessionVerified) retire();
    });
    document.addEventListener('visibilitychange', retire);
    window.addEventListener('popstate', retire);
    return () => {
      unsubscribe(); document.removeEventListener('visibilitychange', retire); window.removeEventListener('popstate', retire);
      active.current.abort.abort();
    };
  }, [useAuthStore]);
  return { visible: page.visible, revision: page.revision, signal: page.abort.signal, current: () => {
    const auth = useAuthStore.getState();
    return active.current === page && !page.abort.signal.aborted && !document.hidden
      && window.location.pathname === pathname && window.location.search === search && window.location.hash === hash
      && auth.sessionVerified && !!token && auth.token === token;
  } };
}
