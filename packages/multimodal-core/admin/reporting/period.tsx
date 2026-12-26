/** 期间损益集中录入与导入；草稿按当前会话及路由隔离，未知金额明确为空，已确认资料只建立新版本，不覆盖历史。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ActionButton, ConfirmAction, FileUpload, FormSection, Table, downloadCsv } from "@rental-os/platform-admin/ui";
import { PeriodDataSchema, PeriodFields, PeriodLedgerReview, SavePeriodData, type PeriodData } from "../../src/reporting/contracts";
import { ReportingReceiptSchema } from "../../src/reporting/receipt-contracts";
import { businessWeekWindow } from "../../src/reporting/time-window";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { RecordFacts, RecordDetailStack, Table as ReadTable, ListSection } from "@rental-os/platform-admin/ui";
import { columnRole } from "../list-ui";
import { destination, options, reportTime, periodCategoryLabels, permit, reportPath, useReportingNavigation, type ReportingAdminContext } from "./shared";
import { periodAmount, periodImportChanges, periodImportItems, periodImportTemplate, previewPeriodImport, type PeriodImportRow } from "./period-import";
import { PeriodHistory, usePeriodHistory } from "./period-history";
type PeriodFormValues = PeriodData & { supplementReply?: string };

export function periodStatus(period: PeriodData) {
  if (period.state === "confirmed") return "已确认";
  if (!period.supplement) return "待确认草稿";
  return period.supplement.reply ? "已补正待确认" : "待补正";
}

function PeriodReview({ period }: { period: PeriodData }) {
  if (!period.supplement) return null;
  const { request, reply } = period.supplement;
  return <ListSection title="最近一次退补"><RecordFacts items={[
    { key: "reason", label: "退补原因", value: request.text, wide: true },
    { key: "returned", label: "退回版本", value: "第 " + request.revision + " 版" },
    { key: "by", label: "退回人", value: request.by },
    { key: "at", label: "退回时间", value: reportTime(request.at, period.timeZone) },
    ...(reply ? [
      { key: "reply", label: "补正说明", value: reply.text, wide: true },
      { key: "revision", label: "补正版本", value: "第 " + reply.revision + " 版" },
      { key: "replyBy", label: "补正人", value: reply.by },
      { key: "replyAt", label: "补正时间", value: reportTime(reply.at, period.timeZone) }
    ] : [])
  ]} /></ListSection>;
}

export function PeriodPage({ context }: { context?: ReportingAdminContext }) {
  const { params, can } = useReportingNavigation();
  if (!can("settlements:read") && !can("reporting:period"))
    return <CorePage actions={[{ id: "back", kind: "navigate", label: "返回统计", slot: "navigation",
      to: destination("reporting-workspace", { enterpriseId: params.enterpriseId }) }]}>
      <Alert type="info" title="当前岗位未获准查阅期间财务资料" />
    </CorePage>;
  return <AuthorizedPeriod context={context} />;
}
function AuthorizedPeriod({ context }: { context?: ReportingAdminContext }) {
  const { params } = useReportingNavigation(), { queryKey } = useCoreRequest();
  return <PeriodForm key={JSON.stringify([queryKey, params])} context={context} />;
}
function PeriodForm({ context }: { context?: ReportingAdminContext }) {
  const { params, can } = useReportingNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<PeriodFormValues>();
  const readable = can("reporting:read"), readAllowed = useRef(readable); readAllowed.current = readable;
  const lifetime = useRef(new AbortController()), [importError, setImportError] = useState<unknown>(), operation = useEnterpriseOperation(enterpriseId);
  const [baseline, setBaseline] = useState<{ value: PeriodData | undefined }>();
  const [correcting, setCorrecting] = useState(false), session = useCoreSession();
  const [returnReason, setReturnReason] = useState<string>();
  const returning = returnReason !== undefined;
  const supplementReply = Form.useWatch("supplementReply", form);
  const [preview, setPreview] = useState<{ filename: string; rows: PeriodImportRow[] }>(), [reading, setReading] = useState(false);
  const currentItems: unknown = Form.useWatch("items", form), changes = preview ? periodImportChanges(preview.rows, currentItems, periodCategoryLabels) : undefined;
  useEffect(() => { const controller = new AbortController(); lifetime.current = controller; return () => controller.abort(); }, []);
  const query = useQuery({ queryKey: [...queryKey, "reporting-period", enterpriseId, recordId], enabled: readable && recordId !== "new", meta: { liveRefresh: false },
    gcTime: 0, refetchOnMount: "always",
    queryFn: async ({ signal }) => {
      const value = PeriodDataSchema.parse(await request(reportPath(enterpriseId, `periods/${recordId}`), { signal }));
      if (!session.isCurrent("multimodal") || value.tenantId !== session.data?.tenantId || value.enterpriseId !== enterpriseId || value.id !== recordId)
        throw new Error("期间资料与原企业记录不一致");
      return value;
    } });
  const originalReady = recordId === "new" || query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && query.fetchStatus === "idle";
  const unavailable = !context || !readable || !originalReady;
  const original = baseline?.value, confirmed = original?.state === "confirmed";
  const pending = original?.supplement?.reply === null;
  const loaded = readable && originalReady ? query.data : undefined;
  const history = usePeriodHistory(loaded);
  const checkHistory = loaded?.state === "confirmed" || !!loaded?.replacesId;
  const blockedByHistory = checkHistory && (!history.isSuccess || !history.isFetchedAfterMount || history.isPlaceholderData
    || history.fetchStatus !== "idle" || !!history.data.successor);
  // 刷新只揭示原修订冲突；不能把当前修订套在仍来自旧版本的输入或导入明细上。
  const changed = Boolean(original && query.data && original.revision !== query.data.revision);
  const blocked = !can("reporting:period") || !baseline || unavailable || changed || blockedByHistory || !operation.ready || operation.busy || operation.unknown || !!operation.receipt;
  const editor = useCoreForm({ form, permissions: permit("reporting:period"), disabled: blocked || returning, onSave: async values => {
    if (!baseline || unavailable) throw new Error("请先读取当前期间资料后保存");
    if (changed) throw new Error("期间资料已更新，请保留当前输入并重新查看原版本后办理");
    const items = values.items.map(item => ({ ...item, amount: periodAmount(item.amount) }));
    // 币种及替代关系来自原记录；未注册的表单元数据不会随validateFields返回，也不能由导入文件改写。
    const fields = PeriodFields.parse({ from: values.from, until: values.until, timeZone: values.timeZone, accountingBasis: values.accountingBasis,
      currency: "CNY", replacesId: confirmed ? original!.id : original?.replacesId ?? null, coverage: values.coverage, evidence: values.evidence, items });
    const parsed = SavePeriodData.parse({ ...fields, operationId: crypto.randomUUID(),
      ...(pending && values.supplementReply?.trim() ? { supplementReply: values.supplementReply } : {}),
      expectedRevision: confirmed ? 0 : original?.revision ?? 0, ...(original && !confirmed ? { id: original.id } : {}) });
    const { operationId: _operationId, ...body } = parsed; return operation.execute(reportPath(enterpriseId, "periods"), body);
  } });
  const locked = blocked || editor.busy || returning;
  const reviewBlocked = blocked || editor.busy || editor.dirty || reading || !!preview;
  const reviewable = original?.state === "draft" && !pending && !reviewBlocked && !returning;
  const canReadLedger = can("settlements:read");
  const check = useQuery({ queryKey: [...queryKey, "period-ledger", enterpriseId, recordId, original?.revision],
    enabled: reviewable && canReadLedger, gcTime: 0, retry: false, refetchOnMount: "always", meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const result = PeriodLedgerReview.parse(await request(reportPath(enterpriseId, "periods/" + recordId + "/review"), { signal }));
      if (!session.isCurrent("multimodal") || result.enterpriseId !== enterpriseId || result.periodId !== recordId || result.revision !== original?.revision)
        throw new Error("期间草稿已变化，请重新读取原资料");
      return result;
    } });
  const ledger = reviewable && canReadLedger && check.isSuccess && check.isFetchedAfterMount && check.fetchStatus === "idle"
    && !check.isPlaceholderData ? check.data : undefined;
  const complete = ledger && !ledger.missing.length;
  const importGeneration = useRef(0), lockedRef = useRef(locked); lockedRef.current = locked;
  useEffect(() => {
    if (baseline || unavailable) return;
    const current = recordId === "new" ? undefined : query.data;
    form.setFieldsValue(current ?? { ...businessWeekWindow(new Date(), context!.timeZone), currency: "CNY", replacesId: null,
      coverage: { revenue: false, cost: false, expenses: false, taxes: false, otherPnl: false },
      items: Object.keys(periodCategoryLabels).map(category => ({ category, amount: null, coreExclusionConfirmed: false })) } as PeriodData);
    editor.markClean(); setBaseline({ value: current });
  }, [query.data, unavailable, baseline]);
  const actions: CoreAdminPageAction<PeriodFormValues>[] = [{ id: "back", kind: "navigate", label: "返回期间资料", slot: "navigation", to: destination("reporting-records", { enterpriseId, kind: "periods" }) }];
  if (can("reporting:period") && !operation.receipt && !operation.unknown) {
    const permissions = permit("reporting:period");
    const label = pending ? (supplementReply?.trim() ? "保存并提交补正" : "暂存补正草稿") : confirmed ? "保存替代版本草稿" : "保存期间草稿";
    if (!returning) actions.push({ id: "save", kind: "save", label, emphasis: "primary", form, onSave: editor.submit,
      disabled: locked || reading || !!preview, permissions });
    if (original?.state === "draft" && !pending) {
      if (returning) actions.push(
        { id: "cancel-return", kind: "open", label: "取消退补", permissions, disabled: operation.busy, open: () => setReturnReason(undefined) },
        { id: "return", kind: "command", label: "确认退补", intent: "review", permissions, disabled: reviewBlocked || !returnReason.trim(),
          confirmation: "退回这份已保存的期间草稿？补正后须重新核对原账。",
          execute: () => operation.execute(reportPath(enterpriseId, `periods/${recordId}/return`), { expectedRevision: original.revision, reason: returnReason.trim() }) });
      else actions.push(
        { id: "request", kind: "open", label: "退回补正", permissions, disabled: reviewBlocked, open: () => setReturnReason("") },
        { id: "confirm", kind: "command", label: complete ? "核对原账并确认" : "确认期间资料", intent: "review", permissions,
          disabled: reviewBlocked || canReadLedger && !ledger,
          confirmation: complete ? "确认本期账内未税收入 " + ledger.revenueNet + " 元、业务成本 " + ledger.cost
            + " 元已核齐，且收入和成本采用同一期间与税务口径？" : "确认已保存的期间资料？业务账仍待核齐，后续须另建更正版本。",
          execute: () => operation.execute(reportPath(enterpriseId, `periods/${recordId}/confirmation`), { expectedRevision: original.revision,
            evidence: original.evidence, ...(ledger ? { reviewFingerprint: ledger.fingerprint } : {}) }) });
    }
  }
  const requireRead = () => {
    lifetime.current.signal.throwIfAborted();
    if (!readAllowed.current) throw new DOMException("原期间资料读取权已变化", "AbortError");
  };
  if (operation.unknown) actions.push({ id: "original", kind: "command", label: "核对原保存结果", intent: "review", permissions: permit("reporting:read"),
    disabled: !readable || !operation.ready || operation.busy || editor.busy, execute: async () => {
      requireRead(); const result = await operation.reconcile(); requireRead(); return result;
    } });
  const receipt = readable && operation.receipt ? ReportingReceiptSchema.parse(operation.receipt) : undefined;
  if (receipt?.reporting.kind === "period" && receipt.reporting.value.enterpriseId === enterpriseId) {
    const saved = receipt.reporting.value;
    if (saved.id === recordId) actions.push({ id: "saved", kind: "command", label: "载入已保存期间资料", intent: "refresh", permissions: permit("reporting:read"),
      disabled: !readable || !operation.ready || query.isFetching || query.isPlaceholderData || query.fetchStatus !== "idle" || operation.busy || editor.busy,
      execute: async () => {
        requireRead(); const refreshed = await query.refetch({ throwOnError: true }); requireRead(); const current = refreshed.data;
        if (!refreshed.isSuccess || refreshed.isPlaceholderData || refreshed.isFetching || refreshed.fetchStatus !== "idle"
          || !current || current.enterpriseId !== enterpriseId || current.id !== recordId || current.revision < saved.revision)
          throw new Error("尚未读到原保存版本，请保留原收据稍后核对");
        operation.prepareNext(); form.setFieldsValue({ ...current, supplementReply: "" }); editor.markClean(); setBaseline({ value: current });
        setReturnReason(undefined);
        importGeneration.current++; setPreview(undefined); setImportError(undefined);
      } });
    else actions.push({ id: "saved", kind: "navigate", label: "打开已保存期间资料", to: destination("reporting-period", { enterpriseId, recordId: saved.id }) });
  }
  const boolean = (name: (string | number)[], label: string) => <Form.Item name={name} label={label} rules={[{ required: true }]}><Select disabled={locked} options={[{ value: true, label: "已核实" }, { value: false, label: "尚未完整核实" }]} /></Form.Item>;
  // 原号恢复和原版本载入保留读权；不能继承业务表单的写入disabled上下文。
  if (!can("reporting:period") || loaded?.state === "confirmed" && !correcting && !editor.dirty && !operation.receipt) {
    const value = loaded;
    const readingActions = actions.filter(action => action.id === "back" || action.id === "original");
    if (confirmed && can("reporting:period") && !operation.unknown && !history.data?.successor) readingActions.push({
      id: "correct", kind: "open", label: "新建更正草稿", permissions: permit("reporting:period"), disabled: locked, open: () => setCorrecting(true)
    });
    return <CorePage title="期间损益资料" actions={readingActions}>
      <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
      {recordId === "new" ? <Alert type="info" title="请由所属物流企业的财务人员录入期间资料" /> :
        <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
          {value && value.id === recordId && value.enterpriseId === enterpriseId && <RecordDetailStack>
            <ListSection title="期间与核对依据"><RecordFacts items={[
              { key: "window", label: "损益期间", value: reportTime(value.from, value.timeZone) + " 至 " + reportTime(value.until, value.timeZone) + "（不含） · " + value.timeZone },
              { key: "state", label: "确认状态", value: periodStatus(value) },
              { key: "revision", label: "资料版本", value: "v" + value.revision },
              { key: "basis", label: "会计及税务口径", value: value.accountingBasis },
              { key: "currency", label: "币种", value: value.currency },
              { key: "confirmedBy", label: "确认人", value: value.confirmedBy ?? "—" },
              { key: "confirmedAt", label: "确认时间", value: value.confirmedAt ? reportTime(value.confirmedAt, value.timeZone) : "—" },
              { key: "evidence", label: "来源依据", value: value.evidence, wide: true }
            ]} /></ListSection>
            <PeriodReview period={value} />
            <PeriodHistory period={value} history={history} />
            {value.reconciliation && <ListSection title="确认时的业务账"><RecordFacts items={[
              ...(value.businessReview ? [{ key: "scope", label: "同口径核对", value: "已核对 " + value.businessReview.businessCount + " 份合同" }] : []),
              { key: "revenue", label: "未税收入（元）", value: value.reconciliation.revenueNet ?? "待核实" },
              { key: "cost", label: "业务成本（元）", value: value.reconciliation.cost ?? "待核实" },
              { key: "estimate", label: "暂估成本（元）", value: value.reconciliation.estimatedCost ?? "待核实" },
              { key: "tax", label: "票面税额（元）", value: value.reconciliation.invoiceTax ?? "待核实" },
              { key: "missing", label: "待核事项", value: value.reconciliation.missing.join("；") || "无", wide: true }
            ]} /></ListSection>}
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
  return <><UnsavedChangesGuard dirty={editor.dirty || operation.unknown || !!returnReason?.trim() && !receipt} busy={editor.busy || operation.busy || reading} />
    <CorePage title={confirmed ? "更正已确认期间资料" : "期间财务资料"} actions={actions}>
      {!context && <Alert type="warning" title="业务时区尚未接入" />}
      {!readable && <Alert type="warning" title="当前无原期间资料读取权" description="输入和原操作定位继续保留，取得当前读取权限后再核对。" />}
      {readable && recordId !== "new" && query.fetchStatus === "paused" && <Alert type="info" title="期间资料读取已暂停，恢复连接后请重新核对" />}
      {readable && recordId !== "new" && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {readable && changed && !receipt && <Alert type="warning" title="期间资料已更新，当前输入已保留" description={`原修订${original!.revision}已更新为${query.data!.revision}。请返回期间资料重新查看后办理，当前输入不会自动合入新版本。`} />}
      {receipt?.reporting.kind === "period" && <Alert type="success" title={"期间资料已保存 · " + periodStatus(receipt.reporting.value)} description={receipt.operationId} />}
      {operation.unknown ? <Alert type="warning" title="期间办理结果待核对" description="请核对原保存结果，取得原收据后再继续。" /> :
        Boolean(operation.failure || editor.error) && <Alert type="error" title="期间资料尚未保存" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
      {Boolean(importError) && <Alert type="error" title="导入明细尚未填入草稿" description={importError instanceof Error ? importError.message : "请核对明细文件后重新预览"} />}
      {returning && readable && originalReady && !receipt && <FormSection title="退补原因">
        <Input.TextArea aria-label="退补原因" placeholder="请注明待核对的来源凭据、差异和需要补充的资料" maxLength={2000}
          disabled={reviewBlocked} value={returnReason} onChange={event => setReturnReason(event.target.value)} />
      </FormSection>}
      {loaded && !changed && <><PeriodReview period={loaded} /><PeriodHistory period={loaded} history={history} review={ledger} /></>}
      {reviewable && !canReadLedger && <Alert type="info" title="原账预检需要结算读取权，当前仅可确认补充资料" />}
      {reviewable && canReadLedger && <ListSection title="期间原账预检" extra={
        <Button disabled={check.fetchStatus !== "idle"} onClick={() => void check.refetch()}>重新预检</Button>}>
        {check.fetchStatus === "paused" && <Alert type="info" title="原账读取已暂停，恢复连接后请重新预检" />}
        <QueryState loading={check.isFetching} error={check.error} onRetry={() => check.refetch({ throwOnError: true })}>
          {ledger && <RecordDetailStack>
            <RecordFacts items={[
              { key: "revenue", label: "账内未税收入（元）", value: ledger.revenueNet ?? "待核实" },
              { key: "cost", label: "已入账业务成本（元）", value: ledger.cost ?? "待核实" },
              { key: "estimate", label: "暂估成本（元）", value: ledger.estimatedCost ?? "待核实" },
              { key: "businesses", label: "核对合同数", value: String(ledger.businessCount) },
              { key: "cutoff", label: "预检截止", value: reportTime(ledger.cutoff, original.timeZone) + " · " + original.timeZone }
            ]} />
            {ledger.missing.length > 0 && <Alert type="warning" title="业务账待核齐" description={ledger.missing.join("；")} />}
          </RecordDetailStack>}
        </QueryState>
      </ListSection>}
      {readable && originalReady && <Form form={form} layout="vertical" {...editor.formProps}>
      {pending && <FormSection title="按退补意见补正">
        <Form.Item name="supplementReply" label="补正说明" extra="留空可暂存草稿。填写说明后提交补正，再核对原账确认。">
          <Input.TextArea disabled={locked} maxLength={2000} />
        </Form.Item>
      </FormSection>}
      <FormSection title="期间与依据">{[["from", "期间开始（含时区）"], ["until", "期间结束（不含）"], ["timeZone", "业务时区"], ["accountingBasis", "会计及税务口径"], ["evidence", "来源核对与确认说明"]].map(([name, label]) =>
        <Form.Item key={name} name={name} label={label} rules={[{ required: true }]}><Input disabled={locked || checkHistory && ["from", "until", "timeZone"].includes(name)} /></Form.Item>)}
        <Alert type="info" title="金额未知请留空，已核实为零请填0.00" description="补充项均须明确排除Core已记收入和成本；六类资料确认完整后才能给出企业净利润。" />
      </FormSection>
      <FormSection title="完整性确认">{Object.entries({ revenue: "全部收入", cost: "全部业务成本", expenses: "全部期间费用", taxes: "全部实际税费", otherPnl: "全部其他损益" }).map(([key, label]) =>
        <div key={key}>{boolean(["coverage", key], label)}</div>)}</FormSection>
      <FormSection title="导入补充明细">
        <ActionButton label="下载CSV模板" intent="download" disabled={locked} onAction={async () => { downloadCsv("期间财务补充明细", periodImportTemplate(periodCategoryLabels)); }} />
        <FileUpload disabled={locked} value={[]} accept=".csv,.json,text/csv,application/json" label="选择期间明细文件" multiple={false} maxSize={1048576}
          description="CSV最多500项，原JSON明细最多600项，文件不超过1MB。先预览，再确认填入草稿；未知金额留空。"
        onChange={async files => {
          setImportError(undefined); setPreview(undefined); const selected = files[0], generation = ++importGeneration.current, signal = lifetime.current.signal;
          if (!selected || lockedRef.current) { setReading(false); return; } setReading(true);
          try { if (selected.file.size > 1048576) throw new Error("明细文件不能超过1MB"); const content = await selected.file.text(); signal.throwIfAborted();
            if (generation !== importGeneration.current || lockedRef.current) return;
            setPreview({ filename: selected.file.name, rows: previewPeriodImport(content, selected.file.name, periodCategoryLabels) });
          } catch (error) { if (!signal.aborted && generation === importGeneration.current && !lockedRef.current) setImportError(error); }
          finally { if (!signal.aborted && generation === importGeneration.current) setReading(false); }
        }} />
        {reading && <Alert type="info" title="正在读取明细文件" />}
        {preview && changes && <><Alert type={preview.rows.some(row => row.errors.length) ? "warning" : "info"} title={`预览 ${preview.filename}：${preview.rows.length}项`}
          description="预览尚未修改草稿或财务账。确认填入会替换当前补充明细，随后仍须保存草稿并核对原账确认。" />
          <Table rowKey="row" dataSource={changes.rows} pagination={{ pageSize: 10 }} columns={[
            { title: "项", dataIndex: "row" }, { title: "类别", render: (_, row) => row.value ? periodCategoryLabels[row.value.category] : row.category },
            { title: "金额（元）", render: (_, row) => row.value ? row.value.amount ?? "未知" : row.amount || "未知" },
            { title: "来源凭据", render: (_, row) => row.value?.sourceReference ?? row.source },
            { title: "已排除系统内重复", render: (_, row) => row.value ? row.value.coreExclusionConfirmed ? "是" : "否" : "待修正" },
            { title: "核对依据", render: (_, row) => row.value?.evidence ?? "待修正" },
            { title: "原草稿", dataIndex: "previous" }, { title: "差异", dataIndex: "change" },
            { title: "核对结果", render: (_, row) => row.errors.length ? row.errors.join("；") : row.value?.amount === null ? "金额未知，保存后仍待核实" : "格式通过，仍须人工核对来源" }
          ]} />
          {changes.removed.length > 0 && <FormSection title={`将移出当前草稿的${changes.removed.length}项`}><Table rowKey="row" dataSource={changes.removed} pagination={{ pageSize: 10 }} columns={[
            { title: "原项", dataIndex: "row" }, { title: "类别", dataIndex: "category" }, { title: "金额（元）", dataIndex: "amount" },
            { title: "来源凭据", render: (_, row) => row.source || "尚未填写" }
          ]} /></FormSection>}
          <ConfirmAction key={importGeneration.current} tone="neutral" label="确认填入草稿" prompt="替换当前补充明细？" doneLabel="已填入草稿，尚未保存"
            disabled={locked || reading || preview.rows.some(row => row.errors.length)} onConfirm={async () => {
              lifetime.current.signal.throwIfAborted(); if (lockedRef.current) throw new Error("当前不可修改期间草稿");
              const items = periodImportItems(preview.rows); form.setFieldValue("items", items);
              editor.formProps.onValuesChange?.({ items }, form.getFieldsValue(true)); setPreview(undefined);
            }} />
          <Button disabled={reading} onClick={() => { importGeneration.current++; setPreview(undefined); }}>放弃预览</Button>
        </>}
      </FormSection>
      <Form.List name="items">{(fields, controls) => <FormSection title="期间补充项目">{fields.map(item => <FormSection key={item.key} title={`第${item.name + 1}项`}>
        <Form.Item name={[item.name, "category"]} label="类别" rules={[{ required: true }]}><Select disabled={locked} options={options(periodCategoryLabels)} /></Form.Item>
        <Form.Item name={[item.name, "amount"]} label="金额（元，未知留空）"><Input disabled={locked} inputMode="decimal" /></Form.Item>
        <Form.Item name={[item.name, "sourceReference"]} label="唯一来源凭据" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
        {boolean([item.name, "coreExclusionConfirmed"], "已核实此金额未在Core账内计入")}
        <Form.Item name={[item.name, "evidence"]} label="原来源及排重核对依据" rules={[{ required: true }]}><Input.TextArea disabled={locked} /></Form.Item>
        <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此项</Button>
      </FormSection>)}<Button disabled={locked || fields.length >= 600} onClick={() => controls.add({ amount: null, coreExclusionConfirmed: false })}>增加来源项目</Button></FormSection>}</Form.List>
      </Form>}
    </CorePage>
  </>;
}
