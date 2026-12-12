/** 期间损益集中录入与导入；未知金额明确为空，已确认资料只建立新版本，不覆盖历史。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FileUpload, FormSection } from "@rental-os/platform-admin/ui";
import { PeriodDataSchema, PeriodFields, PeriodItem, SavePeriodData, type PeriodData } from "../../src/reporting/contracts";
import { ReportingReceiptSchema } from "../../src/reporting/receipts";
import { businessWeekWindow } from "../../src/reporting/time-window";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { RecordFacts, RecordDetailStack, Table as ReadTable, ListSection } from "@rental-os/platform-admin/ui";
import { shortAt, columnRole } from "../list-ui";
import { destination, options, reportTime, periodCategoryLabels, permit, reportPath, useReportingNavigation, type ReportingAdminContext } from "./shared";
export function PeriodPage({ context }: { context?: ReportingAdminContext }) {
  const { params, can } = useReportingNavigation();
  if (!can("settlements:read") && !can("reporting:period"))
    return <CorePage actions={[{ id: "back", kind: "navigate", label: "返回统计", slot: "navigation",
      to: destination("reporting-workspace", { enterpriseId: params.enterpriseId }) }]}>
      <Alert type="info" title="当前岗位未获准查阅期间财务资料" />
    </CorePage>;
  return <AuthorizedPeriod context={context} />;
}
function AuthorizedPeriod({ context }: { context?: ReportingAdminContext }) { const { params } = useReportingNavigation(); return <PeriodForm key={`${params.enterpriseId}:${params.recordId}`} context={context} />; }
function PeriodForm({ context }: { context?: ReportingAdminContext }) {
  const { params, can } = useReportingNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<PeriodData>();
  const initialized = useRef(false), lifetime = useRef(new AbortController()), [importError, setImportError] = useState<unknown>(), operation = useEnterpriseOperation(enterpriseId);
  useEffect(() => () => lifetime.current.abort(), []);
  const query = useQuery({ queryKey: [...queryKey, "reporting-period", enterpriseId, recordId], enabled: recordId !== "new", meta: { liveRefresh: false },
    queryFn: async ({ signal }) => PeriodDataSchema.parse(await request(reportPath(enterpriseId, `periods/${recordId}`), { signal })) });
  const unavailable = !context || recordId !== "new" && (!query.data || query.isFetching || Boolean(query.error));
  const confirmed = query.data?.state === "confirmed";
  const editor = useCoreForm({ form, permissions: permit("reporting:period"), disabled: !can("reporting:period") || unavailable || operation.busy || operation.unknown || Boolean(operation.receipt), onSave: async values => {
    const items = values.items.map(item => ({ ...item, amount: item.amount === "" || item.amount === undefined ? null : item.amount !== null && /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(item.amount)
      ? `${item.amount.split(".")[0]}.${(item.amount.split(".")[1] ?? "").padEnd(2, "0")}` : item.amount }));
    const parsed = SavePeriodData.parse({ ...PeriodFields.parse({ ...values, items }), operationId: crypto.randomUUID(),
      expectedRevision: confirmed ? 0 : query.data?.revision ?? 0, ...(confirmed ? { replacesId: query.data!.id } : query.data ? { id: query.data.id } : {}) });
    const { operationId: _operationId, ...body } = parsed; return operation.execute(reportPath(enterpriseId, "periods"), body);
  } });
  const locked = unavailable || !can("reporting:period") || operation.busy || operation.unknown || Boolean(operation.receipt);
  const importGeneration = useRef(0), lockedRef = useRef(locked); lockedRef.current = locked;
  useEffect(() => {
    if (initialized.current || unavailable) return;
    form.setFieldsValue(query.data ?? { ...businessWeekWindow(new Date(), context!.timeZone), currency: "CNY", replacesId: null,
      coverage: { revenue: false, cost: false, expenses: false, taxes: false, otherPnl: false },
      items: Object.keys(periodCategoryLabels).map(category => ({ category, amount: null, coreExclusionConfirmed: false })) } as PeriodData);
    editor.markClean(); initialized.current = true;
  }, [query.data, unavailable]);
  const actions: CoreAdminPageAction<PeriodData>[] = [{ id: "back", kind: "navigate", label: "返回期间资料", slot: "navigation", to: destination("reporting-records", { enterpriseId, kind: "periods" }) }];
  if (can("reporting:period") && !operation.receipt && !operation.unknown) actions.push({ id: "save", kind: "save", label: confirmed ? "保存替代版本草稿" : "保存期间草稿", emphasis: "primary", form, onSave: editor.submit, disabled: locked, permissions: permit("reporting:period") });
  if (query.data?.state === "draft" && can("reporting:period") && !operation.receipt) actions.push({ id: "confirm", kind: "command", label: "核对原账并确认", intent: "review", permissions: permit("reporting:period"), disabled: locked || editor.dirty,
    execute: () => operation.execute(reportPath(enterpriseId, `periods/${recordId}/confirmation`), { expectedRevision: query.data!.revision, evidence: query.data!.evidence }) });
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原保存结果", intent: "review", execute: () => operation.reconcile() });
  const receipt = operation.receipt ? ReportingReceiptSchema.parse(operation.receipt) : undefined;
  const boolean = (name: (string | number)[], label: string) => <Form.Item name={name} label={label} rules={[{ required: true }]}><Select disabled={locked} options={[{ value: true, label: "已核实" }, { value: false, label: "尚未完整核实" }]} /></Form.Item>;
  if (!can("reporting:period")) {
    const value = query.error || query.isPlaceholderData ? undefined : query.data;
    return <CorePage title="期间损益资料" actions={actions.filter(action => action.id === "back" || action.id === "original")}>
      <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
      {recordId === "new" ? <Alert type="info" title="请由所属物流企业的财务人员录入期间资料" /> :
        <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
          {value && value.id === recordId && value.enterpriseId === enterpriseId && <RecordDetailStack>
            <ListSection title="期间与核对依据"><RecordFacts items={[
              { key: "window", label: "损益期间", value: reportTime(value.from, value.timeZone) + " 至 " + reportTime(value.until, value.timeZone) + "（不含）" },
              { key: "state", label: "确认状态", value: value.state === "confirmed" ? "已确认" : "待确认草稿" },
              { key: "revision", label: "资料版本", value: "v" + value.revision },
              { key: "basis", label: "会计及税务口径", value: value.accountingBasis },
              { key: "currency", label: "币种", value: value.currency },
              { key: "confirmedAt", label: "确认时间", value: shortAt(value.confirmedAt, "—") },
              { key: "evidence", label: "来源依据", value: value.evidence, wide: true }
            ]} /></ListSection>
            <ListSection title="资料完整性"><RecordFacts items={Object.entries({revenue:"收入",cost:"业务成本",expenses:"期间费用",taxes:"实际税费",otherPnl:"其他损益"})
              .map(([key,label]) => ({key,label,value:value.coverage[key as keyof typeof value.coverage] ? "已核实" : "待核实"}))} /></ListSection>
            <ListSection title="期间补充明细"><ReadTable rowKey="line" pagination={{ pageSize: 20 }}
              dataSource={value.items.map((item,i) => ({ ...item, line:i+1 }))} columns={[
                { title:"类别", ...columnRole.text(144), render:(_, item) => periodCategoryLabels[item.category] },
                { title:"金额（元）", ...columnRole.money(120), render:(_, item) => item.amount ?? "待核实" },
                { title:"来源单据", dataIndex:"sourceReference", ...columnRole.text(160) },
                { title:"排除重复入账", ...columnRole.text(135), render:(_, item) => item.coreExclusionConfirmed ? "已核实" : "待核实" },
                { title:"依据", dataIndex:"evidence", ...columnRole.primary(200) }
              ]} /></ListSection>
          </RecordDetailStack>}
        </QueryState>}
    </CorePage>;
  }
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title={confirmed ? "更正已确认期间资料" : "期间财务资料"} actions={actions}>
      {!context && <Alert type="warning" title="业务时区尚未接入" />}
      {recordId !== "new" && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {receipt && <Alert type="success" title="期间资料已保存原结果" description={receipt.operationId} />}
      {Boolean(operation.failure || editor.error || importError) && <Alert type="error" title="期间资料尚未保存" description={enterpriseOperationFailure(operation.failure || editor.error || importError)} />}
      <FormSection title="期间与依据">{[["from", "期间开始（含时区）"], ["until", "期间结束（不含）"], ["timeZone", "业务时区"], ["accountingBasis", "会计及税务口径"], ["evidence", "来源核对与确认说明"]].map(([name, label]) =>
        <Form.Item key={name} name={name} label={label} rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>)}
        <Alert type="info" title="金额未知请留空，已核实为零请填0.00" description="补充项均须明确排除Core已记收入和成本；六类资料确认完整后才能给出企业净利润。" />
      </FormSection>
      <FormSection title="完整性确认">{Object.entries({ revenue: "全部收入", cost: "全部业务成本", expenses: "全部期间费用", taxes: "全部实际税费", otherPnl: "全部其他损益" }).map(([key, label]) =>
        <div key={key}>{boolean(["coverage", key], label)}</div>)}</FormSection>
      <FormSection title="导入补充明细"><FileUpload disabled={locked} value={[]} accept=".json,application/json" label="导入JSON期间明细" description="文件为category、amount、sourceReference、coreExclusionConfirmed、evidence对象数组，先按每行合同核对再填入草稿。"
        onChange={async files => {
          setImportError(undefined); const selected = files[0], generation = ++importGeneration.current; if (!selected || lockedRef.current) return;
          try { if (selected.file.size > 1048576) throw new Error("明细文件不能超过1MB"); const content: unknown = JSON.parse(await selected.file.text()); lifetime.current.signal.throwIfAborted();
            if (!Array.isArray(content) || !content.length || content.length > 600) throw new Error("导入须为1至600行的明细数组");
            const parsed = content.map((item, index) => { const result = PeriodItem.safeParse(item); if (!result.success) throw new Error(`第${index + 1}行：${result.error.issues.map(issue => `${issue.path.join(".")} ${issue.message}`).join("；")}`); return result.data; });
            if (generation !== importGeneration.current || lockedRef.current) return;
            form.setFieldValue("items", parsed); editor.formProps.onValuesChange?.({ items: parsed }, form.getFieldsValue(true));
          } catch (error) { if (!lifetime.current.signal.aborted) setImportError(error); }
        }} /></FormSection>
      <Form.List name="items">{(fields, controls) => <FormSection title="期间补充项目">{fields.map(item => <FormSection key={item.key} title={`第${item.name + 1}项`}>
        <Form.Item name={[item.name, "category"]} label="类别" rules={[{ required: true }]}><Select disabled={locked} options={options(periodCategoryLabels)} /></Form.Item>
        <Form.Item name={[item.name, "amount"]} label="金额（元，未知留空）"><Input disabled={locked} inputMode="decimal" /></Form.Item>
        <Form.Item name={[item.name, "sourceReference"]} label="唯一来源凭据" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
        {boolean([item.name, "coreExclusionConfirmed"], "已核实此金额未在Core账内计入")}
        <Form.Item name={[item.name, "evidence"]} label="原来源及排重核对依据" rules={[{ required: true }]}><Input.TextArea disabled={locked} /></Form.Item>
        <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此项</Button>
      </FormSection>)}<Button disabled={locked || fields.length >= 600} onClick={() => controls.add({ amount: null, coreExclusionConfirmed: false })}>增加来源项目</Button></FormSection>}</Form.List>
    </CorePage>
  </Form>;
}
