import { useRentalAssistant } from "../host";
/** Explicit owner-history metadata, independent of task execution and demo chat.
 * Opening this panel never starts a model/Task; hidden or changed scopes retract
 * the page and abort its read. A page is not a complete conversation transcript. */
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

const scenes: Record<AiSceneCode, string> = {
  order_explanation: '订单解读', opening_diagnosis: '开业诊断', quote_clarification: '报价说明',
};
type HistoryProps = {
  current: () => boolean; enabled: boolean; identity: string; initialConversation?: ConversationSelection;
  onOpenConversation?: (selection: ConversationSelection) => void;
  orderId?: string;
};

export function ConversationHistory(props: HistoryProps) {
  const { currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();
  const auth = useAuthStore(), epoch = currentSessionEpoch(), signal = currentSessionSignal();
  const tenantId = auth.tenant?.tenantId, workspaceId = auth.currentWorkspaceId, memberId = auth.user?.id;
  const owner = JSON.stringify([props.identity, props.orderId, tenantId, workspaceId, memberId, epoch]);
  const current = () => {
    const session = useAuthStore.getState();
    return !signal.aborted && currentSessionEpoch() === epoch && session.sessionVerified && !!session.token
      && !!tenantId && !!workspaceId && !!memberId && !session.user?.isSaasAdmin && session.user?.id === memberId
      && session.tenant?.tenantId === tenantId && session.currentWorkspaceId === workspaceId && props.current();
  };
  return <ConversationHistoryView key={owner} {...props} current={current} signal={signal} />;
}

function ConversationHistoryView({ current, enabled, identity, initialConversation, onOpenConversation, orderId, signal }: HistoryProps & { signal: AbortSignal }) {
  const { aiConversationsApi } = useRentalAssistant();

  const { t } = useAiManagementLocale();
  const [capability, setCapability] = useState<AiSceneCode | 'all'>(orderId ? 'order_explanation' : initialConversation?.capabilityCode ?? 'all');
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [page, setPage] = useState<AiConversationListResponseDraft | null>(null);
  const [selected, setSelected] = useState<string | null>(initialConversation?.conversationId ?? null);
  const [cursors, setCursors] = useState<Array<string | undefined>>([undefined]);
  const [index, setIndex] = useState(0), [busy, setBusy] = useState(false), [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null), generation = useRef(0), mounted = useRef(false);
  const scope = useRef({ current, enabled, selected, orderId }); scope.current = { current, enabled, selected, orderId };
  const permitted = () => scope.current.enabled && !document.hidden && !signal.aborted && scope.current.current();
  const reset = () => {
    generation.current++; request.current?.abort(); request.current = null;
    setPage(null); setSelected(null); setCursors([undefined]); setIndex(0); setBusy(false); setError(false);
  };
  const selectedRow = page?.items.find(row => row.conversationId === selected);
  const selectedConversation: ConversationSelection | null = selectedRow
    ? { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: selectedRow.conversationId, capabilityCode: selectedRow.capabilityCode }
    : selected === initialConversation?.conversationId ? initialConversation ?? null : null;
  useEffect(() => {
    mounted.current = true;
    const clear = () => reset();
    document.addEventListener('visibilitychange', clear); signal.addEventListener('abort', clear);
    return () => { mounted.current = false; generation.current++; request.current?.abort(); request.current = null;
      document.removeEventListener('visibilitychange', clear); signal.removeEventListener('abort', clear); };
  }, [signal]);
  const allowed = permitted();
  useEffect(() => { if (!allowed) reset(); }, [allowed]);
  const read = async (nextIndex = 0) => {
    if (!mounted.current || request.current || !permitted()) throw Error('AI_SCOPE_CHANGED');
    const beforeId = nextIndex > index ? page?.nextBeforeId ?? undefined : cursors[nextIndex];
    if (nextIndex < 0 || nextIndex > index + 1 || nextIndex > index && !beforeId) throw Error('AI_INVALID_INPUT');
    const controller = new AbortController(), owner = ++generation.current;
    request.current = controller; setPage(null); setSelected(null); setBusy(true); setError(false);
    const active = () => mounted.current && owner === generation.current && !controller.signal.aborted && permitted();
    try {
      const result = await aiConversationsApi.list({ draftVersion: AI_CONVERSATION_DRAFT_VERSION, status, limit: 20,
        ...(capability === 'all' ? {} : { capabilityCode: capability }), ...(beforeId ? { beforeId } : {}) }, controller.signal);
      if (!active()) throw Error('AI_SCOPE_CHANGED');
      setPage(result); setIndex(nextIndex);
      setCursors(previous => [...previous.slice(0, nextIndex), beforeId]);
    } catch (failure) {
      if (active()) setError(true);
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
        onChange={value => { reset(); setCapability(value as AiSceneCode | 'all'); }} />
      <Select aria-label={t('对话状态')} value={status} disabled={busy}
        options={[{ value: 'active', label: t('活动对话') }, { value: 'archived', label: t('已归档对话') }]}
        onChange={value => { reset(); setStatus(value as 'active' | 'archived'); }} />
      <ActionButton className={styles.toolbarEnd} label={t(page ? '重读对话首页' : '读取本人对话')} pendingLabel={t('读取中…')}
        disabled={busy} onAction={() => read()} />
    </div>
    <ConversationLifecycle identity={identity} enabled={allowed} capability={capability}
      target={selectedRow ?? null} current={permitted} onCommitted={() => { if (permitted()) reset(); }} />
    {busy && <p role="status">{t('读取中…')}</p>}
    {error && <Alert type="warning" title={t('对话历史当前不可读取，旧内容已清除，请核对当前权限。')} />}
    {page && <>
      {!page.items.length && <p>{t('本页未观察到对话，不代表任务未执行。')}</p>}
      <ul className={styles.taskList}>{page.items.map(row => <li key={row.conversationId}>
        <div className={styles.taskIdentity}><Button type="text" aria-pressed={selected === row.conversationId} onClick={() => {
          if (!permitted() || generation.current !== pageGeneration) return;
          setSelected(previous => previous === row.conversationId ? null : row.conversationId);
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
