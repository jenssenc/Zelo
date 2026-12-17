import { useNavigate, useRentalAssistant } from "../host";
/** Human review of the current guarded Core parameters, then one explicit quote
 * request. All amounts/versions come from the original Core receipt. Incomplete
 * conditions can locate the original answer form or an authorized business
 * page; neither path submits or substitutes the original quote operation. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AI_TASK_INPUT_QUOTE_ROW_TARGET_VERSION, type AiConversationTurnObservationDraft, type AiSceneQuotePreparationDraft } from '@rental-os/shared';

import { ActionButton, Alert, Button, ConfirmAction, Table } from "@rental-os/platform-admin/ui";
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../agent-task-source';
import { ConversationQuoteConfirmationSession, type QuoteAnswerReference, type ConfirmedQuoteSource, type QuoteConfirmationState } from './conversation-quote-confirmation-session';
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { formatTimestamp } from "@rental-os/rental-legacy-ai-admin/source/ai-native/formatters";
import { conversationReadAccessDenied } from './conversation-read-errors';
import { useOriginalExecutionConfirmation } from './useOriginalExecutionConfirmation';
import { OriginalQuoteSummary } from './OriginalQuoteSummary';
import type { TaskInputFocusTarget } from './TaskClarification';

/** Match the original quote question producer's field vocabulary. The editor
 * independently checks the displayed contract and exact optional row target. */
function quoteInputFocusTarget(observation: NonNullable<QuoteConfirmationState['preparation']>, sourceField: string): TaskInputFocusTarget | undefined {
  const { preparation, candidate, inputFingerprint } = observation;
  if (!('selectionRevision' in preparation) || !preparation.selectionRevision || !('clarifications' in preparation)) return;
  const clarification = preparation.clarifications?.find(value => value.field === sourceField);
  if (!clarification) return;
  const row = /^items\.(0|[1-9][0-9]*)(?:\.(pricingUnit|usageQuantity))?$/u.exec(sourceField);
  const rowIndex = row ? Number(row[1]) : undefined;
  if (rowIndex !== undefined && (!candidate.items || rowIndex >= candidate.items.length)) return;
  const fields: Partial<Record<string, TaskInputFocusTarget['field']['fieldId']>> = {
    start: 'starts_at', end: 'ends_at', customerId: 'customer_selection',
    'bookingIdentity.corporateCustomerId': 'enterprise_selection',
    'bookingIdentity.enterpriseContractAndPayer': 'enterprise_payer_selection',
    fulfillmentMode: 'fulfillment_selection', deliveryAddressId: 'delivery_address_selection',
    location: 'pickup_location', returnLocation: 'return_location',
  };
  let fieldId = Object.hasOwn(fields, sourceField) ? fields[sourceField] : undefined;
  if (row) fieldId = row[2] === 'pricingUnit' ? 'pricing_unit_selection' : row[2] === 'usageQuantity' ? 'usage_quantity' : 'item_selection';
  else if (sourceField === 'items' && (!candidate.items || candidate.items.length === 1)) fieldId = 'item_selection';
  if (!fieldId) return;
  if (fieldId === 'usage_quantity') {
    if (rowIndex === undefined || candidate.items?.[rowIndex].pricingUnit !== 'usage'
      || preparation.clarifications?.some(value => value.field === `items.${rowIndex}.pricingUnit` && value.candidates.length)) return;
  } else if (fieldId !== 'starts_at' && fieldId !== 'ends_at' && !clarification.candidates.length) return;
  const target = rowIndex !== undefined && candidate.items && candidate.items.length > 1
    ? { bindingVersion: AI_TASK_INPUT_QUOTE_ROW_TARGET_VERSION, kind: 'quote_item' as const, rowIndex, candidateInputFingerprint: inputFingerprint }
    : undefined;
  return { taskId: observation.receipt.taskId, contract: { code: 'original_quote_parameters', version: preparation.selectionRevision },
    field: { fieldId, ...(target ? { target } : {}) } };
}

export function ConversationQuoteConfirmation({ identity, conversationId, turn, answer, current, onAccessDenied, onQuoteSource,
  onInputRequested, onOpenOrderForm, readOnReturn, newWorkAllowed = true }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; answer: QuoteAnswerReference | null;
  current: () => boolean; onAccessDenied: () => void; onQuoteSource?: (source: ConfirmedQuoteSource | null) => void;
  onInputRequested?(origin: Element, target?: TaskInputFocusTarget): void;
  onOpenOrderForm?(): void | (() => void);
  readOnReturn?: object;
  newWorkAllowed?: boolean;
}) {
  const { aiConversationsApi, useAuthStore, currentSessionEpoch, currentSessionSignal, APP_ROUTES, canAccessRoute } = useRentalAssistant();

  const { t, locale } = useAiManagementLocale(), auth = useAuthStore(), epoch = currentSessionEpoch();
  const navigate = useNavigate(), taskNavigation = useAgentTaskNavigation();
  const [formIssue, setFormIssue] = useState<'changed' | 'return_unavailable' | null>(null);
  const authority = JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, epoch]);
  const owner = JSON.stringify([identity, conversationId, turn, authority]);
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const scope = useRef({ owner, answer, current, onAccessDenied, onInputRequested, newWorkAllowed });
  scope.current = { owner, answer, current, onAccessDenied, onInputRequested, newWorkAllowed };
  const mounted = useRef(false);
  const formFlight = useRef<{ owner: string; cancelled: boolean } | null>(null);
  const owns = () => {
    const now = useAuthStore.getState();
    return scope.current.owner === owner && !currentSessionSignal().aborted && epoch === currentSessionEpoch()
      && authority === JSON.stringify([now.tenant?.tenantId, now.currentWorkspaceId, now.user, currentSessionEpoch()]);
  };
  const active = () => owns() && !document.hidden && scope.current.current();
  const session = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.sessionStorage; } catch { /* no original journal means no execution */ }
    return new ConversationQuoteConfirmationSession(conversationId, turn, aiConversationsApi,
      active, () => scope.current.answer, storage,
      `ai-conversation-core-quote:${identity}:${conversationId}:${turn.admissionKey}`, () => scope.current.newWorkAllowed);
  }, [owner]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const confirmQuote = useOriginalExecutionConfirmation(state, session.snapshot, () => active() && scope.current.newWorkAllowed);
  useEffect(() => { onQuoteSource?.(state.source); return () => onQuoteSource?.(null); }, [state.source, onQuoteSource]);
  useEffect(() => { mounted.current = true; session.activate(); return () => { mounted.current = false; session.dispose(); }; }, [session]);
  useEffect(() => { formFlight.current = null; session.retract(); setFormIssue(null); }, [session, JSON.stringify(answer)]);
  useEffect(() => {
    const cancelNavigation = () => {
      const flight = formFlight.current;
      if (flight?.owner === owner) flight.cancelled = true;
    };
    const clear = () => { cancelNavigation(); session.retract(); };
    document.addEventListener('pointerdown', cancelNavigation, true);
    document.addEventListener('keydown', cancelNavigation, true);
    document.addEventListener('visibilitychange', clear);
    return () => {
      document.removeEventListener('pointerdown', cancelNavigation, true);
      document.removeEventListener('keydown', cancelNavigation, true);
      document.removeEventListener('visibilitychange', clear);
      clear();
    };
  }, [owner, session]);
  const allowed = active();
  useEffect(() => { if (!allowed) session.retract(); }, [session, allowed]);
  const run = async <T,>(action: () => Promise<T>) => {
    if (!mounted.current || !active()) throw Error('AI_SCOPE_CHANGED');
    try { return await action(); } catch (error) {
      if (mounted.current && owns() && conversationReadAccessDenied(error, active())) {
        session.retract(); scope.current.onAccessDenied();
      }
      throw error;
    }
  };
  const handledReturn = useRef<object | undefined>(undefined);
  useEffect(() => {
    if (!readOnReturn || !allowed || state.busy || (!state.locked && !answer) || handledReturn.current === readOnReturn) return;
    const frame = requestAnimationFrame(() => {
      const observed = session.snapshot();
      if (!mounted.current || !active() || observed.busy || (!observed.locked && !scope.current.answer)) return;
      handledReturn.current = readOnReturn;
      void run(observed.locked ? session.reconcile : session.inspect).catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [readOnReturn, allowed, state.locked, state.busy, answer, session]);
  const p = state.preparation?.preparation ?? state.notAttemptedPreparation, result = state.result, quote = result?.quote;
  const inputTargets = new Map<string, TaskInputFocusTarget>();
  if (onInputRequested && state.preparation && p && 'clarifications' in p) {
    for (const clarification of p.clarifications ?? []) {
      const target = quoteInputFocusTarget(state.preparation, clarification.field);
      if (target) inputTargets.set(clarification.field, target);
    }
  }
  const inputCurrent = (basis = state) => mounted.current && active() && session.snapshot() === basis && !basis.busy && !basis.locked;
  const mayOpenForm = (basis = state) => {
    const now = useAuthStore.getState();
    const preparation = basis.preparation?.preparation;
    return inputCurrent(basis) && !!preparation && preparation.status !== 'ready' && !!now.token && now.sessionVerified && !!now.tenant?.tenantId
      && !!now.currentWorkspaceId && !!now.user && canAccessRoute(APP_ROUTES.orderCreate, now.hasPermission, now.hasCapability,
        now.tenant.categoryCode, Boolean(now.user.isSaasAdmin), now.hasTenantMembershipPermission);
  };
  const openOrderForm = async () => {
    if (!mayOpenForm() || !turn.task || formFlight.current) throw Error('AI_SCOPE_CHANGED');
    const flight = { owner, cancelled: false };
    formFlight.current = flight;
    const stillHere = () => formFlight.current === flight && !flight.cancelled && mounted.current && active();
    setFormIssue(null);
    try {
      const checked = await run(() => session.verifyManualForm(state));
      if (!stillHere()) throw Error('AI_SCOPE_CHANGED');
      if (!checked) { setFormIssue('changed'); throw Error('AI_REVISION_CONFLICT'); }
      let forget: void | (() => void) = undefined;
      try {
        const returnState = taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId: turn.task.taskId });
        if (!returnState || !mayOpenForm(checked)) throw Error('AI_SCOPE_CHANGED');
        forget = onOpenOrderForm?.();
        if (!stillHere() || !mayOpenForm(checked)) throw Error('AI_SCOPE_CHANGED');
        await navigate(APP_ROUTES.orderCreate.path, { state: returnState });
      } catch (error) {
        if (typeof forget === 'function') forget();
        if (stillHere()) setFormIssue('return_unavailable');
        throw error;
      }
    } finally { if (formFlight.current === flight) formFlight.current = null; }
  };
  return <section hidden={!allowed} inert={!allowed} aria-label={t('Core 报价确认')} style={{ overflowWrap: 'anywhere' }} aria-busy={state.busy}>
    <div className="panel-toolbar">
      <ActionButton label={t(state.locked ? '核对原 Core 报价收据' : '读取当前报价条件')} disabled={state.busy || !state.locked && !answer}
        onAction={() => { setFormIssue(null); return run(state.locked ? session.reconcile : session.inspect); }} />
      {state.ready && <ConfirmAction label={t('核价并保存报价')} disabled={!allowed || !newWorkAllowed || state.busy}
        prompt={t('确认下面的客户、商品、数量、租期及履约条件，并请求 Core 核价保存报价？价格随后由 Core 返回。')}
        doneLabel={label('原报价已保存', 'Original quote saved')}
        errorLabel={label('报价保存未确认', 'Quote save unconfirmed')}
        onStateChange={confirmQuote.onStateChange}
        onConfirm={() => run(() => { confirmQuote.requireCurrent(); return session.confirm(); })} />}
    </div>
    {!answer && !state.locked && <p className="muted">{t('请先提交补充信息或核对原回答收据，再读取报价条件。')}</p>}
    {onInputRequested && !state.locked && (!answer || state.feedback === 'answer_not_observed' || p && p.status !== 'ready') && <Button disabled={state.busy}
      onClick={event => { if (inputCurrent()) scope.current.onInputRequested?.(event.currentTarget); }}>
      {label('查看原任务补充信息', 'Review the original task input')}
    </Button>}
    {p && <>
      <QuotePreparationIssues preparation={p} inputTargets={inputTargets} disabled={state.busy || state.locked}
        onInputRequested={(origin, target) => { if (inputCurrent()) scope.current.onInputRequested?.(origin, target); }} />
      {'request' in p && <>
        <dl>
          <dt>{t('客户编号')}</dt><dd>{safeDisplayText(p.request.customerId, 191)}</dd>
          <dt>{t('下单身份')}</dt><dd>{safeDisplayText(p.request.bookingIdentity?.bookingIdentity, 80)}</dd>
          {p.request.bookingIdentity?.bookingIdentity === 'enterprise_employee' && <>
            <dt>{t('企业编号')}</dt><dd>{safeDisplayText(p.request.bookingIdentity.corporateCustomerId, 191)}</dd></>}
          <dt>{t('租期')}</dt><dd>{formatTimestamp(p.request.startAt).value} → {formatTimestamp(p.request.endAt).value}</dd>
          <dt>{t('时区')}</dt><dd>{safeDisplayText(p.timeZone, 100)}</dd>
          <dt>{t('履约方式')}</dt><dd>{safeDisplayText(p.request.fulfillmentMode, 80)}</dd>
          <dt>{t('履约门店编号')}</dt><dd>{safeDisplayText(p.request.fulfillmentLocationId, 191)}</dd>
          {p.request.returnLocationId && <><dt>{t('归还门店编号')}</dt><dd>{safeDisplayText(p.request.returnLocationId, 191)}</dd></>}
          {p.request.deliveryAddressId && <><dt>{t('送货地址编号')}</dt><dd>{safeDisplayText(p.request.deliveryAddressId, 191)}</dd></>}
          <dt>{t('配置版本')}</dt><dd>{safeDisplayText(p.configVersion, 191)}</dd>
          <dt>{t('库存观察时间')}</dt><dd>{formatTimestamp(p.availability.observedAt).value}</dd>
        </dl>
        <QuotePreparationLines preparation={p} />
        <p className="muted">{t('当前读取不锁定库存；核价前会重新核对。保存报价不批准建单或支付。')}</p>
      </>}
    </>}
    {turn.task && (mayOpenForm() || state.busy && formFlight.current?.owner === owner) && <ActionButton variant="secondary"
      label={label('查看原订单表单', 'Open the original order form')}
      pendingLabel={label('正在核对原报价条件', 'Checking original quote conditions')}
      successLabel={label('已打开原订单表单', 'Original order form opened')}
      onAction={openOrderForm} />}
    {formIssue && <Alert type="warning" title={formIssue === 'changed'
      ? label('原报价条件已更新，请先审阅当前材料。', 'The quote conditions changed. Review the current material first.')
      : label('原任务返回暂不可用，请在此重新读取当前报价条件。', 'The task return entry is unavailable. Read the current quote conditions here.')} />}
    {result && <>
      {state.taskOutcome === 'saved_quote_completed' && <Alert type="success" title={label('报价已保存，本次报价任务已完成。',
        'The quote is saved and this quotation task is complete.')} />}
      {state.taskOutcome === 'saved_quote_completion_not_observed' && <Alert type="warning" title={label('任务完成状态尚未核实，请核对原报价收据。',
        'Task completion has not been verified. Check the original quote receipt.')} />}
      <p>{t('原 Core 结果')}: {safeDisplayText(result.status, 80)}</p>
      {quote ? <OriginalQuoteSummary quote={quote} />
        : <Alert type="warning" title={t('Core 尚未返回完整报价；只能核对原操作，不补造金额或重发。')} />}
    </>}
    {state.feedback === 'not_attempted' && <Alert type="warning" title={label('本次核价未开始，请按原定位核对。',
      'This quote request did not start. Check its original reference.')} />}
    {state.feedback === 'answer_not_observed' && <Alert type="warning" title={label('原回答收据尚未核实，请回原问题核对回答。',
      'The original answer receipt has not been verified. Check it in the original input form.')} />}
    {state.feedback === 'unavailable' && <Alert type="warning" title={label('当前报价条件暂不可读取，请重试读取。',
      'The current quote conditions are unavailable. Try reading them again.')} />}
    {state.feedback === 'conflict' && <Alert type="warning" title={label('原报价条件已变化，请重新读取后审阅。',
      'The original quote conditions changed. Read them again before reviewing.')} />}
    {state.feedback === 'unknown' && <Alert type="warning" title={t('原报价操作或当前条件待核对。条件变化须重新读取；已发送操作只读取原收据。')} />}
  </section>;
}

function QuotePreparationLines({ preparation }: { preparation: Extract<AiSceneQuotePreparationDraft, { request: unknown }> }) {
  const { t, locale } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const number = new Intl.NumberFormat(locale);
  const rows = preparation.request.lines.map((line, index) => {
    const observed = preparation.availability.result.lines.filter(row => row.itemGroupId === line.itemGroupId);
    const stock = observed.length === 1 && observed[0].requestedQuantity === line.quantity ? observed[0] : undefined;
    return { ...line, key: index, stock };
  });
  return <Table caption={label('原报价商品与库存观察', 'Original quote items and availability')}
    rowKey="key" pagination={false} sorting={false} onRefresh={null} dataSource={rows} columns={[
      { key: 'product', title: label('原商品', 'Original item'), render: (_, row) => <>
        {row.stock && <>{safeDisplayText(row.stock.itemGroupName, 191)}<br /></>}{safeDisplayText(row.itemGroupId, 191)}</> },
      { key: 'quantity', title: label('申请数量', 'Requested quantity'), render: (_, row) => number.format(row.quantity) },
      { key: 'pricingUnit', title: label('计价单位', 'Pricing unit'), render: (_, row) => safeDisplayText(row.pricingUnit, 80) },
      ...(rows.some(row => row.usageQuantity !== undefined) ? [{ key: 'usageQuantity', title: label('使用量', 'Usage quantity'),
        render: (_: unknown, row: typeof rows[number]) => row.usageQuantity === undefined ? label('未填写', 'Not specified') : number.format(row.usageQuantity) }] : []),
      { key: 'availableQuantity', title: label('观察到的可用数量', 'Observed availability'), render: (_, row) => row.stock
        ? number.format(row.stock.availableQuantity) : label('待核对', 'Unverified') },
    ]} />;
}

/** These are the guarded preparation's own reasons and field references.
 * Candidate labels are display data, never selections or navigation targets. */
function QuotePreparationIssues({ preparation, inputTargets, disabled, onInputRequested }: {
  preparation: AiSceneQuotePreparationDraft; inputTargets: ReadonlyMap<string, TaskInputFocusTarget>; disabled: boolean;
  onInputRequested(origin: Element, target: TaskInputFocusTarget): void;
}) {
  const { t, locale } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const statusLabels = {
    ready: ['报价条件已准备', 'Quote conditions are ready'],
    missing_input: ['报价条件待补充', 'Quote conditions need more information'],
    ambiguous: ['报价条件有多个候选', 'Quote conditions need an explicit choice'],
    qualification_required: ['需核对原资格', 'Original qualification needs verification'],
    unavailable: ['当前报价条件不可用', 'Current quote conditions are unavailable'],
  } as const;
  const reasons: Record<string, readonly [string, string]> = {
    enterprise_identity_reader_unavailable: ['当前企业身份不可读取，请沿原资格流程核对。', 'The current company identity is unavailable. Use the original qualification flow.'],
    category_unavailable: ['当前品类不可用于这次报价。', 'The current category is unavailable for this quote.'],
    enterprise_payer_authority_unavailable: ['企业签约或付款资格尚未核实。', 'Company contract or payment authority has not been verified.'],
    direct_corporate_booking_not_supported: ['请在原预约流程选择实际使用人及企业身份。', 'Select the actual user and company identity in the original booking flow.'],
    current_product_rates_unavailable: ['当前商品的有效价格不可读取。', 'The current effective product rates are unavailable.'],
    category_configuration_unavailable: ['当前品类配置尚不支持所需报价条件。', 'The current category configuration does not support these quote conditions.'],
    current_customer_addresses_unavailable: ['当前客户的配送地址不可读取。', 'Delivery addresses for the current customer are unavailable.'],
    current_availability_insufficient: ['所选商品、租期或地点的可用数量不足。', 'Availability is insufficient for the selected products, period or location.'],
    pricing_group_booking_requires_original_flow: ['该商品使用定价组，请在原订单表单核对。', 'This product uses a pricing group. Review it in the original order form.'],
    duplicate_product_lines_require_original_form: ['商品行有重复，请在原订单表单核对商品和数量。', 'Product lines are duplicated. Review the products and quantities in the original order form.'],
  };
  const fields: Record<string, readonly [string, string]> = {
    request: ['报价条件', 'Quote conditions'], customerId: ['客户', 'Customer'], customerName: ['客户姓名', 'Customer name'],
    customerType: ['客户类型', 'Customer type'], bookingIdentity: ['预约身份', 'Booking identity'],
    'bookingIdentity.corporateCustomerId': ['企业身份', 'Company identity'],
    'bookingIdentity.enterpriseContractAndPayer': ['企业签约与付款选择', 'Company contract and payment choice'],
    items: ['商品与数量', 'Products and quantities'], start: ['开始时间', 'Start time'], end: ['结束时间', 'End time'],
    startAt: ['开始时间', 'Start time'], endAt: ['结束时间', 'End time'], fulfillmentMode: ['履约方式', 'Fulfillment mode'],
    location: ['领取地点', 'Pickup location'], locationId: ['领取地点', 'Pickup location'],
    fulfillmentLocationId: ['履约地点', 'Fulfillment location'], returnLocation: ['归还地点', 'Return location'],
    returnLocationId: ['归还地点', 'Return location'], deliveryAddressId: ['配送地址', 'Delivery address'],
    pricingRates: ['有效价格', 'Effective rates'], pricingUnits: ['计价单位', 'Pricing units'],
    selectionRevision: ['当前候选选择', 'Current candidate selection'],
    itemGroupId: ['商品', 'Product'], quantity: ['数量', 'Quantity'], pricingUnit: ['计价单位', 'Pricing unit'], usageQuantity: ['使用量', 'Usage quantity'],
  };
  const fieldLabel = (field: string) => {
    const item = /^items\.(\d+)(?:\.(\w+))?$/u.exec(field);
    if (item) {
      const name = fields[item[2] ?? 'itemGroupId'];
      return `${label('商品行', 'Product line')} ${Number(item[1]) + 1}${name ? ` · ${label(...name)}` : ''}`;
    }
    const name = fields[field];
    return name ? label(...name) : safeDisplayText(field, 191);
  };
  const [statusZh, statusEn] = statusLabels[preparation.status];
  const title = label(statusZh, statusEn);
  if (preparation.status === 'ready') return <p role="status">{title}</p>;
  const reason = 'reason' in preparation ? reasons[preparation.reason] : undefined;
  const missing = 'missingFields' in preparation ? preparation.missingFields ?? [] : [];
  const ambiguous = 'ambiguousFields' in preparation ? preparation.ambiguousFields ?? [] : [];
  const clarifications = 'clarifications' in preparation ? preparation.clarifications ?? [] : [];
  const issueList = (fields: string[]) => <ul>{fields.map(field => {
    const target = inputTargets.get(field);
    return <li key={field}>
      {fieldLabel(field)}{target && <Button size="small" variant="outlined" disabled={disabled}
        aria-label={`${label('定位补充字段', 'Locate input field')} · ${fieldLabel(field)}`}
        onClick={event => onInputRequested(event.currentTarget, target)}>{label('定位字段', 'Locate field')}</Button>}
    </li>;
  })}</ul>;
  return <section aria-label={label('报价条件待处理项', 'Quote conditions to resolve')}>
    <Alert type="warning" title={title} description={reason ? label(...reason) : undefined} />
    {missing.length > 0 && <><p>{label('待补充', 'Missing information')}</p>{issueList(missing)}</>}
    {ambiguous.length > 0 && <><p>{label('待明确选择', 'Explicit choice needed')}</p>{issueList(ambiguous)}</>}
    {clarifications.some(row => row.candidates.length > 0) && <details>
      <summary>{label('查看原读取候选', 'View candidates from the original read')}</summary>
      <dl>{clarifications.filter(row => row.candidates.length > 0).map((row, index) => <div key={`${row.field}:${index}`}>
        <dt>{fieldLabel(row.field)}</dt>
        <dd>{row.candidates.map(candidate => <p key={candidate.id}>
          {safeDisplayText(candidate.label, 191)} · {safeDisplayText(candidate.id, 191)}
          {candidate.phoneMasked && <> · {safeDisplayText(candidate.phoneMasked, 191)}</>}
        </p>)}{row.truncated && <p>{label('候选仅覆盖当前读取范围。', 'Candidates cover only the current read window.')}</p>}</dd>
      </div>)}</dl>
    </details>}
  </section>;
}
