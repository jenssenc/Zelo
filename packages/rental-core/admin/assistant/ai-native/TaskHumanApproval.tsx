import type { createAiTaskCenterApi } from "@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter";
type AiTaskCenterApi = ReturnType<typeof createAiTaskCenterApi>;
import { useRentalAssistant } from "../host";
/** Explicit human review/decision and original approved-host continuation.
 * Displays frozen proposal boundaries and independently read step receipts;
 * registration/state is not a complete plan, rollback or execution grant.
 * Manual step selection leaves a requested locator, never a pending operation.
 * GUI return can restore that selection after reading the original steps;
 * proposal contents and approval confirmations are always read anew.
 * Expiry updates the visible controls without starting another request.
 * A recorded decision can locate its exact proposal for a fresh review.
 * Recovered order receipts retain their GUI entry before steps are reloaded.
 * No arbitrary action/Core callback; persist references only, never contents. */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { AI_PROPOSAL_DRAFT_VERSION, AI_TASK_DRAFT_VERSION, AI_STEP_STATUSES_DRAFT, AI_APPROVAL_ORDER_REVIEW_DRAFT_VERSION, RENTAL_FULFILLMENT_MODES, RENTAL_PRICING_UNIT_CODES,
  type AiTaskSnapshotDraft, type AiTaskDecisionQueryDraft, type AiTaskHumanReviewDraft,
  type AiTaskHumanDecisionReceiptDraft, type AiTaskReviewQueryDraft, type AiTaskBusinessObservationDraft,
  type AiTaskHumanContinueDraft, type AiApprovalOrderMaterialDraft, type AiApprovalApplicationReferenceDraft,
  type AiApprovalApplicationReviewDraft, type AiApprovedSettingsOperationReceiptDraft, type AiQuoteSelectionProofDraft,
  validateAiQuoteSelectionHttpValue } from "@rental-os/shared";

import { useAiManagementLocale as useLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { ActionButton, Alert, Button, ConfirmAction, Select, Table } from "@rental-os/platform-admin/ui";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { VisibleObservationBoundary } from "@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationBoundary";
import { formatAmount, formatTimestamp } from "@rental-os/rental-legacy-ai-admin/source/ai-native/formatters";
import { OriginalOrderReceiptLink } from './OriginalOrderReceiptLink';
import type { OrderTaskReturn } from './RegisteredOrderActions';
import { OriginalSettingsReceiptLink } from './OriginalSettingsReceiptLink';
import { conversationPresentationInterrupted, conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';
import { useOriginalExecutionConfirmation } from './useOriginalExecutionConfirmation';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { reviewDraftSignal } from './review-draft-lifetime';
import type { RepreparedQuoteTarget } from './quote-reprepare-session';

type ReviewStepPreference = { step?: { runId: string; stepId: string }; dismissedRequest?: string | null };
type ReviewMemory = { preferences: Map<string, ReviewStepPreference>; decisions: Map<string, AiTaskDecisionQueryDraft> };
type ApprovalRead<T> = { scope: object; value: T };
const reviewMemories = new WeakMap<AbortSignal, ReviewMemory>();
function retainReviewMemory(signal: AbortSignal) {
  if (signal.aborted) return;
  const current = reviewMemories.get(signal);
  if (current) return current;
  const memory: ReviewMemory = { preferences: new Map(), decisions: new Map() };
  reviewMemories.set(signal, memory);
  signal.addEventListener('abort', () => reviewMemories.delete(signal), { once: true });
  return memory;
}
const decisionLocatorKey = ({ taskId, runId, stepId, proposal }: AiTaskDecisionQueryDraft) => JSON.stringify([
  taskId, runId, stepId, proposal.proposalId, proposal.proposalRevision, proposal.reviewedPayloadHash, proposal.decision,
]);

const amountLabels = { rentalAmount: "租金", discountAmount: "折扣", couponAmount: "优惠券", serviceAmount: "服务费",
  fulfillmentAmount: "履约费", depositAmount: "押金", preAuthAmount: "预授权", payableAmount: "应付", receivableAmount: "应收" } as const;
const id = (value: unknown) => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,35}$/u.test(value);
function pendingDecision(key: string, taskId: string, runId?: string): AiTaskDecisionQueryDraft | "invalid" | null {
  try {
    const saved = sessionStorage.getItem(key); if (saved === null) return null;
    if (!saved || saved.length > 1024) return "invalid";
    const value = JSON.parse(saved) as AiTaskDecisionQueryDraft;
    return value?.taskId === taskId && id(value.runId) && (runId === undefined || value.runId === runId) && id(value.stepId) && id(value.proposal?.proposalId)
      && value.proposal.contractVersion === AI_PROPOSAL_DRAFT_VERSION && Number.isInteger(value.proposal.proposalRevision)
      && value.proposal.proposalRevision > 0 && /^[a-f0-9]{64}$/u.test(value.proposal.reviewedPayloadHash)
      && ["approve", "reject"].includes(value.proposal.decision) ? value : "invalid";
  } catch { return "invalid"; }
}
function pendingContinuation(key: string, taskId: string, runId?: string): AiTaskHumanContinueDraft | "invalid" | null {
  try {
    const saved = sessionStorage.getItem(key); if (saved === null) return null;
    if (!saved || saved.length > 1024) return "invalid";
    const value = JSON.parse(saved) as AiTaskHumanContinueDraft;
    return value?.taskId === taskId && id(value.runId) && (runId === undefined || value.runId === runId) && id(value.stepId) && id(value.checkpointRef)
      && Number.isInteger(value.expectedTaskRevision) && value.expectedTaskRevision > 0
      && id(value.proposal?.proposalId) && value.proposal.contractVersion === AI_PROPOSAL_DRAFT_VERSION
      && Number.isInteger(value.proposal.proposalRevision) && value.proposal.proposalRevision > 0
      && /^[a-f0-9]{64}$/u.test(value.proposal.reviewedPayloadHash) ? value : "invalid";
  } catch { return "invalid"; }
}
/** Existing operation locators cannot be replaced by another mounted view. */
function retainOriginalOperation(key: string, otherKey: string, value: AiTaskDecisionQueryDraft | AiTaskHumanContinueDraft) {
  if (sessionStorage.getItem(key) !== null || sessionStorage.getItem(otherKey) !== null) throw Error('AI_RESULT_UNKNOWN');
  const serialized = JSON.stringify(value);
  if (serialized.length > 1024) throw Error('AI_INVALID_INPUT');
  sessionStorage.setItem(key, serialized);
  if (sessionStorage.getItem(key) !== serialized || sessionStorage.getItem(otherKey) !== null) throw Error('AI_RESULT_UNKNOWN');
}
function releaseOriginalOperation(key: string, expected: AiTaskDecisionQueryDraft | AiTaskHumanContinueDraft): boolean {
  try {
    const serialized = sessionStorage.getItem(key);
    if (serialized === null) return true;
    if (!serialized || serialized.length > 1024 || !displaySame(JSON.parse(serialized), expected)
      || sessionStorage.getItem(key) !== serialized) return false;
    sessionStorage.removeItem(key);
    return sessionStorage.getItem(key) === null;
  } catch { return false; }
}
const materialId = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(value);
const materialText = (value: unknown, max = 191) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const validPeriod = (value: { startAt: string; endAt: string }) => formatTimestamp(value.startAt).available
  && formatTimestamp(value.endAt).available && Date.parse(value.startAt) < Date.parse(value.endAt);
/** Only the server's closed proposal contract supplies an execution boundary. */
export function hasProposalExecutionBoundary(value: AiTaskHumanReviewDraft): boolean {
  try {
    const payload = value.review.proposal.payload;
    return payload.contractVersion === AI_PROPOSAL_DRAFT_VERSION && payload.failurePolicy === 'stop_and_reconcile'
      && Array.isArray(payload.actions) && payload.actions.length > 0
      && (payload.atomicity === 'single_action' ? payload.actions.length === 1
        : payload.atomicity === 'ordered_partial' && payload.actions.length <= 20);
  } catch { return false; }
}
export type TaskHumanStep = AiTaskReviewQueryDraft & Pick<AiTaskSnapshotDraft['steps'][number], 'sequence' | 'revision' | 'status'>;
export type TaskOrderReceipt = Extract<AiTaskBusinessObservationDraft, { kind: 'order'; status: 'committed' }>;
export type TaskApprovalStepNavigation = {
  query: AiTaskReviewQueryDraft; basis: string; stepRevision: number; origin: Element;
  current(): boolean; focusCurrent(): boolean;
};
export const taskHumanStepKey = (step: { runId: string; stepId: string }) => `${step.runId}:${step.stepId}`;
/** Registered steps are a bounded observation, not the complete unstarted plan. */
export function taskHumanSteps(snapshot: AiTaskSnapshotDraft, taskId: string): TaskHumanStep[] {
  if (snapshot.contractVersion !== AI_TASK_DRAFT_VERSION || snapshot.taskId !== taskId
    || !Array.isArray(snapshot.steps) || snapshot.steps.length > 1000) throw Error('AI_RESOURCE_UNAVAILABLE');
  const rows = snapshot.steps.filter(row => row.kind === 'confirmation');
  if (rows.length > 20 || rows.some(row => !id(row.stepId) || !id(row.runId)
    || !Number.isSafeInteger(row.sequence) || row.sequence < 1 || !Number.isSafeInteger(row.revision) || row.revision < 1
    || !AI_STEP_STATUSES_DRAFT.includes(row.status)) || new Set(rows.map(taskHumanStepKey)).size !== rows.length)
    throw Error('AI_RESOURCE_UNAVAILABLE');
  return rows.map(row => ({ taskId, runId: row.runId, stepId: row.stepId,
    sequence: row.sequence, revision: row.revision, status: row.status }));
}
/** The read DTO deliberately excludes registration metadata and cached content. */
export const taskHumanStepQuery = (taskId: string, step: { runId: string; stepId: string }): AiTaskReviewQueryDraft =>
  ({ taskId, runId: step.runId, stepId: step.stepId });
const stepStatusLabels = { pending: '尚未开始', running: '步骤进行中', succeeded: '步骤已成功，业务仍须原收据',
  failed: '步骤失败', unknown: '原动作结果待核对', cancelled: '步骤已取消，不推断业务回滚' } as const;
export function originalBusinessObservation(value: AiTaskBusinessObservationDraft, query: AiTaskReviewQueryDraft): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.taskId !== query.taskId || value.runId !== query.runId || value.stepId !== query.stepId
    || value.execution !== 'read_only_no_start_no_reconnect_side_effect' || value.payment !== 'not_inferred'
    || value.fulfillment !== 'not_inferred' || !['committed', 'unknown', 'not_observed'].includes(value.status)
    || !['order', 'settings'].includes(value.kind) || !formatTimestamp(value.observedAt).available) return false;
  if (value.status !== 'committed') return value.retryable === false;
  return value.kind === 'order' ? !!value.order && [value.order.id, value.order.status, value.order.quoteId]
    .every(item => typeof item === 'string' && item.length > 0 && item.length <= 191)
    : !!value.receipt && Number.isSafeInteger(value.receipt.resultRevision) && value.receipt.resultRevision > 0
      && formatTimestamp(value.receipt.committedAt).available;
}
/** Old/missing materials may not enable approval or continuation on this host. */
export function hasOrderReviewMaterial(value: AiTaskHumanReviewDraft): boolean {
  try {
    if (!hasProposalExecutionBoundary(value)) return false;
    if (value.kind !== 'order') return true;
    const review = value.review, order = review.deterministic.order;
    const optionalName = (name: unknown) => name === undefined || materialText(name);
    if (review.draftVersion !== AI_APPROVAL_ORDER_REVIEW_DRAFT_VERSION || !order || !materialId(order.customer.id)
      || !['personal', 'corporate'].includes(order.customer.type) || !optionalName(order.customer.name)
      || !['personal', 'enterprise_employee'].includes(order.booking.identity) || typeof order.booking.enterpriseContractAndPayer !== 'boolean'
      || order.booking.corporateCustomerId !== undefined && !materialId(order.booking.corporateCustomerId)
      || !optionalName(order.booking.corporateCustomerName)
      || order.booking.identity === 'enterprise_employee' && !order.booking.corporateCustomerId
      || !validPeriod(order.period) || order.period.timeZone !== undefined && !materialText(order.period.timeZone, 128)
      || !RENTAL_FULFILLMENT_MODES.includes(order.fulfillment.mode) || !materialId(order.fulfillment.pickupLocationId)
      || !materialId(order.fulfillment.returnLocationId) || !Array.isArray(order.lines) || !order.lines.length || order.lines.length > 100
      || order.lines.some(line => !materialId(line.itemGroupId) || line.pricingGroupId !== undefined && !materialId(line.pricingGroupId)
        || !optionalName(line.name) || !formatAmount(line.quantity).available || line.quantity < 1
        || line.pricingUnit !== undefined && !RENTAL_PRICING_UNIT_CODES.includes(line.pricingUnit))
      || !Array.isArray(order.services) || order.services.length > 100 || order.services.some(row => !materialId(row.serviceId)
        || !materialText(row.name) || !formatAmount(row.quantity).available || row.quantity < 1 || !validPeriod(row)
        || !materialId(row.locationId) || typeof row.requiredByRule !== 'boolean')) return false;
    const address = order.fulfillment.deliveryAddress;
    return !address || materialText(address.recipient, 128) && materialText(address.countryCode, 16)
      && materialText(address.province, 128) && materialText(address.city, 128) && materialText(address.detail, 500)
      && (address.district === undefined || materialText(address.district, 128))
      && (address.postalCode === undefined || materialText(address.postalCode, 32));
  } catch { return false; }
}
const fulfillmentLabels = { store_pickup_return: '门店自取还', partner_pickup_return: '合作点取还',
  warehouse_pickup_return: '仓库取还', locker_pickup_return: '自助柜取还', delivery: '配送',
  onsite_delivery: '上门交付', carrier_shipping: '承运寄送' } as const;
/** Policy labels describe the frozen proposal, never a model's rollback claim. */
export function TaskProposalExecutionBoundary({ value }: { value: AiTaskHumanReviewDraft }) {
  const { t } = useLocale();
  if (!hasProposalExecutionBoundary(value)) return <Alert type="warning" title={t('原执行边界缺失或不兼容，不能批准或继续。')} />;
  const payload = value.review.proposal.payload;
  return <section aria-label={t('原计划执行边界')}>
    <h4>{t('原计划执行边界')}</h4>
    <dl><dt>{t('当前提案原子边界')}</dt><dd>{t(payload.atomicity === 'single_action'
      ? '只覆盖当前一个动作，不代表整个任务原子提交。'
      : '顺序动作分别提交，允许部分完成，不存在整个计划的原子回滚。')}</dd>
      <dt>{t('当前审批动作数量')}</dt><dd>{payload.actions.length}</dd>
      <dt>{t('失败处理')}</dt><dd>{t('停止后续动作并核对原操作结果；unknown不能换键重发。')}</dd>
      <dt>{t('补偿与外部副作用')}</dt><dd>{t('已完成动作不会自动撤销或退款；补偿须走原业务入口与审批，外部副作用不承诺回滚。')}</dd>
      <dt>{t('确认范围')}</dt><dd>{t('只批准这份冻结提案；后继动作另行确认，原高风险审核链不变。')}</dd></dl>
  </section>;
}
/** Per-step receipt observations survive choosing a successor, not scope refresh. */
export function TaskActionResults({ steps, observations, identity, current, onAccessDenied, onReceiptUnavailable,
  focusStep, orderReturn, settingsReturn, onOpenPlan, receiptChecks }: { steps: readonly TaskHumanStep[];
  observations: Readonly<Record<string, AiTaskBusinessObservationDraft>>;
  identity?: string; current?: () => boolean; onAccessDenied?: () => void;
  onReceiptUnavailable?(step: TaskHumanStep, observation: AiTaskBusinessObservationDraft): void;
  focusStep?: { step: TaskHumanStep; elementRef: Ref<HTMLLIElement> };
  orderReturn?(step: AiTaskReviewQueryDraft, receipt: TaskOrderReceipt): OrderTaskReturn | undefined;
  settingsReturn?(step: AiTaskReviewQueryDraft, receipt: AiApprovedSettingsOperationReceiptDraft): Record<string, unknown> | undefined;
  onOpenPlan?(step: TaskHumanStep, origin: Element): void;
  receiptChecks?: { checkedSteps: ReadonlySet<string>; readingSteps?: ReadonlySet<string>; check(step: TaskHumanStep): void };
}) {
  const { aiTaskCenterApi } = useRentalAssistant();

  const { t, locale } = useLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const live = useRef({ steps, observations, current, onReceiptUnavailable, settingsReturn, receiptChecks });
  live.current = { steps, observations, current, onReceiptUnavailable, settingsReturn, receiptChecks };
  if (!steps.length) return null;
  return <section aria-label={t('已登记动作与原结果')} style={{ overflowWrap: 'anywhere' }}>
    <h4>{t('已登记动作与原结果')}</h4>
    <p className="muted">{t('仅列已登记原步骤，不代表完整未执行计划；步骤状态不代替Core业务收据。')}</p>
    <ol>{steps.map(step => {
      const key = taskHumanStepKey(step), value = observations[key];
      const query = taskHumanStepQuery(step.taskId, step);
      const observed = value && originalBusinessObservation(value, query) ? value : null;
      const stepCurrent = () => current?.() === true && live.current.current?.() === true && live.current.steps.includes(step);
      const receiptCurrent = () => stepCurrent() && live.current.observations[key] === observed;
      const checking = receiptChecks?.readingSteps?.has(key) ?? false;
      const withdraw = (signal: AbortSignal) => {
        if (observed && !signal.aborted && receiptCurrent()) live.current.onReceiptUnavailable?.(step, observed);
      };
      const focused = focusStep?.step === step ? focusStep : undefined;
      return <li key={key} ref={focused?.elementRef} tabIndex={focused ? -1 : undefined}>
        <p>{t('原运行')}: {safeDisplayText(step.runId, 36)} · {t('动作顺序')}: {step.sequence}
          {' · '}{t('原步骤')}: {safeDisplayText(step.stepId, 36)} · {t('步骤修订')}: {step.revision}</p>
        <p>{t(stepStatusLabels[step.status])}</p>
        {observed ? <>
          <p>{t('业务观察时间')}: {formatTimestamp(observed.observedAt).value}</p>
          <p>{observed.status === 'committed' ? observed.kind === 'order'
            ? <>{t('原Core订单已确认提交')}: {safeDisplayText(observed.order.id, 191)}</>
            : <>{t('原设置修改已确认提交')}: {t('结果修订')} {observed.receipt.resultRevision}</>
            : t(observed.status === 'unknown' ? '原业务结果待核对，不能自动重试。' : '尚未观察到原业务收据，不证明未提交。')}</p>
          {identity && current && observed.kind === 'order' && observed.status === 'committed' && <>
            <p className="muted">{t('订单收据不代表付款或履约已完成。')}</p>
            <OriginalOrderReceiptLink key={JSON.stringify([identity, step.revision, observed.order.id, observed.order.quoteId, observed.observedAt])}
              orderId={observed.order.id} taskId={step.taskId} identity={identity} returnTo={orderReturn?.(step, observed)}
              current={receiptCurrent} onAccessDenied={onAccessDenied} readOriginal={async signal => {
                try {
                  const original = await aiTaskCenterApi.business(query, signal);
                  if (originalBusinessObservation(original, query) && original.kind === 'order' && original.status === 'committed'
                    && original.order.id === observed.order.id && original.order.quoteId === observed.order.quoteId) return original.order.id;
                  withdraw(signal);
                  return null;
                } catch (error) {
                  if (conversationReceiptUnavailable(error)) withdraw(signal);
                  throw error;
                }
              }} />
          </>}
          {identity && current && observed.kind === 'settings' && observed.status === 'committed' && <OriginalSettingsReceiptLink
            key={JSON.stringify([identity, step.revision, observed.receipt])} receipt={observed.receipt}
            taskId={step.taskId} identity={identity} current={receiptCurrent} onAccessDenied={onAccessDenied}
            returnPresentation={settingsReturn ? receipt => {
              if (receiptCurrent()) return live.current.settingsReturn?.(query, receipt);
            } : undefined}
            readOriginal={async signal => {
              try {
                const original = await aiTaskCenterApi.business(query, signal);
                if (originalBusinessObservation(original, query) && original.kind === 'settings' && original.status === 'committed'
                  && displaySame(original.receipt, observed.receipt)) return original.receipt;
                withdraw(signal); return null;
              } catch (error) {
                if (conversationReceiptUnavailable(error)) withdraw(signal);
                throw error;
              }
            }} />}
        </> : <p role={receiptChecks ? 'status' : undefined}>{checking
          ? label('正在核对这一步的原业务收据。', 'Checking the original business receipt for this step.')
          : receiptChecks?.checkedSteps.has(key)
            ? label('这一步的原业务收据暂不可读取。', 'The original business receipt for this step is unavailable.')
            : t('尚未读取该动作的原业务收据，不推断未执行或已回滚。')}</p>}
        {(onOpenPlan || receiptChecks && observed?.status !== 'committed') && <div className="panel-toolbar">
          {receiptChecks && observed?.status !== 'committed' && <Button htmlType="button" size="small" variant="outlined"
            disabled={!stepCurrent()} onClick={() => { if (stepCurrent()) live.current.receiptChecks?.check(step); }}>
            {label('核对这一步收据', 'Check this step’s receipt')}</Button>}
          {onOpenPlan && <Button htmlType="button" size="small" variant="outlined" disabled={!stepCurrent()} onClick={event => {
            if (stepCurrent()) onOpenPlan(step, event.currentTarget);
          }}>{t('查看原计划步骤')}</Button>}
        </div>}
      </li>;
    })}</ol>
    <p>{t('后继失败或待核对不会自动回滚此前已提交动作；需要补偿时另走原业务入口与审批。')}</p>
  </section>;
}
/** Original Core material shared by selection and final human approval. */
export function TaskOrderMaterialDetails({ order }: { order: AiApprovalOrderMaterialDraft }) {
  const { t } = useLocale();
  return <div style={{ overflowWrap: 'anywhere' }}>
      <dl><dt>{t('客户')}</dt><dd>{order.customer.name && <>{safeDisplayText(order.customer.name, 191)} · </>}{safeDisplayText(order.customer.id, 191)} ({t(order.customer.type === 'personal' ? '个人' : '企业')})</dd>
        <dt>{t('预约身份')}</dt><dd>{t(order.booking.identity === 'personal' ? '个人' : '企业员工')}
          {order.booking.corporateCustomerId && <> · {safeDisplayText(order.booking.corporateCustomerName ?? order.booking.corporateCustomerId, 191)}</>}
          {order.booking.enterpriseContractAndPayer && <> · {t('企业签约与付款')}</>}</dd>
        <dt>{t('租期开始')}</dt><dd>{formatTimestamp(order.period.startAt).value}</dd>
        <dt>{t('租期结束')}</dt><dd>{formatTimestamp(order.period.endAt).value}</dd>
        {order.period.timeZone && <><dt>{t('营业时区')}</dt><dd>{safeDisplayText(order.period.timeZone, 128)}</dd></>}
        <dt>{t('履约方式')}</dt><dd>{t(fulfillmentLabels[order.fulfillment.mode])}</dd>
        <dt>{t('领取地点')}</dt><dd>{safeDisplayText(order.fulfillment.pickupLocationId, 191)}</dd>
        <dt>{t('归还地点')}</dt><dd>{safeDisplayText(order.fulfillment.returnLocationId, 191)}</dd>
        {order.fulfillment.deliveryAddress && <><dt>{t('配送目的地')}</dt><dd>{safeDisplayText(order.fulfillment.deliveryAddress.recipient, 128)} · {[order.fulfillment.deliveryAddress.countryCode,
          order.fulfillment.deliveryAddress.province, order.fulfillment.deliveryAddress.city, order.fulfillment.deliveryAddress.district,
          order.fulfillment.deliveryAddress.detail, order.fulfillment.deliveryAddress.postalCode].filter(Boolean).map(part => safeDisplayText(part, 500)).join(' ')}</dd></>}
      </dl>
      <h4>{t('租赁对象与数量')}</h4><ol>{order.lines.map((line, index) => <li key={index}>{line.name && <>{safeDisplayText(line.name, 191)} · </>}
        {safeDisplayText(line.itemGroupId, 191)}{line.pricingGroupId && <> · {t('定价分组')}: {safeDisplayText(line.pricingGroupId, 191)}</>}
        {' · '}{t('数量')}: {formatAmount(line.quantity).value}{line.pricingUnit && <> · {t('计价单位')}: {safeDisplayText(line.pricingUnit, 32)}</>}</li>)}</ol>
      {!!order.services.length && <><h4>{t('增值服务')}</h4><ul>{order.services.map((row, index) => <li key={index}>{safeDisplayText(row.name, 191)} · {safeDisplayText(row.serviceId, 191)}
        {' · '}{t('数量')}: {formatAmount(row.quantity).value} · {formatTimestamp(row.startAt).value} — {formatTimestamp(row.endAt).value}
        {' · '}{t('服务地点')}: {safeDisplayText(row.locationId, 191)}{row.requiredByRule && <> · {t('业务规则要求')}</>}</li>)}</ul></>}

  </div>;
}
/** The same frozen amounts are used in approval and old/new quotation review. */
export function TaskOrderQuoteAmounts({ review }: { review: AiApprovalApplicationReviewDraft }) {
  const { t } = useLocale();
  return <dl>{Object.entries(amountLabels).map(([key, label]) => <div key={key}>
    <dt>{t(label)}</dt><dd>{formatAmount(review.deterministic.quoteAmounts[key as keyof typeof amountLabels]).value}
      {" "}{safeDisplayText(review.deterministic.currency, 16)}</dd>
  </div>)}<dt>{t("原报价")}</dt><dd>{safeDisplayText(review.deterministic.target.resourceId, 191)}</dd>
    <dt>{t("原报价版本")}</dt><dd>{safeDisplayText(review.deterministic.target.version, 191)}</dd>
    <dt>{t("报价有效期")}</dt><dd>{formatTimestamp(review.deterministic.quoteExpiresAt).value}</dd></dl>;
}

/** Compare the two frozen Core quotes without deriving fees or converting currencies. */
export function TaskOrderQuoteComparison({ before, after }: { before: AiApprovalApplicationReviewDraft; after: AiApprovalApplicationReviewDraft }) {
  const { locale, t } = useLocale();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const [filter, setFilter] = useState('all');
  const row = (key: string, title: string, read: (value: AiApprovalApplicationReviewDraft['deterministic']) => string | null) =>
    ({ key, title, before: read(before.deterministic), after: read(after.deterministic) });
  const rows = [
    row('quote', text('报价编号', 'Quote ID'), value => safeDisplayText(value.target.resourceId, 191)),
    row('version', text('报价版本', 'Quote version'), value => safeDisplayText(value.target.version, 191)),
    row('expiry', text('报价有效期', 'Quote expiry'), value => {
      const date = formatTimestamp(value.quoteExpiresAt);
      return date.available ? date.value : null;
    }),
    ...Object.entries(amountLabels).map(([key, title]) => row(key, t(title), value => {
      const amount = formatAmount(value.quoteAmounts[key as keyof typeof amountLabels], value.currency);
      return amount.available && amount.unit ? `${amount.value} ${safeDisplayText(amount.unit, 16)}` : null;
    })),
  ];
  const label = text('报价对比', 'Quote comparison');
  const show = (value: string | null) => value ?? text('未核实', 'Unverified');
  return <section aria-label={label} style={{ overflowWrap: 'anywhere' }}>
    <h4>{label}</h4>
    <Select aria-label={text('对比范围', 'Comparison scope')} value={filter} onChange={setFilter} options={[
      { value: 'all', label: text('全部项目', 'All fields') },
      { value: 'changed', label: text('差异与未核实项', 'Differences and unverified fields') },
    ]} />
    <Table rowKey="key" pagination={false} sorting={false} dataSource={filter === 'all' ? rows
      : rows.filter(item => item.before === null || item.after === null || item.before !== item.after)}
      locale={{ emptyText: text('报价对比项一致', 'Compared quote fields match') }} columns={[
        { key: 'field', title: text('项目', 'Field'), render: (_, item) => item.title },
        { key: 'before', title: text('原报价', 'Original quote'), render: (_, item) => show(item.before) },
        { key: 'after', title: text('新报价', 'New quote'), render: (_, item) => show(item.after) },
      ]} />
  </section>;
}
/** Deterministic domain values, deliberately separate from generated model text. */
export function TaskHumanReviewDetails({ value }: { value: AiTaskHumanReviewDraft }) {
  const { t } = useLocale(), payload = value.review.proposal.payload;
  if (!hasOrderReviewMaterial(value)) return <Alert type="warning" title={t('原审批材料缺失或版本不兼容，不能批准或继续，请回原业务页核对。')} />;
  const order = value.kind === 'order' ? value.review.deterministic.order : null;
  return <div style={{ overflowWrap: "anywhere" }}>
    <p>{t("提案版本")}: {payload.revision} · {t("有效期")}: {formatTimestamp(payload.expiresAt).value}</p>
    <p>{t("提案引用")}: {safeDisplayText(payload.proposalId, 36)} · {t("原任务修订")}: {value.taskRevision}</p>
    <TaskProposalExecutionBoundary value={value} />
    {order && <TaskOrderMaterialDetails order={order} />}
    {value.kind === "order" ? <TaskOrderQuoteAmounts review={value.review} />
      : <dl><dt>{t("来源")}</dt><dd>{t("原通知设置")}</dd>
        <dt>{t("受影响经营空间")}</dt><dd>{value.review.proposal.payload.scope.kind === 'workspace'
          ? safeDisplayText(value.review.proposal.payload.scope.workspaceId, 36) : t("不可用")}</dd>
        {Object.entries(value.review.change.diff).map(([field, change]) => <div key={field}>
        <dt>{t(field === "notifications.enabledEvents" ? "通知事件" : "通知渠道")}</dt>
        <dd>{t("当前值")}: {change.before.map(item => safeDisplayText(item, 128)).join(", ") || t("空列表")}</dd>
        <dd>{t("候选值")}: {change.after.map(item => safeDisplayText(item, 128)).join(", ") || t("空列表")}</dd>
      </div>)}<dt>{t("配置基准修订")}</dt><dd>{value.review.change.baseRevision}</dd></dl>}
    <p>{t("仅审阅这份不可变提案。批准不是订单创建、支付成功或设置已生效；继续执行需要另行明确确认。")}</p>
  </div>;
}
export type TaskOrderReviewReference = AiTaskReviewQueryDraft & {
  original: AiApprovalApplicationReferenceDraft; selection?: AiQuoteSelectionProofDraft;
};
type TaskApprovalProposalReference = AiTaskReviewQueryDraft & { proposal: AiApprovalApplicationReferenceDraft };
export type TaskDecisionFocus = Readonly<{ proposalId: string; proposalRevision: number; receiptOnly: boolean }>;

function matchesDecisionFocus(reference: TaskApprovalProposalReference, focus: TaskDecisionFocus | undefined,
  requested: TaskApprovalProposalReference | undefined) {
  if (!focus) return true;
  const { proposal } = reference;
  return proposal.proposalId === focus.proposalId && proposal.proposalRevision === focus.proposalRevision
    && (!requested || reference.taskId === requested.taskId && reference.runId === requested.runId && reference.stepId === requested.stepId
      && proposal.contractVersion === requested.proposal.contractVersion && proposal.proposalId === requested.proposal.proposalId
      && proposal.proposalRevision === requested.proposal.proposalRevision && proposal.reviewedPayloadHash === requested.proposal.reviewedPayloadHash);
}

export function TaskHumanApproval({ taskId, identity, current, onAccessDenied, runId, onOrderReviewed, requestedProposal: requestedSource,
  expectedProposal, orderReturn, reviewOnReturn, readReceiptOnReturn, observationKey = '', receiptOnly = false, newWorkAllowed = true,
  decisionFocus, stepNavigation, onOpenPlan, onOpenOrderReceipt }: {
  taskId: string; identity: string; current: () => boolean; onAccessDenied: () => void; runId?: string;
  onOrderReviewed?: (value: TaskOrderReviewReference | null) => void;
  requestedProposal?: TaskApprovalProposalReference;
  /** Reprepare binds the original registered Step and the frozen quote. */
  expectedProposal?: RepreparedQuoteTarget;
  orderReturn?(step: AiTaskReviewQueryDraft, receipt: TaskOrderReceipt): OrderTaskReturn | undefined;
  reviewOnReturn?: object;
  readReceiptOnReturn?: { orderId: string };
  observationKey?: string;
  receiptOnly?: boolean;
  newWorkAllowed?: boolean;
  /** A verified pending-item locator can recover only this proposal's decision. */
  decisionFocus?: TaskDecisionFocus;
  stepNavigation?: TaskApprovalStepNavigation;
  onOpenPlan?(review: AiTaskHumanReviewDraft, origin: Element): void;
  onOpenOrderReceipt?(receipt: TaskOrderReceipt, origin: Element): void;
}) {
  const { aiTaskCenterApi, currentSessionSignal, currentSessionEpoch } = useRentalAssistant();
  const sessionSignal = currentSessionSignal(), sessionEpoch = currentSessionEpoch();
  const presentationSignal = useMemo(() => reviewDraftSignal(sessionSignal, identity, taskId), [sessionSignal, identity, taskId]);
  const preferenceKey = runId ?? '*';
  const stepPreference = () => !presentationSignal.aborted ? reviewMemories.get(presentationSignal)?.preferences.get(preferenceKey) : undefined;
  const rememberStep = (value: ReviewStepPreference) => {
    const preferences = retainReviewMemory(presentationSignal)?.preferences;
    if (!value.step && !value.dismissedRequest) preferences?.delete(preferenceKey);
    else preferences?.set(preferenceKey, value);
  };

  const { t, locale } = useLocale(), labelId = useId();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const storageKey = `ai-task-decision:${identity}:${taskId}${runId ? `:${runId}` : ''}`;
  const [original, setOriginal] = useState(() => pendingDecision(storageKey, taskId, runId));
  const continueKey = `${storageKey}:continue`;
  const [continuation, setContinuation] = useState(() => pendingContinuation(continueKey, taskId, runId));
  const [stepList, setStepList] = useState<ApprovalRead<TaskHumanStep[]> | null>(null), [selected, setSelected] = useState<string | null>(null);
  const [stepResults, setStepResults] = useState<ApprovalRead<Record<string, AiTaskBusinessObservationDraft>> | null>(null);
  const [reviewView, setReviewView] = useState<ApprovalRead<{ proposal: AiTaskHumanReviewDraft; readOnly: boolean; dispatch: object }> | null>(null);
  const [, refreshExpiry] = useState(0);
  const [decisionView, setDecisionView] = useState<ApprovalRead<AiTaskHumanDecisionReceiptDraft> | null>(null);
  const [decisionSelection, setDecisionSelection] = useState<{ owner: string; key: string } | null>(null);
  const [businessView, setBusinessView] = useState<ApprovalRead<AiTaskBusinessObservationDraft> | null>(null);
  const [message, setMessage] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const owner = JSON.stringify([taskId, identity, runId, sessionEpoch]);
  const requestedSourceKey = JSON.stringify([owner, requestedSource ?? null]);
  const [dismissedRequest, setDismissedRequest] = useState<string | null>(() => stepPreference()?.dismissedRequest ?? null);
  const requestedProposal = !decisionFocus && !reviewOnReturn && dismissedRequest === requestedSourceKey ? undefined : requestedSource;
  const focusedReceiptOnly = decisionFocus?.receiptOnly === true;
  const matchesFocusedDecision = (query: TaskApprovalProposalReference) => matchesDecisionFocus(query, decisionFocus, requestedProposal);
  const expectedKey = JSON.stringify(expectedProposal ?? null);
  const requestedKey = JSON.stringify([requestedProposal ?? null, expectedProposal ?? null,
    decisionFocus ? [decisionFocus.proposalId, decisionFocus.proposalRevision] : null, stepNavigation
    ? [stepNavigation.query, stepNavigation.basis, stepNavigation.stepRevision] : null]);
  // Request changes retire work for the previous proposal or plan step. A task
  // update also retires displayed materials, while an original write can settle.
  const requestScope = useMemo(() => ({}), [owner, requestedKey]);
  const returnedOrderId = readReceiptOnReturn?.orderId;
  const materialScope = useMemo(() => ({}), [requestScope, observationKey, receiptOnly, focusedReceiptOnly, returnedOrderId]);
  const requestedOwner = useRef<object | null>(requestScope); requestedOwner.current = requestScope;
  const activeMaterial = useRef(materialScope); activeMaterial.current = materialScope;
  const steps = stepList?.scope === materialScope ? stepList.value : [];
  const setSteps = (value: TaskHumanStep[]) => setStepList(value.length ? { scope: materialScope, value } : null);
  const stepObservations = stepResults?.scope === materialScope ? stepResults.value : {};
  const shownReview = reviewView?.scope === materialScope ? reviewView.value : null;
  // Control can leave and return without changing the Task revision. Keep
  // original reads available, but never revive a pre-takeover confirmation.
  const dispatch = useMemo(() => ({}), [materialScope, newWorkAllowed]);
  const currentDispatch = useRef(dispatch); currentDispatch.current = dispatch;
  const needsFreshReview = !!shownReview && !shownReview.readOnly && shownReview.dispatch !== dispatch;
  const review = shownReview?.proposal ?? null, readOnlyReview = shownReview?.readOnly ?? false;
  const liveReview = useRef(review); liveReview.current = review;
  const setReview = (proposal: AiTaskHumanReviewDraft | null, readOnly = false) =>
    setReviewView(proposal ? { scope: materialScope, value: { proposal, readOnly, dispatch } } : null);
  const receipt = decisionView?.scope === materialScope ? decisionView.value : null;
  const setReceipt = (value: AiTaskHumanDecisionReceiptDraft | null) =>
    setDecisionView(value ? { scope: materialScope, value } : null);
  const business = businessView?.scope === materialScope ? businessView.value : null;
  const liveBusiness = useRef(business); liveBusiness.current = business;
  const setBusiness = (value: AiTaskBusinessObservationDraft | null) =>
    setBusinessView(value ? { scope: materialScope, value } : null);
  const writesAllowed = newWorkAllowed && !receiptOnly && !focusedReceiptOnly;
  const active = useRef({ owner, current, onAccessDenied, onOrderReviewed, writesAllowed, focusedReceiptOnly, stepNavigation });
  active.current = { owner, current, onAccessDenied, onOrderReviewed, writesAllowed, focusedReceiptOnly, stepNavigation };
  const reviewedOrder = useRef<TaskOrderReviewReference | null>(null);
  const reportOrderReview = (value: TaskOrderReviewReference | null) => {
    reviewedOrder.current = value;
    active.current.onOrderReviewed?.(value);
  };
  const flight = useRef<AbortController | null>(null);
  const mounted = useRef(false), materialOwner = useRef(owner);
  const owns = () => mounted.current && active.current.owner === owner && !sessionSignal.aborted && currentSessionEpoch() === sessionEpoch;
  const permitted = () => owns() && !presentationSignal.aborted && !document.hidden && active.current.current();
  const observationOwner = useRef(observationKey); observationOwner.current = observationKey;
  const operation = useRef<{ material: object; write: boolean } | null>(null), materialBasis = useRef(observationKey);
  const withdrawMaterial = () => {
    // Folding withdraws authority without deleting the linked quote editor's
    // locator or treating an already-dispatched decision as cancelled.
    if (!operation.current?.write) { flight.current?.abort(); flight.current = null; operation.current = null; setBusy(false); }
    liveReview.current = null;
    setReview(null); setReceipt(null); setBusiness(null); setSteps([]); setStepResults(null); setMessage(null);
  };
  useLayoutEffect(() => {
    materialOwner.current = owner;
    mounted.current = true; setOriginal(pendingDecision(storageKey, taskId, runId)); setContinuation(pendingContinuation(continueKey, taskId, runId));
    setReview(null); setReceipt(null); setBusiness(null); setSteps([]); setStepResults(null); setSelected(null); setMessage(null); setBusy(false);
    setDismissedRequest(stepPreference()?.dismissedRequest ?? null);
    reviewedOrder.current = null; operation.current = null;
    const revoke = () => {
      reviewMemories.delete(presentationSignal); setDecisionSelection(null);
      flight.current?.abort(); flight.current = null; operation.current = null;
      withdrawMaterial(); reviewedOrder.current = null; setSelected(null); setDismissedRequest(null); setOriginal(null); setContinuation(null);
    };
    const withdrawPreference = () => {
      withdrawMaterial(); reviewedOrder.current = null; setSelected(null); setDismissedRequest(null);
    };
    const hide = () => { if (document.hidden) withdrawMaterial(); };
    sessionSignal.addEventListener('abort', revoke); document.addEventListener('visibilitychange', hide);
    presentationSignal.addEventListener('abort', withdrawPreference);
    return () => {
      mounted.current = false; flight.current?.abort(); flight.current = null;
      sessionSignal.removeEventListener('abort', revoke); document.removeEventListener('visibilitychange', hide);
      presentationSignal.removeEventListener('abort', withdrawPreference);
    };
  }, [owner, sessionSignal, presentationSignal]);
  const allowed = permitted();
  useLayoutEffect(() => { if (!allowed) withdrawMaterial(); }, [owner, allowed]);
  useLayoutEffect(() => {
    // A new prepared version retires read material and open confirmations.
    // Dispatched operations retain their original storage keys and receipts.
    withdrawMaterial(); reportOrderReview(null); setSelected(null);
  }, [expectedKey]);
  const matchesExpectedProposal = (value: AiTaskHumanReviewDraft | null) => {
    if (!expectedProposal) return true;
    if (value?.kind !== 'order' || value.taskId !== expectedProposal.taskId || value.runId !== expectedProposal.runId
      || value.stepId !== expectedProposal.stepId || value.review.deterministic.target.resourceId !== expectedProposal.quoteId) return false;
    const { proposal: { payload, payloadHash } } = value.review, original = expectedProposal.proposal;
    return original.contractVersion === payload.contractVersion && original.proposalId === payload.proposalId
      && original.proposalRevision === payload.revision && original.reviewedPayloadHash === payloadHash;
  };
  useLayoutEffect(() => {
    const reading = operation.current;
    if (reading && !reading.write && reading.material !== materialScope) {
      flight.current?.abort(); flight.current = null; operation.current = null; setBusy(false);
    }
    setDecisionView(previous => previous?.scope === materialScope ? previous : null);
    setMessage(null);
    if (materialBasis.current === observationKey) return;
    materialBasis.current = observationKey;
    // Withdraw ready review material, not an in-flight decision or its original
    // journal. The linked draft editor keeps its own input under an old basis.
    setReview(null); setBusiness(null); setStepResults(null); setSteps([]);
  }, [observationKey, materialScope]);
  useEffect(() => {
    if (!requestedProposal || requestedProposal.taskId !== taskId || runId !== undefined && requestedProposal.runId !== runId) return;
    // A model request is only a locator for the original fixed review. Pending
    // user decisions/continuations keep their own journal and are never replaced.
    if (original || continuation || !permitted()) return;
    flight.current?.abort();
    const source = reviewedOrder.current;
    if (source && (source.runId !== requestedProposal.runId || source.stepId !== requestedProposal.stepId
      || source.original.proposalId !== requestedProposal.proposal.proposalId
      || source.original.proposalRevision !== requestedProposal.proposal.proposalRevision
      || source.original.reviewedPayloadHash !== requestedProposal.proposal.reviewedPayloadHash)) reportOrderReview(null);
    setReview(null); setReceipt(null); setBusiness(null); setSteps([]); setSelected(null);
  }, [requestedKey, taskId, runId]);
  const run = async (work: (signal: AbortSignal) => Promise<void>,
    { write = false, keepReceipt = false, readDecision = false, readBusinessReceipt = false } = {}) => {
    if (!permitted() || flight.current || requestedOwner.current !== requestScope || activeMaterial.current !== materialScope)
      throw Error("AI_SCOPE_CHANGED");
    if (write && !active.current.writesAllowed || active.current.focusedReceiptOnly && !readDecision) throw Error('AI_REVISION_CONFLICT');
    const controller = new AbortController(), started = { material: materialScope, write };
    flight.current = controller; operation.current = started; setBusy(true); setMessage(null);
    const same = () => flight.current === controller && permitted() && !controller.signal.aborted
      && requestedOwner.current === requestScope && (write || activeMaterial.current === started.material);
    const sameMaterial = () => requestedOwner.current === requestScope && activeMaterial.current === started.material;
    const presentationCurrent = () => same() && sameMaterial();
    try { await work(controller.signal); if (!same()) throw Error("AI_SCOPE_CHANGED"); }
    catch (error) {
      if (presentationCurrent()) {
        const failure = error as { code?: unknown; message?: unknown; response?: { data?: { code?: unknown } } } | null;
        const changed = [failure?.code, failure?.message, failure?.response?.data?.code].includes('AI_REVISION_CONFLICT');
        if (readBusinessReceipt) {
          if (changed) { setSteps([]); setReview(null); setStepResults(null); reportOrderReview(null); }
          setMessage(changed ? label('原步骤或收据已变化。请重读原步骤或核对同一原操作。',
            'The original step or receipt changed. Reread the step or verify the same operation.')
            : label('暂时无法核对原业务收据。可以使用原定位重读。', 'The original business receipt could not be verified. Read it again at its original location.'));
        } else if (!keepReceipt) { setReview(null); setReceipt(null); setBusiness(null); setStepResults(null); }
        if (!readBusinessReceipt && (!active.current.focusedReceiptOnly || readDecision)) setMessage(write ? t("本次写入应答未确认。保留原引用，只核对原决定或业务收据，不再次提交。")
          : changed ? t('原提案版本已变化，请重新读取或改选原任务步骤后审阅；已登记的原操作引用保留。')
            : t("当前不可读取，请核对权限、原版本或人工业务页。"));
      }
      if (sameMaterial() && conversationReadAccessDenied(error, presentationCurrent())) {
        if (decisionFocus) {
          const decisions = reviewMemories.get(presentationSignal)?.decisions;
          for (const [key, query] of decisions ?? []) if (matchesFocusedDecision(query)) decisions?.delete(key);
        } else reviewMemories.delete(presentationSignal);
        if (owns()) {
          setDismissedRequest(null); setDecisionSelection(null);
          setReview(null); setReceipt(null); setBusiness(null); setStepResults(null); setSteps([]); setSelected(null);
          reportOrderReview(null); active.current.onAccessDenied();
        }
      }
      throw error;
    } finally { if (flight.current === controller) { flight.current = null; operation.current = null; if (owns()) setBusy(false); } }
  };
  const same = (signal: AbortSignal) => flight.current?.signal === signal && permitted() && !signal.aborted && requestedOwner.current === requestScope
    && (!operation.current || operation.current.write || operation.current.material === activeMaterial.current);
  const readOriginalStep = async (query: AiTaskReviewQueryDraft, signal: AbortSignal) => {
    if (query.taskId !== taskId || runId !== undefined && query.runId !== runId) throw Error('AI_REVISION_CONFLICT');
    const snapshot = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(taskId, signal), taskId);
    if (!same(signal)) throw Error('AI_SCOPE_CHANGED');
    const step = taskHumanSteps(snapshot, taskId).find(step => step.runId === query.runId && step.stepId === query.stepId);
    if (!step) throw Error('AI_REVISION_CONFLICT');
    return { snapshot, step };
  };
  // A focused pending item has its own locator ACL. Reading its material
  // must not require the unrelated event stream from a full snapshot.
  const readPendingStep = async (target: TaskApprovalProposalReference, signal: AbortSignal) => {
    if (!decisionFocus || !matchesFocusedDecision(target) || target.taskId !== taskId
      || runId !== undefined && target.runId !== runId) throw Error('AI_REVISION_CONFLICT');
    const { proposalId, proposalRevision } = decisionFocus;
    const pending = await aiTaskCenterApi.pendingApproval(taskId, signal, { proposalId, proposalRevision });
    if (!same(signal)) throw Error('AI_SCOPE_CHANGED');
    const step = pending.approval;
    if (step?.kind !== 'standard' || step.runId !== target.runId || step.stepId !== target.stepId
      || step.reviewedPayloadHash !== target.proposal.reviewedPayloadHash
      || !(Date.parse(step.expiresAt) > Date.now())) throw Error('AI_REVISION_CONFLICT');
    return { pending, step };
  };
  const readPreparedStep = async (signal: AbortSignal) => {
    if (!expectedProposal || expectedProposal.runId !== runId) throw Error('AI_REVISION_CONFLICT');
    const value = await readOriginalStep(expectedProposal, signal);
    if (value.snapshot.sceneCode !== 'quote_clarification') throw Error('AI_REVISION_CONFLICT');
    return value;
  };
  const readSteps = () => run(async signal => {
    const preference = stepPreference();
    setReview(null); setReceipt(null); setBusiness(null); setStepResults(null); setSteps([]);
    const snapshot = await aiTaskCenterApi.snapshot(taskId, signal);
    if (!same(signal)) return;
    if (runId !== undefined && !id(runId)) throw Error('AI_INVALID_INPUT');
    const candidates = taskHumanSteps(snapshot, taskId).filter(step => runId === undefined || step.runId === runId);
    const retained = stepPreference() === preference ? preference : undefined;
    const restored = retained?.step && candidates.find(step => step.runId === retained.step!.runId && step.stepId === retained.step!.stepId);
    if (retained?.step && !restored) rememberStep({ dismissedRequest: retained.dismissedRequest });
    setSteps(candidates);
    setSelected(previous => requestedProposal && candidates.some(step => step.runId === requestedProposal.runId && step.stepId === requestedProposal.stepId)
      ? taskHumanStepKey(requestedProposal) : candidates.some(step => `${step.runId}:${step.stepId}` === previous)
        ? previous : restored ? taskHumanStepKey(restored) : null);
    const source = reviewedOrder.current;
    // Refreshing the same original step preserves its editor. Removing that
    // step retracts the old proposal locator before another task can use it.
    if (source && !candidates.some(step => step.runId === source.runId && step.stepId === source.stepId)) reportOrderReview(null);
    if (!candidates.length) setMessage(t("本次没有可观察的原业务步骤。没有记录不代表业务未执行。"));
  });
  const readReview = (decision?: AiTaskHumanDecisionReceiptDraft, afterReturn = false, navigation?: TaskApprovalStepNavigation) => run(async signal => {
    if (decision && (decision !== receipt || decision.receipt.kind !== 'recorded' || decision.taskId !== taskId
      || runId !== undefined && decision.runId !== runId)) throw Error('AI_RESOURCE_UNAVAILABLE');
    if (decision) setReview(null);
    const samePreparedStep = expectedProposal && (!decision || (decision.runId === expectedProposal.runId && decision.stepId === expectedProposal.stepId));
    const prepared = samePreparedStep ? await readPreparedStep(signal) : null;
    const located = navigation?.query ?? (afterReturn || decisionFocus ? requestedProposal : undefined);
    const navigationCurrent = () => !!navigation && active.current.stepNavigation === navigation && navigation.current();
    if (navigation && (!navigationCurrent() || expectedProposal || decision || decisionFocus)) throw Error('AI_SCOPE_CHANGED');
    if (navigation && (pendingDecision(storageKey, taskId, runId) || pendingContinuation(continueKey, taskId, runId)))
      throw Error('AI_RESULT_UNKNOWN');
    const originalTarget = located ?? decision;
    const focused = decisionFocus && requestedProposal && !decision && !expectedProposal && !navigation
      ? await readPendingStep(requestedProposal, signal) : null;
    const restored = originalTarget && !focused ? await readOriginalStep(originalTarget, signal) : null;
    if (decisionFocus && !decision && !focused && (!restored || restored.snapshot.status !== 'waiting_confirmation'
      || (restored.step.status !== 'pending' && restored.step.status !== 'running'))) throw Error('AI_REVISION_CONFLICT');
    if (navigation && (!navigationCurrent() || !restored || restored.step.revision !== navigation.stepRevision
      || taskCenterSnapshotKey(restored.snapshot) !== navigation.basis || restored.snapshot.status !== 'waiting_confirmation'
      || (restored.step.status !== 'pending' && restored.step.status !== 'running'))) throw Error('AI_REVISION_CONFLICT');
    if (decision && (!restored || restored.snapshot.status !== 'waiting_confirmation' || restored.step.status !== 'running')) {
      setMessage(label('该原步骤已离开待确认阶段。仍可查看原决定或核对原业务收据。',
        'This original step has left its confirmation stage. Its decision and business receipt can still be checked.'));
      return;
    }
    const target = decision ?? prepared?.step ?? restored?.step ?? focused?.step ?? steps.find(step => `${step.runId}:${step.stepId}` === selected)
      ?? (review && taskHumanStepKey(review) === selected ? review : null);
    setReview(null);
    if (!decision) { setReceipt(null); setBusiness(null); }
    if (!target) throw Error("AI_INVALID_INPUT");
    const value = await aiTaskCenterApi.review(taskHumanStepQuery(taskId, target), signal);
    if (!same(signal)) return;
    if (value.taskId !== taskId || value.runId !== target.runId || value.stepId !== target.stepId
      || !["order", "settings"].includes(value.kind) || value.businessExecution !== "not_attested"
      || value.review.proposal.payload.taskId !== taskId || value.review.proposal.payload.actions.length !== 1
      || !/^[a-f0-9]{64}$/u.test(value.review.proposal.payloadHash)
      || value.review.proposal.payload.actions[0].toolCode !== (value.kind === "order" ? "rental.order.commit" : "tenant.notifications.commit")
      || !formatTimestamp(value.review.proposal.payload.expiresAt).available) throw Error("AI_RESOURCE_UNAVAILABLE");
    const { payload, payloadHash } = value.review.proposal;
    if (!matchesFocusedDecision({ taskId, runId: value.runId, stepId: value.stepId, proposal: {
      contractVersion: payload.contractVersion, proposalId: payload.proposalId, proposalRevision: payload.revision,
      reviewedPayloadHash: payloadHash,
    } })) throw Error('AI_REVISION_CONFLICT');
    if (decision?.receipt.kind === 'recorded') {
      const record = decision.receipt.record, proposal = value.review.proposal;
      if (record.proposalId !== proposal.payload.proposalId || record.proposalRevision !== proposal.payload.revision
        || record.payloadHash !== proposal.payloadHash) throw Error('AI_REVISION_CONFLICT');
    }
    if (!decision && !navigation && requestedProposal) {
      const proposal = value.review.proposal;
      if (requestedProposal.taskId !== taskId || requestedProposal.runId !== value.runId || requestedProposal.stepId !== value.stepId
        || requestedProposal.proposal.contractVersion !== proposal.payload.contractVersion
        || requestedProposal.proposal.proposalId !== proposal.payload.proposalId
        || requestedProposal.proposal.proposalRevision !== proposal.payload.revision
        || requestedProposal.proposal.reviewedPayloadHash !== proposal.payloadHash) throw Error('AI_REVISION_CONFLICT');
    }
    if (!decision && !matchesExpectedProposal(value)) throw Error('AI_REVISION_CONFLICT');
    if (focused && requestedProposal) {
      const deadline = Math.min(Date.parse(payload.expiresAt),
        value.kind === 'order' ? Date.parse(value.review.deterministic.quoteExpiresAt) : Infinity);
      if (value.review.proposal.status !== 'pending_confirmation' || value.taskRevision !== focused.pending.taskRevision
        || value.checkpointRef !== focused.step.checkpointRef || deadline !== Date.parse(focused.step.expiresAt))
        throw Error('AI_REVISION_CONFLICT');
      const latest = await readPendingStep(requestedProposal, signal);
      if (!displaySame(focused.pending, latest.pending)) throw Error('AI_REVISION_CONFLICT');
    }
    if (prepared) {
      const latest = await readPreparedStep(signal);
      if (value.taskRevision !== prepared.snapshot.revision || taskCenterSnapshotKey(latest.snapshot) !== taskCenterSnapshotKey(prepared.snapshot))
        throw Error('AI_REVISION_CONFLICT');
      if (matchesExpectedProposal(value) && ['cancel_requested', 'cancelled', 'waiting_external'].includes(latest.snapshot.status)) {
        setMessage(t('原任务当前无法批准或继续。请核对任务状态和原收据。'));
        return;
      }
    }
    if (restored) {
      const latest = await readOriginalStep(restored.step, signal);
      if (value.taskRevision !== restored.snapshot.revision || taskCenterSnapshotKey(latest.snapshot) !== taskCenterSnapshotKey(restored.snapshot))
        throw Error('AI_REVISION_CONFLICT');
    }
    if (navigation && !navigationCurrent()) throw Error('AI_SCOPE_CHANGED');
    if (value.kind === "order") {
      if (!hasOrderReviewMaterial(value) || typeof value.review.deterministic.currency !== "string" || value.review.deterministic.currency.length > 16
        || !formatTimestamp(value.review.deterministic.quoteExpiresAt).available
        || Object.keys(amountLabels).some(key => !formatAmount(value.review.deterministic.quoteAmounts[key as keyof typeof amountLabels]).available))
        throw Error("AI_RESOURCE_UNAVAILABLE");
    } else {
      const diff = value.review.change.diff;
      if (Object.keys(diff).length !== 2 || ["notifications.enabledEvents", "notifications.editableChannels"].some(field => {
        const change = diff[field as keyof typeof diff];
        return !change || [change.before, change.after].some(list => !Array.isArray(list) || list.length > 64
          || list.some(item => typeof item !== "string" || item.length > 191));
      })) throw Error("AI_RESOURCE_UNAVAILABLE");
    }
    if (value.kind === 'order') {
      const proposal = value.review.proposal;
      if (value.selection && (!validateAiQuoteSelectionHttpValue('AiQuoteSelectionProofRequest', value.selection)
        || value.selection.taskId !== taskId || value.selection.runId !== value.runId)) throw Error('AI_RESOURCE_UNAVAILABLE');
      if (!decision && currentDispatch.current === dispatch) reportOrderReview({ taskId, runId: value.runId, stepId: value.stepId,
        ...(value.selection ? { selection: value.selection } : {}), original: {
        contractVersion: proposal.payload.contractVersion, proposalId: proposal.payload.proposalId,
        proposalRevision: proposal.payload.revision, reviewedPayloadHash: proposal.payloadHash
      } });
    } else if (!decision) reportOrderReview(null);
    if (!decision) {
      rememberStep({ step: { runId: target.runId, stepId: target.stepId }, dismissedRequest });
      setSelected(taskHumanStepKey(target));
    }
    setReview(structuredClone(value), !!decision);
  }, { keepReceipt: !!decision });
  const verifyDecisionReceipt = (result: AiTaskHumanDecisionReceiptDraft, query: AiTaskDecisionQueryDraft) => {
    if (!matchesFocusedDecision(query) || result.taskId !== taskId || result.runId !== query.runId || result.stepId !== query.stepId
      || result.businessExecution !== "not_attested") throw Error("AI_RESOURCE_UNAVAILABLE");
    if (result.receipt.kind === "recorded") {
      const record = result.receipt.record;
      if (record.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || !materialId(record.approvalId)
        || record.proposalId !== query.proposal.proposalId || record.proposalRevision !== query.proposal.proposalRevision
        || record.payloadHash !== query.proposal.reviewedPayloadHash || record.decision !== (query.proposal.decision === "approve" ? "approved" : "rejected")
        || !formatTimestamp(record.issuedAt).available)
        throw Error("AI_RESOURCE_UNAVAILABLE");
    } else if (result.receipt.retryable !== false) throw Error('AI_RESOURCE_UNAVAILABLE');
  };
  const observe = (result: AiTaskHumanDecisionReceiptDraft, query: AiTaskDecisionQueryDraft, signal: AbortSignal) => {
    // A decision can settle after the displayed Task changes. Leave its
    // original query for a new authorized receipt read in that view.
    if (!same(signal) || activeMaterial.current !== materialScope) return;
    verifyDecisionReceipt(result, query);
    if (result.receipt.kind === "recorded") {
      const key = decisionLocatorKey(query);
      retainReviewMemory(presentationSignal)?.decisions.set(key, structuredClone(query));
      setDecisionSelection({ owner, key });
      rememberStep({ step: { runId: query.runId, stepId: query.stepId }, dismissedRequest });
      setSelected(taskHumanStepKey(query));
      const released = releaseOriginalOperation(storageKey, query);
      setOriginal(pendingDecision(storageKey, taskId, runId)); setReview(null);
      if (!released) setMessage(t('本次决定收据已核实，另一份原操作引用仍保留，请继续核对。'));
    }
    setReceipt(result);
  };
  const readDecisionReceipt = async (remembered?: AiTaskDecisionQueryDraft) => {
    let recorded = false;
    await run(async signal => {
      const pending = pendingDecision(storageKey, taskId, runId);
      setOriginal(pending);
      const query = remembered ?? pending;
      if (!query || query === 'invalid') throw Error('AI_RESOURCE_UNAVAILABLE');
      if (!matchesFocusedDecision(query)) throw Error('AI_REVISION_CONFLICT');
      const occupied = decisionFocus ? pending && pending !== 'invalid' && matchesFocusedDecision(pending)
        : pending || pendingContinuation(continueKey, taskId, runId);
      if (remembered && (occupied
        || reviewMemories.get(presentationSignal)?.decisions.get(decisionLocatorKey(remembered)) !== remembered))
        throw decisionFocus ? conversationPresentationInterrupted() : Error('AI_SCOPE_CHANGED');
      setReceipt(null);
      const result = await aiTaskCenterApi.decisionReceipt(structuredClone(query), signal);
      if (!same(signal)) throw Error('AI_SCOPE_CHANGED');
      if (remembered) { verifyDecisionReceipt(result, query); setReceipt(result); }
      else observe(result, query, signal);
      recorded = result.receipt.kind === 'recorded';
    }, { keepReceipt: true, readDecision: true });
    if (!recorded) throw Error('AI_RESULT_UNKNOWN');
  };
  const expires = review ? Math.min(Date.parse(review.review.proposal.payload.expiresAt),
    review.kind === "order" ? Date.parse(review.review.deterministic.quoteExpiresAt) : Infinity) : NaN;
  useEffect(() => {
    if (!allowed || !review || !Number.isFinite(expires) || expires <= Date.now()) return;
    let timer: number;
    const check = () => {
      const remaining = expires - Date.now();
      if (remaining <= 0) { refreshExpiry(value => value + 1); return; }
      timer = window.setTimeout(check, Math.min(remaining + 1, 2_147_483_647));
    };
    check();
    return () => window.clearTimeout(timer);
  }, [allowed, review, expires]);
  const expired = !!review && (!Number.isFinite(expires) || expires <= Date.now() || review.review.proposal.status === 'expired');
  const reviewCurrent = () => !!review && !readOnlyReview && !needsFreshReview && currentDispatch.current === dispatch
    && permitted() && active.current.writesAllowed && !flight.current && liveReview.current === review
    && observationKey === observationOwner.current && requestedOwner.current === requestScope
    && Number.isFinite(expires) && expires > Date.now();
  const actionable = !!review && reviewCurrent() && matchesExpectedProposal(review) && hasOrderReviewMaterial(review) && !original && !continuation && !busy;
  const status = review?.review.proposal.status;
  const canDecide = actionable && status === 'pending_confirmation';
  const rejectionContinuation = status === 'cancelled';
  const canContinue = actionable && (status === 'confirmed' || rejectionContinuation);
  const decisionPreparation = useMemo(() => ({ ready: canDecide, busy, review, observationKey, owner, requestedKey }),
    [canDecide, busy, review, observationKey, owner, requestedKey]);
  const continuationPreparation = useMemo(() => ({ ready: canContinue, busy, review, observationKey, owner, requestedKey }),
    [canContinue, busy, review, observationKey, owner, requestedKey]);
  const preparation = useRef({ decision: decisionPreparation, continuation: continuationPreparation });
  preparation.current = { decision: decisionPreparation, continuation: continuationPreparation };
  const approval = useOriginalExecutionConfirmation(decisionPreparation, () => preparation.current.decision, reviewCurrent);
  const rejection = useOriginalExecutionConfirmation(decisionPreparation, () => preparation.current.decision, reviewCurrent);
  const resume = useOriginalExecutionConfirmation(continuationPreparation, () => preparation.current.continuation, reviewCurrent);
  const decide = async (decision: "approve" | "reject") => {
    (decision === 'approve' ? approval : rejection).requireCurrent();
    if (!review) throw Error('AI_RESOURCE_UNAVAILABLE');
    const payload = review.review.proposal.payload;
    const query: AiTaskDecisionQueryDraft = { taskId, runId: review.runId, stepId: review.stepId, proposal: {
      contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: payload.proposalId, proposalRevision: payload.revision,
      reviewedPayloadHash: review.review.proposal.payloadHash, decision,
      ...(review.kind === 'order' ? { reviewVersion: AI_APPROVAL_ORDER_REVIEW_DRAFT_VERSION } : {})
    } };
    if (!matchesFocusedDecision(query)) throw Error('AI_REVISION_CONFLICT');
    await run(async signal => {
      // Failure to retain the original reference stops before any network write.
      try { retainOriginalOperation(storageKey, continueKey, query); }
      finally {
        setOriginal(pendingDecision(storageKey, taskId, runId));
        setContinuation(pendingContinuation(continueKey, taskId, runId));
      }
      const result = await aiTaskCenterApi.decision(query, signal);
      observe(result, query, signal);
      if (result.receipt.kind !== "recorded") throw Error("AI_RESULT_UNKNOWN");
    }, { write: true });
  };
  const continueOriginal = async () => {
    resume.requireCurrent();
    if (!review) throw Error('AI_RESOURCE_UNAVAILABLE');
    const p = review.review.proposal;
    const command: AiTaskHumanContinueDraft = { taskId, runId: review.runId, stepId: review.stepId,
      checkpointRef: review.checkpointRef, expectedTaskRevision: review.taskRevision, proposal: {
        contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: p.payload.proposalId,
        proposalRevision: p.payload.revision, reviewedPayloadHash: p.payloadHash
      } };
    if (!matchesFocusedDecision(command)) throw Error('AI_REVISION_CONFLICT');
    let readReceipt = false;
    await run(async signal => {
      try { retainOriginalOperation(continueKey, storageKey, command); }
      finally {
        setOriginal(pendingDecision(storageKey, taskId, runId));
        setContinuation(pendingContinuation(continueKey, taskId, runId));
      }
      const result = await aiTaskCenterApi.continue(command, signal);
      if (!same(signal)) return;
      if (result.taskId !== taskId || result.runId !== command.runId || result.stepId !== command.stepId
        || result.businessExecution !== "read_original_receipt" || result.automaticRetry !== false) throw Error("AI_RESULT_UNKNOWN");
      if (activeMaterial.current !== materialScope) return;
      setReview(null); setReceipt(null);
      if (result.kind === "not_started") {
        releaseOriginalOperation(continueKey, command);
        setContinuation(pendingContinuation(continueKey, taskId, runId));
        if (!active.current.focusedReceiptOnly) setMessage(t("原宿主明确未启动本次继续。重新读取当前提案后再决定，不能推断其他执行者未提交。"));
      } else if (result.kind === "run_outcome" && ["succeeded", "partially_succeeded", "paused", "cancel_requested", "cancelled", "unavailable", "failed"].includes(result.status)) {
        readReceipt = result.status === 'succeeded' || result.status === 'partially_succeeded';
        if (!active.current.focusedReceiptOnly) setMessage(t(rejectionContinuation
          ? "原拒绝已交运行器收尾。请核对原任务及业务收据，拒绝不代表已发生业务已回滚。"
          : "原运行器应答已返回。请读取原业务结果，不能仅凭运行状态认定订单或设置已提交。"));
      } else throw Error("AI_RESULT_UNKNOWN");
    }, { write: true });
    // The runner response only selects the original read. A changed view or
    // revision leaves the existing continue marker for explicit reconciliation.
    if (readReceipt && !decisionFocus && permitted() && observationOwner.current === observationKey)
      await readBusiness(false, command).catch(() => undefined);
  };
  const receiptBasisCurrent = materialBasis.current === observationKey;
  const receiptCurrent = () => permitted() && requestedOwner.current === requestScope
    && observationOwner.current === observationKey && materialBasis.current === observationKey;
  const withdrawReceipt = (step: Pick<AiTaskReviewQueryDraft, 'runId' | 'stepId'>, observation: AiTaskBusinessObservationDraft) => {
    if (!receiptCurrent()) return;
    const key = taskHumanStepKey(step);
    setStepResults(previous => {
      if (previous?.scope !== materialScope || previous.value[key] !== observation) return previous;
      const value = { ...previous.value }; delete value[key];
      return { scope: materialScope, value };
    });
    setBusinessView(previous => previous?.scope === materialScope && previous.value === observation ? null : previous);
  };
  const leaveRequestedProposal = () => {
    if (decisionFocus || !permitted() || flight.current || original || continuation) return;
    // An explicit user choice leaves this model-supplied locator. It does not
    // validate a successor proposal or alter a pending original operation.
    setDismissedRequest(requestedSourceKey); requestedOwner.current = null;
    rememberStep({ dismissedRequest: requestedSourceKey });
    liveReview.current = null; reportOrderReview(null);
    setReview(null); setReceipt(null); setBusiness(null); setStepResults(null); setSteps([]); setSelected(null); setMessage(null);
  };
  const selectedTarget = steps.find(step => taskHumanStepKey(step) === selected)
    ?? (review && taskHumanStepKey(review) === selected ? review : null)
    ?? (receipt?.receipt.kind === 'recorded' && taskHumanStepKey(receipt) === selected ? receipt : null);
  const readBusiness = (afterReturn = false, expectedContinue?: AiTaskHumanContinueDraft) => run(async signal => {
    setBusiness(null);
    if (afterReturn && (!expectedProposal || !readReceiptOnReturn)) throw Error('AI_SCOPE_CHANGED');
    const savedContinue = pendingContinuation(continueKey, taskId, runId), savedDecision = pendingDecision(storageKey, taskId, runId);
    setContinuation(savedContinue); setOriginal(savedDecision);
    if (expectedContinue && !displaySame(expectedContinue, savedContinue)) throw Error('AI_SCOPE_CHANGED');
    // Recovery follows the original operation even if a fresh proposal has
    // replaced the screen. Another Step's receipt cannot settle that operation.
    const saved = savedContinue && savedContinue !== 'invalid' ? savedContinue
      : savedDecision && savedDecision !== 'invalid' ? savedDecision : null;
    const sameTarget = Boolean(saved && expectedProposal && saved.runId === expectedProposal.runId && saved.stepId === expectedProposal.stepId
      && saved.proposal.proposalId === expectedProposal.proposal.proposalId && saved.proposal.proposalRevision === expectedProposal.proposal.proposalRevision
      && saved.proposal.reviewedPayloadHash === expectedProposal.proposal.reviewedPayloadHash);
    const recover = afterReturn && !sameTarget ? null : saved;
    const prepared = (!recover || sameTarget) && expectedProposal ? await readPreparedStep(signal) : null;
    if (prepared && !recover && ['pending', 'running'].includes(prepared.step.status)) {
      setMessage(t('原步骤尚无可核对的执行结果。请查看当前审批或稍后再核对。'));
      return;
    }
    const target = recover ?? prepared?.step ?? selectedTarget;
    if (!target) throw Error('AI_RESOURCE_UNAVAILABLE');
    const query = taskHumanStepQuery(taskId, target);
    const previous = stepObservations[taskHumanStepKey(query)];
    if (previous) withdrawReceipt(query, previous);
    // A receipt read can cross a Task update before the pane sees it. Recheck
    // the registered Step and original snapshot before publishing the receipt.
    const before = prepared ?? await readOriginalStep(query, signal);
    if (!recover && !prepared && selectedTarget && 'sequence' in selectedTarget && !displaySame(before.step, selectedTarget))
      throw Error('AI_REVISION_CONFLICT');
    const result = await aiTaskCenterApi.business(query, signal);
    if (!same(signal)) throw Error('AI_SCOPE_CHANGED');
    if (!originalBusinessObservation(result, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
    const latest = await readOriginalStep(query, signal);
    if (taskCenterSnapshotKey(latest.snapshot) !== taskCenterSnapshotKey(before.snapshot)) throw Error('AI_REVISION_CONFLICT');
    if (prepared && (result.kind !== 'order' || result.status === 'committed'
      && (result.order.quoteId !== expectedProposal?.quoteId || afterReturn && result.order.id !== returnedOrderId)))
      throw Error('AI_REVISION_CONFLICT');
    const observation = structuredClone(result);
    setBusiness(observation);
    setStepResults(previous => ({ scope: materialScope,
      value: { ...(previous?.scope === materialScope ? previous.value : {}), [taskHumanStepKey(query)]: observation } }));
    if (expectedProposal && recover && !sameTarget) setMessage(t('此收据对应仍待核对的原操作。可单独读取本次新报价的结果。'));
    if (result.status === 'committed' && recover && recover === savedContinue
      && savedContinue.taskId === query.taskId && savedContinue.runId === query.runId && savedContinue.stepId === query.stepId) {
      releaseOriginalOperation(continueKey, savedContinue);
      setContinuation(pendingContinuation(continueKey, taskId, runId));
    }
  }, { readBusinessReceipt: true });
  const handledReturn = useRef<object | undefined>(undefined);
  const returnIntent = readReceiptOnReturn ?? reviewOnReturn;
  useEffect(() => {
    if (!allowed || busy || focusedReceiptOnly || decisionFocus && readReceiptOnReturn
      || !returnIntent || handledReturn.current === returnIntent) return;
    const canRead = readReceiptOnReturn ? !!expectedProposal : !!requestedProposal && !original && !continuation;
    if (!canRead) return;
    const frame = requestAnimationFrame(() => {
      if (!permitted() || flight.current) return;
      handledReturn.current = returnIntent;
      void (readReceiptOnReturn ? readBusiness(true) : readReview(undefined, true)).catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [returnIntent, allowed, busy, requestedKey, original, continuation, focusedReceiptOnly]);
  const handledStepNavigation = useRef<TaskApprovalStepNavigation | undefined>(undefined);
  const focusedStepNavigation = useRef<TaskApprovalStepNavigation | undefined>(undefined);
  const reviewRegion = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (decisionFocus || !stepNavigation || handledStepNavigation.current === stepNavigation || !allowed || busy || original || continuation) return;
    const frame = requestAnimationFrame(() => {
      if (!permitted() || flight.current || !stepNavigation.current()) return;
      handledStepNavigation.current = stepNavigation;
      void readReview(undefined, false, stepNavigation).catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [stepNavigation, requestedKey, allowed, busy, original, continuation]);
  useEffect(() => {
    if (!stepNavigation || handledStepNavigation.current !== stepNavigation || focusedStepNavigation.current === stepNavigation
      || !review || taskHumanStepKey(review) !== taskHumanStepKey(stepNavigation.query) || busy) return;
    const frame = requestAnimationFrame(() => {
      const region = reviewRegion.current;
      if (!region?.isConnected || region.closest('[hidden], [inert]') || !permitted() || liveReview.current !== review
        || !stepNavigation.current() || !stepNavigation.focusCurrent()) return;
      focusedStepNavigation.current = stepNavigation;
      const focused = region.ownerDocument.activeElement;
      if (focused !== stepNavigation.origin && focused !== region.ownerDocument.body) return;
      region.focus({ preventScroll: true }); region.scrollIntoView({ block: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [stepNavigation, review, allowed, busy]);
  const recoveredOrder = business?.kind === 'order' && business.status === 'committed'
    && (expectedProposal || !steps.some(step => taskHumanStepKey(step) === taskHumanStepKey(business))) ? business : null;
  const recoveredSettings = business?.kind === 'settings' && business.status === 'committed'
    && !steps.some(step => taskHumanStepKey(step) === taskHumanStepKey(business)) ? business : null;
  const rememberedDecisions = [...(reviewMemories.get(presentationSignal)?.decisions.values() ?? [])]
    .filter(query => query.taskId === taskId && (runId === undefined || query.runId === runId) && matchesFocusedDecision(query));
  const remembered = (decisionSelection?.owner === owner
    ? rememberedDecisions.find(query => decisionLocatorKey(query) === decisionSelection.key) : undefined) ?? rememberedDecisions.at(-1);
  const pendingAtFocus = original && original !== 'invalid' && matchesFocusedDecision(original) ? original : null;
  const continuationAtFocus = continuation && continuation !== 'invalid' && matchesFocusedDecision(continuation) ? continuation : null;
  const rememberedAtFocus = remembered && (decisionFocus ? !pendingAtFocus : !original && !continuation) ? remembered : undefined;
  const decisionRecord = receipt?.receipt.kind === 'recorded' ? receipt.receipt.record : null;
  if (!allowed || materialOwner.current !== owner) return null;
  const decisionActions = <>
    {pendingAtFocus && <ActionButton label={t('核对原决定收据')} disabled={busy} onAction={() => readDecisionReceipt()} />}
    {rememberedAtFocus && <div className="panel-toolbar">
      {rememberedDecisions.length > 1 && <Select aria-label={label('选择原决定', 'Select original decision')}
        value={decisionLocatorKey(rememberedAtFocus)} disabled={busy}
        options={rememberedDecisions.map(query => ({ value: decisionLocatorKey(query),
          label: `${label('提案版本', 'Proposal version')} ${query.proposal.proposalRevision} · ${safeDisplayText(query.stepId, 36)}` }))}
        onChange={key => {
          if (!permitted() || flight.current || requestedOwner.current !== requestScope
            || !rememberedDecisions.some(query => decisionLocatorKey(query) === key)) return;
          setDecisionSelection({ owner, key }); setReceipt(null);
        }} />}
      <ActionButton label={label('重读已核对的原决定', 'Reread a verified decision')} disabled={busy}
        onAction={() => readDecisionReceipt(rememberedAtFocus)} />
    </div>}
  </>;
  const decisionResult = <>
    {receipt && <p role="status" aria-live="polite">{t(receipt.receipt.kind === "recorded"
      ? receipt.receipt.record.decision === "approved" ? "原批准已记录，不代表业务已执行。" : "原拒绝已记录，不代表业务已回滚。"
      : "原决定尚未确认，保留原引用，不自动重试或推断未提交。")}</p>}
    {decisionRecord && <p className="muted" style={{ overflowWrap: 'anywhere' }}>
      {label('原决定收据', 'Original decision receipt')} {safeDisplayText(decisionRecord.approvalId, 191)} ·
      {' '}{label('提案', 'Proposal')} {safeDisplayText(decisionRecord.proposalId, 36)} ·
      {' '}{label('版本', 'Version')} {decisionRecord.proposalRevision} · {formatTimestamp(decisionRecord.issuedAt).value}
    </p>}
  </>;
  if (focusedReceiptOnly) {
    if (!pendingAtFocus && !rememberedAtFocus && !receipt) return null;
    return <section aria-label={label('原决定收据', 'Original decision receipt')} aria-busy={busy}>
      {decisionActions}{decisionResult}
      {message && <Alert type="warning" title={message} />}
    </section>;
  }
  return <section aria-label={t(receiptOnly ? '原订单收据' : '原提案人工审阅')} aria-busy={busy}>
    {!receiptOnly && <>
    <p className="muted">{t("批准与继续执行分开确认。")}</p>
    {expectedProposal && <p>{t('本次准备的提案')}: {safeDisplayText(expectedProposal.proposal.proposalId, 36)}
      {' · '}{t('提案版本')}: {expectedProposal.proposal.proposalRevision}</p>}
    {review && readOnlyReview && <p role="status">{label('正在查看原决定对应的提案。请另行读取当前审批材料以作出决定。',
      'Viewing the proposal associated with the original decision. Read the current review to take action.')}</p>}
    {review && !readOnlyReview && !matchesExpectedProposal(review) && <Alert type="warning"
      title={t('当前展示的是原决定对应的提案；本次准备的提案须另行读取审阅，不能沿用此材料批准或继续。')} />}

    {requestedProposal && !expectedProposal && <div className="panel-toolbar">
      <p>{t('已定位原提案。读取原业务步骤并审阅后，再明确决定。')}</p>
      {!decisionFocus && <Button disabled={busy || !!original || !!continuation} onClick={leaveRequestedProposal}>{t('改选原任务步骤')}</Button>}
    </div>}
    <div className="panel-toolbar">
      {!decisionFocus && stepNavigation && stepNavigation.current() && <ActionButton label={t('核对计划所选原审批')} disabled={busy || !!original || !!continuation}
        onAction={() => readReview(undefined, false, stepNavigation)} />}
      {decisionFocus && requestedProposal ? <ActionButton label={label('审阅指定原提案', 'Review the specified original proposal')}
        disabled={busy || !!original || !!continuation} onAction={() => readReview()} />
        : expectedProposal ? <ActionButton label={t('审阅本次新提案')} disabled={busy || !!original || !!continuation}
          onAction={() => readReview()} /> : !decisionFocus && <>
      <ActionButton label={t(!steps.length && stepPreference()?.step ? '读取并恢复原步骤选择' : '读取原业务步骤')}
        disabled={busy || !!original || !!continuation} onAction={readSteps} />
      {!!steps.length && <><label id={labelId}>{t("原业务步骤")}</label><Select aria-labelledby={labelId} value={selected}
        disabled={busy || !!original || !!continuation} options={steps.map(step => ({ value: `${step.runId}:${step.stepId}`, label: safeDisplayText(step.stepId, 36) }))}
        onChange={(value: unknown) => {
          if (!permitted() || flight.current) return;
          const next = typeof value === 'string' ? value : null;
          if (next !== null && !steps.some(step => taskHumanStepKey(step) === next)) return;
          const step = steps.find(item => taskHumanStepKey(item) === next);
          rememberStep({ ...(step ? { step: { runId: step.runId, stepId: step.stepId } } : {}),
            dismissedRequest: requestedProposal && next !== taskHumanStepKey(requestedProposal) ? requestedSourceKey : dismissedRequest });
          if (requestedProposal && next !== taskHumanStepKey(requestedProposal)) {
            setDismissedRequest(requestedSourceKey); requestedOwner.current = null;
          }
          const source = reviewedOrder.current;
          if (source && next !== `${source.runId}:${source.stepId}`) reportOrderReview(null);
          liveReview.current = null;
          setSelected(next); setReview(null); setReceipt(null); setBusiness(null);
        }} />
        <ActionButton label={t("审阅当前等待提案")} disabled={!selected || busy || !!original || !!continuation} onAction={() => readReview()} /></>}
      </>}
      {!decisionFocus && <ActionButton label={t(expectedProposal ? '核对本次原订单收据' : '读取原业务结果')}
        disabled={busy || !expectedProposal && !selectedTarget && (!original || original === 'invalid') && (!continuation || continuation === 'invalid')}
        onAction={() => readBusiness()} />}
    </div>
    {receiptBasisCurrent && !expectedProposal && !decisionFocus && <TaskActionResults steps={steps} observations={stepObservations} identity={identity}
      current={receiptCurrent} onReceiptUnavailable={withdrawReceipt} orderReturn={orderReturn} />}
    {!decisionFocus && original === "invalid" && <Alert type="warning" title={t("原决定引用不可读取。请通过原业务页核对，不再提交新决定。")}/>}
    {decisionFocus && ((original && !pendingAtFocus) || (continuation && !continuationAtFocus)) && <Alert type="warning" title={label(
      '请先在原任务记录核对其他待核操作。', 'Check other outstanding operations in the original task record first.')} />}
    {(decisionFocus ? continuationAtFocus : continuation) && <Alert type="warning" title={t(continuation === "invalid" ? "原继续引用不可读取，请通过原业务页核对。"
      : "原继续尚待业务收据核对。不得再次继续、换任务重做或推断业务未执行。")}/>}
    {decisionActions}
    {review && <>
      {needsFreshReview && writesAllowed && !original && !continuation && !expired && review.review.proposal.status !== 'superseded' &&
        <Alert type="info" title={label('任务控制已变化，请重新审阅后再决定或继续。',
          'Task control changed. Review the proposal again before deciding or continuing.')}
          action={<ActionButton disabled={busy} label={label('重新审阅原提案', 'Review the original proposal again')}
            onAction={() => readReview(undefined, !!requestedProposal)} />} />}
      {!readOnlyReview && !busy && !original && !continuation && (expired || review.review.proposal.status === 'superseded') && <>
        <Alert type="warning" title={t(review.review.proposal.status === 'superseded'
          ? '原提案已有后续版本，请重新读取原步骤并审阅。'
          : '原提案或报价已到期，请重新读取后审阅。')} />
        <ActionButton label={decisionFocus ? label('重新读取指定原提案', 'Reread the specified original proposal')
          : t(review.review.proposal.status === 'superseded' ? '重新读取原业务步骤' : '重新读取当前提案')}
          disabled={busy} onAction={!decisionFocus && review.review.proposal.status === 'superseded' ? readSteps : () => readReview()} />
      </>}
      <div ref={reviewRegion} tabIndex={-1} aria-label={t('原审批材料')}><VisibleObservationBoundary kind="card" ready={!readOnlyReview && hasOrderReviewMaterial(review) && permitted() && !expired
        && review.review.proposal.status !== 'superseded'}
      reference={{ taskId, runId: review.runId, source: { kind: 'approval_card', stepId: review.stepId,
        proposalId: review.review.proposal.payload.proposalId, proposalRevision: review.review.proposal.payload.revision } }}>
      <TaskHumanReviewDetails value={review} /></VisibleObservationBoundary></div>
      {(!readOnlyReview || onOpenPlan) && <div className="panel-toolbar">
      {onOpenPlan && <Button htmlType="button" onClick={event => {
        if (permitted() && !flight.current && liveReview.current === review && observationKey === observationOwner.current
          && requestedOwner.current === requestScope) onOpenPlan(review, event.currentTarget);
      }}>{t('查看此步骤的原计划')}</Button>}
      {!readOnlyReview && !needsFreshReview && writesAllowed && <>
      <ConfirmAction key={`approve:${review.review.proposal.payloadHash}`} label={t("批准这份提案")}
        prompt={t("已核对原对象、金额或差异、版本及有效期？仅记录批准，不执行业务。")}
        doneLabel={t("决定已记录，业务未执行")} disabled={!canDecide} onStateChange={approval.onStateChange} onConfirm={() => decide("approve")} />
      <ConfirmAction key={`reject:${review.review.proposal.payloadHash}`} label={t("拒绝这份提案")}
        prompt={t("确认拒绝这份原提案？不会取消已发生的业务操作。")}
        doneLabel={t("决定已记录")} disabled={!canDecide} onStateChange={rejection.onStateChange} onConfirm={() => decide("reject")} />
      <ConfirmAction key={`continue:${review.checkpointRef}:${review.taskRevision}`} label={t(rejectionContinuation ? "交原运行器处理拒绝" : "核对原批准并继续")}
        prompt={t(rejectionContinuation
          ? "确认交原运行器处理这份已记录的拒绝？这不会批准提案或回滚已发生业务，完成后仍须核对原任务和业务收据。"
          : "确认交由原运行器执行这份已批准提案？服务器将再次核对权限、原计划、资源和Core条件，执行后需读取原业务收据。")}
        doneLabel={t("运行应答已返回，请核对业务收据")} disabled={!canContinue} onStateChange={resume.onStateChange} onConfirm={continueOriginal} />
      </>}
    </div>}</>}
    {decisionResult}
    {receipt?.receipt.kind === 'recorded' && (!review || !readOnlyReview) && !original && !continuation && <ActionButton
      label={t('审阅这份决定的原提案')} disabled={busy} onAction={() => readReview(receipt)} />}
    </>}
    {receiptOnly && <ActionButton label={t('核对本次原订单收据')} disabled={busy || !expectedProposal || !readReceiptOnReturn}
      onAction={() => readBusiness(true)} />}
    {message && <Alert type="warning" title={message} />}
    {receiptBasisCurrent && business && <div role="status" aria-live="polite" style={{ overflowWrap: "anywhere" }}>
      <p>{t("业务观察时间")}: {formatTimestamp(business.observedAt).value}</p>
      {business.status === "committed" ? business.kind === "order"
        ? <p>{t("原Core订单已确认提交")}: {safeDisplayText(business.order.id, 191)} · {t("当前状态")}: {safeDisplayText(business.order.status, 128)}</p>
        : <p>{t("原设置修改已确认提交")}: {t("结果修订")} {business.receipt.resultRevision} · {formatTimestamp(business.receipt.committedAt).value}</p>
        : <p>{t(business.status === "unknown" ? "原业务结果待核对，不能自动重试。" : "尚未观察到原业务收据，不证明未提交。")}</p>}
      <p>{t("订单创建不等于付款或履约完成；设置历史收据不等于之后没有其他修改。")}</p>
      {business.kind === 'order' && business.status === 'committed' && onOpenOrderReceipt && <Button htmlType="button" size="small" variant="outlined"
        onClick={event => { if (receiptCurrent() && !flight.current && liveBusiness.current === business) onOpenOrderReceipt(business, event.currentTarget); }}>
        {t('在成果中查看原订单收据')}</Button>}
      {recoveredOrder && <OriginalOrderReceiptLink key={JSON.stringify([owner, recoveredOrder.runId, recoveredOrder.stepId,
        recoveredOrder.order.id, recoveredOrder.order.quoteId, recoveredOrder.observedAt])}
        orderId={recoveredOrder.order.id} taskId={taskId} identity={identity} returnTo={orderReturn?.(recoveredOrder, recoveredOrder)}
        current={() => receiptCurrent() && !flight.current && liveBusiness.current === recoveredOrder}
        onAccessDenied={() => {
          if (!owns()) return;
          reviewMemories.delete(presentationSignal); setDecisionSelection(null); withdrawMaterial(); reportOrderReview(null);
          active.current.onAccessDenied();
        }} readOriginal={async signal => {
          // Recovery may precede the step-list read. The original operation
          // receipt supplies the exact query; each GUI entry verifies it again.
          const query = taskHumanStepQuery(taskId, recoveredOrder);
          try {
            const original = await aiTaskCenterApi.business(query, signal);
            if (originalBusinessObservation(original, query) && original.kind === 'order' && original.status === 'committed'
              && original.order.id === recoveredOrder.order.id && original.order.quoteId === recoveredOrder.order.quoteId) return original.order.id;
            if (!signal.aborted) withdrawReceipt(recoveredOrder, recoveredOrder);
            return null;
          } catch (error) {
            if (!signal.aborted && conversationReceiptUnavailable(error)) withdrawReceipt(recoveredOrder, recoveredOrder);
            throw error;
          }
        }} />}
      {recoveredSettings && <OriginalSettingsReceiptLink key={JSON.stringify([owner, recoveredSettings.runId,
        recoveredSettings.stepId, recoveredSettings.receipt])} receipt={recoveredSettings.receipt} taskId={taskId} identity={identity}
        current={() => receiptCurrent() && !flight.current && liveBusiness.current === recoveredSettings}
        onAccessDenied={() => {
          if (!owns()) return;
          reviewMemories.delete(presentationSignal); setDecisionSelection(null); withdrawMaterial(); reportOrderReview(null); active.current.onAccessDenied();
        }} readOriginal={async signal => {
          const query = taskHumanStepQuery(taskId, recoveredSettings);
          try {
            const original = await aiTaskCenterApi.business(query, signal);
            if (originalBusinessObservation(original, query) && original.kind === 'settings' && original.status === 'committed'
              && displaySame(original.receipt, recoveredSettings.receipt)) return original.receipt;
            if (!signal.aborted) withdrawReceipt(recoveredSettings, recoveredSettings);
            return null;
          } catch (error) {
            if (!signal.aborted && conversationReceiptUnavailable(error)) withdrawReceipt(recoveredSettings, recoveredSettings);
            throw error;
          }
        }} />}
    </div>}
  </section>;
}
