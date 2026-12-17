/** Search the original Rental order page in the current browser scope. The
 * selected order ID fills the scene input for the original admission check. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActionButton, Input, Select } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { createRentalOrderApi } from '../../orders/client';
import { rentalOrderSessionIdentity } from '../../orders/page-context';
import { useRentalAssistant, type RentalAssistantSession } from '../host';

type OrderChoice = { id: string; title: string };
type SearchPage = { page: number; hasMore: boolean; choices: OrderChoice[] };
const pageSize = 10;
const validId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u;

export function ConversationOrderPicker({ value, current, onSelect, queryDraft }: {
  value: string; current(): boolean; onSelect(id: string): void;
  /** The shared composer keeps only the user's search text, never order results. */
  queryDraft?: { identity: string; value: string; onChange(value: string): void };
}) {
  const { useAuthStore, runtime, APP_ROUTES, canAccessRoute } = useRentalAssistant();
  const auth = useAuthStore(), signal = runtime.currentSessionSignal(), epoch = runtime.currentSessionEpoch();
  const api = useMemo(() => createRentalOrderApi(runtime.request), [runtime.request]);
  const { locale, t } = useAiManagementLocale();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const identity = (state: RentalAssistantSession) => rentalOrderSessionIdentity({ ...state, authenticated: Boolean(state.token) }, epoch);
  const owner = identity(auth);
  const maySearch = () => canAccessRoute(APP_ROUTES.orders) && canAccessRoute(APP_ROUTES.orderDetail);
  const live = useRef({ owner, current, maySearch, onSelect, queryDraft }); live.current = { owner, current, maySearch, onSelect, queryDraft };
  const [localQuery, setLocalQuery] = useState(''), [page, setPage] = useState<SearchPage | null>(null);
  const query = queryDraft?.value ?? localQuery;
  const setQuery = (text: string) => queryDraft ? queryDraft.onChange(text) : setLocalQuery(text);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const flight = useRef<AbortController | null>(null), mounted = useRef(false);
  const active = () => {
    const now = useAuthStore.getState();
    return mounted.current && live.current.owner === owner && !signal.aborted && runtime.currentSessionEpoch() === epoch
      && !document.hidden && now.sessionVerified && Boolean(now.token && now.tenant?.tenantId && now.currentWorkspaceId && now.user)
      && identity(now) === owner && live.current.queryDraft?.identity === queryDraft?.identity
      && live.current.current() && live.current.maySearch();
  };
  const discard = () => {
    flight.current?.abort(); flight.current = null;
    setPage(null); setBusy(false); setFailed(false);
  };
  useLayoutEffect(() => {
    mounted.current = true; discard(); setLocalQuery('');
    const hide = () => { if (document.hidden) discard(); };
    const revoke = () => { discard(); setQuery(''); };
    document.addEventListener('visibilitychange', hide); signal.addEventListener('abort', revoke);
    return () => {
      mounted.current = false; flight.current?.abort(); flight.current = null;
      document.removeEventListener('visibilitychange', hide); signal.removeEventListener('abort', revoke);
    };
  }, [owner, signal, queryDraft?.identity]);
  const allowed = maySearch();
  useLayoutEffect(() => { if (!allowed) { discard(); setQuery(''); } }, [owner, allowed]);
  useLayoutEffect(() => { discard(); }, [query]);

  const search = async (pageNumber = 1) => {
    if (!active() || flight.current || !query.trim()) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(), searched = query; flight.current = controller;
    const combined = AbortSignal.any([signal, controller.signal]);
    const ownsRead = () => flight.current === controller && !combined.aborted && active()
      && (!queryDraft || live.current.queryDraft?.value === searched);
    setPage(null); setBusy(true); setFailed(false);
    try {
      const result = await api.orderPage({ page: pageNumber, pageSize, keyword: query.trim() }, { signal: combined });
      if (!ownsRead()) throw Error('AI_SCOPE_CHANGED');
      if (!result || result.page !== pageNumber || result.pageSize !== pageSize || !Number.isSafeInteger(result.total) || result.total < 0
        || !Array.isArray(result.items) || result.items.length > pageSize) throw Error('AI_RESOURCE_UNAVAILABLE');
      const choices = result.items.map(item => {
        if (!item || typeof item.id !== 'string' || !validId.test(item.id)
          || typeof item.orderNo !== 'string' || !item.orderNo.trim() || item.orderNo.length > 191) throw Error('AI_RESOURCE_UNAVAILABLE');
        return { id: item.id, title: safeDisplayText(item.orderNo, 191) };
      });
      if (new Set(choices.map(item => item.id)).size !== choices.length) throw Error('AI_RESOURCE_UNAVAILABLE');
      setPage({ page: pageNumber, hasMore: pageNumber * pageSize < result.total, choices });
    } catch (error) { if (ownsRead()) setFailed(true); throw error; }
    finally { if (flight.current === controller) { flight.current = null; if (mounted.current) setBusy(false); } }
  };

  if (!allowed) return null;
  const label = text('搜索订单', 'Search orders'), shown = active() ? page : null;
  const choose = text('选择匹配的订单', 'Choose a matching order');
  return <div aria-label={label} aria-busy={busy} data-goal-field="order">
    <div className="panel-toolbar">
      <Input aria-label={label} placeholder={label} value={query} maxLength={191}
        onChange={event => { discard(); setQuery(event.currentTarget.value); }} onKeyDown={event => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing || busy || !query.trim()) return;
          event.preventDefault(); void search().catch(() => undefined);
        }} />
      <ActionButton variant="secondary" label={text('搜索', 'Search')} disabled={busy || !query.trim()} onAction={() => search()} />
    </div>
    {failed && active() && <p role="status">{text('订单搜索暂不可用，请重试。', 'Order search is unavailable. Try again.')}</p>}
    {shown && (shown.choices.length ? <Select aria-label={choose} placeholder={choose}
      value={shown.choices.some(order => order.id === value) ? value : undefined}
      options={shown.choices.map(order => ({ value: order.id, label: order.title }))} onChange={id => {
        if (!flight.current && active() && shown.choices.some(order => order.id === id)) live.current.onSelect(id);
      }} /> : <p role="status">{text('此页没有匹配的订单。', 'This page has no matching orders.')}</p>)}
    {shown && (shown.page > 1 || shown.hasMore) && <div className="workbench-pager">
      {shown.page > 1 && <ActionButton variant="secondary" label={text('上一页', 'Previous')} onAction={() => search(shown.page - 1)} />}
      {shown.hasMore && <ActionButton variant="secondary" label={text('下一页', 'Next')} onAction={() => search(shown.page + 1)} />}
    </div>}
  </div>;
}
