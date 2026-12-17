import { useRentalAssistant } from "../host";
/** Explicit owner-history metadata, independent of task execution and demo chat.
 * Opening this panel never starts a model/Task; hidden or changed scopes retract
 * the page and abort its read. Only filters and lookup positions survive a GUI
 * return in session memory. Restoring them requires another original read. */
import { useEffect, useRef, useState } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, AI_SCENE_CODES, type AiConversationListResponseDraft, type AiSceneCode } from '@rental-os/shared';

import { ActionButton, Alert, Select, Button } from "@rental-os/platform-admin/ui";
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { formatTimestamp } from "@rental-os/rental-legacy-ai-admin/source/ai-native/formatters";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import styles from "@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css";
import { ConversationDetail } from './ConversationDetail';
import { ConversationLifecycle } from './ConversationLifecycle';
import { ConversationOrderContext } from './ConversationAdmission';
import type { ConversationSelection } from './conversation-navigation';
import { EntrySceneCatalog } from "../../task-center/EntrySceneCatalog";
import { conversationReadAccessDenied } from './conversation-read-errors';

const scenes: Record<AiSceneCode, string> = {
  order_explanation: '订单解读', opening_diagnosis: '开业诊断', quote_clarification: '报价说明',
};
type HistoryProps = {
  current: () => boolean; enabled: boolean; identity: string; initialConversation?: ConversationSelection;
  onOpenConversation?: (selection: ConversationSelection) => void;
  orderId?: string;
};
type HistoryPosition = {
  capability: AiSceneCode | 'all'; status: 'active' | 'archived';
  cursors: Array<string | undefined>; index: number; selected: ConversationSelection | null;
};
const historyPositions = new WeakMap<AbortSignal, Map<string, HistoryPosition>>();
const clearHistoryPositions = (event: Event) => {
  if (event.target instanceof AbortSignal) historyPositions.delete(event.target);
};
function rememberPosition(signal: AbortSignal, owner: string, position: HistoryPosition) {
  if (signal.aborted) return;
  let positions = historyPositions.get(signal);
  if (!positions) {
    positions = new Map(); historyPositions.set(signal, positions);
    signal.addEventListener('abort', clearHistoryPositions, { once: true });
  }
  positions.set(owner, structuredClone(position));
}

export function ConversationHistory(props: HistoryProps) {
  const { currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();
  const auth = useAuthStore(), epoch = currentSessionEpoch(), signal = currentSessionSignal();
  const tenantId = auth.tenant?.tenantId, workspaceId = auth.currentWorkspaceId, memberId = auth.user?.id;
  const owner = JSON.stringify([props.identity, props.orderId, tenantId, workspaceId, memberId, epoch]);
  const owns = () => {
    const session = useAuthStore.getState();
    return !signal.aborted && currentSessionSignal() === signal && currentSessionEpoch() === epoch && session.sessionVerified && !!session.token
      && !!tenantId && !!workspaceId && !!memberId && !session.user?.isSaasAdmin && session.user?.id === memberId
      && session.tenant?.tenantId === tenantId && session.currentWorkspaceId === workspaceId;
  };
  useEffect(() => useAuthStore.subscribe(() => {
    if (!owns()) historyPositions.get(signal)?.delete(owner);
  }), [owner, signal]);
  const selectionKey = JSON.stringify([props.initialConversation?.conversationId, props.initialConversation?.capabilityCode]);
  return <ConversationHistoryView key={`${owner}:${selectionKey}`} {...props} current={() => owns() && props.current()}
    owner={owner} owns={owns} signal={signal} />;
}

function ConversationHistoryView({ current, enabled, identity, initialConversation, onOpenConversation, orderId, signal, owner, owns }:
  HistoryProps & { signal: AbortSignal; owner: string; owns(): boolean }) {
  const { aiConversationsApi } = useRentalAssistant();

  const { locale, t } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const initialPosition = (): HistoryPosition => ({ capability: orderId ? 'order_explanation' : initialConversation?.capabilityCode ?? 'all',
    status: 'active', cursors: [undefined], index: 0, selected: initialConversation ?? null });
  const [position, setPosition] = useState<HistoryPosition>(() => {
    const saved = !signal.aborted && historyPositions.get(signal)?.get(owner);
    if (!saved || orderId && saved.capability !== 'order_explanation'
      || initialConversation && (initialConversation.conversationId !== saved.selected?.conversationId
        || initialConversation.capabilityCode !== saved.selected?.capabilityCode)) return initialPosition();
    return structuredClone(saved);
  });
  const { capability, status, cursors, index } = position;
  const selected = position.selected?.conversationId ?? null;
  const retainedPosition = useRef(position);
  const [directSelection, setDirectSelection] = useState(initialConversation ?? null);
  const [page, setPage] = useState<AiConversationListResponseDraft | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<'denied' | 'read' | null>(null);
  const request = useRef<AbortController | null>(null), generation = useRef(0), mounted = useRef(false);
  const scope = useRef({ current, enabled, selected, orderId }); scope.current = { current, enabled, selected, orderId };
  const permitted = () => scope.current.enabled && !document.hidden && !signal.aborted && scope.current.current();
  const move = (next: HistoryPosition) => {
    retainedPosition.current = next; setPosition(next);
    if (owns()) rememberPosition(signal, owner, next);
  };
  const clear = () => {
    generation.current++; request.current?.abort(); request.current = null;
    setPage(null); setDirectSelection(null); setBusy(false); setError(null);
  };
  const reset = (patch: Partial<Pick<HistoryPosition, 'capability' | 'status'>> = {}) => {
    clear();
    move({ ...retainedPosition.current, ...patch, selected: null, cursors: [undefined], index: 0 });
  };
  const selectedRow = page?.items.find(row => row.conversationId === selected);
  const selectedConversation: ConversationSelection | null = selectedRow
    ? { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: selectedRow.conversationId, capabilityCode: selectedRow.capabilityCode }
    : selected === directSelection?.conversationId ? directSelection : null;
  useEffect(() => {
    mounted.current = true;
    const dismiss = () => clear();
    document.addEventListener('visibilitychange', dismiss); signal.addEventListener('abort', dismiss);
    return () => { mounted.current = false; generation.current++; request.current?.abort(); request.current = null;
      document.removeEventListener('visibilitychange', dismiss); signal.removeEventListener('abort', dismiss); };
  }, [signal]);
  const allowed = permitted();
  useEffect(() => { if (!allowed) clear(); }, [allowed]);
  const read = async (nextIndex = index) => {
    if (!mounted.current || request.current || !permitted()) throw Error('AI_SCOPE_CHANGED');
    const beforeId = nextIndex > index ? page?.nextBeforeId ?? undefined : cursors[nextIndex];
    if (nextIndex < 0 || nextIndex > index + 1 || nextIndex > index && !beforeId) throw Error('AI_INVALID_INPUT');
    const controller = new AbortController(), readGeneration = ++generation.current;
    const selection = nextIndex === index ? retainedPosition.current.selected : null;
    request.current = controller; setPage(null); setDirectSelection(null); setBusy(true); setError(null);
    const active = () => mounted.current && readGeneration === generation.current && !controller.signal.aborted && permitted();
    try {
      const result = await aiConversationsApi.list({ draftVersion: AI_CONVERSATION_DRAFT_VERSION, status, limit: 20,
        ...(capability === 'all' ? {} : { capabilityCode: capability }), ...(beforeId ? { beforeId } : {}) }, controller.signal);
      if (!active()) throw Error('AI_SCOPE_CHANGED');
      setPage(result);
      move({ capability, status, index: nextIndex, cursors: [...cursors.slice(0, nextIndex), beforeId],
        selected: selection && result.items.some(row => row.conversationId === selection.conversationId
          && row.capabilityCode === selection.capabilityCode) ? selection : null });
    } catch (failure) {
      if (owns() && conversationReadAccessDenied(failure, false)) {
        historyPositions.get(signal)?.delete(owner);
        if (mounted.current) {
          clear();
          const empty = { ...initialPosition(), selected: null };
          retainedPosition.current = empty; setPosition(empty); setError('denied');
        }
      } else if (active()) setError('read');
      throw failure;
    } finally {
      if (request.current === controller) { request.current = null; setBusy(false); }
    }
  };
  if (!allowed) return null;
  const pageGeneration = generation.current;
  const rowCurrent = (conversationId: string) => mounted.current && permitted() && generation.current === pageGeneration
    && scope.current.selected === conversationId;
  return <ConversationOrderContext.Provider value={orderId ? { orderId,
    current: () => scope.current.orderId === orderId && permitted() } : null}>
    <section className={styles.section} aria-label={t('本人对话历史')} aria-busy={busy}>
    <h2>{t('本人对话历史')}</h2>
    <EntrySceneCatalog identity={identity} enabled={allowed} current={permitted} />
    <p className={styles.help}>{t('只读取对话记录，不启动任务；完整对话与结果仍需独立受权读取。')}</p>
    <div className={styles.toolbar}>
      <Select aria-label={t('对话能力')} value={capability} disabled={busy || !!orderId}
        options={[{ value: 'all', label: t('全部能力') }, ...AI_SCENE_CODES.map(value => ({ value, label: t(scenes[value]) }))]}
        onChange={value => { if (permitted()) reset({ capability: value as AiSceneCode | 'all' }); }} />
      <Select aria-label={t('对话状态')} value={status} disabled={busy}
        options={[{ value: 'active', label: t('活动对话') }, { value: 'archived', label: t('已归档对话') }]}
        onChange={value => { if (permitted()) reset({ status: value as 'active' | 'archived' }); }} />
      <ActionButton className={styles.toolbarEnd} label={index > 0 ? label('重读原历史页', 'Reload saved history page')
        : t(page ? '重读对话首页' : '读取本人对话')} pendingLabel={t('读取中…')}
        disabled={busy} onAction={() => read()} />
      {index > 0 && <ActionButton label={label('返回对话首页', 'Read first history page')} disabled={busy} onAction={() => read(0)} />}
    </div>
    <ConversationLifecycle identity={identity} enabled={allowed} capability={capability}
      target={selectedRow ?? null} current={permitted} onCommitted={() => { if (permitted()) reset(); }}
      onOpenConversation={selection => {
        if (!permitted()) throw Error('AI_SCOPE_CHANGED');
        clear(); move({ capability: selection.capabilityCode, status: 'active', selected: selection, cursors: [undefined], index: 0 });
        setDirectSelection(selection);
      }} />
    {busy && <p role="status">{t('读取中…')}</p>}
    {error && <Alert type="warning" title={error === 'denied'
      ? label('当前无权读取对话历史，请核对权限后重新读取。', 'Conversation history access is unavailable. Review access and read again.')
      : label('历史读取暂未完成，可重读原页。', 'History could not be loaded. Read the same page again.')} />}
    {!page && !busy && !selectedConversation && (index > 0 || selected) && <p className={styles.help}>{label(
      '已保留原历史位置，读取原页后恢复所选对话。', 'The history position is retained. Read the page to restore the selected conversation.')}</p>}
    {page && <>
      {!page.items.length && <p>{t('本页未观察到对话，不代表任务未执行。')}</p>}
      <ul className={styles.taskList}>{page.items.map(row => <li key={row.conversationId}>
        <div className={styles.taskIdentity}><Button type="text" aria-pressed={selected === row.conversationId} onClick={() => {
          if (!permitted() || generation.current !== pageGeneration) return;
          move({ ...retainedPosition.current, selected: retainedPosition.current.selected?.conversationId === row.conversationId ? null
            : { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: row.conversationId, capabilityCode: row.capabilityCode } });
        }}>{t(scenes[row.capabilityCode])}</Button><span className={styles.help}>{safeDisplayText(row.conversationId, 191)}</span></div>
        <span className={styles.status}>{t(row.status === 'active' ? '活动对话' : '已归档对话')}</span>
        <time dateTime={row.updatedAt}>{formatTimestamp(row.updatedAt).value}</time>
      </li>)}</ul>
      <nav className={styles.taskPager} aria-label={t('对话分页')}>
        <ActionButton label={t('上一页')} disabled={busy || index === 0} onAction={() => read(index - 1)} />
        <span>{t('第')} {index + 1} {t('页')}</span>
        <ActionButton label={t('下一页')} disabled={busy || !page.nextBeforeId} onAction={() => read(index + 1)} />
      </nav>
    </>}
    {selectedConversation && <>
      {onOpenConversation && <Button disabled={busy} onClick={() => {
        if (rowCurrent(selectedConversation.conversationId)) onOpenConversation(selectedConversation);
      }}>{t('在 AI 工作中心继续')}</Button>}
      <ConversationDetail key={selectedConversation.conversationId} conversationId={selectedConversation.conversationId} identity={identity}
        capabilityCode={selectedConversation.capabilityCode} current={() => rowCurrent(selectedConversation.conversationId)} />
    </>}
  </section></ConversationOrderContext.Provider>;
}
