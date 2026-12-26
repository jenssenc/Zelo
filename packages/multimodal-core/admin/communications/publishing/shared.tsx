/** 发布页消费原Core请求/会话/缓存和原操作恢复；不建立第二个消息列表或身份。 */
import { useEffect, useLayoutEffect, useRef } from "react";
import { Alert, UnsavedChangesGuard, useCoreForm, useCorePageHost, useCoreRequest } from "@rental-os/platform-admin/core";
import { parsePublishingReceipt, PublishingReceiptLookup, ReturnNotificationReview, type PublishingReceipt, type NotificationControl, type NotificationExclusion } from "../../../src/communications/publishing/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../../transport-resources/operation";
export { destination, options, permit, useCommunicationNavigation as usePublishingNavigation, at } from "../shared";
export const publishingStates = { draft: "草稿", pending_review: "待审核", returned: "审核退回", reviewed: "待发布", published: "已发布", withdrawn: "已撤回", deleted: "草稿已删除" };
export const reportKinds = { overview: "综合报告", road: "公路报告", rail: "铁路报告", water: "水运报告", air: "航空报告", transfer: "中转报告" };
export const periods = { daily: "每日", weekly: "每周", monthly: "每月" };
export const exclusionReasons: Record<NotificationExclusion["reason"], string> = { not_authorized: "当前无接收权限", projection_mismatch: "可见字段与本次正文不同",
  not_subscribed: "未订阅或已退订", channel_disabled: "未启用站内渠道", category_not_subscribed: "未选择该新闻分类" };
const pageActions: Record<string, readonly PublishingReceipt["communications"]["action"][]> = {
  "notification-create": ["notification.saved"], "notification-edit": ["notification.saved"],
  "notification-detail": ["notification.review.submitted", "notification.review.returned", "notification.reviewed", "notification.sent", "notification.withdrawn", "notification.deleted"],
  "report-subscription-create": ["report.saved"], "report-subscription-edit": ["report.saved"],
  "report-subscription-detail": ["report.confirmed", "report.paused"], "report-subscription-control-detail": ["report.paused"],
  "news-category-subscriptions": ["news.saved"]
};
export function usePublishingOperation(id?: string, enterpriseId?: string | null) {
  const pageId = useCorePageHost().page.definition.id;
  return useMultimodalOriginalOperation<PublishingReceipt>({ module: "publishing", receipt: input => {
    const value = parsePublishingReceipt(input);
    if (value.communications.actorAudience !== "operator" || !pageActions[pageId]?.includes(value.communications.action))
      throw new Error("原收据与当前发布页面的动作不一致，请保留原操作号核对");
    return value;
  },
    lookup: value => PublishingReceiptLookup.parse(value), identity: value => ({ id: value.communications.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, id, enterpriseId);
}
type ReviewReturnValues = { reason: string; reviewReason?: string };
/** 只接回本页已提交的退回意见；原号、请求寿命与恢复仍归原操作Hook，不重试退回。 */
export function useNotificationReviewReturnForm(operation: ReturnType<typeof usePublishingOperation>,
  form: Parameters<typeof useCoreForm<ReviewReturnValues>>[0]["form"], recordId: string) {
  const { queryKey, request } = useCoreRequest(), scopeKey = JSON.stringify([...queryKey, recordId]);
  type Opening = { scopeKey: string; form: typeof form; request: typeof request; active: boolean };
  type Submission = { opening: Opening; tenantId: string; enterpriseId: string | null; revision: number;
    reason: string | undefined; matchesValidated: boolean; operationId?: string; awaitingOriginal: boolean };
  const opened = useRef<Opening | undefined>(undefined), submitted = useRef<Submission | undefined>(undefined);
  const live = useRef({ scopeKey, form, request }); live.current = { scopeKey, form, request };
  useLayoutEffect(() => {
    if (opened.current) form.resetFields(["reviewReason"]);
    const opening: Opening = { scopeKey, form, request, active: true }; opened.current = opening; submitted.current = undefined;
    return () => { opening.active = false; };
  }, [scopeKey, form, request]);
  const current = (opening: Opening | undefined): opening is Opening => Boolean(opening?.active && opened.current === opening
    && live.current.scopeKey === opening.scopeKey && live.current.form === opening.form && live.current.request === opening.request);
  const clearRecorded = (sent: Submission, receipt: PublishingReceipt) => {
    const value = receipt.communications;
    if (submitted.current !== sent || !current(sent.opening) || !sent.matchesValidated || receipt.operationId !== sent.operationId
      || receipt.tenantId !== sent.tenantId || receipt.enterpriseId !== sent.enterpriseId || value.kind !== "notification"
      || value.id !== recordId || value.actorAudience !== "operator" || value.action !== "notification.review.returned"
      || value.state !== "returned" || value.revision !== sent.revision || form.getFieldValue("reviewReason") !== sent.reason) return;
    form.resetFields(["reviewReason"]); submitted.current = undefined;
  };
  useEffect(() => {
    const sent = submitted.current;
    if (!sent?.awaitingOriginal || !current(sent.opening)) return;
    if (operation.unknown && !sent.operationId) sent.operationId = operation.operationId;
    if (!operation.busy && !operation.unknown && operation.receipt) clearRecorded(sent, operation.receipt);
  }, [operation.receipt, operation.operationId, operation.busy, operation.unknown, scopeKey, form, request]);
  return async (notification: NotificationControl) => {
    const opening = opened.current;
    if (!current(opening)) throw new DOMException("原退回页面或范围已变化", "AbortError");
    if (notification.id !== recordId || notification.state !== "pending_review" || !notification.reviewRequest
      || notification.reviewRequest.revision !== notification.revision) throw new Error("当前没有可退回的原审核申请");
    const values = await form.validateFields(["reviewReason"]);
    if (!current(opening)) throw new DOMException("校验期间退回页面或范围已变化", "AbortError");
    const reason = ReturnNotificationReview.shape.reason.parse(values.reviewReason);
    const sent: Submission = { opening, tenantId: notification.tenantId, enterpriseId: notification.enterpriseId,
      revision: notification.revision + 1, reason: values.reviewReason,
      matchesValidated: form.getFieldValue("reviewReason") === values.reviewReason, awaitingOriginal: false };
    submitted.current = sent;
    try {
      const receipt = await operation.execute(`/notifications/${recordId}/return-review`, {
        expectedRevision: notification.revision, previewHash: notification.reviewRequest.previewHash, reason });
      sent.operationId = receipt.operationId; clearRecorded(sent, receipt); return receipt;
    } catch (error) { sent.awaitingOriginal = true; throw error; }
  };
}
type DraftReceiptBasis = { action: "notification.saved" | "report.saved"; id?: string; enterpriseId: string | null; revision: number };
/** 仅把原草稿收据接回公共表单快照；操作号、提交、会话及恢复仍由原Hook负责。 */
export function usePublishingDraftForm<Values>({ operation, receiptBasis, ...options }: Parameters<typeof useCoreForm<Values>>[0] & {
  operation: ReturnType<typeof usePublishingOperation>; receiptBasis(values: Values): DraftReceiptBasis;
}) {
  const { queryKey } = useCoreRequest(), scopeKey = JSON.stringify(queryKey), form = options.form;
  const submitted = useRef<{ basis: DraftReceiptBasis; scopeKey: string; snapshot: string; matchesValidated: boolean;
    operationId?: string; awaitingOriginal: boolean } | undefined>(undefined);
  const editor = useCoreForm({ ...options, onSave: async values => {
    const sent = { basis: receiptBasis(values), scopeKey, snapshot: JSON.stringify(form.getFieldsValue(true)),
      matchesValidated: JSON.stringify(form.getFieldsValue()) === JSON.stringify(values), awaitingOriginal: false };
    submitted.current = sent;
    try { return await options.onSave(values); }
    catch (error) { sent.awaitingOriginal = true; throw error; }
  } });
  useEffect(() => {
    const sent = submitted.current, receipt = operation.receipt;
    if (sent?.awaitingOriginal && sent.scopeKey === scopeKey && operation.unknown && !sent.operationId) sent.operationId = operation.operationId;
    // 只读刷新或另一收据不代表本表单已保存；校验到提交间变过输入时也保留草稿。
    if (sent?.awaitingOriginal && sent.matchesValidated && receipt && !operation.busy && !operation.unknown && sent.scopeKey === scopeKey
      && receipt.operationId === sent.operationId && receipt.enterpriseId === sent.basis.enterpriseId
      && receipt.communications.action === sent.basis.action && receipt.communications.state === "draft"
      && receipt.communications.revision === sent.basis.revision && (sent.basis.id === undefined || receipt.communications.id === sent.basis.id)
      && sent.snapshot === JSON.stringify(form.getFieldsValue(true))) {
      editor.markClean(); sent.awaitingOriginal = false;
    }
  }, [operation.receipt, operation.operationId, operation.busy, operation.unknown, scopeKey, form]);
  return editor;
}
export function PublishingFeedback({ operation }: { operation: ReturnType<typeof usePublishingOperation> }) {
  const receipt = operation.receipt;
  if (receipt && (receipt.communications.action === "report.confirmed" || receipt.communications.action === "report.paused")) {
    return <Alert type="success" title={receipt.communications.action === "report.paused" ? "暂停已记录" : "订阅确认已记录"}
      description={`第 ${receipt.communications.revision} 版 · 操作号 ${receipt.operationId}`} />;
  }
  return <>{operation.unknown && <><UnsavedChangesGuard dirty busy={operation.busy} /><Alert type="warning" title="提交结果待核对" description={`保留原操作 ${operation.operationId}，只核对原结果。`} /></>}
    {operation.failure && <Alert type="error" title="办理未完成" description={transportOperationFailure(operation.failure)} />}
    {operation.receipt && <Alert type="success" title="原操作已记录" description={operation.receipt.communications.state === "in_app_recorded"
      ? `已写入 ${operation.receipt.communications.recipients} 个站内接收记录。` : "刷新读取当前状态后可继续办理。"} />}</>;
}
