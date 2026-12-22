/** 券与积分完整规则共用编辑页；金额文本保持十进制，发布另经人工确认，原版本不覆盖。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection } from "@rental-os/platform-admin/ui";
import { RepeaterAddButton, RepeaterFooter, RepeaterRemoveButton } from "../list-ui";
import { BenefitRuleSchema, CouponRuleFields, PointsRuleFields, SaveBenefitRule, type BenefitRule } from "../../src/benefits/contracts";
import { BenefitsReceiptSchema } from "../../src/benefits/receipts";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { benefitPath, BenefitsReferenceSelect, destination, options, permit, useBenefitsNavigation } from "./shared";
type Values = Record<string, unknown>;
const moneyText = (value: unknown) => typeof value === "string" && /^(0|[1-9]\d{0,23})(\.\d{0,2})?$/.test(value)
  ? `${value.split(".")[0]}.${(value.split(".")[1] ?? "").padEnd(2, "0")}` : value;
export function BenefitsRuleEditor() {
  const { params } = useBenefitsNavigation(), { queryKey } = useCoreRequest();
  return <BenefitsRuleForm key={JSON.stringify([queryKey, params])} />;
}
function BenefitsRuleForm() {
  const { params, can } = useBenefitsNavigation(), { enterpriseId, recordId, kind } = params;
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId);
  const [baseline, setBaseline] = useState<{ value: BenefitRule | undefined }>();
  const isNew = recordId === "new", sourceId = isNew ? params.baseId === "none" ? null : params.baseId : recordId;
  const query = useQuery({ queryKey: [...queryKey, "benefits-rule-editor", enterpriseId, kind, sourceId], enabled: Boolean(sourceId), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = BenefitRuleSchema.parse(await request(benefitPath(enterpriseId, `rules/${encodeURIComponent(sourceId!)}`), { signal }));
      if (value.enterpriseId !== enterpriseId || value.id !== sourceId || value.kind !== kind) throw new Error("权益规则与原企业记录或规则类型不一致");
      return value;
    } });
  // 后台刷新只揭示冲突，不能将新修订号套在仍含旧内容的表单上。
  const previous = baseline?.value, changed = Boolean(previous && query.data && previous.revision !== query.data.revision);
  const unavailable = Boolean(sourceId) && (!query.data || query.isFetching || Boolean(query.error));
  const immutable = !isNew && previous?.state !== "draft";
  const editor = useCoreForm({ form, permissions: permit("benefits:manage"), disabled: !baseline || unavailable || immutable || changed || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt),
    onSave: async values => {
      if (!baseline || unavailable || immutable || changed || !["coupon", "points"].includes(kind)) throw new Error("请先读取当前可编辑权益规则");
      const { period, discountKind, fixedAmount, rate, maximumAmount, ...fields } = values;
      const dates = period as [Dayjs, Dayjs], common = { operationId: crypto.randomUUID(), kind, ...fields,
        expectedRevision: isNew ? 0 : previous!.revision, ...(isNew ? {} : { id: recordId }), baseVersionId: isNew ? sourceId ?? null : null,
        validFrom: dates?.[0]?.toISOString(), validUntil: dates?.[1]?.toISOString() };
      const parsed = SaveBenefitRule.parse(kind === "coupon" ? { ...common, minimumEligibleGross: moneyText(fields.minimumEligibleGross), maximumBudget: moneyText(fields.maximumBudget),
        customerIds: fields.customerIds ?? [], routeIds: fields.routeIds ?? [], chargeDefinitionIds: fields.chargeDefinitionIds ?? [],
        cancellationReturn: fields.cancellationReturn === "unspecified" ? null : fields.cancellationReturn,
        discount: discountKind === "fixed" ? { kind: "fixed", amount: moneyText(fixedAmount) } : { kind: "percentage", rate, maximumAmount: moneyText(maximumAmount) } }
        : { ...common, expiryDays: fields.expiryDays ?? null, exchanges: fields.exchanges ?? [] });
      const { operationId: _operationId, ...body } = parsed; return operation.execute(benefitPath(enterpriseId, "rules"), body);
    } });
  useEffect(() => {
    if (baseline || unavailable) return;
    const previous = query.data;
    const initial: Values = previous ? previous.kind === "coupon" ? CouponRuleFields.strip().parse(previous) : PointsRuleFields.strip().parse(previous)
      : kind === "coupon" ? { customerIds: [], routeIds: [], chargeDefinitionIds: [], cancellationReturn: "unspecified" } : { expiryDays: null, exchanges: [] };
    if (previous) {
      initial.period = [dayjs(previous.validFrom), dayjs(previous.validUntil)]; delete initial.validFrom; delete initial.validUntil; delete initial.kind;
      if (previous.kind === "coupon") {
        initial.discountKind = previous.discount.kind; initial.cancellationReturn = previous.cancellationReturn ?? "unspecified";
        if (previous.discount.kind === "fixed") initial.fixedAmount = previous.discount.amount;
        else { initial.rate = previous.discount.rate; initial.maximumAmount = previous.discount.maximumAmount; }
        delete initial.discount;
      }
      if (isNew) initial.evidence = "";
    }
    form.setFieldsValue(initial); setBaseline({ value: previous }); editor.markClean();
  }, [unavailable, query.data, baseline]);
  const locked = !baseline || unavailable || immutable || changed || operation.busy || editor.busy || operation.unknown || Boolean(operation.receipt) || !can("benefits:manage");
  const discountKind = Form.useWatch("discountKind", form);
  const text = (name: string | (string | number)[], label: string, pattern?: RegExp, extra?: string) => <Form.Item name={name} label={label} rules={[{ required: true }, ...(pattern ? [{ pattern, message: "请核对输入格式及小数位数" }] : [])]} extra={extra}><Input disabled={locked} /></Form.Item>;
  const amount = (name: string, label: string) => text(name, label, /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/);
  const integer = (name: string, label: string, required = true, max = 1000000) => <Form.Item name={name} label={label} normalize={value => value === "" || value === undefined ? null : /^\d+$/.test(String(value)) ? Number(value) : value}
    rules={[{ required }, { type: "integer", min: 1, max }]}><Input inputMode="numeric" disabled={locked} /></Form.Item>;
  const result = operation.receipt ? BenefitsReceiptSchema.parse(operation.receipt) : undefined;
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: sourceId ? "返回原规则" : "返回权益", slot: "navigation",
    to: sourceId ? destination("benefits-rule-detail", { enterpriseId, recordId: sourceId }) : destination("benefits-enterprise", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", intent: "review", execute: async () => { const value = await operation.reconcile(); editor.markClean(); return value; } });
  else if (result?.benefits.kind === "rule") actions.push({ id: "result", kind: "navigate", label: "查看保存结果", emphasis: "primary", to: destination("benefits-rule-detail", { enterpriseId, recordId: result.benefits.value.id }) });
  else if (!immutable) actions.push({ id: "save", kind: "save", label: "保存草稿", emphasis: "primary", form, onSave: editor.submit, permissions: permit("benefits:manage"), disabled: locked || !operation.ready });
  if (changed && sourceId && !operation.unknown && !operation.receipt) actions.push({ id: "current", kind: "navigate", label: "查看当前版本", to: destination("benefits-rule-detail", { enterpriseId, recordId: sourceId }) });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> actions={actions} title={`${!isNew ? "编辑" : sourceId ? "建立后继" : "新建"}${kind === "coupon" ? "企业优惠券" : "建议积分"}规则`}>
      {sourceId && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {changed && !result && <Alert type="warning" title="原权益规则已有新修订" description={`本页仍保留修订${previous!.revision}的输入；当前为修订${query.data!.revision}，请查看当前版本后重新办理。`} />}
      {result && <Alert type="success" title="权益草稿已保存，发布须另行确认" />}
      {operation.unknown && <Alert type="warning" title="提交结果待核对" description={`保留原操作号 ${operation.operationId}，不要重新提交。`} />}
      {Boolean(operation.failure || editor.error) && <Alert type="error" title="未保存本次规则" description={enterpriseOperationFailure(operation.failure || editor.error)} />}
      <FormSection title="规则身份及有效期">
        <Form.Item name="code" label="规则编码" rules={[{ required: true }, { pattern: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/ }]}><Input disabled={locked || Boolean(previous)} /></Form.Item>
        {text("name", "规则名称")}
        <Form.Item name="period" label="有效期间" rules={[{ required: true }]}><DatePicker.RangePicker showTime disabled={locked} /></Form.Item>
      </FormSection>
      {kind === "coupon" ? <><FormSection title="优惠和发行预算">
        <Form.Item name="discountKind" label="优惠类型" rules={[{ required: true }]}><Select disabled={locked} options={options({ fixed: "定额优惠", percentage: "按比例优惠" })} /></Form.Item>
        {discountKind === "fixed" ? amount("fixedAmount", "每券金额（元）") : discountKind === "percentage" ? <>{text("rate", "优惠比例", /^(0|1)(\.\d{1,6})?$/, "例如0.1表示减免10%，不是支付原价的10%。")}{amount("maximumAmount", "每券优惠上限（元）")}</> : null}
        {amount("minimumEligibleGross", "适用费用含税门槛（元）")}{amount("maximumBudget", "同规则累计发行预算（元）")}
        {integer("maximumIssues", "累计发行数量")}{integer("perCustomerLimit", "每客户累计限领")}
        <Form.Item name="stacking" label="叠加规则" rules={[{ required: true }]}><Select disabled={locked} options={options({ exclusive: "不能与其他券叠加", stackable: "允许与可叠加券共同使用" })} /></Form.Item>
        <Form.Item name="cancellationReturn" label="取消返还规则" rules={[{ required: true }]} extra="部分使用或部分退款不重新发整张券；已到期券不恢复。"><Select disabled={locked}
          options={options({ unspecified: "未约定，不自动返券", never: "取消不返券", full_unconsumed: "全部未消费且一次全额取消，可在原有效期内返券" })} /></Form.Item>
        <Form.Item name="claimable" label="允许客户自助领取" rules={[{ required: true }]}><Select disabled={locked} options={[{ value: true, label: "允许，在预算和每客限制内领取" }, { value: false, label: "仅企业发放或规则兑换" }]} /></Form.Item>
      </FormSection><FormSection title="适用范围">
        <Form.Item name="customerIds" label="适用客户" extra="留空表示本企业全部获权客户。"><BenefitsReferenceSelect enterpriseId={enterpriseId} kind="customer" disabled={locked} multiple /></Form.Item>
        <Form.Item name="routeIds" label="适用服务线路" extra="留空表示不限本企业线路。"><BenefitsReferenceSelect enterpriseId={enterpriseId} kind="route" disabled={locked} multiple /></Form.Item>
        <Form.Item name="chargeDefinitionIds" label="适用收费项" extra="留空表示本企业允许的全部销售费，不抵采购应付。"><BenefitsReferenceSelect enterpriseId={enterpriseId} kind="charge" disabled={locked} multiple /></Form.Item>
      </FormSection></> : <FormSection title="建议奖励及兑换">
        {text("suggestionPoints", "每个审核通过建议的奖励积分", /^(0|[1-9]\d{0,17})$/)}{text("maximumAwardPoints", "同规则累计可发行积分", /^(0|[1-9]\d{0,17})$/)}
        {integer("expiryDays", "积分有效天数（留空为无固定到期）", false, 36500)}
        <Form.List name="exchanges">{(fields, controls) => <>{fields.map(field => <FormSection key={field.key} title={`兑换项 ${field.name + 1}`}>
          <Form.Item name={[field.name, "couponRuleId"]} label="兑换企业券" rules={[{ required: true }]}><BenefitsReferenceSelect enterpriseId={enterpriseId} kind="coupon" disabled={locked} /></Form.Item>
          {text([field.name, "requiredPoints"], "所需积分", /^(0|[1-9]\d{0,17})$/)}
          <RepeaterFooter><RepeaterRemoveButton disabled={locked} onClick={() => controls.remove(field.name)}>移除此项</RepeaterRemoveButton></RepeaterFooter>
        </FormSection>)}<RepeaterAddButton disabled={locked || fields.length >= 100} onClick={() => controls.add()}>添加兑换券</RepeaterAddButton></>}</Form.List>
        <Alert type="info" title="积分只用于本企业权益" description="建议须经原业务审核；撤回已消费奖励登记待追回差额，不形成现金钱包或直接扣减运费。" />
      </FormSection>}
      <FormSection title="规则依据"><Form.Item name="evidence" label="发行、预算和变更依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item></FormSection>
    </CorePage></Form>;
}
