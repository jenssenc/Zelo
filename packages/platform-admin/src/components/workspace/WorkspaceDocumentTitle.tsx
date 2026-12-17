/** The shell supplies current route/Core metadata; active pages may refine its label.
 * Title ownership is presentation only. Inactive pages and exiting scopes cannot
 * replace the current route's title or grant access to another Core. */
import { createContext, useContext, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { WorkspaceHeaderActiveContext } from './WorkspaceHeaderContext';

type PageTitle = { title: string; brandName: string };
type TitleScope = {
  title: string; brandName: string; context?: string;
  pages: Map<object, PageTitle>;
};
const TitleContext = createContext<TitleScope | null>(null);
const owners = new WeakMap<Document, object>();

function formatTitle(title: string, brandName: string, context?: string) {
  return [...new Set([title, context, brandName].map(value => value?.trim()).filter(Boolean))].join(' · ');
}

function publish(scope: TitleScope) {
  if (owners.get(document) !== scope) return;
  const page = [...scope.pages.values()].at(-1);
  document.title = formatTitle(page?.title ?? scope.title, page?.brandName ?? scope.brandName, scope.context);
}

/** Changing scopeKey changes title ownership, without remounting business content. */
export function WorkspaceDocumentTitle({ scopeKey, title, brandName, context, children }: {
  scopeKey: string; title: string; brandName: string; context?: string; children: ReactNode;
}) {
  const scope = useMemo<TitleScope>(() => ({ title, brandName, context, pages: new Map() }),
    [scopeKey, title, brandName, context]);
  useLayoutEffect(() => {
    // Child layout effects register their headings before this shell commits.
    owners.set(document, scope);
    publish(scope);
    return () => {
      if (owners.get(document) !== scope) return;
      owners.delete(document);
      document.title = brandName;
    };
  }, [scope, brandName]);
  return <TitleContext.Provider value={scope}>{children}</TitleContext.Provider>;
}

/** Pages without PageHeading use the same active-page lifecycle and shell suffix. */
export function usePageDocumentTitle(title: string, brandName: string) {
  const scope = useContext(TitleContext), active = useContext(WorkspaceHeaderActiveContext);
  useLayoutEffect(() => {
    if (!active) return;
    const owner = {};
    if (scope) {
      scope.pages.set(owner, { title, brandName });
      publish(scope);
      return () => { scope.pages.delete(owner); publish(scope); };
    }
    owners.set(document, owner);
    document.title = formatTitle(title, brandName);
    return () => {
      if (owners.get(document) !== owner) return;
      owners.delete(document);
      document.title = brandName;
    };
  }, [scope, active, title, brandName]);
}
