/** 原账详情及财务结单读取；退款、收入、款项和票据状态分别显示，不合并为单个已完成标记。 */
import { useFinanceObserver } from "../directory-shared";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, CorePage, Form, Input, ListSection, QueryState, Select, Table, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableMoney, FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { BusinessReference, ChargeDetailSchema, CloseoutViewSchema, MovementDetailSchema, ReconciliationDraftView, RefundSchema, SettlementExportSchema, StatementSchema } from "../../src/settlements/contracts";
import { columnRole, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import { actionDestination, settlementForms, type SettlementFormKind } from "./form-definition";
import { enterpriseOperationFailure } from "../operations";
import { destination, directionLabels, options, permit, settlementPath, SettlementStatus, useSettlementNavigation } from "./shared";
type Detail = { kind: "charges"; data: z.infer<typeof ChargeDetailSchema> } | { kind: "movements"; data: z.infer<typeof MovementDetailSchema> }
  | { kind: "refunds"; data: z.infer<typeof RefundSchema> } | { kind: "statements"; data: z.infer<typeof StatementSchema> }
  | { kind: "reconciliations"; data: z.infer<typeof ReconciliationDraftView> };
const money = (value: string) => <DataTableMoney formatted={`CNY ${value}`} />;
export function SettlementDetailPage() {
  const { params, navigate } = useSettlementNavigation(), { enterpriseId, recordId, sourceStatementId } = params, kind = sourceStatementId || params.businessId ? "charges" : params.kind, { request, queryKey } = useCoreRequest();
  const query = useQuery<Detail>({ meta: { liveRefresh: false }, queryKey: [...queryKey, "settlement-detail", enterpriseId, kind, recordId, params.businessKind, params.businessId], queryFn: async ({ signal }) => {
    if (!["charges", "movements", "refunds", "statements", "reconciliations"].includes(kind)) throw new Error("账务详情类型无效");
    const result = await request(settlementPath(enterpriseId, `${kind}/${recordId}`), { signal });
    const detail: Detail = kind === "charges" ? { kind, data: ChargeDetailSchema.parse(result) } : kind === "movements" ? { kind, data: MovementDetailSchema.parse(result) }
      : kind === "refunds" ? { kind, data: RefundSchema.parse(result) } : kind === "reconciliations" ? { kind, data: ReconciliationDraftView.parse(result) }
        : { kind: "statements", data: StatementSchema.parse(result) };
    const original = detail.kind === "charges" ? detail.data.charge : detail.kind === "movements" ? detail.data.movement
      : detail.kind === "reconciliations" ? detail.data.draft : detail.data;
    if (original.enterpriseId !== enterpriseId || original.id !== recordId) throw new Error("账务详情与原企业或记录不一致");
    if (params.businessId && (detail.kind !== "charges" || detail.data.charge.business.id !== params.businessId
      || detail.data.charge.business.kind !== params.businessKind)) throw new Error("费用不属于当前结单业务");
    return detail;
  } });
  const value = query.error ? undefined : query.data, blocked = !value || query.isFetching;
  const back = params.businessId ? destination("settlement-closeout-business", { enterpriseId, businessKind: params.businessKind, businessId: params.businessId })
    : sourceStatementId ? destination("settlement-detail", { enterpriseId, kind: "statements", recordId: sourceStatementId })
    : destination("settlements-enterprise", { enterpriseId });
  const observer = useFinanceObserver();
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: params.businessId ? "返回原结单" : sourceStatementId ? "返回原账单" : "返回财务", slot: "navigation", to: back },
    { id: "refresh", kind: "command", label: "刷新原账", slot: "tools", intent: "refresh", execute: () => query.refetch({ throwOnError: true }) }];
  const action = (id: SettlementFormKind, target = recordId) => actions.push({ id, kind: "navigate", label: settlementForms[id].title, permissions: permit(settlementForms[id].permission), disabled: blocked, to: actionDestination(enterpriseId, id, target) });
  const go = (id: SettlementFormKind, target: string) => navigate("settlement-form", { enterpriseId, action: id, recordId: target });
  if (value?.kind === "charges") {
    if (value.data.charge.state === "draft") action("decide-charge");
    if (value.data.charge.state !== "confirmed") action("refresh-charge");
    if (value.data.charge.state === "confirmed") {
      action("adjust-charge");
      if (value.data.charge.direction === "receivable") action("recognize-revenue"); else action("deductible-tax");
    }
  } else if (value?.kind === "movements") {
    if (value.data.movement.state === "pending") action("save-movement");
    if (["pending", "unknown"].includes(value.data.movement.state)) action("verify-movement");
    if (value.data.movement.state === "confirmed") { action("allocate-money"); action("save-refund", "new"); }
  } else if (value?.kind === "refunds") {
    if (value.data.state === "draft") { action("save-refund"); action("submit-refund"); action("cancel-refund"); }
    if (["reserved", "unknown"].includes(value.data.state)) action("refund-result");
  } else if (value?.kind === "statements") {
    if (value.data.state === "draft") { action("save-statement"); action("submit-statement"); }
    if (value.data.state === "pending") { action("confirm-statement"); action("dispute-statement"); }
    if (["pending", "disputed", "confirmed"].includes(value.data.state)) actions.push({
      id: "replace-statement", kind: "navigate", label: "编制关联替代账单", disabled: blocked,
      permissions: permit("settlements:reconcile"), to: destination("settlement-form", { enterpriseId, action: "replace-statement", recordId })
    });
  } else if (value?.kind === "reconciliations") {
    action("save-reconciliation");
    action("allocate-money", value.data.draft.movementId);
  }
  const state = value?.kind === "charges" ? value.data.charge.state : value?.kind === "movements" ? value.data.movement.state
    : value?.kind === "reconciliations" ? value.data.draft.state : value?.data.state;
  return <RecordDetailLayout title={({ charges: "费用详情", movements: "收付凭证", refunds: "退款详情", statements: "对账单详情", reconciliations: "对账建议" } as Record<string, string>)[kind] ?? "账务记录"} onBack={() => navigate(back.pageId, back.params)} header={<CorePage actions={observer ? actions.filter(item => ["back","refresh","source-funds","adjusted-receipt"].includes(item.id)) : actions}>{null}</CorePage>}
    status={state && <SettlementStatus state={state} />} facts={[{ key: "id", label: "原编号", value: recordId }]}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {value?.kind === "reconciliations" && <RecordDetailStack>
        <Alert type={value.data.sourceChanged ? "warning" : "info"} title={value.data.sourceChanged ? "原款项或费用已变化，请重新准备对账建议" : "此记录是对账准备稿"}
          description={value.data.sourceChanged ? "旧建议保留当时快照。重新准备将关联保存新稿；核销需到原财务页面重新核对当前余额。" : value.data.humanAction} />
        <ListSection title="原款项与准备依据"><RecordFacts items={[
          { key: "movement", label: "原款项", value: <RowAction onClick={() => navigate("settlement-detail", { enterpriseId, kind: "movements", recordId: value.data.draft.movementId })}><ShortCode value={value.data.draft.movementId} /></RowAction> },
          { key: "statement", label: "原账单", value: value.data.draft.statementId ? <RowAction onClick={() => navigate("settlement-detail", { enterpriseId, kind: "statements", recordId: value.data.draft.statementId! })}><ShortCode value={value.data.draft.statementId} /></RowAction> : "未指定账单" },
          { key: "time", label: "准备时间", value: shortAt(value.data.draft.createdAt) }, { key: "direction", label: "费用方向", value: directionLabels[value.data.draft.direction] },
          { key: "state", label: "当时款项状态", value: <SettlementStatus state={value.data.draft.movementState} /> },
          { key: "available", label: "当时可分配余额", value: money(value.data.draft.availableAmount) }, { key: "remaining", label: "建议后未匹配额", value: money(value.data.draft.unmatchedAmount) },
          { key: "replaces", label: "关联原准备稿", value: value.data.draft.replacesId ?? "首次准备" }, { key: "evidence", label: "准备依据", value: value.data.draft.evidence, wide: true }
        ]} /></ListSection>
        <ListSection title="逐笔核对建议"><Table rowKey="chargeId" pagination={false} dataSource={value.data.draft.candidates} columns={[
          { title: "原费用", dataIndex: "chargeId", ...columnRole.code(148), render: id => <RowAction onClick={() => navigate("settlement-detail", { enterpriseId, kind: "charges", recordId: id })}><ShortCode value={id} /></RowAction> },
          { title: "当时费用未清额", dataIndex: "outstandingAmount", ...columnRole.money(128), render: money },
          { title: "原账单行金额", dataIndex: "statementAmount", ...columnRole.money(128), render: amount => amount === null ? "未指定账单" : money(amount) },
          { title: "建议核销额", dataIndex: "proposedAmount", ...columnRole.money(128), render: money },
          { title: "核对说明", dataIndex: "reason", ...columnRole.primary(220) }
        ]} /></ListSection>
      </RecordDetailStack>}
      {value?.kind === "charges" && <RecordDetailStack>
        <ListSection title="实际费用及余额"><RecordFacts items={[
          { key: "name", label: "收费项／科目", value: `${value.data.charge.chargeName} · ${value.data.charge.accountCode}` },
          { key: "direction", label: "方向", value: directionLabels[value.data.charge.direction] }, { key: "seller", label: "销售方", value: value.data.charge.seller.legalName },
          { key: "buyer", label: "购买方", value: value.data.charge.buyer.legalName }, { key: "source", label: "来源", value: `${value.data.charge.source.kind} · ${value.data.charge.source.id} · ${value.data.charge.source.lineId}`, wide: true },
          { key: "net", label: "调整后未税额", value: money(value.data.balance.amounts.net) }, { key: "tax", label: "调整后税额", value: money(value.data.balance.amounts.tax) },
          { key: "gross", label: "调整后含税额", value: money(value.data.balance.amounts.gross) }, { key: "revenue", label: "已确认收入净额", value: money(value.data.balance.recognizedNet) },
          { key: "settled", label: "净核销收付", value: money(value.data.balance.settledGross) }, { key: "balance", label: "待收付／负数应退", value: money(value.data.balance.outstandingGross) },
          { key: "due", label: "结算期限", value: shortAt(value.data.charge.dueAt) }, { key: "cost-tax", label: "已核可抵扣税额", value: value.data.charge.deductibleTax === null ? "税务依据待齐" : money(value.data.charge.deductibleTax) },
          { key: "amount-source", label: "金额依据", value: value.data.charge.amountEvidence, wide: true }
        ]} /></ListSection>
        <ListSection title="追加费用调整"><Table rowKey="id" pagination={false} dataSource={value.data.adjustments} columns={[
          { title: "方向", dataIndex: "kind", ...columnRole.status(84), render: state => <StatusPill tone={state === "debit" ? "warning" : "info"}>{state === "debit" ? "追加" : "冲减"}</StatusPill> },
          { title: "含税额", key: "amount", ...columnRole.money(124), render: (_, row) => money(row.amounts.gross) },
          { title: "原变更", dataIndex: "sourceId", ...columnRole.code(144), render: value => <ShortCode value={value} /> },
          { title: "原因", dataIndex: "reason", ...columnRole.text(180) },
          { title: "依据", dataIndex: "evidence", ...columnRole.primary(200) }
        ]} /></ListSection>
        <ListSection title="履约收入确认"><Table rowKey="id" pagination={false} dataSource={value.data.revenues} columns={[
          { title: "收入记录", dataIndex: "id", ...columnRole.code(144), render: value => <ShortCode value={value} /> },
          { title: "方向", dataIndex: "kind", ...columnRole.status(84), render: state => <StatusPill tone={state === "recognize" ? "success" : "warning"}>{state === "recognize" ? "确认" : "冲减"}</StatusPill> },
          { title: "净额", key: "amount", ...columnRole.money(124), render: (_, row) => money(row.amountNet) },
          { title: "确认日期", dataIndex: "recognizedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
          { title: "依据", dataIndex: "evidence", ...columnRole.primary(200) },
          { title: "操作", ...columnRole.actions(104), render: (_, row) => row.kind === "recognize" ? <RowActions><RowAction onClick={() => go("reverse-revenue", row.id)}>冲减原确认</RowAction></RowActions> : null }
        ]} /></ListSection>
      </RecordDetailStack>}
      {value?.kind === "movements" && <RecordDetailStack>
        <ListSection title="款项与真实资金状态"><RecordFacts items={[
          { key: "kind", label: "款项方向", value: value.data.movement.kind === "receipt" ? "收款／预收" : "付款／预付" },
          { key: "parties", label: "实际收付人", value: `${value.data.movement.actualPayer} → ${value.data.movement.actualPayee}` },
          { key: "account", label: "原企业账户", value: `${value.data.movement.accountSnapshot.accountName} · 尾号${value.data.movement.accountSnapshot.accountNumber.slice(-4)}` },
          { key: "reference", label: "银行原引用", value: value.data.movement.bankReference ?? "尚未取得核实引用" },
          { key: "confirmed", label: "确认款项", value: money(value.data.balance.confirmedAmount) }, { key: "refund", label: "实际退款", value: money(value.data.balance.refundedAmount) },
          { key: "net", label: "净核销金额", value: money(value.data.balance.allocatedAmount) }, { key: "available", label: "可分配余额", value: money(value.data.balance.availableAmount) },
          { key: "held", label: "退款在途占用", value: money(value.data.balance.reservedRefundAmount) }, { key: "refundable", label: "当前可申请退款", value: money(value.data.balance.refundableAmount) },
          { key: "evidence", label: "原凭证", value: value.data.movement.voucherEvidence, wide: true }, { key: "verification", label: "核实依据", value: value.data.movement.verificationEvidence ?? "尚待核实", wide: true }
        ]} /></ListSection>
        <ListSection title="逐笔正反核销"><Table rowKey="id" pagination={false} dataSource={value.data.allocations} columns={[
          { title: "核销编号", dataIndex: "id", ...columnRole.code(144), render: value => <ShortCode value={value} /> },
          { title: "费用编号", dataIndex: "chargeId", ...columnRole.code(144), render: value => <ShortCode value={value} /> },
          { title: "方向", dataIndex: "kind", ...columnRole.status(100), render: state => <StatusPill tone={state === "allocate" ? "success" : "warning"}>{state === "allocate" ? "正向核销" : state === "refund" ? "退款反向" : "错配冲销"}</StatusPill> },
          { title: "金额", key: "amount", ...columnRole.money(124), render: (_, row) => money(row.amount) },
          { title: "原核销", dataIndex: "originalId", ...columnRole.primary(148), render: value => <ShortCode value={value} /> },
          { title: "操作", ...columnRole.actions(104), render: (_, row) => row.kind === "allocate" ? <RowActions><RowAction onClick={() => go("reverse-allocation", row.id)}>纠正错配</RowAction></RowActions> : null }
        ]} /></ListSection>
        <ListSection title="关联退款"><Table rowKey="id" pagination={false} dataSource={value.data.refunds} columns={[
          { title: "原申请", dataIndex: "id", ...columnRole.code(148), render: value => <ShortCode value={value} /> },
          { title: "金额", key: "amount", ...columnRole.money(124), render: (_, row) => money(row.amount) },
          { title: "状态", dataIndex: "state", ...columnRole.status(104), render: state => <SettlementStatus state={state} /> },
          { title: "实际退款引用", dataIndex: "resultReference", ...columnRole.primary(180), render: value => value || "—" },
          { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate("settlement-detail", { enterpriseId, kind: "refunds", recordId: row.id })}>查看退款</RowAction></RowActions> }
        ]} /></ListSection>
      </RecordDetailStack>}
      {value?.kind === "refunds" && <RecordDetailStack>
        <ListSection title="原退款申请与占额"><RecordFacts items={[
          { key: "movement", label: "原款项", value: value.data.movementId }, { key: "amount", label: "申请退款金额", value: money(value.data.amount) },
          { key: "prepaid", label: "其中未核销预收预付", value: money(value.data.unallocatedAmount) }, { key: "source", label: "原变更依据", value: value.data.changeSourceId },
          { key: "reserved", label: "正式占用时间", value: value.data.reservedAt ? shortAt(value.data.reservedAt) : "尚未占用" },
          { key: "result", label: "真实结果引用", value: value.data.resultReference ?? "尚未取得" }, { key: "result-at", label: "真实结果时间", value: value.data.resultAt ? shortAt(value.data.resultAt) : "待核" },
          { key: "evidence", label: "结果依据", value: value.data.resultEvidence ?? value.data.evidence, wide: true }
        ]} /></ListSection>
        <ListSection title="原核销退款分配"><Table rowKey="allocationId" pagination={false} dataSource={value.data.allocations} columns={[
          { title: "原正向核销", dataIndex: "allocationId", ...columnRole.primary(200), render: value => <ShortCode value={value} /> },
          { title: "退款金额", key: "amount", ...columnRole.money(132), render: (_, row) => money(row.amount) }
        ]} /></ListSection>
        {value.data.state !== "succeeded" && <Alert type="info" title="申请与占用不代表资金已退" description="unknown继续保留原占用；已核明成功后生成一次关联反向核销。" />}
      </RecordDetailStack>}
      {value?.kind === "statements" && <RecordDetailStack>
        <ListSection title="销购主体与双方确认"><RecordFacts items={[
          { key: "seller", label: "销售方", value: value.data.seller.legalName }, { key: "buyer", label: "购买方", value: value.data.buyer.legalName },
          { key: "amount", label: "账单金额", value: money(value.data.amount) }, { key: "replaces", label: "被替代原账单", value: value.data.replacesId ?? "首次编制" },
          { key: "owner", label: "本方确认", value: value.data.ownerConfirmation ? `${value.data.ownerConfirmation.name} · ${shortAt(value.data.ownerConfirmation.at)} · ${value.data.ownerConfirmation.evidence}` : "尚未确认", wide: true },
          { key: "counterparty", label: "对方确认凭据", value: value.data.counterpartyConfirmation ? `${value.data.counterpartyConfirmation.name} · ${shortAt(value.data.counterpartyConfirmation.at)} · ${value.data.counterpartyConfirmation.evidence}` : "尚未取得", wide: true },
          { key: "dispute", label: "异议", value: value.data.dispute ?? "未登记异议", wide: true }, { key: "evidence", label: "编制依据", value: value.data.evidence, wide: true }
        ]} /></ListSection>
        <ListSection title="原费用逐行归集"><Table rowKey="chargeId" pagination={false} dataSource={value.data.lines} columns={[
          { title: "原费用编号", dataIndex: "chargeId", ...columnRole.primary(200), render: value => <ShortCode value={value} /> },
          { title: "归集金额", key: "amount", ...columnRole.money(132), render: (_, row) => money(row.amount) },
          { title: "操作", ...columnRole.actions(116), render: (_, row) => <RowActions><RowAction onClick={() => navigate("statement-charge-source", { enterpriseId, sourceStatementId: recordId, recordId: row.chargeId })}>查看费用来源</RowAction></RowActions> }
        ]} /></ListSection>
      </RecordDetailStack>}
    </QueryState>
  </RecordDetailLayout>;
}
export function SettlementCloseoutPage() {
  const { params } = useSettlementNavigation(); return <SettlementCloseout key={JSON.stringify([params.enterpriseId, params.businessKind, params.businessId])} />;
}
function closeoutId(kind: unknown, raw: string) {
  const id = raw.trim();
  return kind === "transport" ? id.replace(/^MM-/i, "") : id;
}

const obligationStatus = new Map([
  ["basis_pending", "依据待核"], ["charge_pending", "费用待确认"], ["red_required", "需红冲"],
  ["difference_pending", "票据差异待核"], ["request_pending", "申请处理中"], ["dispute_pending", "争议待处理"],
  ["basis_partial", "部分已核准"], ["outstanding", "尚未齐备"], ["balanced", "已核平"]
]);
function SettlementCloseout() {
  const observer = useFinanceObserver();
  const { params, can, navigate } = useSettlementNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<{ kind: "transport" | "service"; id: string }>();
  const locator = BusinessReference.safeParse({ kind: params.businessKind, id: params.businessId });
  const initialBusiness = locator.success ? locator.data : undefined;
  const [scope, setScope] = useState<z.infer<typeof BusinessReference> | undefined>(initialBusiness);
  const lifetime = useRef(new AbortController()), [downloadError, setDownloadError] = useState<unknown>(), [downloading, setDownloading] = useState(false);
  useEffect(() => () => lifetime.current.abort(), []);
  const query = useQuery({ retry: false, meta: { liveRefresh: false }, queryKey: [...queryKey, "settlement-closeout", enterpriseId, scope], enabled: Boolean(scope), queryFn: async ({ signal }) => {
    if (!scope) throw new Error("请选择结单业务");
    const result = CloseoutViewSchema.parse(await request(settlementPath(enterpriseId, "closeout"), { params: scope, signal }));
    if ([result.current, ...result.history].some(report => report.enterpriseId !== enterpriseId || report.business.kind !== scope.kind || report.business.id !== scope.id))
      throw new Error("结单报告与当前企业或业务不一致");
    return result;
  } });
  const editor = useCoreForm({ form, permissions: permit("settlements:read"), onSave: async values => {
    const business = BusinessReference.parse({ kind: values.kind, id: closeoutId(values.kind, values.id) });
    form.setFieldValue("id", business.id);
    setDownloadError(undefined);
    if (scope?.id === business.id && scope.kind === business.kind) await query.refetch();
    else setScope(business);
  } });
  const value = scope && query.isSuccess && !query.isPlaceholderData ? query.data : undefined;
  const conflict = (query.error as { response?: { status?: number } } | null)?.response?.status === 409;
  const feeLink = (recordId: string) => <RowAction disabled={!value || query.isFetching || downloading || !can("settlements:read")}
    onClick={() => value && navigate("settlement-closeout-charge", { enterpriseId, businessKind: value.current.business.kind,
      businessId: value.current.business.id, recordId })}><ShortCode value={recordId} /></RowAction>;
  const download = async (reportId: string | null) => {
    setDownloading(true); setDownloadError(undefined);
    try {
      const output = SettlementExportSchema.parse(await request(settlementPath(enterpriseId, "closeout/export"), { method: "post", data: { ...scope, reportId }, signal: lifetime.current.signal, retryAuthentication: false }));
      lifetime.current.signal.throwIfAborted(); const url = URL.createObjectURL(new Blob([output.content], { type: output.mediaType }));
      try { const link = document.createElement("a"); link.href = url; link.download = `multimodal-closeout-${BusinessReference.parse(scope).id}.json`; link.click(); } finally { URL.revokeObjectURL(url); }
    } catch (error) { if (!lifetime.current.signal.aborted) setDownloadError(error); }
    finally { if (!lifetime.current.signal.aborted) setDownloading(false); }
  };
  return <Form form={form} initialValues={initialBusiness} layout="vertical" disabled={downloading} {...editor.formProps} onValuesChange={(changed, values) => {
    editor.formProps.onValuesChange?.(changed, values);
    // 切换业务类型后不能把上一张合同的编号带入独立服务查询。
    if (Object.hasOwn(changed, "kind")) form.setFieldValue("id", "");
    setScope(undefined);
    setDownloadError(undefined);
  }}><CorePage actions={[
    { id: "back", kind: "navigate", label: "返回财务", slot: "navigation", to: destination("settlements-enterprise", { enterpriseId }) },
    ...(value?.current.business.kind === "transport" && can("orders:read") ? [{ id: "source-contract", kind: "navigate" as const, label: "查看原合同",
      disabled: downloading || query.isFetching, permissions: permit("orders:read"),
      to: destination("orders-detail", { enterpriseId, kind: "order", recordId: value.current.business.id }) }] : []),
    { id: "query", kind: "save", presentation: { control: "button" }, pending: editor.busy, disabled: downloading || query.isFetching, label: "读取当前结单", form, onSave: editor.submit, emphasis: "primary", permissions: permit("settlements:read") },
    ...(observer || !value || query.isFetching || downloading ? [] : [{ id: "save", kind: "navigate" as const, label: "保存报告或确认结清", permissions: permit("settlements:close"), to: actionDestination(enterpriseId, "create-closeout") }]),
    { id: "export", kind: "command", label: "导出当前报告", intent: "review", disabled: !value || query.isFetching || downloading, execute: () => download(null) }
  ]}>
    {Boolean(downloadError) && <Alert type="error" title="结单导出未完成" description={enterpriseOperationFailure(downloadError)} />}
    <FormSection title="结单业务"><Form.Item name="kind" label="业务类型" rules={[{ required: true }]}><Select options={options({ transport: "运输主订单", service: "独立服务委托" })} /></Form.Item>
      <Form.Item name="id" label="原业务编号" dependencies={["kind"]} rules={[
        { required: true, message: "请输入完整合同号或独立服务编号" },
        ({ getFieldValue }) => ({ validator: async (_, input?: string) => {
          const kind = getFieldValue("kind");
          if (input && kind && !BusinessReference.safeParse({ kind, id: closeoutId(kind, input) }).success)
            throw new Error(kind === "transport" ? "请输入完整运输合同号，可包含 MM- 前缀" : "请输入完整独立服务编号");
        } })
      ]}><Input placeholder="运输合同号（可含 MM-）或独立服务编号" /></Form.Item></FormSection>
    {scope && conflict &&
      <Alert type="warning" title="当前业务暂不能生成结单报告" description={enterpriseOperationFailure(query.error)} />}
    {scope && !conflict && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <RecordDetailStack>
      <ListSection title="当前业务与财务状态"><RecordFacts items={[
        { key: "financial", label: "财务", value: <SettlementStatus state={value.current.financialState} /> },
        { key: "fulfillment", label: "履约", value: value.current.fulfillmentComplete === null ? "待核" : value.current.fulfillmentComplete ? "已完成" : "尚未完成" },
        { key: "documents", label: "单证", value: value.current.documentsComplete === null ? "待核" : value.current.documentsComplete ? "已齐备" : "尚待齐备" },
        { key: "invoice", label: "发票", value: value.current.invoicesComplete === null ? "待核" : value.current.invoicesComplete ? "已齐备" : "尚有后续义务" }
      ]} />{value.originalReportChanged && <Alert type="warning" title="原报告后出现账务或依据变化，财务已重开待处理" />}
        {value.current.reasons.map((reason, index) => <Alert key={`${index}:${reason}`} type="info" title={reason} />)}</ListSection>
      <ListSection title="实际费用余额"><Table rowKey="chargeId" pagination={false} dataSource={value.current.balances} columns={[
        { title: "费用编号", dataIndex: "chargeId", ...columnRole.primary(168), render: feeLink },
        { title: "确认净额", key: "net", ...columnRole.money(124), render: (_, row) => money(row.amounts.net) },
        { title: "含税额", key: "gross", ...columnRole.money(124), render: (_, row) => money(row.amounts.gross) },
        { title: "净收付", key: "settled", ...columnRole.money(124), render: (_, row) => money(row.settledGross) },
        { title: "待收付 / 应退", key: "balance", ...columnRole.money(128), render: (_, row) => money(row.outstandingGross) }
      ]} /></ListSection>
      {value.current.details && <>
        <ListSection title="原货物数量"><Table rowKey="cargoId" dataSource={value.current.details.quantities} pagination={{ pageSize: 10 }} columns={[
          { title: "货物", dataIndex: "cargoId", ...columnRole.primary(152), render: value => <ShortCode value={value} /> },
          { title: "单位", dataIndex: "unit", ...columnRole.compact(76) },
          { title: "合同量", dataIndex: "contracted", ...columnRole.compact(84), render: value => <TabularText>{value}</TabularText> },
          { title: "首接", dataIndex: "firstReceived", ...columnRole.compact(84), render: value => <TabularText>{value ?? "待核"}</TabularText> },
          { title: "最终交付", dataIndex: "delivered", ...columnRole.compact(88), render: value => <TabularText>{value ?? "待核"}</TabularText> },
          { title: "退回", dataIndex: "returned", ...columnRole.compact(80), render: value => <TabularText>{value ?? "待核"}</TabularText> },
          { title: "损失", dataIndex: "lost", ...columnRole.compact(80), render: value => <TabularText>{value ?? "待核"}</TabularText> },
          { title: "剩余", dataIndex: "remaining", ...columnRole.compact(80), render: value => <TabularText>{value ?? "待核"}</TabularText> }
        ]} /></ListSection>
        <ListSection title="关联单证"><Table rowKey="id" dataSource={value.current.details.documents} pagination={{ pageSize: 10 }} columns={[
          { title: "原单证", dataIndex: "id", ...columnRole.primary(168), render: value => <ShortCode value={value} /> },
          { title: "类型", dataIndex: "kind", ...columnRole.compact(108) },
          { title: "状态", dataIndex: "state", ...columnRole.status(104), render: value => <StatusPill tone="neutral">{value}</StatusPill> },
          { title: "版本", dataIndex: "version", ...columnRole.compact(80), render: value => <TabularText>{`v${value}`}</TabularText> }
        ]} /></ListSection>
        <ListSection title="关联异常"><Table rowKey="id" dataSource={value.current.details.exceptions} pagination={{ pageSize: 10 }} columns={[
          { title: "原异常", dataIndex: "id", ...columnRole.code(148), render: value => <ShortCode value={value} /> },
          { title: "状态", dataIndex: "state", ...columnRole.status(104), render: value => <StatusPill tone="warning">{value}</StatusPill> },
          { title: "说明", dataIndex: "summary", ...columnRole.primary(220) },
          { title: "财务影响", dataIndex: "financialImpact", ...columnRole.money(124), render: value => value === null ? "待核" : money(value) }
        ]} /></ListSection>
        <ListSection title="开票与收票核对"><Table rowKey={row => `${row.direction}:${row.chargeId}`} dataSource={value.current.details.invoiceObligations} pagination={{ pageSize: 10 }} columns={[
          { title: "原费用", dataIndex: "chargeId", ...columnRole.primary(168), render: feeLink },
          { title: "方向", dataIndex: "direction", ...columnRole.compact(104), render: value => value === "outgoing" ? "对客销项" : "供应商来票" },
          { title: "剩余含税额", dataIndex: "remainingGross", ...columnRole.money(128), render: value => value === null ? "待核" : money(value) },
          { title: "状态", dataIndex: "state", ...columnRole.status(126), render: value => obligationStatus.get(value) ?? "待核" },
          { title: "原依据", dataIndex: "evidence", ...columnRole.primary(200) }
        ]} /></ListSection>
        <ListSection title="关联附件目录"><Table rowKey="attachmentId" dataSource={value.current.details.attachments} pagination={{ pageSize: 10 }} columns={[
          { title: "文件", dataIndex: "fileName", ...columnRole.primary(240) },
          { title: "原受控引用", dataIndex: "attachmentId", ...columnRole.code(168), render: value => <ShortCode value={value} /> }
        ]} /></ListSection>
      </>}
      <ListSection title="保留的结单版本"><Table rowKey="id" pagination={false} dataSource={value.history} columns={[
        { title: "版本", dataIndex: "version", ...columnRole.compact(80), render: value => <TabularText>{`v${value}`}</TabularText> },
        { title: "原财务状态", dataIndex: "financialState", ...columnRole.status(112), render: state => <SettlementStatus state={state} /> },
        { title: "保存时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "原依据", dataIndex: "evidence", ...columnRole.primary(220) },
        { title: "原快照", ...columnRole.actions(108), render: (_, row) => <RowActions><RowAction disabled={downloading} onClick={() => download(row.id)}>导出此版本</RowAction></RowActions> }
      ]} /></ListSection>
    </RecordDetailStack>}</QueryState>}
  </CorePage></Form>;
}
