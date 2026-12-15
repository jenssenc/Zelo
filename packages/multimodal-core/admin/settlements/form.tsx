/** 财务模块表单集中承载原业务动作；确认金额和核销余额来自Core，原unknown只能核收据恢复。 */
import { useFinanceObserver, FinanceObserverNotice } from "../directory-shared";
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { ChargeDetailSchema, MoneyMovementFields, MovementDetailSchema, ReconciliationDraftFields, ReconciliationDraftView, RefundFields, RefundSchema, StatementFields, StatementSchema } from "../../src/settlements/contracts";
import { SettlementReceiptSchema } from "../../src/settlements/receipt-contracts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { destination, directionLabels, options, permit, SettlementDirectorySelect, settlementPath, useSettlementNavigation } from "./shared";
import { settlementForms, type SettlementFormKind } from "./form-definition";
type Values = Record<string, unknown>;
function normalizeAmounts(value: unknown, key = ""): unknown {
  if (["amount", "amountNet", "deductibleTax", "unallocatedAmount"].includes(key) && typeof value === "string" && /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(value))
    return `${value.split(".")[0]}.${(value.split(".")[1] ?? "").padEnd(2, "0")}`;
  if (Array.isArray(value)) return value.map(item => normalizeAmounts(item));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, child]) => [name, normalizeAmounts(child, name)]));
  return value;
}
export function SettlementFormPage() {
  return useFinanceObserver() ? <FinanceObserverNotice pageId="settlements-enterprise" /> : <EnterpriseSettlementFormPage />;
}
function EnterpriseSettlementFormPage() {
  const { params, can } = useSettlementNavigation(), { enterpriseId, recordId } = params, replacing = params.action === "replace-statement";
  const kind = (replacing ? "save-statement" : params.action) as SettlementFormKind, session = useCoreSession();
  const title = replacing ? "编制关联替代账单" : settlementForms[kind]?.title;
  const definition = settlementForms[kind], { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), initialized = useRef(false), operation = useEnterpriseOperation(enterpriseId);
  const loadsRecord = recordId !== "new" && Boolean(definition) && !["recognize-revenue", "reverse-revenue", "reverse-allocation", "allocate-cost", "create-closeout"].includes(kind);
  const query = useQuery<{ revision: number; values?: Values; parties?: {seller: string; buyer: string; amount: string} }>({ queryKey: [...queryKey, "settlement-form", enterpriseId, params.action, recordId], enabled: loadsRecord, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const result = await request(settlementPath(enterpriseId, `${definition.tab}/${recordId}`), { signal });
      if (definition.tab === "charges") { const value = ChargeDetailSchema.parse(result); return { revision: value.charge.revision }; }
      if (definition.tab === "movements") { const value = MovementDetailSchema.parse(result); return { revision: value.movement.revision, values: kind === "save-movement" ? MoneyMovementFields.strip().parse(value.movement) : undefined }; }
      if (definition.tab === "refunds") { const value = RefundSchema.parse(result); return { revision: value.revision, values: kind === "save-refund" ? RefundFields.strip().parse(value) : undefined }; }
      if (definition.tab === "reconciliations") { const value = ReconciliationDraftView.parse(result); return { revision: value.draft.revision,
        values: { ...ReconciliationDraftFields.strip().parse(value.draft), replacesId: value.draft.id } }; }
      const value = StatementSchema.parse(result);
      if (replacing) {
        if (value.id !== recordId || value.enterpriseId !== enterpriseId || value.tenantId !== session.data?.tenantId
          || !session.isCurrent("multimodal") || !["pending", "disputed", "confirmed"].includes(value.state)
          || new Set(value.lines.map(line => line.chargeId)).size !== value.lines.length)
          throw new Error("原账单已变化，请重新选择当前有效的对账单");
        return { revision: 0, parties: { seller: value.seller.legalName, buyer: value.buyer.legalName, amount: value.amount },
          values: { direction: value.direction, counterpartyId: value.counterpartyId, replacesId: value.id,
            lines: value.lines.map(({ chargeId }) => ({ chargeId })) } };
      }
      return { revision: value.revision, values: kind === "save-statement" ? StatementFields.strip().parse(value) : undefined };
    } });
  const unavailable = !definition || replacing && (!query.data?.parties || !query.isFetchedAfterMount) || loadsRecord && (!query.data || query.isFetching || Boolean(query.error));
  const editor = useCoreForm({ form, permissions: permit(definition?.permission ?? "settlements:read"), disabled: unavailable || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt),
    onSave: async values => {
      if (unavailable) throw new Error("请先读取当前原账记录");
      const fields = normalizeAmounts(values) as Values;
      if (kind === "save-movement" || kind === "save-statement") fields.currency = "CNY";
      if (kind === "save-movement" && !((fields.business as { kind?: string } | null)?.kind)) fields.business = null;
      if (kind === "allocate-cost") fields.replacesId ||= null;
      if (kind === "save-refund") fields.allocations ??= [];
      if (kind === "save-statement") fields.replacesId ||= null;
      if (replacing && (fields.replacesId !== recordId || fields.direction !== query.data?.values?.direction
        || fields.counterpartyId !== query.data?.values?.counterpartyId)) throw new Error("请核对原账单与交易双方");
      if (kind === "save-reconciliation") { fields.replacesId ||= null; fields.statementId ||= null; }
      if (kind === "verify-movement") fields.bankReference ||= null;
      if (kind === "refund-result") { fields.resultReference ||= null; fields.resultAt ??= null; }
      const revisable = ["save-movement", "save-refund", "save-statement"].includes(kind);
      const hasExpected = revisable || ["refresh-charge", "decide-charge", "adjust-charge", "deductible-tax", "verify-movement", "submit-refund", "cancel-refund", "refund-result", "submit-statement", "confirm-statement", "dispute-statement"].includes(kind);
      const parsed = definition.schema.parse({ ...fields, operationId: crypto.randomUUID(), ...(hasExpected ? { expectedRevision: query.data?.revision ?? 0 } : {}),
        ...(revisable && !replacing && recordId !== "new" ? { id: recordId } : {}) });
      const { operationId: _operationId, ...body } = parsed;
      return operation.execute(settlementPath(enterpriseId, definition.path.replace(":recordId", recordId)), body);
    } });
  useEffect(() => {
    if (initialized.current || unavailable) return;
    const initial: Values = query.data?.values ?? (kind === "save-reconciliation" ? { chargeIds: [], replacesId: null, statementId: null } : kind === "save-movement" ? { currency: "CNY", business: null } : kind === "save-refund" ? { allocations: [] }
      : kind === "save-statement" ? { currency: "CNY", replacesId: null, lines: [] } : kind === "allocate-money" ? { movementId: recordId === "new" ? undefined : recordId, lines: [] }
      : kind === "recognize-revenue" ? { chargeId: recordId === "new" ? undefined : recordId } : kind === "reverse-revenue" || kind === "reverse-allocation" ? { originalId: recordId === "new" ? undefined : recordId }
      : kind === "verify-movement" ? { bankReference: null } : kind === "refund-result" ? { resultReference: null, resultAt: null } : kind === "allocate-cost" ? { items: [] } : {});
    form.setFieldsValue(initial); initialized.current = true; editor.markClean();
  }, [unavailable, query.data]);
  const locked = unavailable || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || !can(definition?.permission ?? "settlements:read");
  const movementKind = Form.useWatch("kind", form), direction = Form.useWatch("direction", form), result = Form.useWatch("result", form);
  const text = (name: string | (string | number)[], label: string, required = true, extra?: string) => <Form.Item name={name} label={label} rules={[{ required }]} extra={extra}><Input disabled={locked} /></Form.Item>;
  const amount = (name: string | (string | number)[], label: string) => <Form.Item name={name} label={label} rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/, message: "填写非负金额，最多两位小数" }]}>
    <Input disabled={locked} inputMode="decimal" /></Form.Item>;
  const select = (name: string | (string | number)[], label: string, values: Record<string, string>, required = true) => <Form.Item name={name} label={label} rules={[{ required }]}><Select disabled={locked} allowClear={!required} options={options(values)} /></Form.Item>;
  const date = (name: string, label: string, required = true) => <Form.Item name={name} label={label} rules={[{ required }]}
    getValueProps={value => ({ value: value ? dayjs(value as string) : null })} getValueFromEvent={(value: Dayjs | null) => value?.toISOString() ?? null}><DatePicker showTime disabled={locked} /></Form.Item>;
  const business = (base: (string | number)[] = [], optional = false) => <>{select([...base, "business", "kind"], "业务类型", { transport: "运输主订单", service: "独立服务委托" }, !optional)}{text([...base, "business", "id"], "业务单号", !optional)}</>;
  const evidence = <Form.Item name={kind === "save-movement" ? "voucherEvidence" : "evidence"} label="真实依据与处理说明" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea maxLength={2000} disabled={locked} /></Form.Item>;
  const list = (name: "lines" | "allocations", label: string, field: "chargeId" | "allocationId") => <Form.List name={name}>{(fields, controls) => <FormSection title={label}>
    {fields.map(item => <FormSection key={item.key} title={`第${item.name + 1}行`}>{text([item.name, field], field === "chargeId" ? "原费用编号" : "原正向核销编号")}{amount([item.name, "amount"], "本次金额（元）")}
      <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此行</Button></FormSection>)}<Button disabled={locked || fields.length >= 100} onClick={() => controls.add()}>增加一行</Button></FormSection>}</Form.List>;
  const receipt = operation.receipt ? SettlementReceiptSchema.parse(operation.receipt) : undefined;
  const returnToRow = recordId !== "new" && definition && ["refresh-charge", "decide-charge", "adjust-charge", "recognize-revenue", "deductible-tax", "save-movement", "verify-movement",
    "allocate-money", "save-refund", "submit-refund", "cancel-refund", "refund-result", "save-statement", "submit-statement",
    "confirm-statement", "dispute-statement", "save-reconciliation"].includes(kind);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: replacing ? "返回原账单" : returnToRow ? "返回原账务记录" : "返回财务", slot: "navigation",
    to: returnToRow ? destination("settlement-detail", { enterpriseId, kind: definition.tab, recordId })
      : destination("settlements-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", intent: "review", execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (!receipt) actions.push({ id: "submit", kind: "save", label: replacing ? "保存替代草稿" : definition?.title ?? "办理", form, onSave: editor.submit, emphasis: "primary", disabled: locked, permissions: permit(definition?.permission ?? "settlements:read") });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title={title} actions={actions}>
      {replacing && query.data?.parties && !unavailable && <RecordFacts items={[
        {key:"seller",label:"销售方",value:query.data.parties.seller},
        {key:"buyer",label:"购买方",value:query.data.parties.buyer},
        {key:"amount",label:"原账单金额（元）",value:query.data.parties.amount}
      ]}/>}
      {loadsRecord && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {receipt && <Alert type="success" title="已保存原业务结果" description={`操作号 ${receipt.operationId}`} />}
      {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`保留原操作号 ${operation.operationId}，不要重新提交。`} />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="尚未确认本次办理成功" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
      <FormSection title="办理内容">
        {kind === "save-reconciliation" && <>{text("movementId", "原收付款凭证编号")}{text("statementId", "原对账单编号（可选）", false)}{text("replacesId", "关联上一版建议（可选）", false)}
          <Alert type="info" title="只保存核对候选，不占用资金、不核销" description="建议金额由原款项可分配余额及费用未清额确定；保存后可查看来源是否变化，实际办理仍走原财务核销入口。" /></>}
        {kind === "prepare-charge" && <>{select(["source", "kind"], "实际交易来源", { order: "主订单", service: "服务委托", commission: "分段委托", job: "作业", claim: "已确认索赔" })}{text(["source", "id"], "原来源编号")}{text(["source", "lineId"], "原费用行编号")}</>}
        {kind === "decide-charge" && select("decision", "处理方式", { confirm: "确认实际应收应付", void: "作废尚未确认费用" })}
        {kind === "adjust-charge" && text("sourceId", "已确认费用变更编号", true, "变更金额从原已确认记录读取，保留原费用不覆盖。")}
        {kind === "deductible-tax" && amount("deductibleTax", "已核实可抵扣税额（元）")}
        {kind === "recognize-revenue" && <>{text("chargeId", "原服务费用编号")}{text("performanceId", "实际履约节点编号")}{amount("amountNet", "本次确认收入净额（元）")}{date("recognizedAt", "收入确认日期")}</>}
        {kind === "reverse-revenue" && <>{text("originalId", "原收入确认编号")}{amount("amountNet", "本次冲减净额（元）")}{date("recognizedAt", "冲减日期")}</>}
        {kind === "save-movement" && <>
          {select("kind", "款项方向", { receipt: "客户收款／预收", payment: "供应商付款／预付" })}
          <Form.Item name="counterpartyId" label="原合同客户或供应商" rules={[{ required: true }]}><SettlementDirectorySelect enterpriseId={enterpriseId} kind={movementKind === "payment" ? "carrier" : "customer"} disabled={locked} /></Form.Item>
          <Form.Item name="accountId" label="本企业已核实账户" rules={[{ required: true }]}><SettlementDirectorySelect enterpriseId={enterpriseId} kind="account" disabled={locked} /></Form.Item>
          {business([], true)}{amount("amount", "款项金额（元）")}{text("actualPayer", "实际付款人")}{text("actualPayee", "实际收款人")}{date("occurredAt", "凭证发生时间")}
          <Alert type="info" title="凭证保存为待核实" description="实际代付人不改变合同债务主体，须另由财务核实银行记录后确认。" />
        </>}
        {kind === "verify-movement" && <>{select("decision", "银行核实结论", { confirm: "已核实实际到账／付款", reject: "已核实拒绝该凭证", unknown: "结果尚未核明" })}{text("bankReference", "银行原流水或核实引用", false)}</>}
        {kind === "allocate-money" && text("movementId", "原已确认款项编号")}
        {kind === "reverse-allocation" && <>{text("originalId", "原正向核销编号")}{amount("amount", "错配冲销金额（元）")}<Alert type="info" title="错配冲销不代表退款" description="只恢复原款项可分配余额；真实退款须走原退款占用及结果登记。" /></>}
        {kind === "save-refund" && <>{text("movementId", "原已确认款项编号")}
          <Form.Item name="accountId" label="退款所用本企业账户" rules={[{ required: true }]}><SettlementDirectorySelect enterpriseId={enterpriseId} kind="account" disabled={locked} /></Form.Item>
          {amount("unallocatedAmount", "原预收预付未核销部分退款（元）")}{text("changeSourceId", "已确认取消、减量或其他退款依据编号")}{text("reason", "退款原因")}
          <Alert type="info" title="草稿不占退款额" description="正式提交后占用原可退余额；unknown不释放占用，成功后只反向冲减一次原核销。" /></>}
        {kind === "refund-result" && <>{select("result", "真实退款结果", { unknown: "仍待核实", succeeded: "已核实实际退款", failed: "已核实确定失败" })}{text("resultReference", "银行原退款或失败回执", result !== "unknown")}{date("resultAt", "结果发生时间", result !== "unknown")}</>}
        {kind === "save-statement" && <>{replacing ? <Form.Item name="direction" label="账单方向"><Select disabled options={options(directionLabels)} /></Form.Item> : select("direction", "账单方向", directionLabels)}
          <Form.Item name="counterpartyId" label="对账客户或供应商" rules={[{ required: true }]}><SettlementDirectorySelect enterpriseId={enterpriseId} kind={direction === "payable" ? "carrier" : "customer"} disabled={locked || replacing} /></Form.Item>
          {replacing ? <Form.Item name="replacesId" label="原账单编号" extra="保存草稿不会改变原账单。请重新填写金额和更正依据。"><Input readOnly /></Form.Item>
            : text("replacesId", "替代原账单编号", false, "更正已提交账单须关联原单；提交时同事务替代，原证据保留。")}</>}
        {kind === "confirm-statement" && <>{select("side", "确认来源", { owner: "本企业财务确认", counterparty_evidence: "登记对方真实确认凭据" })}{text("confirmedName", "确认人或签署方")}{date("confirmedAt", "真实确认时间")}</>}
        {kind === "allocate-cost" && <>{text("sourceId", "本次已核成本来源编号")}{text("replacesId", "暂估转实或更正的原分摊编号", false)}{select("category", "成本类别", { labour: "人工", fuel: "燃油", toll: "通行", handling: "装卸", other: "其他直接成本" })}
          {amount("amount", "待分摊实际成本（元）")}{select("taxStatus", "成本税务口径", { verified: "已有真实税务依据", estimated: "暂估待调整" })}
          {select("basis", "分摊依据", { weight: "实际重量", volume: "实际体积", distance: "实际里程", ratio: "经确认固定比例" })}{text("remainderBusinessId", "尾差归属业务编号")}{date("occurredAt", "成本发生日期")}</>}
        {kind === "create-closeout" && <>{business()}<Form.Item name="confirmFinancialSettlement" label="报告处理" rules={[{ required: true }]}><Select disabled={locked} options={[{ value: false, label: "保存当前结单报告" }, { value: true, label: "确认财务结清，仍保留未完开票义务" }]} /></Form.Item></>}
        {evidence}
      </FormSection>
      {kind === "save-reconciliation" && <Form.List name="chargeIds">{(fields, controls) => <FormSection title="原费用候选">
        {fields.map(item => <FormSection key={item.key} title={`候选${item.name + 1}`}>{text([item.name], "原实际费用编号")}
          <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除候选</Button></FormSection>)}
        <Button disabled={locked || fields.length >= 50} onClick={() => controls.add()}>增加费用候选</Button></FormSection>}</Form.List>}
      {kind === "allocate-money" || kind === "save-statement" ? list("lines", "费用逐行金额", "chargeId") : kind === "save-refund" ? list("allocations", "已核销部分的原行退款", "allocationId") : null}
      {kind === "allocate-cost" && <Form.List name="items">{(fields, controls) => <FormSection title="成本分摊计量">
        {fields.map(item => <FormSection key={item.key} title={`第${item.name + 1}笔`}>{business([item.name])}
          <Form.Item name={[item.name, "weight"]} label="本单实际计量或比例" rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/ }]}><Input inputMode="decimal" disabled={locked} /></Form.Item>
          <Button disabled={locked} onClick={() => controls.remove(item.name)}>移除此项</Button></FormSection>)}<Button disabled={locked || fields.length >= 100} onClick={() => controls.add()}>添加业务分摊</Button>
      </FormSection>}</Form.List>}
    </CorePage></Form>;
}
