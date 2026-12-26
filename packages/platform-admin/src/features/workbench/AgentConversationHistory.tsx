/** Shared original-conversation list. Only locators and current template
 * metadata cross this boundary. The Core reauthorizes list and detail reads. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { corePageText } from '@rental-os/core-contracts';
import { CoreAiConversationPresetSchema, type CoreAiConversationPreset } from '@rental-os/core-contracts/ai';
import type { AssistantHistoryPoint, PlatformAgentChatProps } from '../../application-context';
import { useLocale } from '../../app/locale';
import { Button } from '../../components/ui';

type Status = 'active' | 'archived';
type HistoryRow = Readonly<{ conversationId: string; revision: number; updatedAt: string; status: Status;
  capabilityCode: string; capabilityVersion?: string; capabilityBinding?: CoreAiConversationPreset }>;
export type AgentHistoryProps = Pick<PlatformAgentChatProps, 'capability' | 'isCapabilityCurrent'> & {
  compact?: boolean;
  hasDraft?(id: string, point?: AssistantHistoryPoint): boolean;
  onConversationChange(id: string, point?: AssistantHistoryPoint): void;
};
export interface AgentHistorySource {
  /** Stable API identity, actor and container scope, original session abort signal. */
  api: object; scope: string; signal: AbortSignal;
  current(): boolean;
  accessDenied(error: unknown): boolean;
  resumePoint?(id: string): AssistantHistoryPoint | undefined;
  list(query: { status: Status; limit: number; beforeId?: string }, signal: AbortSignal):
    Promise<{ items: readonly HistoryRow[]; nextBeforeId: string | null }>;
}

function useHistory({ capability, isCapabilityCurrent, onConversationChange }: AgentHistoryProps, source: AgentHistorySource) {
  const { signal, api } = source, scene = capability?.conversationScene;
  const preset = CoreAiConversationPresetSchema.safeParse({ coreId: capability?.coreId, presetId: capability?.id,
    templateVersion: capability?.configuration?.templateVersion, templateDigest: capability?.configuration?.templateDigest });
  const scope = JSON.stringify([source.scope, preset.success && preset.data, scene?.code, scene?.version,
    capability?.configuration?.configurationRevision]);
  const valid = () => {
    try { return !!scene && preset.success && !signal.aborted && source.current() && !!isCapabilityCurrent?.(); }
    catch { return false; }
  };
  const available = valid();
  const owner = useMemo(() => ({ scope, signal }), [scope, signal, api, available]);
  const live = useRef<typeof owner | null>(null), flight = useRef<AbortController | null>(null);
  type Page = { owner: typeof owner; status: Status; items: readonly HistoryRow[]; cursors: ReadonlySet<string>;
    next: string | null; state: 'loading' | 'ready' | 'denied' | 'error' };
  const [page, setPage] = useState<Page>();
  const currentPage = useRef<Page | undefined>(undefined);
  useLayoutEffect(() => {
    live.current = owner;
    const clear = () => { flight.current?.abort(); flight.current = null; currentPage.current = undefined; };
    const withdraw = () => { clear(); setPage(undefined); };
    const hide = () => { if (document.hidden) withdraw(); };
    signal.addEventListener('abort', withdraw, { once: true });
    document.addEventListener('visibilitychange', hide);
    return () => {
      signal.removeEventListener('abort', withdraw); document.removeEventListener('visibilitychange', hide);
      live.current = null; clear();
    };
  }, [owner, signal]);
  const shown = available && page?.owner === owner ? page : undefined;
  const current = () => live.current === owner && !document.hidden && valid();
  const read = async (status: Status = 'active', more = false) => {
    if (!scene || !preset.success || !current() || flight.current || currentPage.current !== shown) return;
    if (more && (!shown?.next || shown.status !== status || shown.state !== 'ready')) return;
    const controller = new AbortController();
    flight.current = controller;
    const publish = (next: Page) => { currentPage.current = next; setPage(next); };
    const base = { owner, status, items: [], next: null, cursors: new Set<string>() };
    publish({ ...base, state: 'loading' });
    try {
      const result = await source.list({ status, limit: 20,
        ...(more && shown?.next ? { beforeId: shown.next } : {}) }, controller.signal);
      if (flight.current !== controller) return;
      if (!current()) { publish({ ...base, state: 'denied' }); return; }
      const next = result.nextBeforeId, cursors = new Set(more ? shown?.cursors : undefined);
      if (!Array.isArray(result.items) || result.items.length > 20 || next !== null &&
        (typeof next !== 'string' || !next.trim() || next.length > 2048 || cursors.has(next)))
        throw Error('AI_INVALID_HISTORY_PAGE');
      if (next) cursors.add(next);
      const items = new Map((more ? shown!.items : []).map(row => [row.conversationId, row]));
      const seen = new Set<string>();
      for (const row of result.items) {
        if (row.status !== status || typeof row.conversationId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![sS])/u.test(row.conversationId)
          || seen.has(row.conversationId) || !Number.isSafeInteger(row.revision) || row.revision < 1
          || typeof row.updatedAt !== 'string' || !Number.isFinite(Date.parse(row.updatedAt))) throw Error('AI_INVALID_HISTORY_ROW');
        seen.add(row.conversationId);
        if (!matchesTemplate(row)) {
          items.delete(row.conversationId);
          continue;
        }
        const { conversationId, revision, updatedAt, capabilityCode, capabilityVersion } = row;
        items.set(conversationId, Object.freeze({ conversationId, revision, updatedAt, status, capabilityCode,
          capabilityVersion, capabilityBinding: Object.freeze({ ...preset.data }) }));
      }
      publish({ owner, status, items: Object.freeze([...items.values()]), next, cursors, state: 'ready' });
    } catch (error) {
      if (flight.current === controller) publish({ ...base, state: source.accessDenied(error) ? 'denied' : 'error' });
    } finally { if (flight.current === controller) flight.current = null; }
  };
  const matchesTemplate = (row: HistoryRow) => preset.success && !!scene && row.capabilityCode === scene.code
    && row.capabilityVersion === scene.version && row.capabilityBinding?.coreId === preset.data.coreId
    && row.capabilityBinding.presetId === preset.data.presetId && row.capabilityBinding.templateVersion === preset.data.templateVersion
    && row.capabilityBinding.templateDigest === preset.data.templateDigest;
  const resumePoint = (row: HistoryRow) => {
    if (!current() || currentPage.current !== shown || row.status !== 'active' || shown?.state !== 'ready' || !shown.items.includes(row) || !matchesTemplate(row)) return;
    const point = source.resumePoint?.(row.conversationId);
    return point?.revision === row.revision ? point : undefined;
  };
  const open = (row: HistoryRow, expectedPoint: AssistantHistoryPoint | undefined) => {
    if (!current() || !onConversationChange || flight.current || currentPage.current !== shown || shown?.state !== 'ready'
      || !shown.items.includes(row) || row.status !== shown.status || !matchesTemplate(row)) return false;
    const point = resumePoint(row);
    if (point?.revision !== expectedPoint?.revision || point?.admissionKey !== expectedPoint?.admissionKey
      || point?.taskId !== expectedPoint?.taskId) {
      void read(row.status);
      return false;
    }
    onConversationChange(row.conversationId, expectedPoint);
    return true;
  };
  return { available, state: shown?.state, status: shown?.status, items: shown?.items ?? [], next: shown?.next, matchesTemplate, resumePoint, read, open };
}

export function AgentConversationHistory(props: AgentHistoryProps & { source: AgentHistorySource }) {
  const { capability, compact = false, hasDraft } = props;
  const { locale } = useLocale(), en = locale === 'en-US';
  const history = useHistory(props, props.source);
  // Both tabs use the same reader. On return from archive, never put archived
  // conversations into the active preview, even while an old read settles.
  const latestRead = useRef(history.read);
  useLayoutEffect(() => { latestRead.current = history.read; });
  useEffect(() => {
    if (!compact || !history.available) return;
    const refresh = () => {
      if (!document.hidden && (!history.state || history.status === 'archived' && history.state !== 'loading'))
        void latestRead.current('active');
    };
    const frame = requestAnimationFrame(refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', refresh); };
  }, [compact, history.available, history.state, history.status, capability?.configuration?.templateDigest]);
  const matching = history.items.filter(history.matchesTemplate);
  const rows = compact ? matching.slice(0, 3) : matching;
  if (compact && history.available && (history.status !== 'active' || history.state === 'ready' && !rows.length && !history.next)) return null;
  const active = history.available && history.state !== 'loading';
  const title = capability && corePageText(capability.title, locale);
  return <section aria-label={title} className="agent-assistant-history">
    {compact ? <h2>{en ? 'Recent conversations' : '最近对话'}</h2> : <div className="agent-role-tools"><strong>{title}</strong>
      <Button type="text" size="small" disabled={!active} onClick={() => void history.read('active')}>{en ? 'Recent' : '最近对话'}</Button>
      <Button type="text" size="small" disabled={!active} onClick={() => void history.read('archived')}>{en ? 'Archived' : '归档'}</Button>
    </div>}
    <div role="status">
      {(!history.available || history.state === 'denied') ? (en ? 'History unavailable.' : '当前无权读取此对话记录。')
        : history.state === 'error' ? (en ? 'Could not load conversations.' : '对话记录读取失败。')
        : history.state === 'loading' ? (en ? 'Reading…' : '正在读取…')
        : history.state === 'ready' && !rows.length ? (en ? 'No matching conversations on this page.' : '本页没有匹配的对话。') : null}
    </div>
    {active && (history.state === 'error' || history.state === 'denied') && <Button size="small"
      onClick={() => void history.read(history.status)}>{en ? 'Read again' : '重新读取'}</Button>}
    {!!rows.length && <ul className="agent-resume-list">{rows.map(row => {
      const point = history.resumePoint(row), archived = row.status === 'archived';
      const pending = !archived && hasDraft?.(row.conversationId, point);
      return <li key={row.conversationId}>
        <div><strong>{title}</strong><p>{new Date(row.updatedAt).toLocaleString(locale)}
          {pending && (en ? ' · Unsent draft' : ' · 未发送草稿')}</p></div>
        <Button disabled={!active} onClick={() => {
          history.open(row, point);
        }}>{archived ? en ? 'View archive' : '查看归档' : pending ? en ? 'Continue editing' : '继续编辑'
          : point ? en ? 'Return to turn' : '回到原轮次' : en ? 'Open conversation' : '查看原对话'}</Button>
      </li>;
    })}</ul>}
    {(!compact || !rows.length) && history.next && <Button disabled={!active} onClick={() => void history.read(history.status, true)}>{en ? 'More' : '读取更多'}</Button>}
  </section>;
}
