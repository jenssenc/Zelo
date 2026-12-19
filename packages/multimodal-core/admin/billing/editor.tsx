/** 收费项、税务与计费草稿编辑；按原对象隔离表单和修订，版本发布必须另作人工确认。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { Alert, Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection } from "@rental-os/platform-admin/ui";
import { RepeaterAddButton, RepeaterFooter, RepeaterRemoveButton } from "../list-ui";
import { EnterpriseSchema } from "@rental-os/multimodal-core/contracts";
import { ChargeDefinitionFields, ChargeDefinitionSchema, PricingRuleFields, PricingRuleSchema, SaveChargeDefinition, SavePricingRule,
  SaveTaxProfile, TaxProfileFields, TaxProfileSchema, type ChargeDefinition, type PricingRule, type TaxProfile } from "../../src/billing/contracts";
import { MULTIMODAL_BILLING_HTTP as HTTP } from "../../src/billing/http";
import { BillingReceiptSchema } from "../../src/billing/receipts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { scopeLabels } from "../directory-shared";
import { at, billingPath, categoryLabels, destination, directionLabels, kindLabels, options, permit, roundingLabels, stateLabels, treatmentLabels, unitLabels, useBillingNavigation, type BillingKind } from "./shared";

type Values = Record<string, unknown>;
type RecordValue = ChargeDefinition | TaxProfile | PricingRule;
export const billingRecordSchema = { charges: ChargeDefinitionSchema, taxes: TaxProfileSchema, rules: PricingRuleSchema };
type BillingLookupProps = { enterpriseId: string; kind: "charges" | "taxes";
  value?: string; onChange?: (value: string) => void; disabled?: boolean };
export function BillingLookup(props: BillingLookupProps) {
  const { queryKey } = useCoreRequest();
  return <BillingLookupOptions key={JSON.stringify([queryKey, props.enterpriseId, props.kind])} {...props} />;
}
function BillingLookupOptions({ enterpriseId, kind, value, onChange, disabled }: BillingLookupProps) {
  const { request, queryKey } = useCoreRequest(), { can } = useBillingNavigation(), session = useCoreSession();
  const [search, setSearch] = useState(""), [offset, setOffset] = useState(0);
  const allowed = Boolean(session.data?.tenantId) && can("billing:read");
  const query = useQuery({ queryKey: [...queryKey, "billing-lookup", enterpriseId, kind, search, offset], enabled: allowed,
    queryFn: async ({ signal }) => {
      const result = await request(billingPath(enterpriseId, kind), { params: { search, offset, limit: 20 }, signal });
      const page = kind === "charges" ? HTTP.billingCharges.response.parse(result) : HTTP.billingTaxes.response.parse(result);
      if (page.rows.some(row => row.tenantId !== session.data?.tenantId || row.enterpriseId !== enterpriseId || row.state === "deleted"))
        throw new Error("计费资料与当前企业范围不一致，请重新读取");
      return page;
    } });
  const ready = allowed && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle";
  const choices = (ready ? query.data.rows : []).map(row => ({ value: row.id,
    label: `${row.name} · ${row.code}${"version" in row ? ` · v${row.version}` : ""} · ${stateLabels[row.state]}`, disabled: false }));
  if (value && !choices.some(option => option.value === value)) choices.push({ value, label: `已保存关联 · ${value}`, disabled: true });
  return <><Select value={value} disabled={disabled || !ready} showSearch filterOption={false}
    onChange={(next: string) => { if (!disabled && ready && query.data.rows.some(row => row.id === next)) onChange?.(next); }}
    onSearch={next => { setSearch(next); setOffset(0); }} loading={query.isFetching} options={choices}
    placeholder={allowed ? "按名称或编码搜索" : "当前账号缺少计费读取权限"} />
    <Button disabled={disabled || !ready || offset === 0} onClick={() => setOffset(offset - 20)}>上一页</Button>
    <Button disabled={disabled || !ready || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页</Button>
    {allowed && <QueryState loading={query.fetchStatus !== "paused" && (query.isPending || query.isFetching || query.isPlaceholderData)} error={query.error}
      transitionKey={JSON.stringify([queryKey, enterpriseId, kind, search, offset, query.fetchStatus, query.isPlaceholderData])} onRetry={() => query.refetch({ throwOnError: true })}>
      {query.fetchStatus === "paused" ? <Alert type="warning" title="计费资料查询已暂停" description="连接恢复后重新读取，再选择当前资料。" /> : null}
    </QueryState>}</>;
}
export function BillingEditorPage({ kind }: { kind: BillingKind }) {
  const { params } = useBillingNavigation(), { queryKey } = useCoreRequest();
  return <BillingEditorForm key={JSON.stringify([queryKey, kind, params])} kind={kind} />;
}
function BillingEditorForm({ kind }: { kind: BillingKind }) {
  const { params, can } = useBillingNavigation(), { enterpriseId, recordId } = params;
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const [baseline, setBaseline] = useState<{ value: RecordValue | undefined }>();
  const operation = useEnterpriseOperation(enterpriseId), isNew = recordId === "new", successorId = params.baseId === "none" ? null : params.baseId ?? null;
  const sourceId = isNew ? successorId : recordId;
  const query = useQuery<RecordValue>({ queryKey: [...queryKey, "billing-editor", enterpriseId, kind, sourceId], enabled: Boolean(sourceId),
    queryFn: async ({ signal }) => {
      const value = billingRecordSchema[kind].parse(await request(billingPath(enterpriseId, kind, sourceId!), { signal }));
      if (value.enterpriseId !== enterpriseId || value.id !== sourceId) throw new Error("计费资料与原企业记录不一致");
      return value;
    }, meta: { liveRefresh: false } });
  const enterprise = useQuery({ queryKey: [...queryKey, "enterprise", enterpriseId], queryFn: async ({ signal }) => EnterpriseSchema.parse(await request(`/enterprises/${enterpriseId}`, { signal })) });
  // 刷新只揭示冲突，不能把新修订号套在仍含旧内容的表单上。
  const previous = baseline?.value, changed = Boolean(previous && query.data && previous.revision !== query.data.revision);
  const unavailable = !enterprise.data || Boolean(enterprise.error) || enterprise.isFetching || Boolean(sourceId) && (!query.data || Boolean(query.error) || query.isFetching);
  const immutable = !isNew && kind !== "charges" && previous?.state !== "draft";
  const save = async (values: Values) => {
    if (!baseline || unavailable || immutable || changed) throw new Error("请先读取当前可编辑版本");
    const common = { operationId: crypto.randomUUID(), expectedRevision: isNew ? 0 : previous!.revision, ...(isNew ? {} : { id: recordId }) };
    const period = values.period as [Dayjs | null, Dayjs | null] | undefined;
    const { period: _period, priceKind, fixedAmount, unitPrice, tierMode, tiers, ...fields } = values;
    const version = { baseVersionId: isNew ? successorId : null, validFrom: period?.[0]?.toISOString(), validUntil: period?.[1]?.toISOString() ?? null };
    const parsed = kind === "charges" ? SaveChargeDefinition.parse({ ...fields, ...common, serviceScope: fields.serviceScope ?? null })
      : kind === "taxes" ? SaveTaxProfile.parse({ ...fields, ...version, ...common, sellerPartyId: fields.sellerPartyId ?? null, rate: fields.treatment === "standard" ? fields.rate : null })
      : SavePricingRule.parse({ ...fields, ...version, ...common,
        minimumAmount: fields.minimumAmount ?? null,
        volumetricKgPerCubicMetre: fields.unit === "chargeable_kg" ? fields.volumetricKgPerCubicMetre : null,
        storage: String(fields.unit).endsWith("_day") ? fields.storage : null,
        pricing: priceKind === "fixed" ? { kind: "fixed", amount: fixedAmount } : priceKind === "unit" ? { kind: "unit", unitPrice }
          : { kind: "tiered", mode: tierMode, tiers } });
    const { operationId: _operationId, ...body } = parsed;
    return operation.execute(billingPath(enterpriseId, kind), body);
  };
  const editor = useCoreForm({ form, permissions: permit("billing:manage"), onSave: save,
    disabled: !baseline || unavailable || immutable || changed || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) });
  useEffect(() => {
    if (baseline || unavailable) return;
    const previous = query.data;
    const schema = kind === "charges" ? ChargeDefinitionFields : kind === "taxes" ? TaxProfileFields : PricingRuleFields;
    const initial: Values = previous ? schema.strip().parse(previous) : kind === "charges" ? { serviceScope: null }
      : kind === "taxes" ? { sellerPartyId: null, rate: null, validUntil: null }
      : { currency: "CNY", minimumAmount: null, volumetricKgPerCubicMetre: null, storage: null, validUntil: null };
    if (previous && "validFrom" in previous) initial.period = [dayjs(previous.validFrom), previous.validUntil ? dayjs(previous.validUntil) : null];
    if (isNew && previous) initial.evidence = "";
    delete initial.validFrom; delete initial.validUntil;
    if (previous && "pricing" in previous) {
      initial.priceKind = previous.pricing.kind;
      if (previous.pricing.kind === "fixed") initial.fixedAmount = previous.pricing.amount;
      else if (previous.pricing.kind === "unit") initial.unitPrice = previous.pricing.unitPrice;
      else { initial.tierMode = previous.pricing.mode; initial.tiers = previous.pricing.tiers; }
      delete initial.pricing;
    }
    form.setFieldsValue(initial); setBaseline({ value: previous }); editor.markClean();
  }, [unavailable, query.data, baseline]);
  const busy = editor.busy || operation.busy, locked = !baseline || unavailable || immutable || changed || busy || operation.unknown || Boolean(operation.receipt) || !can("billing:manage");
  const priceKind = Form.useWatch("priceKind", form), unit = Form.useWatch("unit", form), treatment = Form.useWatch("treatment", form);
  const text = (name: string | (string | number)[], label: string, required = true, extra?: string) => <Form.Item name={name} label={label} rules={[{ required }]} extra={extra}>
    <Input disabled={locked} /></Form.Item>;
  const numberText = (name: string | (string | number)[], label: string, required = true, extra?: string) => <Form.Item name={name} label={label} rules={[{ required }, { pattern: /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, message: "请填非负十进制数，最多6位小数" }]}
    extra={extra} normalize={value => value === "" || value === undefined ? null : value}><Input inputMode="decimal" disabled={locked} /></Form.Item>;
  const select = (name: string | (string | number)[], label: string, labels: Record<string, string>) => <Form.Item name={name} label={label} rules={[{ required: true }]}><Select disabled={locked} options={options(labels)} /></Form.Item>;
  const result = operation.receipt ? BillingReceiptSchema.parse(operation.receipt) : undefined;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "返回列表", slot: "navigation", to: destination(`billing-${kind}`, { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", intent: "review", disabled: busy,
    execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (result) actions.push({ id: "saved", kind: "navigate", label: "查看保存结果", emphasis: "primary", to: destination(`billing-${kind}-detail`, { enterpriseId, recordId: result.billing.value.id }) });
  else if (!immutable) actions.push({ id: "save", kind: "save", label: "保存草稿", form, onSave: editor.submit, emphasis: "primary", permissions: permit("billing:manage"), disabled: locked || !operation.ready });
  if (changed && sourceId && !operation.unknown && !operation.receipt) actions.push({ id: "current", kind: "navigate", label: "查看当前版本", to: destination(`billing-${kind}-detail`, { enterpriseId, recordId: sourceId }) });
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={busy} />
    <CorePage<Values> actions={actions} summary={enterprise.data?.legalName}>
      <QueryState loading={enterprise.isPending || Boolean(sourceId) && query.isPending} error={enterprise.error || query.error}
        onRetry={async () => { await enterprise.refetch({ throwOnError: true }); if (sourceId) await query.refetch({ throwOnError: true }); }}>{null}</QueryState>
      {successorId && previous && "version" in previous && <Alert type="info" title={`根据 v${previous.version} 建立后继草稿`} description={`原版本 ${at(previous.publishedAt)}；新草稿须另行发布。`} />}
      {changed && !result && <Alert type="warning" title="原计费资料已有新修订" description={`本页仍保留修订${previous!.revision}的输入；当前为修订${query.data!.revision}，请查看当前版本后重新办理。`} />}
      {result && <Alert type="success" title="计费资料已保存" />}
      {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`请保留原操作号 ${operation.operationId}，核对后再办理。`} />}
      {!operation.unknown && Boolean(operation.failure || editor.error) && <Alert type="error" title="资料未保存" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
      <FormSection title={kind === "rules" ? "基础信息与关联" : kindLabels[kind]}>
        <Form.Item name="code" label="编码" rules={[{ required: true }, { pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, message: "使用字母、数字、点、短横线或下划线" }]}><Input disabled={locked || Boolean(previous)} /></Form.Item>
        {text("name", "名称")}
        {kind === "charges" && <>{select("category", "收费类别", categoryLabels)}
          <Form.Item name="serviceScope" label="需核验的服务资格" normalize={value => value ?? null} extra="不适用运输或作业资格的收费可留空；发布仍核销售方主体证明。"><Select disabled={locked} allowClear options={options(scopeLabels)} /></Form.Item>
          {text("revenueAccount", "收入科目映射")}{text("expenseAccount", "成本科目映射")}</>}
        {kind === "taxes" && <>
          <Form.Item name="sellerPartyId" label="供应商主体编号" normalize={value => value ? String(value).trim() : null} extra="留空为本企业；采购税务填写目录中已核实的合作承运商或服务供应商编号。"><Input disabled={locked} /></Form.Item>
          {text("taxpayerIdentity", "纳税人身份")}{text("taxCategory", "服务税收分类")}{select("treatment", "计税方式", treatmentLabels)}
          {treatment === "standard" && numberText("rate", "税率小数", true, "例如0.09表示9%；须按真实销售方及服务税务依据填写。")}
          {select("rounding", "税额舍入", roundingLabels)}
          {treatment === "external_only" && <Alert type="warning" title="此方式不支持自动计税" description="可保存真实配置，费用试算返回待核；外部税票由原票据流程办理。" />}</>}
        {kind === "rules" && <>
          {select("direction", "价格用途", directionLabels)}
          <Form.Item name="currency" label="结算币种"><Select disabled options={[{ value: "CNY", label: "人民币（元，金额到分）" }]} /></Form.Item>
          <Form.Item name="chargeDefinitionId" label="收费项" rules={[{ required: true }]}><BillingLookup enterpriseId={enterpriseId} kind="charges" disabled={locked} /></Form.Item>
          <Form.Item name="taxProfileId" label="税务版本" rules={[{ required: true }]}><BillingLookup enterpriseId={enterpriseId} kind="taxes" disabled={locked} /></Form.Item>
        </>}
      </FormSection>
      {kind === "rules" && <FormSection title="计量与计价规则" description="按实际业务单位设定步长、进位及单价口径；阶梯计价可按档逐级配置。">
        {select("unit", "计费单位", unitLabels)}
        <Form.Item name="quantityScale" label="计量小数位数" rules={[{ required: true }]}><Select disabled={locked} options={[0, 1, 2, 3, 4, 5, 6].map(value => ({ value, label: String(value) }))} /></Form.Item>
        {numberText("quantityIncrement", "计量步长", true, "按此步长进位；件、箱、车、趟须采用整数。")}{select("quantityRounding", "计量进位", roundingLabels)}
        {unit === "chargeable_kg" && numberText("volumetricKgPerCubicMetre", "体积系数（千克/立方米）", true, "填写该企业及线路实际约定系数。")}
        {String(unit).endsWith("_day") && <>{text(["storage", "startBasis"], "仓储起计事件")}{text(["storage", "endBasis"], "仓储截止事件")}
          {numberText(["storage", "freeHours"], "免费小时数")}{select(["storage", "dayRounding"], "不足整天处理", roundingLabels)}</>}
        {select("priceKind", "价格规则", { unit: "按计费量乘单价", fixed: "约定固定金额", tiered: "阶梯计价" })}
        {priceKind === "fixed" && numberText("fixedAmount", "固定金额（元）")}
        {priceKind === "unit" && numberText("unitPrice", "单价（元/计费单位）")}
        {priceKind === "tiered" && <>{select("tierMode", "阶梯方式", { graduated: "逐档累进", volume: "落入档位后全量计价" })}
          <Form.List name="tiers">{(fields, controls) => <>
            {fields.map(field => <FormSection key={field.key} title={`第 ${field.name + 1} 档`}>
              {numberText([field.name, "upTo"], "累计计费量上限", false, "上限包含本值，只有最后一档留空表示无上限。")}
              {numberText([field.name, "unitPrice"], "本档单价（元）")}
              <RepeaterFooter><RepeaterRemoveButton disabled={locked} onClick={() => controls.remove(field.name)}>移除此档</RepeaterRemoveButton></RepeaterFooter>
            </FormSection>)}
            <RepeaterAddButton disabled={locked || fields.length >= 50} onClick={() => controls.add({ upTo: null })}>增加阶梯档位</RepeaterAddButton>
          </>}</Form.List></>}
        {numberText("minimumAmount", "最低收费（元）", false, "留空表示无最低收费；口径与本规则单价一致。")}
        {select("priceBasis", "单价含税口径", { exclusive: "未税价", inclusive: "含税价" })}{select("amountRounding", "费用到分舍入", roundingLabels)}
      </FormSection>}
      <FormSection title={kind === "charges" ? "配置依据" : "有效期间与变更依据"}>
        {kind !== "charges" && <Form.Item name="period" label="有效期间" rules={[{ required: true }, { validator: async (_, value) => { if (!value?.[0]) throw new Error("请选择开始时间"); } }]}
          extra="截止可留空；开始包含、截止不包含。"><DatePicker.RangePicker showTime allowEmpty={[false, true]} disabled={locked} /></Form.Item>}
        <Form.Item name="evidence" label="规则及变更依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>
      </FormSection>
    </CorePage>
  </Form>;
}
