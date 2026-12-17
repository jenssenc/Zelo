import { useRentalAssistant } from "../host";
import { createAiNotificationDraftsApi } from "../api/aiNotificationDrafts";
import { createRentalGovernanceApi } from "../../governance/client";
/** Customer-bound original unsent draft consumer. Templates and contacts remain
 * governed by their original routes. The user reviews masked material and saves
 * once; result recovery reads the original key without a send or retry action.
 * Human fields survive GUI navigation in the current session's memory. A fresh
 * matching template is required before those fields become editable again. */
import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { RentalNotificationTemplateV1 } from '@rental-os/shared';
import { ActionButton, Alert, ConfirmAction, Input, Select } from "@rental-os/platform-admin/ui";
import { createNotificationDraftSession, notificationDraftStore, notificationDraftInputMemory,
  type NotificationDraftInput } from './notification-draft-session';
import { conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';
import { useOriginalMaterialConfirmation } from './useOriginalExecutionConfirmation';
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { safeDisplayText, displayTextContent } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { formatTimestamp } from "@rental-os/rental-legacy-ai-admin/source/ai-native/formatters";
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import styles from "@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css";


export function NotificationDraftFlow({ customerId, current, visible = true }: {
  customerId: string; current(): boolean; visible?: boolean;
}) {
  const { session: hostSession, useAuthStore, currentSessionEpoch, currentSessionSignal } = useRentalAssistant();
  const aiNotificationDraftsApi = useMemo(() => createAiNotificationDraftsApi(hostSession), [hostSession]);
  const fingerprint = () => {
    const auth = useAuthStore.getState();
    return JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, currentSessionEpoch()]);
  };
  const auth = useAuthStore(), { t, locale } = useAiManagementLocale(), [, changed] = useReducer(value => value + 1, 0);
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const name = useId(), identity = fingerprint(), epoch = currentSessionEpoch(), signal = currentSessionSignal();
  const draftOwner = JSON.stringify([identity, customerId]);
  const memory = useMemo(() => notificationDraftInputMemory(signal, draftOwner), [signal, draftOwner]);
  const [templatePage, setTemplatePage] = useState<{ owner: string; rows: RentalNotificationTemplateV1[] } | null>(null);
  const [editor, setEditor] = useState<{ owner: string; input: NotificationDraftInput } | null>(null);
  const [draftFeedback, setDraftFeedback] = useState<'restored' | 'changed' | null>(null);
  const [error, setError] = useState(false), [loading, setLoading] = useState(false);
  const owner = useRef({ identity, customerId, current, visible, signal }); owner.current = { identity, customerId, current, visible, signal };
  const mounted = useRef(true), templateRequest = useRef<AbortController | null>(null), templateGeneration = useRef(0);
  const presentationGeneration = useRef(0);
  const clearInputTarget = useRef<NotificationDraftInput | null>(null);
  const removedFieldsTarget = useRef<NotificationDraftInput | null>(null);
  const hasPermission = (value: typeof auth) => value.sessionVerified && !!value.token && !!value.tenant?.tenantId
    && !!value.currentWorkspaceId && !!value.user && !value.user.isSaasAdmin
    && value.hasPermission('system:integration:manage') && value.hasTenantMembershipPermission('rental-os:customer:reveal-sensitive')
    && (value.hasTenantMembershipPermission('rental-os:member:view') || value.hasTenantMembershipPermission('rental-os:member:manage'));
  const owns = () => identity === fingerprint() && epoch === currentSessionEpoch() && currentSessionSignal() === signal && !signal.aborted;
  const live = () => mounted.current && owner.current.visible && owner.current.identity === identity
    && owner.current.customerId === customerId && owner.current.signal === signal && owns()
    && hasPermission(useAuthStore.getState()) && !document.hidden && owner.current.current();
  const allowed = hasPermission(auth);
  const session = useMemo(() => {
    let storage: Storage | undefined;
    try { storage = window.localStorage; } catch { /* The store refuses saving without a durable original key. */ }
    return createNotificationDraftSession({ api: aiNotificationDraftsApi, customerId,
      current: live, changed, scope: { tenantId: auth.tenant?.tenantId ?? '', workspaceId: auth.currentWorkspaceId ?? '' },
      onOriginalOperation: operationKey => memory.clear(operationKey),
      store: notificationDraftStore(`rental-os:notification-draft:${auth.tenant?.tenantId}:${auth.currentWorkspaceId}:${auth.user?.id}:${customerId}`, storage) });
  }, [identity, customerId, signal, aiNotificationDraftsApi, memory]);
  const clearPresentation = () => {
    presentationGeneration.current++;
    clearInputTarget.current = null;
    removedFieldsTarget.current = null;
    templateGeneration.current++; templateRequest.current?.abort(); templateRequest.current = null;
    session.dispose(); setTemplatePage(null); setEditor(null); setDraftFeedback(null); setLoading(false); setError(false);
  };
  const available = allowed && visible && current();
  useLayoutEffect(() => {
    mounted.current = true;
    clearPresentation();
    if (!owns() || !hasPermission(useAuthStore.getState())) memory.clear();
    if (live()) session.activate();
    const visibility = () => { clearPresentation(); if (live()) session.activate(); changed(); };
    const revoke = () => {
      if (owns() && hasPermission(useAuthStore.getState())) return;
      memory.clear(); clearPresentation(); changed();
    };
    const unsubscribe = useAuthStore.subscribe(revoke);
    document.addEventListener('visibilitychange', visibility);
    signal.addEventListener('abort', revoke);
    return () => {
      mounted.current = false; unsubscribe(); document.removeEventListener('visibilitychange', visibility);
      signal.removeEventListener('abort', revoke);
      presentationGeneration.current++;
      templateGeneration.current++; templateRequest.current?.abort(); templateRequest.current = null; session.dispose();
      if (!owns() || !hasPermission(useAuthStore.getState())) memory.clear();
    };
  }, [session, available]);
  const observed = session.view.frame;
  useEffect(() => {
    if (observed?.state !== 'prepared') return;
    const remaining = Math.min(120000, Date.parse(observed.expiresAt) - Date.now());
    if (!(remaining > 0)) { session.invalidate(); return; }
    const timer = setTimeout(() => session.invalidate(), remaining);
    return () => clearTimeout(timer);
  }, [session, observed]);
  const view = session.view, templates = templatePage?.owner === draftOwner ? templatePage.rows : [];
  const input = editor?.owner === draftOwner ? editor.input : null;
  const template = input && templates.find(row => row.id === input.templateId && row.version === input.templateVersion
    && row.updatedAt === input.templateUpdatedAt), busy = !!view.busy || loading;
  const removedFields = template && input ? Object.keys(input.variables).filter(field => !Object.hasOwn(template.variableSchema, field)) : [];
  const saveConfirmation = useOriginalMaterialConfirmation(view, () => session.view,
    () => live() && !busy && session.view.frame?.state === 'prepared');
  if (!allowed || !visible || !live()) return null;
  const action = (work: () => Promise<unknown>) => async () => {
    if (!live()) throw Error('AI_SCOPE_CHANGED');
    const generation = presentationGeneration.current;
    try { session.activate(); return await work(); } catch (failure) {
      // An explicit refusal still clears this customer's parked fields after
      // GUI navigation. Local cancellation and temporary failures retain them.
      if (owns() && conversationReadAccessDenied(failure, false)) {
        memory.clear();
        if (mounted.current && owner.current.identity === identity && owner.current.customerId === customerId) {
          clearPresentation(); setError(true);
        }
      }
      if (live() && generation === presentationGeneration.current) {
        session.invalidate(); setError(true);
        if (conversationReceiptUnavailable(failure)) { setTemplatePage(null); setEditor(null); setDraftFeedback(null); }
      }
      throw failure;
    }
  };
  const readTemplates = action(async () => {
    if (busy || templateRequest.current) throw Error('AI_OPERATION_BUSY');
    const generation = ++templateGeneration.current, controller = new AbortController(); templateRequest.current = controller;
    const readingSignal = AbortSignal.any([signal, controller.signal]);
    setLoading(true); setError(false); setTemplatePage(null); setEditor(null); setDraftFeedback(null); session.invalidate();
    try {
      const rentalCoreApi = createRentalGovernanceApi((path, options) => hostSession.runtime.request(path, { ...options, signal: readingSignal }));
      const found = await rentalCoreApi.notificationTemplates();
      if (!live() || readingSignal.aborted || generation !== templateGeneration.current) throw Error('AI_SCOPE_CHANGED');
      const rows = found.filter(row => row.status === 'enabled' && ['sms', 'email'].includes(row.channel)
        && row.tenantId === auth.tenant!.tenantId && Object.keys(row.variableSchema).length <= 64);
      const saved = memory.read(), matches = saved && rows.filter(row => row.id === saved.templateId);
      if (saved && matches) {
        if (matches.length === 1) {
          const currentTemplate = matches[0], sameRevision = currentTemplate.version === saved.templateVersion
            && currentTemplate.updatedAt === saved.templateUpdatedAt;
          const restored = { ...saved, templateVersion: currentTemplate.version, templateUpdatedAt: currentTemplate.updatedAt };
          // These are the user's unsent fields. A new template revision still
          // requires another original preview and save confirmation. Removed
          // fields remain visible until the user explicitly discards them.
          memory.write(restored); setEditor({ owner: draftOwner, input: restored });
          setDraftFeedback(sameRevision ? 'restored' : 'changed');
        } else { memory.clear(saved.operationKey); setDraftFeedback('changed'); }
      }
      session.activate(); setTemplatePage({ owner: draftOwner, rows });
    } finally { if (templateRequest.current === controller) { templateRequest.current = null; setLoading(false); } }
  });
  const edit = (next: NotificationDraftInput | null) => {
    if (!live() || busy || session.view.operationKey || session.view.damaged) return;
    session.invalidate(); setEditor(next ? { owner: draftOwner, input: next } : null); setDraftFeedback(null); setError(false);
    if (next) memory.write(next); else memory.clear();
  };
  const material = view.frame?.state === 'prepared' ? view.frame.material : view.frame?.state === 'saved' ? view.frame.draft : null;
  const original = view.operationKey !== null;
  return <section className={styles.stack} aria-label={t('未发送通知草稿')}>
    <p className={styles.help}>{t('核对原客户收件人和通知模板，只保存草稿；发送须另行在原通知流程办理。')}</p>
    {view.damaged && <Alert type="warning" title={t('原操作定位无法读取，已阻止新草稿。')} />}
    {(view.pending || view.frame?.state === 'unknown') && <Alert type="warning" title={t('草稿保存结果待核对。')}
      description={t('只读取原操作；未观察到收据不表示未保存，不重新发送。')} />}
    {view.operationKey && <ActionButton label={t('核对原通知草稿')} disabled={busy || view.damaged} onAction={action(() => session.read())} />}
    {!original && !view.damaged && <>
      <ActionButton label={t('读取原通知模板')} pendingLabel={t('正在读取')} disabled={busy} onAction={readTemplates} />
      {!input && memory.read() && <p className={styles.help} role="status">{label('人工输入已在当前会话中保留，读取相同模板版本后可继续编辑。',
        'Unsent input is retained for this session. Read the same template revision to continue editing.')}</p>}
      {draftFeedback && <p className={styles.help} role="status">{draftFeedback === 'restored'
        ? label('已恢复人工输入，请重新核对通知草稿。', 'Unsent input restored. Review the notification draft again.')
        : input ? label('原模板已变化，人工输入仍保留，请按当前版本重新核对。',
          'The original template changed. Your input is retained. Review it against the current revision.')
          : label('原模板已不可用，请重新选择。', 'The original template is unavailable. Select a template again.')}</p>}
      <label className={styles.field} htmlFor={`${name}-template`}>{t('通知模板')}
        <Select id={`${name}-template`} value={input?.templateId || undefined} disabled={busy} placeholder={t('请选择原模板')}
          options={templates.map(row => ({ value: row.id, label: `${safeDisplayText(row.name, 191)} · ${row.channel} · v${row.version}` }))}
          onChange={value => {
            const selected = templates.find(row => row.id === value);
            if (selected && selected.id === input?.templateId) return;
            edit(selected ? { operationKey: crypto.randomUUID(), templateId: selected.id, templateVersion: selected.version,
              templateUpdatedAt: selected.updatedAt, variables: {} } : null);
          }} />
      </label>
      {template && Object.entries(template.variableSchema).map(([field, rule]) => <label key={field} className={styles.field} htmlFor={`${name}-${field}`}>
        {safeDisplayText(rule.label || field, 191)}{rule.required ? ' *' : ''}
        <Input id={`${name}-${field}`} value={input?.variables[field] ?? ''} maxLength={2000} disabled={busy}
          onChange={event => { if (input) edit({ ...input, variables: { ...input.variables, [field]: event.target.value } }); }} />
      </label>)}
      {input && removedFields.length > 0 && <section className={styles.section}>
        <Alert type="warning" title={label('当前模板已移除以下变量，须明确处理后再核对。',
          'The current template removed these variables. Resolve them before reviewing the draft.')} />
        <dl>{removedFields.map(field => <div key={field}><dt>{safeDisplayText(field, 64)}</dt>
          <dd>{safeDisplayText(input.variables[field], 2000)}</dd></div>)}</dl>
        <ConfirmAction label={label('清除已移除变量的输入', 'Clear removed variable inputs')} disabled={busy}
          prompt={label('清除这些已移除变量的本地输入？当前模板中的其他输入继续保留。',
            'Clear local input for these removed variables? Input for current template fields is retained.')}
          onStateChange={state => { removedFieldsTarget.current = state === 'confirming' ? input : null; }}
          onConfirm={async () => {
            const target = removedFieldsTarget.current; removedFieldsTarget.current = null;
            if (!live() || busy || session.view.busy || session.view.operationKey || session.view.damaged
              || !target || !template || !displaySame(target, input) || !displaySame(memory.read(), target))
              throw Error('AI_SCOPE_CHANGED');
            edit({ ...target, variables: Object.fromEntries(Object.entries(target.variables)
              .filter(([field]) => Object.hasOwn(template.variableSchema, field))) });
          }} />
      </section>}
      <ActionButton label={t('核对通知草稿')} pendingLabel={t('正在核对')} disabled={busy || !template || removedFields.length > 0}
        onAction={action(() => {
          if (!input || !template || removedFields.length > 0) throw Error('AI_SCOPE_CHANGED');
          return session.prepare({ operationKey: input.operationKey, customerId, templateId: template.id,
            templateVersion: template.version, variables: input.variables });
        })} />
      {(input || memory.read()) && <ConfirmAction label={label('清空人工输入', 'Clear unsent input')} disabled={busy}
        onStateChange={state => {
          if (state === 'idle') clearInputTarget.current = null;
          if (state === 'confirming') clearInputTarget.current = live() ? memory.read() : null;
        }} onConfirm={async () => {
          const target = clearInputTarget.current; clearInputTarget.current = null;
          if (!live() || busy || session.view.busy || session.view.operationKey || !target || !displaySame(memory.read(), target))
            throw Error('AI_SCOPE_CHANGED');
          edit(null);
        }} />}
    </>}
    {(error || !!view.error) && <Alert type="warning" title={t('通知草稿不可用，请核对当前权限、原模板和原操作。')} />}
    {material && <section className={styles.section}>
      <dl className={styles.facts}>
        <div><dt>{t('收件人')}</dt><dd>{material.recipient === null ? t('正文已按保留政策清除') : safeDisplayText(material.recipient, 191)}</dd></div>
        <div><dt>{t('原模板版本')}</dt><dd>{safeDisplayText(material.templateId, 191)} · v{material.templateVersion}</dd></div>
        <div><dt>{t('查询时点')}</dt><dd>{formatTimestamp(view.frame!.observedAt).value}</dd></div>
        <div><dt>{t('状态')}</dt><dd>{t(view.frame?.state === 'saved' ? '草稿已保存，未发送。' : '草稿未保存，未发送。')}</dd></div>
      </dl>
      {'bodyRetention' in material ? <Alert type="info" title={t('正文已按保留政策清除')}
        description={`${t('原未发送收据仍保留')} · ${formatTimestamp(material.bodyRetention.erasedAt).value}`} />
        : <><p>{displayTextContent(material.renderedTitle)}</p><p className={styles.help}>{displayTextContent(material.renderedBody)}</p></>}
      {view.frame?.state === 'prepared' && <>
        <p className={styles.help}>{t('按已核对的原收件人和模板保存草稿？本次不发送通知。')}</p>
        <ConfirmAction label={t('保存未发送草稿')} onStateChange={saveConfirmation.onStateChange}
          onConfirm={action(() => { saveConfirmation.requireCurrent(); return session.save(); })} disabled={busy} />
      </>}
      {view.frame?.state === 'saved' && <ActionButton label={t('准备另一份草稿')} disabled={busy} onAction={action(async () => {
        session.newDraft(); memory.clear(); setTemplatePage(null); setEditor(null); setDraftFeedback(null); setError(false);
      })} />}
    </section>}
  </section>;
}
