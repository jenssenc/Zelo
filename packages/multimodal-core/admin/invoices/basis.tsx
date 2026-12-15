/** 人工核实开票依据集中页。已知主体/金额读取原费用，缺失税务事实人工填写，保存追加原收据与版本。 */
import { useFinanceObserver, FinanceObserverNotice } from "../directory-shared";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, ListSection, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { ConfirmInvoiceBasis, InvoiceBasisPreparationSchema, InvoiceBasisHistorySchema, InvoiceId } from "../../src/invoices/contracts";
import { InvoiceReceiptSchema } from "../../src/invoices/receipts";
import { columnRole, shortAt, TabularText } from "../list-ui";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { destination, invoicePath, options, permit, useInvoiceNavigation } from "./shared";
type Values = z.infer<typeof ConfirmInvoiceBasis>;
export function InvoiceBasisLaunch({ enterpriseId }: { enterpriseId: string }) {
  const [id, setId] = useState(""), { navigate } = useInvoiceNavigation();
  return <ListSection title="人工核实开票依据"><Input value={id} onChange={event => setId(event.target.value)} placeholder="原实际费用编号" aria-label="原实际费用编号" />
    <Button disabled={!InvoiceId.safeParse(id).success} onClick={() => navigate("invoice-basis", { enterpriseId, recordId: id })}>核对原费用与开票资料</Button></ListSection>;
}
export function InvoiceBasisPage() {
  return useFinanceObserver() ? <FinanceObserverNotice pageId="invoices-enterprise" /> : <EnterpriseInvoiceBasisPage />;
}
function EnterpriseInvoiceBasisPage() {
  const { params } = useInvoiceNavigation(); return <InvoiceBasisEditor key={`${params.enterpriseId}:${params.recordId}`} enterpriseId={params.enterpriseId} recordId={params.recordId} />;
}
function InvoiceBasisEditor({ enterpriseId, recordId }: { enterpriseId: string; recordId: string }) {
  const { request, queryKey } = useCoreRequest(), { can } = useInvoiceNavigation(), [form] = Form.useForm<Values>(), initialized = useRef(false), operation = useEnterpriseOperation(enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "invoice-basis-preparation", enterpriseId, recordId], meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    InvoiceBasisPreparationSchema.parse(await request(invoicePath(enterpriseId, `basis/${recordId}/preparation`), { signal })) });
  const history = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "invoice-basis-history", enterpriseId, recordId], queryFn: async ({ signal }) =>
    InvoiceBasisHistorySchema.parse(await request(invoicePath(enterpriseId, `basis/${recordId}/history`), { signal })) });
  const unavailable = !query.data || query.isFetching || Boolean(query.error), receipt = operation.receipt ? InvoiceReceiptSchema.parse(operation.receipt) : undefined;
  const editor = useCoreForm({ form, permissions: permit("invoices:review"), disabled: unavailable || !operation.ready || operation.busy || operation.unknown || Boolean(receipt), onSave: async values => {
    if (unavailable || !query.data || query.data.chargeId !== recordId) throw new Error("请先重新读取原费用");
    const tax = { ...values.tax, rate: values.tax?.rate || null }, header = { ...values.header, currency: "CNY", agencyEvidence: values.header?.agencyEvidence || null };
    for (const role of ["seller", "buyer"] as const) header[role] = { ...header[role], taxId: header[role]?.taxId || null, addressAndPhone: header[role]?.addressAndPhone || "", bankDetails: header[role]?.bankDetails || "" };
    const parsed = ConfirmInvoiceBasis.parse({ ...values, header, tax, operationId: crypto.randomUUID(), chargeId: recordId, expectedChargeRevision: query.data.chargeRevision,
      expectedVersion: query.data.latest?.version ?? 0, sourceFingerprint: query.data.sourceFingerprint });
    const { operationId: _operationId, ...body } = parsed; return operation.execute(invoicePath(enterpriseId, "verified-bases"), body);
  } });
  const locked = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(receipt) || !can("invoices:review");
  useEffect(() => {
    if (initialized.current || unavailable || !query.data) return; const data = query.data;
    // 上一版本只供历史核对；缺失的当前税务身份、票种、渠道不从旧配置或默认值推定。
    form.setFieldsValue({ serviceName: data.serviceName, unit: data.unit ?? undefined, quantity: data.quantity ?? undefined, eligible: data.amounts, tax: data.tax ?? undefined,
      header: { currency: "CNY", agencyEvidence: null, seller: { ...data.seller, taxpayerIdentity: data.sellerTaxpayerIdentity ?? undefined, addressAndPhone: "", bankDetails: "" },
        buyer: { ...data.buyer, addressAndPhone: "", bankDetails: "" } } }); editor.markClean(); initialized.current = true;
  }, [query.data, unavailable, operation.receipt]);
  const text = (name: (string | number)[], label: string, required = true, fixed = false) => <Form.Item name={name} label={label} rules={[{ required }]}><Input disabled={locked || fixed} /></Form.Item>;
  const select = (name: (string | number)[], label: string, choices: Record<string, string>, fixed = false) => <Form.Item name={name} label={label} rules={[{ required: true }]}><Select disabled={locked || fixed} options={options(choices)} /></Form.Item>;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回票据", slot: "navigation", to: destination("invoices-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "read-original", kind: "command", label: "核对原提交", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!receipt) actions.push({ id: "confirm", kind: "command", label: "确认开票依据", emphasis: "primary", permissions: permit("invoices:review"), disabled: locked,
    confirmation: { default: "确认已按真实费用和税务资料核实全部开票依据？本次会保留不可变确认版本。" }, execute: async () => editor.submit(await form.validateFields()) });
  else actions.push({ id: "next", kind: "command", label: "重新核实后继版本", permissions: permit("invoices:review"), execute: async () => {
    await query.refetch({ throwOnError: true }); await history.refetch({ throwOnError: true }); operation.prepareNext(); initialized.current = false; form.resetFields();
  } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="人工核实开票依据" actions={actions}>
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {query.data && <RecordFacts items={[{ key: "charge", label: "原实际费用", value: recordId }, { key: "amount", label: "当前实际价税", value: `未税 ${query.data.amounts.net}；税 ${query.data.amounts.tax}；含税 ${query.data.amounts.gross} 元` },
          { key: "version", label: "上次确认版本", value: query.data.latest?.version ?? "尚未确认" }]} />}
      </QueryState>
      {receipt && <Alert type="success" title="人工开票依据已保存" description={`原操作号 ${receipt.operationId}`} />}
      {operation.unknown && <Alert type="warning" title="本次提交结果待核" description={`保留原操作号 ${operation.operationId}，只核对原结果。`} />}
      {Boolean(editor.error || operation.failure) && <Alert type="error" title="尚未确认保存成功" description={enterpriseOperationFailure(editor.error || operation.failure)} />}
      <FormSection title="已核实业务与税目">{text(["serviceName"], "实际服务名称")}{text(["unit"], "原计量单位", true, query.data?.unit !== null)}{text(["quantity"], "原计费量", true, query.data?.quantity !== null)}
        {text(["tax", "category"], "税收分类", true, Boolean(query.data?.tax))}{select(["tax", "treatment"], "计税属性", { standard: "普通计税", exempt: "免税", external_only: "特殊方式，人工核实" }, Boolean(query.data?.tax))}
        {text(["tax", "rate"], "税率小数（免税或特殊方式留空）", false, Boolean(query.data?.tax))}{select(["tax", "rounding"], "税额舍入", { half_up: "四舍五入", half_even: "五成双", up: "向上进位", down: "向下截取" }, Boolean(query.data?.tax))}
        {text(["eligible", "net"], "本次已具备开票依据未税额（两位小数）")}{text(["eligible", "tax"], "税额（两位小数）")}{text(["eligible", "gross"], "含税额（两位小数）")}
      </FormSection>
      <FormSection title="实际票种与官方渠道">{select(["header", "invoiceType"], "票种", { digital_special: "数字化电子专用发票", digital_ordinary: "数字化电子普通发票", other_legal: "其他合法票种" })}
        {text(["header", "channel"], "已核实开票渠道")}{text(["header", "mergeBasis"], "渠道合并条件与依据")}{text(["header", "agencyEvidence"], "特殊代理关系核实依据", false)}
      </FormSection>
      {(["seller", "buyer"] as const).map(role => <FormSection key={role} title={role === "seller" ? "已核实销售方" : "已核实购买方"}>
        {select(["header", role, "kind"], "主体类型", { organization: "组织", individual: "个人" })}{text(["header", role, "legalName"], "税务主体名称")}
        {text(["header", role, "taxId"], "税务识别号", role === "seller")}{text(["header", role, "taxpayerIdentity"], "已核实纳税人身份", true, role === "seller" && Boolean(query.data?.sellerTaxpayerIdentity))}
        {text(["header", role, "addressAndPhone"], "地址与电话", false)}{text(["header", role, "bankDetails"], "开户行与账户", false)}
      </FormSection>)}
      <FormSection title="原始资料核实依据"><Form.Item name="evidence" label="核实资料与说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item></FormSection>
      <ListSection title="不可变确认历史"><QueryState loading={history.isPending} error={history.error} onRetry={() => history.refetch({ throwOnError: true })}>
        <Table rowKey="id" pagination={false} dataSource={history.error ? [] : history.data ?? []} columns={[
          { title: "版本", dataIndex: "version", ...columnRole.compact(80), render: value => <TabularText>{`v${value}`}</TabularText> },
          { title: "确认时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
          { title: "开票依据", key: "basis", ...columnRole.primary(320), render: (_, row) => <RecordFacts items={[{ key: "parties", label: "销购双方", value: `${row.basis.header.seller.legalName} → ${row.basis.header.buyer.legalName}` },
            { key: "taxpayers", label: "双方纳税身份", value: `${row.basis.header.seller.taxpayerIdentity} / ${row.basis.header.buyer.taxpayerIdentity}` },
            { key: "channel", label: "票种与渠道", value: `${row.basis.header.invoiceType} · ${row.basis.header.channel}` }, { key: "amount", label: "可开含税额", value: `${row.basis.eligible.gross} 元` }, { key: "evidence", label: "核实依据", value: row.basis.evidence }]} /> }
        ]} />
      </QueryState></ListSection>
    </CorePage></Form>;
}
