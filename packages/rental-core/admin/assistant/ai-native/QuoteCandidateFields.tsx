import { useRentalAssistant } from "../host";
/** Human rental-condition candidates, not price/stock/identity facts.
 * Employee identity needs an original authorized company and explicit personal
 * payer; missing values remain for the original scene to clarify. */
import { RENTAL_FULFILLMENT_MODES, RENTAL_PRICING_UNIT_CODES, type AiSceneQuoteCandidate, type AiSceneQuotePreparationDraft } from '@rental-os/shared';
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from "../host";
import { useAgentTaskNavigation } from "@rental-os/platform-admin/core";
import { RENTAL_AGENT_TASK_SOURCE_ID } from "../agent-task-source";



import { Input, Select, Button, Alert, Table, ActionButton } from "@rental-os/platform-admin/ui";
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import styles from "@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css";
import { quoteNeedsOriginalOrderForm, type QuoteConditionDraft, type QuoteItemListEdit } from './quote-condition-draft';

// Only existing scalar controls can be focused from a retained edit. Old item
// positions never resolve to a current row.
const conditionFocusFields: Readonly<Record<string, string>> = {
  customerType: 'customerType', customerName: 'customerName', customerId: 'customerName',
  start: 'start', end: 'end', locationName: 'locationName', locationId: 'locationName',
  returnLocationName: 'returnLocationName', returnLocationId: 'returnLocationName',
};
export type QuoteCandidateFieldsHandle = { focusField(field: string): boolean };
type QuoteTaskOrigin = { taskId: string; current(): boolean; verifyDeparture(): Promise<() => boolean>;
  reread(): Promise<void>; remember?(): void | (() => void) };

/** Only manually edited values survive a changed preparation source. Old row
 * positions describe the retained input; they never select a new Core item. */
export function QuoteConditionDraftChanges({ changes, current, onEditField, disabled = false }: {
  changes: readonly QuoteConditionDraft[]; current: AiSceneQuoteCandidate;
  onEditField?(field: string): void; disabled?: boolean;
}) {
  const { locale, t } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const names: Record<string, [string, string]> = {
    customerType: ['客户类型', 'Customer type'], customerId: ['客户编号', 'Customer ID'], customerName: ['客户名称', 'Customer name'],
    bookingIdentity: ['预约身份', 'Booking identity'], deliveryAddressId: ['配送地址编号', 'Delivery address ID'],
    start: ['开始时间', 'Start'], end: ['结束时间', 'End'], fulfillmentMode: ['履约方式', 'Fulfillment mode'],
    locationName: ['领取地点', 'Pickup location'], returnLocationName: ['归还地点', 'Return location'],
    locationId: ['领取地点编号', 'Pickup location ID'], returnLocationId: ['归还地点编号', 'Return location ID'],
    productName: ['商品名称', 'Product name'], itemGroupId: ['商品组编号', 'Item group ID'], quantity: ['数量', 'Quantity'],
    pricingUnit: ['计价单位', 'Pricing unit'], usageQuantity: ['使用量', 'Usage quantity'],
  };
  const text = (value: unknown): string => {
    if (value === undefined || value === '') return label('已清空', 'Cleared');
    if (typeof value === 'boolean') return value ? label('是', 'Yes') : label('否', 'No');
    if (typeof value === 'string' || typeof value === 'number') return safeDisplayText(String(value), 500);
    return label('需重新选择', 'Choose again');
  };
  const fieldText = (key: string, value: unknown): string => {
    if (key !== 'bookingIdentity' || !value || typeof value !== 'object') return text(value);
    const identity = value as NonNullable<AiSceneQuoteCandidate['bookingIdentity']>;
    if (identity.bookingIdentity !== 'enterprise_employee') return text(identity.bookingIdentity);
    return [text(identity.bookingIdentity),
      `${label('企业编号', 'Company ID')} ${text(identity.corporateCustomerId)}`,
      `${label('企业签约与付款', 'Company contract and payment')} ${text(identity.enterpriseContractAndPayer)}`].join(' · ');
  };
  const fields = (values: QuoteConditionDraft['fields'] | NonNullable<QuoteConditionDraft['items']>[number]['values'],
    currentFields: object | null) => {
    const rows = Object.entries(values).flatMap(([key, value]) => {
      const name = names[key];
      if (!name) return [];
      const currentValue = currentFields && key in currentFields
        ? (currentFields as Record<string, unknown>)[key] : undefined;
      return [{ key, name: label(...name), retained: fieldText(key, value),
        current: currentFields ? currentValue === undefined ? label('未填写', 'Not entered') : fieldText(key, currentValue)
          : label('请在当前表单重新选择', 'Select in the current form') }];
    });
    return <Table rowKey="key" pagination={false} sorting={false} dataSource={rows} columns={[
      { key: 'field', title: label('字段', 'Field'), render: (_, row) => row.name },
      { key: 'retained', title: label('此前人工改动', 'Previous manual edit'), render: (_, row) => row.retained },
      { key: 'current', title: label('当前表单值', 'Current form value'), render: (_, row) => row.current },
      ...(currentFields && onEditField ? [{ key: 'action', title: label('操作', 'Action'),
        render: (_: unknown, row: { key: string }) => {
          const field = conditionFocusFields[row.key];
          return field ? <Button disabled={disabled} onClick={() => { if (!disabled) onEditField(field); }}>
            {label('编辑', 'Edit')} {label(...names[field])}
          </Button> : null;
        } }] : []),
    ]} />;
  };
  return <section className={styles.section} aria-label={label('保留的人工输入', 'Retained manual input')} style={{ overflowWrap: 'anywhere' }}>
    <h4>{label('保留的人工输入', 'Retained manual input')}</h4>
    <p>{label('原条件已变化。以下只保留此前的人工改动，请与当前条件对照后重新填写；商品行不会按旧位置自动匹配。',
      'The original conditions changed. Compare these retained edits with the current conditions and enter the intended values again. Previous row positions do not select current items.')}</p>
    {changes.map((draft, revision) => <div key={revision}>
      {changes.length > 1 && <h5>{label('第', 'Edit set')} {revision + 1}{locale === 'en-US' ? '' : ' 组人工改动'}</h5>}
      {Object.keys(draft.fields).length > 0 && fields(draft.fields, current)}
      {draft.items !== null && (draft.items.length ? <ol>{draft.items.map((item, index) => <li key={index}>
        <p>{item.originalIndex === undefined ? label('新增商品行', 'Added item row')
          : `${label('原商品行', 'Previous item row')} ${item.originalIndex + 1}`}</p>
        {Object.keys(item.values).length ? fields(item.values, null) : <p className="muted">{label('此行未改字段；原内容需重新核对。',
          'No fields were edited in this row. Its original contents must be read again.')}</p>}
      </li>)}</ol> : <p>{label('已移除全部商品行。', 'All item rows were removed.')}</p>)}
    </div>)}
  </section>;
}

export const QuoteCandidateFields = forwardRef<QuoteCandidateFieldsHandle, {
  value: AiSceneQuoteCandidate; onChange?: (value: AiSceneQuoteCandidate, listEdit?: QuoteItemListEdit) => void;
  disabled?: boolean; preparation?: AiSceneQuotePreparationDraft | null;
  taskOrigin?: QuoteTaskOrigin;
}>(function QuoteCandidateFields({ value, onChange, disabled = false, preparation, taskOrigin }, ref) {
  const { t } = useAiManagementLocale(), locked = disabled || !onChange;
  const fieldsRoot = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => ({
    focusField(field) {
      const target = conditionFocusFields[field], root = fieldsRoot.current;
      if (!target || locked || document.hidden || !root?.isConnected || root.closest('[hidden], [inert]')) return false;
      const control = root.querySelector<HTMLElement>(`[data-quote-field="${target}"] input, [data-quote-field="${target}"] [role="combobox"]`);
      if (!control || control.matches(':disabled, [aria-disabled="true"]') || control.tabIndex < 0
        || control.closest('[hidden], [inert]') || !control.getClientRects().length) return false;
      control.focus({ preventScroll: true });
      if (document.activeElement !== control) return false;
      control.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return true;
    },
  }), [locked, value]);
  const employee = value.customerType === 'personal' && value.bookingIdentity?.bookingIdentity === 'enterprise_employee';
  const unboundIdentity = () => value.bookingIdentity?.bookingIdentity === 'enterprise_employee'
    ? { bookingIdentity: 'enterprise_employee' as const } : value.bookingIdentity ? { bookingIdentity: 'personal' as const } : undefined;
  const change = (next: AiSceneQuoteCandidate, listEdit?: QuoteItemListEdit) => {
    if (!locked) onChange?.({ ...next, selectionRevision: undefined }, listEdit);
  };
  const edit = (key: 'customerName' | 'start' | 'end' | 'locationName' | 'returnLocationName', text: string) => {
    const next = { ...value, [key]: text || undefined };
    // A displayed name cannot retarget an already-resolved object implicitly.
    if (key === 'customerName') { next.customerId = undefined; next.bookingIdentity = unboundIdentity(); next.deliveryAddressId = undefined; }
    if (key === 'locationName') next.locationId = undefined;
    if (key === 'returnLocationName') next.returnLocationId = undefined;
    change(next);
  };
  const items = value.items ?? [];
  const clarifications = preparation && 'clarifications' in preparation ? preparation.clarifications ?? [] : [];
  const choose = (field: string, id: string) => {
    const row = clarifications.find(row => row.field === field), candidate = row?.candidates.find(candidate => candidate.id === id);
    if (locked || !candidate) return;
    const next = structuredClone(value), line = /^items\.(\d+)(?:\.(pricingUnit))?$/u.exec(field);
    if (field === 'customerId') {
      if (next.customerId !== id) next.bookingIdentity = unboundIdentity();
      next.customerId = id; next.customerName = candidate.label; next.deliveryAddressId = undefined;
    }
    else if (field === 'location') { next.locationId = id; next.locationName = candidate.label; }
    else if (field === 'returnLocation') { next.returnLocationId = id; next.returnLocationName = candidate.label; }
    else if (field === 'fulfillmentMode' && RENTAL_FULFILLMENT_MODES.includes(id as NonNullable<AiSceneQuoteCandidate['fulfillmentMode']>)) {
      next.fulfillmentMode = id as NonNullable<AiSceneQuoteCandidate['fulfillmentMode']>; next.deliveryAddressId = undefined;
    } else if (field === 'deliveryAddressId') next.deliveryAddressId = id;
    else if (field === 'bookingIdentity.corporateCustomerId' && employee) {
      // A different employer cannot inherit a previously chosen payer.
      next.bookingIdentity = { bookingIdentity: 'enterprise_employee', corporateCustomerId: id };
    } else if (field === 'bookingIdentity.enterpriseContractAndPayer' && employee
      && next.bookingIdentity?.bookingIdentity === 'enterprise_employee') {
      if (id !== 'personal_payer') return; next.bookingIdentity.enterpriseContractAndPayer = false;
    } else if (field === 'items') next.items = [{ productName: candidate.label, itemGroupId: id, quantity: 1 }];
    else if (line && next.items?.[Number(line[1])]) {
      const item = next.items[Number(line[1])];
      if (line[2]) { if (!RENTAL_PRICING_UNIT_CODES.includes(id as NonNullable<typeof item.pricingUnit>)) return; item.pricingUnit = id as NonNullable<typeof item.pricingUnit>; item.usageQuantity = undefined; }
      else { item.itemGroupId = id; item.productName = candidate.label; item.pricingUnit = undefined; item.usageQuantity = undefined; }
    } else return;
    change(next, field === 'items' ? { kind: 'replace' } : undefined);
  };
  const choiceLabel = (field: string) => ({ customerId: '选择客户', location: '选择领取地点', returnLocation: '选择归还地点',
    fulfillmentMode: '选择履约方式', deliveryAddressId: '选择配送地址', items: '选择商品',
    'bookingIdentity.corporateCustomerId': '选择当前受权企业', 'bookingIdentity.enterpriseContractAndPayer': '选择签约与付款方' }[field]
    ?? (/^items\.\d+\.pricingUnit$/u.test(field) ? '选择计价单位' : /^items\.\d+$/u.test(field) ? '选择商品' : null));
  return <div ref={fieldsRoot} className={styles.section} aria-label={t('租赁条件')}>
    <label data-quote-field="customerType">{t('客户类型')}<Select value={value.customerType} disabled={locked}
      options={[{ value: 'personal', label: t('个人客户') }, { value: 'corporate', label: t('企业客户') }]}
      onChange={next => change({ ...value, customerType: next as AiSceneQuoteCandidate['customerType'], customerId: undefined,
        customerName: undefined, bookingIdentity: undefined, deliveryAddressId: undefined })} /></label>
    <label data-quote-field="customerName">{t('客户名称')}<Input value={value.customerName ?? ''} maxLength={191} disabled={locked}
      onChange={event => edit('customerName', event.currentTarget.value)} /></label>
    {value.customerType === 'personal' && <label>{t('预约身份')}<Select value={value.bookingIdentity?.bookingIdentity}
      placeholder={t('预约身份')} disabled={locked}
      options={[{ value: 'personal', label: t('个人') }, { value: 'enterprise_employee', label: t('企业员工') }]}
      onChange={identity => {
        if (!['personal', 'enterprise_employee'].includes(String(identity))) return;
        change({ ...value, customerType: 'personal', bookingIdentity: identity === 'personal'
          ? { bookingIdentity: 'personal' } : { bookingIdentity: 'enterprise_employee' } });
      }} /></label>}
    {quoteNeedsOriginalOrderForm(value, preparation) && <QuoteOrderFormBoundary disabled={locked} taskOrigin={taskOrigin} employee={employee} />}
    {employee && value.bookingIdentity?.bookingIdentity === 'enterprise_employee' && <>
      {value.bookingIdentity.corporateCustomerId && <span>{t('企业编号')}: {safeDisplayText(value.bookingIdentity.corporateCustomerId, 191)}</span>}
      {value.bookingIdentity.enterpriseContractAndPayer === false && <span>{t('选择签约与付款方')}: {t('个人')}</span>}
    </>}
    {items.map((item, index) => <div key={index} className={styles.toolbar}>
      <label>{t('商品名称')}<Input value={item.productName ?? ''} maxLength={191} disabled={locked} onChange={event =>
        change({ ...value, items: items.map((row, i) => i === index ? { ...row, productName: event.currentTarget.value || undefined,
          itemGroupId: undefined, pricingUnit: undefined, usageQuantity: undefined } : row) })} /></label>
      <label>{t('数量')}<Input type="number" value={item.quantity} min={1} max={10000} step={1} disabled={locked} onChange={event =>
        change({ ...value, items: items.map((row, i) => i === index ? { ...row, quantity: Number(event.currentTarget.value) } : row) })} /></label>
      {item.pricingUnit && <><span>{t('计价单位')}: {t(item.pricingUnit)}</span><Button disabled={locked} onClick={() => change({ ...value,
        items: items.map((row, i) => i === index ? { ...row, pricingUnit: undefined, usageQuantity: undefined } : row) })}>{t('重新选择计价单位')}</Button></>}
      {item.pricingUnit === 'usage' && <label>{t('使用量')}<Input type="number" value={item.usageQuantity ?? ''} min={0} max={1000000} disabled={locked}
        onChange={event => change({ ...value, items: items.map((row, i) => i === index ? { ...row,
          usageQuantity: event.currentTarget.value === '' ? undefined : Number(event.currentTarget.value) } : row) })} /></label>}
      <Button disabled={locked} onClick={() => change({ ...value, items: items.length > 1 ? items.filter((_, i) => i !== index) : undefined },
        { kind: 'remove', index })}>{t('移除商品')}</Button>
    </div>)}
    <Button disabled={locked || items.length >= 50} onClick={() => change({ ...value, items: [...items, { quantity: 1 }] }, { kind: 'append' })}>{t('添加商品')}</Button>
    {(['start', 'end', 'locationName', 'returnLocationName'] as const).map((key, index) => <label key={key} data-quote-field={key}>
      {t(['开始时间', '结束时间', '领取地点', '归还地点'][index])}<Input value={value[key] ?? ''}
        maxLength={key === 'start' || key === 'end' ? 80 : 191} disabled={locked} onChange={event => edit(key, event.currentTarget.value)} />
    </label>)}
    {clarifications.map(row => {
      if (row.field.startsWith('bookingIdentity.') && !employee) return null;
      const candidates = row.field === 'bookingIdentity.enterpriseContractAndPayer'
        ? row.candidates.filter(candidate => candidate.id === 'personal_payer') : row.candidates;
      const label = choiceLabel(row.field); return label && candidates.length > 0 ? <label key={row.field}>
      {t(label)}<Select disabled={locked} placeholder={t(label)} options={candidates.map(candidate => ({ value: candidate.id,
        label: `${t(candidate.label)}${candidate.phoneMasked ? ` · ${candidate.phoneMasked}` : ''}` }))}
        onChange={id => choose(row.field, String(id))} />{row.truncated && <span>{t('候选仅覆盖当前读取范围。')}</span>}
    </label> : null; })}
    {preparation && 'selectionRevision' in preparation && typeof preparation.selectionRevision === 'string'
      && 'missingFields' in preparation && preparation.missingFields?.includes('selectionRevision') && <Button disabled={locked}
        onClick={() => { if (!locked) onChange?.({ ...value, selectionRevision: preparation.selectionRevision }); }}>{t('确认当前候选选择')}</Button>}
    <p>{t('这些是待核对条件。缺项和歧义由原场景澄清，身份、可租性与金额以 Core 为准。')}</p>
  </div>;
});

/** The registered order form has its own access check. A task-linked visit
 * also needs freshly verified quote conditions and an exact task return. */
export function QuoteOrderFormBoundary({ disabled = false, taskOrigin, employee = false }: {
  disabled?: boolean; taskOrigin?: QuoteTaskOrigin; employee?: boolean;
}) {
  const { APP_ROUTES, canAccessRoute, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();

  useAuthStore();
  const { locale } = useAiManagementLocale(), navigate = useNavigate(), taskNavigation = useAgentTaskNavigation();
  const binding = () => { const auth = useAuthStore.getState(); return JSON.stringify([
    auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, currentSessionEpoch()]); };
  const [origin] = useState(() => ({ binding: binding(), signal: currentSessionSignal() }));
  const [failedTaskReturn, setFailedTaskReturn] = useState<string | null>(null);
  const formFlight = useRef<{ cancelled: boolean; address: string } | null>(null);
  useLayoutEffect(() => {
    const cancel = () => { if (formFlight.current) formFlight.current.cancelled = true; };
    const visibility = () => { if (document.hidden) cancel(); };
    document.addEventListener('pointerdown', cancel, true);
    document.addEventListener('keydown', cancel, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('popstate', cancel);
    return () => {
      formFlight.current = null;
      document.removeEventListener('pointerdown', cancel, true);
      document.removeEventListener('keydown', cancel, true);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('popstate', cancel);
    };
  }, []);
  const mayOpenRoute = () => {
    const auth = useAuthStore.getState();
    return !document.hidden && !origin.signal.aborted && currentSessionSignal() === origin.signal && binding() === origin.binding
      && !!auth.token && !!auth.sessionVerified
      && !!auth.tenant?.tenantId && !!auth.currentWorkspaceId && !!auth.user
      && canAccessRoute(APP_ROUTES.orderCreate, auth.hasPermission, auth.hasCapability,
        auth.tenant.categoryCode, Boolean(auth.user.isSaasAdmin), auth.hasTenantMembershipPermission);
  };
  const permitted = () => mayOpenRoute() && (taskOrigin ? taskOrigin.current() : !disabled);
  const makeReturnState = () => taskOrigin ? taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID,
    taskId: taskOrigin.taskId }) : null;
  const returnState = makeReturnState();
  const openOrderForm = async () => {
    if (!permitted() || formFlight.current) throw Error('AI_SCOPE_CHANGED');
    const flight = { cancelled: false, address: window.location.href };
    formFlight.current = flight;
    setFailedTaskReturn(null);
    try {
      const sourceCurrent = taskOrigin ? await taskOrigin.verifyDeparture() : permitted;
      const current = () => formFlight.current === flight && !flight.cancelled && window.location.href === flight.address
        && mayOpenRoute() && sourceCurrent();
      if (!current()) throw Error('AI_SCOPE_CHANGED');
      let forget: void | (() => void) = undefined;
      try {
        const state = makeReturnState();
        if (taskOrigin && !state) throw Error('AI_RESOURCE_UNAVAILABLE');
        if (!current()) throw Error('AI_SCOPE_CHANGED');
        if (state) forget = taskOrigin?.remember?.();
        if (!current()) throw Error('AI_SCOPE_CHANGED');
        await navigate(APP_ROUTES.orderCreate.path, { state });
      } catch (error) {
        if (typeof forget === 'function') forget();
        if (taskOrigin && current()) setFailedTaskReturn(taskOrigin.taskId);
        throw error;
      }
    } finally { if (formFlight.current === flight) formFlight.current = null; }
  };
  return <>
    {employee ? <Alert type="warning" title={locale === 'en-US' ? 'Employee booking requires the original customer confirmation.' : '企业预约需使用人完成原确认。'}
      description={locale === 'en-US'
        ? 'For company payment, read the original quote using the confirmed delegation in this conversation. Customer confirmation and company approval follow the original workflow. Changed rental conditions require a newly confirmed delegation.'
        : '企业签约付款通过本对话的原企业委托编号读取原报价，使用人确认和企业审批沿原流程处理。租赁条件变化后，由使用人重新准备并确认委托。'} />
      : <Alert type="warning" title={locale === 'en-US' ? 'Review pricing and product lines in the original order form.' : '请在原订单表单核对计价与商品行。'} />}
    {permitted() && taskOrigin && (!returnState || failedTaskReturn === taskOrigin.taskId) && <>
      <Alert type="warning" title={locale === 'en-US'
        ? 'The original task return entry is unavailable. Keep this draft and review its original proposal and conditions here.'
        : '原任务返回入口当前不可用，请保留输入，在此重新核对原提案与条件。'} />
      <ActionButton label={locale === 'en-US' ? 'Review original proposal and conditions' : '重新核对原提案与条件'}
        onAction={async () => {
          if (!permitted()) throw Error('AI_SCOPE_CHANGED');
          setFailedTaskReturn(null);
          await taskOrigin.reread();
        }} />
    </>}
    {(formFlight.current || permitted() && (!taskOrigin || returnState && failedTaskReturn !== taskOrigin.taskId)) && <ActionButton variant="secondary"
      label={locale === 'en-US' ? 'Open the original order form' : '打开原订单表单'}
      pendingLabel={locale === 'en-US' ? 'Checking the original conditions' : '正在核对原条件'}
      successLabel={locale === 'en-US' ? 'Order form opened' : '已打开订单表单'} onAction={openOrderForm} />}
  </>;
}
