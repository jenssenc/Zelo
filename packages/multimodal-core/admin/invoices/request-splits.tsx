/** 原申请分票先只读核对，再一次确认整体占用转换；未知结果只查原号，各子申请沿原票据办理。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard,
  useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableMoney, FormSection, RecordDetailLayout, RecordDetailStack, RecordFacts } from "@rental-os/platform-admin/ui";
import { InvoiceId, InvoiceRequestSchema, type InvoiceRequest } from "../../src/invoices/contracts";
import { CommitInvoiceRequestSplit, InvoiceRequestSplitFamilyLookup, InvoiceRequestSplitLookup, InvoiceRequestSplitPreparation,
  InvoiceRequestSplitReceipt, PrepareInvoiceRequestSplit, type InvoiceRequestSplitPreparation as Preparation,
  type InvoiceRequestSplitReceipt as Receipt } from "../../src/invoices/request-splits/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, invoicePath, InvoiceStatus, permit, useInvoiceNavigation } from "./shared";

type LineValues = { chargeId?: string; net?: string; tax?: string; gross?: string };
type Values = { parts: Array<{ lines: LineValues[] }>; evidence?: string };
const pageId = "invoice-request-splits";
const amountPattern = /^(0|[1-9]\d{0,23})\.\d{2}$/;
const amount = (value: string) => <DataTableMoney formatted={`CNY ${value}`} />;
const selection = (value: Values) => PrepareInvoiceRequestSplit.parse({ parts: value.parts.map(part => ({ lines: part.lines.map(line => ({
  chargeId: line.chargeId, amounts: { net: line.net, tax: line.tax, gross: line.gross }, originalAllocationId: null
})) })) });

export function InvoiceRequestSplitPage() {
  const { params } = useInvoiceNavigation(), { queryKey } = useCoreRequest();
  return <SplitEditor key={JSON.stringify([queryKey, params])} />;
}
function SplitEditor() {
  const { params, navigate, can } = useInvoiceNavigation(), enterpriseId = InvoiceId.parse(params.enterpriseId),
    requestId = InvoiceId.parse(params.requestId), { request, queryKey } = useCoreRequest();
  const readable = can("invoices:read"), readAllowed = useRef(readable); readAllowed.current = readable;
  const [form] = Form.useForm<Values>(), [prepared, setPrepared] = useState<Preparation>(), [preparedInput, setPreparedInput] = useState<string>();
  const [preparing, setPreparing] = useState(false), [prepareError, setPrepareError] = useState<unknown>();
  const generation = useRef(0), lifetime = useRef(new AbortController()), previewInFlight = useRef(false);
  useEffect(() => {
    const controller = new AbortController(); lifetime.current = controller; ++generation.current; previewInFlight.current = false;
    setPrepared(undefined); setPreparedInput(undefined); setPreparing(false); setPrepareError(undefined);
    return () => { controller.abort(); ++generation.current; };
  }, [request]);
  const path = invoicePath(enterpriseId, `requests/${requestId}`);
  const original = useQuery({ queryKey: [...queryKey, "invoice-split-original", enterpriseId, requestId], enabled: readable,
    queryFn: async ({ signal }) => {
      const value = InvoiceRequestSchema.parse(await request(path, { signal }));
      if (value.enterpriseId !== enterpriseId || value.id !== requestId) throw new Error("返回的申请不属于当前原范围");
      return value;
    } });
  const family = useQuery({ queryKey: [...queryKey, "invoice-split-family", enterpriseId, requestId], enabled: readable,
    queryFn: async ({ signal }) => {
      const value = InvoiceRequestSplitFamilyLookup.parse(await request(`${path}/split`, { signal }));
      if (value.status === "recorded") {
        const { receipt, current } = value.family, ids = [receipt.parent.id, ...receipt.children.map(child => child.id)];
        if (receipt.enterpriseId !== enterpriseId || receipt.parentRequestId !== requestId || receipt.original.id !== requestId
          || current.length !== ids.length || current.some((item, index) => item.id !== ids[index] || item.enterpriseId !== enterpriseId))
          throw new Error("返回的分票关系与当前原申请不一致");
      }
      return value;
    } });
  const operation = useMultimodalOriginalOperation<Receipt>({ module: "invoice-request-splits", receipt: input => {
    if (!readAllowed.current) throw new DOMException("当前原申请读取权已变化", "AbortError");
    return InvoiceRequestSplitReceipt.parse(input);
  },
    lookup(input) { const value = InvoiceRequestSplitLookup.parse(input); return value.status === "recorded" ? value : { status: "unavailable" }; },
    identity: value => ({ tenantId: value.parent.tenantId, enterpriseId: value.enterpriseId, id: value.parentRequestId, subjectId: value.parent.updatedBy }),
    recovery: { lookup: (originalRequest, operationId) => originalRequest(invoicePath(enterpriseId, `request-splits/operations/${operationId}`)) }
  }, requestId, enterpriseId);
  const parts = Form.useWatch("parts", form) as Values["parts"] | undefined;
  const readyQuery = (query: { isSuccess: boolean; isPlaceholderData: boolean; isFetching: boolean; fetchStatus: string; error: unknown }) =>
    query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" && !query.error;
  const current = readable && readyQuery(original) && readyQuery(family)
    && (!operation.receipt || (original.data?.revision ?? 0) >= operation.receipt.parent.revision), value = current ? original.data : undefined;
  const currentFamily = current && family.data?.status === "recorded" ? family.data.family : undefined;
  const receipt = readable ? operation.receipt ?? currentFamily?.receipt : undefined;
  let input: ReturnType<typeof selection> | undefined;
  try { if (parts) input = selection({ parts }); } catch { /* 未填写完整的分摊不能作为已核对方案。 */ }
  const changed = Boolean(prepared && (!input || JSON.stringify(input) !== preparedInput || prepared.expectedRevision !== value?.revision));
  const writable = can("invoices:prepare") && can("invoices:review");
  const eligible = Boolean(value && value.purpose === "business" && value.colour === "blue" && value.state === "approved"
    && !value.externalOperationId && !value.documentId && family.data?.status === "absent");
  const locked = !current || !writable || !eligible || preparing || operation.busy || !operation.ready || operation.unknown || Boolean(receipt);
  const editor = useCoreForm({ form, permissions: permit("invoices:review"), disabled: locked || !prepared || changed,
    onSave: async values => {
      const selected = selection(values);
      if (!prepared || !current || changed || JSON.stringify(selected) !== preparedInput || prepared.original.id !== requestId)
        throw new Error("原申请或分摊已变化，请保留输入并重新核对");
      const command = CommitInvoiceRequestSplit.omit({ operationId: true }).parse({ ...selected, expectedRevision: prepared.expectedRevision,
        sourceFingerprint: prepared.sourceFingerprint, evidence: values.evidence });
      return operation.execute(`${path}/split`, command);
    } });
  const touch = () => editor.formProps.onValuesChange?.({}, form.getFieldsValue(true));
  const prepare = async () => {
    if (locked || previewInFlight.current) throw new Error("请先读取可办理的原申请及当前分票关系");
    const opening = generation.current, signal = lifetime.current.signal;
    previewInFlight.current = true; setPreparing(true); setPrepareError(undefined);
    try {
      await form.validateFields(["parts"]); const selected = selection(form.getFieldsValue(true));
      const result = InvoiceRequestSplitPreparation.parse(await request(`${path}/split/prepare`, { method: "post", data: selected, signal, retryAuthentication: false }));
      signal.throwIfAborted();
      if (opening !== generation.current) throw new DOMException("原页面范围已变化", "AbortError");
      if (result.enterpriseId !== enterpriseId || result.parentRequestId !== requestId || result.original.id !== requestId
        || result.expectedRevision !== value?.revision || JSON.stringify({ parts: result.parts }) !== JSON.stringify(selected))
        throw new Error("返回的原申请或分摊与本次核对不一致");
      setPrepared(result); setPreparedInput(JSON.stringify(selected));
    } catch (error) { if (opening === generation.current && !signal.aborted) setPrepareError(error); throw error; }
    finally { if (opening === generation.current) { previewInFlight.current = false; setPreparing(false); } }
  };
  const refresh = async () => {
    const results = await Promise.all([original.refetch({ throwOnError: true }), family.refetch({ throwOnError: true })]); return results;
  };
  const actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: "返回原申请", slot: "navigation", to: destination("invoice-detail", { enterpriseId, kind: "requests", recordId: requestId }) },
    { id: "refresh", kind: "command", label: "刷新原申请与分票", slot: "tools", intent: "refresh", disabled: preparing || operation.busy || editor.busy, execute: refresh }
  ];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对本次原结果", permissions: permit("invoices:read"),
    disabled: !readable || !operation.ready || operation.busy,
    execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!receipt) actions.push({ id: "prepare", kind: "command", label: "核对分票价税与额度", disabled: locked, permissions: permit("invoices:read"), execute: prepare },
    { id: "split", kind: "save", label: "确认整体拆分申请", disabled: locked || !prepared || changed, permissions: permit("invoices:review"), form, onSave: editor.submit });
  const lineCount = (parts ?? []).reduce((count, part) => count + (part?.lines?.length ?? 0), 0);
  const choices = value?.lines.map(line => ({ value: line.chargeId, label: `${line.basis?.serviceName ?? "原费用"} · ${line.chargeId}` })) ?? [];
  return <>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || preparing || operation.busy} />
    <RecordDetailLayout title="原申请分票" onBack={() => navigate("invoice-detail", { enterpriseId, kind: "requests", recordId: requestId })}
      header={<CorePage actions={actions}>{null}</CorePage>}>
      <QueryState loading={original.isPending || family.isPending} error={original.error || family.error} onRetry={refresh}>{null}</QueryState>
      {Boolean(prepareError || operation.failure || editor.error) && <Alert type="error" title="本次分票尚未确认成功"
        description={transportOperationFailure(prepareError || operation.failure || editor.error)} />}
      {(original.fetchStatus === "paused" || family.fetchStatus === "paused") && <Alert type="info" title="原申请读取已暂停，恢复连接后请重新核对" />}
      {operation.unknown && <Alert type="warning" title="本次结果待核" description={`保留原操作号 ${operation.operationId}，只核对原结果。`} />}
      {!writable && <Alert type="info" title="当前分票办理权限不完整" description="整体拆分须有本企业当前申请准备和财务审核权限。" />}
      {value && !eligible && !receipt && <Alert type="info" title="此原申请当前不能分票" description="只有已审核且尚未外发、未关联真实票据的业务蓝票申请可以拆分。" />}
      <RecordDetailStack>
        {value && <ListSection title="原申请与审核金额"><RecordFacts items={[
          { key: "request", label: "原申请", value: `${value.id} · 修订 ${value.revision}` }, { key: "state", label: "当前状态", value: <InvoiceStatus state={value.state} /> },
          { key: "seller", label: "销售方", value: value.header.seller.legalName }, { key: "buyer", label: "购买方", value: value.header.buyer.legalName },
          { key: "net", label: "原未税额", value: amount(value.amounts.net) }, { key: "tax", label: "原税额", value: amount(value.amounts.tax) },
          { key: "gross", label: "原含税额", value: amount(value.amounts.gross) }
        ]} /></ListSection>}
        {!receipt && <Form form={form} layout="vertical" initialValues={{ parts: [{ lines: [{}] }, { lines: [{}] }] }} {...editor.formProps}>
          <Alert type="info" title="按每张票填写明确分摊" description="逐费用的未税额、税额和含税额合计须等于原审核金额。确认后原申请撤回，占用完整转到子申请；发票仍分别办理外部开具和真实登记。" />
          <Form.List name="parts">{(partFields, partActions) => <>
            {partFields.map(part => <FormSection key={part.key} title={`第${part.name + 1}张票的申请`}>
              <Form.List name={[part.name, "lines"]}>{(lineFields, lineActions) => <>
                <Table rowKey="key" pagination={false} dataSource={lineFields} columns={[
                  { title: "原费用", key: "charge", render: (_, row) => <Form.Item name={[row.name, "chargeId"]} rules={[{ required: true, message: "选择原审核费用" }]}>
                    <Select disabled={locked} options={choices} aria-label={`第${part.name + 1}张票第${row.name + 1}行原费用`} /></Form.Item> },
                  ...([['net', '未税额'], ['tax', '税额'], ['gross', '含税额']] as const).map(([field, label]) => ({ title: `${label}（元）`, key: field,
                    render: (_: unknown, row: { name: number }) => <Form.Item name={[row.name, field]} rules={[{ required: true }, { pattern: amountPattern, message: "填写两位小数的实际金额" }]}>
                      <Input disabled={locked} inputMode="decimal" maxLength={27} placeholder="填写实际分摊" aria-label={`第${part.name + 1}张票第${row.name + 1}行${label}`} /></Form.Item> })),
                  { title: "操作", key: "action", render: (_, row) => <Button disabled={locked || lineFields.length <= 1}
                    onClick={() => { lineActions.remove(row.name); touch(); }}>移除此行</Button> }
                ]} />
                <Button disabled={locked || lineFields.length >= 100 || lineCount >= 200} onClick={() => { lineActions.add({}); touch(); }}>添加原费用行</Button>
              </>}</Form.List>
              <Button disabled={locked || partFields.length <= 2} onClick={() => { partActions.remove(part.name); touch(); }}>移除此张申请</Button>
            </FormSection>)}
            <Button disabled={locked || partFields.length >= 100 || lineCount >= 200} onClick={() => { partActions.add({ lines: [{}] }); touch(); }}>添加一张票的申请</Button>
          </>}</Form.List>
          <FormSection title="整体拆分确认依据"><Form.Item name="evidence" label="本次分票说明" rules={[{ required: true }, { max: 2000 }]}>
            <Input.TextArea disabled={locked} maxLength={2000} /></Form.Item></FormSection>
          {changed && <Alert type="warning" title="原申请或分摊已变化" description="当前输入已保留，重新核对价税与额度后再确认。" />}
          {prepared && current && !changed && <ListSection title="服务端核对的原占用与无争议上限">
            <Table rowKey={row => row.quota.chargeId} pagination={false} dataSource={prepared.quotas} columns={[
              { title: "原费用", key: "charge", render: (_, row) => row.quota.chargeId },
              { title: "当前全部申请占用", key: "held", render: (_, row) => amount(row.quota.reserved.gross) },
              { title: "扣除原申请后的价税额度", key: "amounts", render: (_, row) => `未税 ${row.transferQuota.available.net}；税额 ${row.transferQuota.available.tax}；含税 ${row.transferQuota.available.gross}` },
              { title: "当前无争议含税上限", key: "dispute", render: (_, row) => amount(row.dispute.availableGross) }
            ]} /><Alert type="info" title="原申请占用由全部子申请接续，本次不额外释放或增加占用" />
          </ListSection>}
        </Form>}
        {receipt && <ListSection title="已记录的整体分票结果">
          <Alert type="success" title="原申请已整体拆分" description={`原记录时间 ${at(receipt.recordedAt)}；子申请已审核待开，尚不代表税务开具成功。`} />
          <Table rowKey="id" pagination={false} dataSource={receipt.children} columns={[
            { title: "子申请", dataIndex: "id" }, { title: "拆分时未税额", key: "net", render: (_, row) => amount(row.amounts.net) },
            { title: "拆分时税额", key: "tax", render: (_, row) => amount(row.amounts.tax) }, { title: "拆分时含税额", key: "gross", render: (_, row) => amount(row.amounts.gross) },
            { title: "操作", key: "action", render: (_, row) => <Button onClick={() => navigate("invoice-detail", { enterpriseId, kind: "requests", recordId: row.id })}>查看子申请办理</Button> }
          ]} />
          {currentFamily && <Table rowKey="id" pagination={false} dataSource={currentFamily.current.slice(1)} columns={[
            { title: "子申请当前状态", dataIndex: "state", render: state => <InvoiceStatus state={state} /> }, { title: "子申请", dataIndex: "id" },
            { title: "当前版本", dataIndex: "revision" }, { title: "原来源更新", dataIndex: "updatedAt", render: at }
          ]} />}
        </ListSection>}
      </RecordDetailStack>
    </RecordDetailLayout>
  </>;
}
export function invoiceRequestSplitPages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: pageId, path: "/enterprises/:enterpriseId/invoices/requests/:requestId/split", title: "原申请分票", parent: "invoices-enterprise",
    permissions: permit("invoices:read"), component: InvoiceRequestSplitPage }];
}
export const createPages = invoiceRequestSplitPages;
/** 导航消费已读原申请；能进入关系页不授予新的准备、审核或外部开具权。 */
export function invoiceRequestSplitAction(enterpriseId: string, request: InvoiceRequest): CoreAdminPageAction<unknown> | undefined {
  if (request.enterpriseId !== enterpriseId || request.purpose !== "business" || request.colour !== "blue") return undefined;
  return { id: "invoice-request-split", kind: "navigate", label: "分票办理与关联", permissions: permit("invoices:read"),
    to: destination(pageId, { enterpriseId, requestId: request.id }) };
}
