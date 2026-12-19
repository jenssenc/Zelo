/** Owner-only review and explicit sharing of one original Task's summary.
 * The historical view only checks the relation and its retained operation. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Dayjs } from 'dayjs';
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useOriginalTaskReadExpiry } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, ConfirmAction, DatePicker, Input } from '@rental-os/platform-admin/ui';
import { AI_TASK_PARTICIPANT_MANAGE_PERMISSION, isAiTaskParticipantValue,
  type AiTaskParticipantCommand, type AiTaskParticipantObservation, type AiTaskParticipantOperation,
  type AiTaskParticipantQuery } from '@rental-os/platform-contracts';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import styles from '@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css';
import { useRentalAssistantContext } from '../assistant/host';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { createAiTaskParticipantsApi, participantReceiptMatches, taskParticipantRejected } from './api/aiTaskParticipants';
import { useOriginalTaskPageLifetime } from './useOriginalTaskPageLifetime';

type ObservedReceipt = { value: Extract<AiTaskParticipantOperation, { state: 'committed' }>['participant']; until: number };
type RelationRead = { query: AiTaskParticipantQuery; value: AiTaskParticipantObservation; until: number };

export function TaskParticipants({ taskId, current, readOnly = false }: { taskId: string; current(): boolean; readOnly?: boolean }) {
  const { session } = useRentalAssistantContext(), auth = session.useAuthStore();
  const lifetime = useOriginalTaskPageLifetime(session);
  const identity = JSON.stringify([session.currentSessionEpoch(), auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, taskId]);
  if (!lifetime.visible || !lifetime.current() || !auth.user || auth.user.isSaasAdmin || auth.user.mustChangePassword
    || !auth.tenant?.tenantId || !auth.currentWorkspaceId || !auth.user.permissions?.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION)) return null;
  return <ParticipantEditor key={JSON.stringify([identity, lifetime.revision, readOnly])} taskId={taskId} identity={identity}
    pageSignal={lifetime.signal} current={() => lifetime.current() && current()} readOnly={readOnly} />;
}

function ParticipantEditor({ taskId, identity, current, pageSignal, readOnly }: {
  taskId: string; identity: string; current(): boolean; pageSignal: AbortSignal; readOnly: boolean;
}) {
  const { session } = useRentalAssistantContext(), auth = session.useAuthStore();
  const api = useMemo(() => createAiTaskParticipantsApi(session), [session]);
  const { locale } = useAiManagementLocale(), text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const key = 'zelo:ai-task-participant:' + JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user?.id, taskId]);
  const currentRef = useRef(current); currentRef.current = current;
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const [subject, setSubject] = useState(''), [expiresAt, setExpiry] = useState<Dayjs | null>(null);
  const expirySelection = useRef<Dayjs | null>(null);
  const chooseExpiry = (value: Dayjs | null) => { expirySelection.current = value; setExpiry(value); };
  const requestedSubject = useRef(subject), latestRelation = useRef<RelationRead | undefined>(undefined);
  const [relation, setRelation] = useState<RelationRead>(), [relationExpired, setRelationExpired] = useState(false);
  const [pending, setPending] = useState<AiTaskParticipantCommand | null>(null);
  const [originalReceipt, setOriginalReceipt] = useState<ObservedReceipt | null>(null);
  const [journalReadable, setJournalReadable] = useState(false), [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<'saved' | 'saved_unverified' | 'unavailable' | 'receipt_unavailable' | 'not_observed' | null>(null);
  const live = () => {
    const now = session.useAuthStore.getState();
    return mounted.current && !pageSignal.aborted && currentRef.current() && now.sessionVerified && !!now.token
      && now.user?.permissions?.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION) === true
      && identity === JSON.stringify([session.currentSessionEpoch(), now.tenant?.tenantId, now.currentWorkspaceId, now.user, taskId]);
  };
  const publishRelation = (value?: RelationRead) => { latestRelation.current = value; setRelation(value); };
  const relationCurrent = (value: RelationRead) => live() && latestRelation.current === value
    && value.query.subjectId === requestedSubject.current.trim() && value.until > performance.now();
  useOriginalTaskReadExpiry(relation?.until ?? Infinity, deadline => {
    if (!live() || latestRelation.current?.until !== deadline) return;
    publishRelation(); setRelationExpired(true);
  });
  useOriginalTaskReadExpiry(originalReceipt?.until ?? Infinity, deadline => {
    setOriginalReceipt(previous => previous?.until === deadline ? null : previous);
  });
  const stored = () => {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return null;
    if (raw.length > 512) throw Error('AI_OPERATION_LOCATOR_UNAVAILABLE');
    const value: unknown = JSON.parse(raw);
    if (!isAiTaskParticipantValue('AiTaskParticipantCommand', value) || value.taskId !== taskId) throw Error('AI_OPERATION_LOCATOR_UNAVAILABLE');
    return value;
  };
  useLayoutEffect(() => {
    mounted.current = true;
    const invalidate = () => { mounted.current = false; request.current?.abort(); };
    const synchronize = () => {
      if (!live()) return;
      try { setPending(stored()); setJournalReadable(true); }
      catch { setPending(null); setJournalReadable(false); }
    };
    const storage = (event: StorageEvent) => {
      if ((event.key !== key && event.key !== null) || !live()) return;
      // Another tab may commit or begin a change while a read is in flight.
      // Its prior response cannot restore the earlier participation state.
      request.current?.abort(); request.current = null;
      setBusy(false); publishRelation(); setRelationExpired(false); setOriginalReceipt(null); setMessage(null); synchronize();
    };
    synchronize(); window.addEventListener('storage', storage);
    return () => { invalidate(); request.current = null; window.removeEventListener('storage', storage); };
  }, [key]);
  const run = async (work: (signal: AbortSignal, same: () => boolean) => Promise<void>, failure: 'unavailable' | 'receipt_unavailable' = 'unavailable') => {
    if (!live() || request.current) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); request.current = controller;
    const signal = AbortSignal.any([controller.signal, pageSignal, session.currentSessionSignal()]);
    const same = () => !signal.aborted && request.current === controller && live();
    setBusy(true); setMessage(null);
    try { await work(signal, same); }
    catch (error) {
      if (same()) {
        if (conversationReadAccessDenied(error)) { publishRelation(); setOriginalReceipt(null); }
        setMessage(failure);
      }
      throw error;
    }
    finally { if (same()) setBusy(false); if (request.current === controller) request.current = null; }
  };
  const locked = async (signal: AbortSignal, same: () => boolean, fn: () => Promise<void>) => {
    if (!navigator.locks || !same()) throw Error('AI_OPERATION_LOCATOR_UNAVAILABLE');
    return navigator.locks.request(key, { mode: 'exclusive', signal }, async () => {
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      await fn();
    });
  };
  const subjectId = subject.trim(), query = { taskId, subjectId };
  const selected = subjectId !== auth.user?.id && isAiTaskParticipantValue('AiTaskParticipantQuery', query);
  const replace = readOnly ? undefined : api.replace;
  const canWrite = !!replace && journalReadable && typeof navigator.locks?.request === 'function'
    && typeof globalThis.crypto?.randomUUID === 'function';
  const canRecover = journalReadable && (readOnly || typeof navigator.locks?.request === 'function');
  const observed = relation && relationCurrent(relation) ? relation.value : undefined;
  const revision = observed?.state === 'observed' ? observed.participant.revision : null;
  const storedWhenAvailable = () => journalReadable ? stored() : pending;
  const clear = (command: AiTaskParticipantCommand) => {
    if (JSON.stringify(stored()) !== JSON.stringify(command)) throw Error('AI_OPERATION_LOCATOR_UNAVAILABLE');
    window.localStorage.removeItem(key);
    if (window.localStorage.getItem(key) !== null) throw Error('AI_OPERATION_LOCATOR_UNAVAILABLE');
    setPending(null);
  };
  const readRelation = async (signal: AbortSignal, same: () => boolean) => {
    if (!selected || !readOnly && storedWhenAvailable()) throw Error('AI_RESULT_UNKNOWN');
    publishRelation(); setRelationExpired(false);
    const currentQuery = () => same() && requestedSubject.current.trim() === query.subjectId;
    const until = performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS;
    const value = await api.read(query, signal, currentQuery);
    if (!currentQuery()) throw Error('AI_SCOPE_CHANGED');
    if (until <= performance.now()) { setRelationExpired(true); return; }
    // The original service classifies expiry. A skewed browser clock must
    // not prevent revocation of a relation the service still reports active.
    publishRelation({ query, value, until });
  };
  const read = () => run(readRelation);
  const change = (state: 'active' | 'revoked') => run((signal, same) => locked(signal, same, async () => {
    if (!replace || !canWrite) throw Error('AI_SCOPE_CHANGED');
    const previous = stored();
    if (previous) { setPending(previous); throw Error('AI_RESULT_UNKNOWN'); }
    // Waiting for the shared lock must not make an expired relation read or
    // a previous member selection eligible for a new operation key.
    if (!selected || !relation || !observed || !relationCurrent(relation)) throw Error('AI_SCOPE_CHANGED');
    const operationId = globalThis.crypto.randomUUID();
    const command = state === 'revoked'
      ? revision !== null && observed.state === 'observed' && observed.participant.state === 'active'
        ? { ...query, operationId, state, expectedRevision: revision } : null
      : expirySelection.current === expiresAt && expiresAt?.isValid() && expiresAt.valueOf() > Date.now()
        ? { ...query, operationId, state, expectedRevision: revision, expiresAt: expiresAt.toISOString() } : null;
    if (!command || !isAiTaskParticipantValue('AiTaskParticipantCommand', command)) throw Error('AI_INVALID_INPUT');
    const raw = JSON.stringify(command);
    window.localStorage.setItem(key, raw);
    if (window.localStorage.getItem(key) !== raw || !same()) throw Error('AI_OPERATION_LOCATOR_UNAVAILABLE');
    setPending(command); publishRelation();
    try { await replace(command, signal, same); }
    catch (error) {
      if (taskParticipantRejected(error) && same()) clear(command);
      throw error;
    }
    if (!same()) throw Error('AI_RESULT_UNKNOWN');
    clear(command); setMessage('saved'); chooseExpiry(null);
    // The receipt confirms the write only. A new relation read, after the
    // lock is released, supplies the revision for any subsequent revocation.
  }).then(async () => {
    if (!same()) return;
    try { await readRelation(signal, same); }
    catch { if (same()) { publishRelation(); setMessage('saved_unverified'); } }
  }));
  const recover = () => run(async (signal, same) => {
    const readReceipt = async () => {
      setOriginalReceipt(null);
      const command = stored();
      if (!command) { setPending(null); throw Error('AI_OPERATION_LOCATOR_UNAVAILABLE'); }
      setPending(command);
      const { operationId, taskId, subjectId } = command;
      const until = performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS;
      const receipt = await api.operation({ operationId, taskId, subjectId }, signal, same);
      if (!same() || JSON.stringify(stored()) !== JSON.stringify(command) || !participantReceiptMatches(receipt, command))
        throw Error('AI_RESULT_UNKNOWN');
      if (receipt.state === 'not_observed') { setMessage('not_observed'); return; }
      // A historical lookup does not need a write lock or settle another
      // view's local journal. Management can reconcile the same key later.
      if (readOnly) {
        if (until <= performance.now()) throw Error('AI_RESULT_UNKNOWN');
        setOriginalReceipt({ value: receipt.participant, until });
      }
      else {
        clear(command); setMessage('saved'); publishRelation(); chooseExpiry(null);
        requestedSubject.current = command.subjectId; setSubject(command.subjectId);
      }
    };
    if (readOnly) await readReceipt();
    else await locked(signal, same, readReceipt);
  }, 'receipt_unavailable');

  if (!auth.user?.permissions?.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION)) return null;
  const record = observed?.state === 'observed' ? observed.participant : null;
  const visibleReceipt = originalReceipt && originalReceipt.until > performance.now() && live() ? originalReceipt.value : null;
  const memberLabel = text('当前空间成员 ID', 'Current workspace member ID');
  return <section className={styles.stack} aria-busy={busy}>
    {readOnly && <h3>{text('原任务参与记录', 'Original task participation')}</h3>}
    <p>{text('仅共享此任务的摘要，不共享对话或其他任务。审批、成果内容和业务操作仍需各自权限。',
      'Only this task summary is shared. Conversations and other tasks stay private. Approvals, results, and business actions keep their own permissions.')}</p>
    {pending && <>
      {!visibleReceipt && <Alert type="warning" title={text('这次参与变更尚待核对。', 'This participation change still needs confirmation.')} />}
      <ActionButton label={text('核对原结果', 'Check original result')} disabled={busy || !canRecover} onAction={recover} />
      {visibleReceipt && <p role="status">{visibleReceipt.state === 'active' ? text('原操作已允许参与', 'Original operation granted participation')
        : text('原操作已撤销参与', 'Original operation revoked participation')}
        {` · ${text('成员', 'Member')} ${visibleReceipt.subjectId} · ${text('修订', 'Revision')} ${visibleReceipt.revision}`}</p>}
    </>}
    {(!pending || readOnly) && <>
      <label>{memberLabel}<Input aria-label={memberLabel} maxLength={191} value={subject} disabled={busy}
        onChange={event => {
          requestedSubject.current = event.target.value; setSubject(event.target.value); chooseExpiry(null);
          publishRelation(); setRelationExpired(false); setMessage(null);
        }} /></label>
      <ActionButton label={text('查看参与状态', 'Check participation')} disabled={busy || !selected} onAction={read} />
      {relationExpired && <Alert type="warning" title={text('上次参与状态核对已到期，请重新读取。',
        'The last participation check expired. Read the current status again.')} />}
      {observed && <p role="status">{record ? `${record.state === 'active' ? text('已记录允许参与', 'Participation recorded')
        : record.state === 'expired' ? text('已到期', 'Expired') : text('已撤销', 'Revoked')} · ${formatTimestamp(record.expiresAt).value}`
        : text('尚无这位成员的参与记录。', 'No participation record for this member.')}</p>}
      {observed && !readOnly && <>
        <DatePicker aria-label={text('截止时间', 'Expiry')} placeholder={text('选择截止时间', 'Choose an expiry')}
          showTime value={expiresAt} disabled={busy || !canWrite} onChange={value => chooseExpiry(value ?? null)} />
        <div className={styles.toolbar}>
          <ConfirmAction key={`allow:${subjectId}:${revision}:${expiresAt?.valueOf()}`} label={text('允许参与', 'Allow participation')}
            prompt={text(`允许成员 ${subjectId} 在截止时间前查看任务摘要？`, `Allow ${subjectId} to view the task summary until the chosen expiry?`)}
            disabled={busy || !canWrite || !expiresAt?.isValid() || expiresAt.valueOf() <= Date.now()} onConfirm={() => change('active')} />
          {record?.state === 'active' && <ConfirmAction key={`revoke:${subjectId}:${revision}`} label={text('撤销参与', 'Revoke participation')}
            prompt={text(`撤销成员 ${subjectId} 的任务摘要访问？`, `Revoke summary access for ${subjectId}?`)}
            disabled={busy || !canWrite} onConfirm={() => change('revoked')} />}
        </div>
      </>}
    </>}
    {!readOnly && !canWrite && <Alert type="warning" title={text('当前无法保存参与变更。', 'Participation changes cannot be saved right now.')} />}
    {message === 'saved_unverified' && <Alert type="warning" title={text('参与变更已确认，请重新读取当前参与状态。',
      'Change confirmed. Check the current participation status again.')} />}
    {message === 'saved' && <Alert type="success" title={text('原参与变更已确认。', 'The original change is confirmed.')} />}
    {message === 'not_observed' && <Alert type="warning" title={text('仍未查到原结果，请稍后继续核对。', 'The result has not been observed. Check again later.')} />}
    {(message === 'unavailable' || message === 'receipt_unavailable') && <Alert type="warning" title={message === 'receipt_unavailable' || pending && !readOnly
      ? text('未能核对原结果，请稍后再试。', 'The original result could not be checked. Try again later.')
      : text('暂无法读取参与状态。', 'Participation could not be read.')} />}
  </section>;
}
