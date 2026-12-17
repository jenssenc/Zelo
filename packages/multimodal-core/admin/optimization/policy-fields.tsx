/** 普通政策表单逐项声明范围和限额；引用原目录，空值不被转换为无限、零价或自动批准。 */
import { Button, Form, Input, Select } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { AssigneeSelect } from "../resource-safety/fields";
import { ReferenceSelect, dateField, linesField, noteField, numericField, quantityField, textField } from "../transport-resources/fields";
import { modeLabels, options } from "../transport-resources/shared";
export const policyActionLabels = { "quote.issue": "正式对客报价", "order.accept": "本企业接单", "commission.accept": "接受本企业委托",
  "plan.confirm": "确认已获权计划", "waybill.create": "创建原运单", "waybill.assign": "分配原运单" };
export const policyStateLabels = { draft: "草稿", pending_review: "待审核", enabled: "已启用", paused: "已暂停", expired: "已到期", revoked: "已撤销" };
type Name = (string | number)[];
const field = (name: Name, label: string, disabled: boolean, labels: Record<string, string>, multiple = false) => <Form.Item name={name} label={label} rules={[{ required: true }]}>
  <Select disabled={disabled} mode={multiple ? "multiple" : undefined} options={options(labels)} /></Form.Item>;
const amount = (name: Name, label: string, disabled: boolean) => <Form.Item name={name} label={label} rules={[{ required: true }, { pattern: /^(0|[1-9]\d{0,23})\.\d{2}$/, message: "填写人民币金额，明确两位小数" }]}>
  <Input disabled={disabled} inputMode="decimal" /></Form.Item>;
export function PolicyLimitFields({ name, title, disabled }: { name: Name; title: string; disabled: boolean }) {
  return <FormSection title={title}>{amount([...name, "amount"], "金额上限（元）", disabled)}{quantityField([...name, "quantity"], "货量上限（所选单位）", disabled)}
    {numericField([...name, "count"], "次数／业务来源数上限", disabled)}</FormSection>;
}
export const policyDraftDefaults = { definition: { actions: [], triggerTypes: [], counterparties: [], routes: [], nodes: [], modes: [], cargoClasses: [], perAction: [], periods: [],
  pricing: { currency: "CNY", rules: { status: "required", rules: [] }, margin: { status: "required" } }, resources: { status: "required", resources: [], personnel: [], schedules: [] },
  hosting: { system: "core" }, notification: { status: "required" }, escalation: { on: [], pauseOn: [] } }, evidence: "" };
export function PolicyDefinitionFields({ form, enterpriseId, disabled }: { form: ReturnType<typeof Form.useForm<Record<string, unknown>>>[0]; enterpriseId: string; disabled: boolean }) {
  const resource = Form.useWatch(["definition", "resources", "status"], form), pricing = Form.useWatch(["definition", "pricing", "rules", "status"], form),
    margin = Form.useWatch(["definition", "pricing", "margin", "status"], form), hosting = Form.useWatch(["definition", "hosting", "system"], form), notification = Form.useWatch(["definition", "notification", "status"], form);
  const applicability = { required: "本业务适用，填写范围", not_applicable: "本业务不适用，说明依据" };
  return <>
    <FormSection title="政策与责任人">{textField(["definition", "name"], "政策名称", 160, disabled)}
      {dateField(["definition", "validFrom"], "有效开始", disabled)}{dateField(["definition", "validUntil"], "有效结束", disabled)}
      {textField(["definition", "timeZone"], "业务时区（如 Asia/Shanghai）", 100, disabled)}{numericField(["definition", "priority"], "匹配优先级（数值越高越优先）", disabled)}
      {field(["definition", "responsibilityRole"], "责任岗位", disabled, { administrator: "管理员", dispatch: "调度", operations: "运营" })}
      <Form.Item name={["definition", "responsibleUserId"]} label="责任人" rules={[{ required: true }]}><AssigneeSelect enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
      {field(["definition", "actions"], "允许自动动作", disabled, policyActionLabels, true)}
      {linesField(["definition", "triggerTypes"], "原触发事件类型（每行一项）", disabled)}{numericField(["definition", "maximumEventAgeMinutes"], "事件最大延迟（分钟）", disabled)}
    </FormSection>
    <FormSection title="客户和合作方白名单"><Form.List name={["definition", "counterparties"]}>{(rows, { add, remove }) => <>{rows.map(row => <FormSection key={row.key} title={`主体 ${row.name + 1}`}>
      {field([row.name, "kind"], "主体类型", disabled, { account: "客户账户", enterprise: "签约企业", party: "原客户／合作方" })}
      {textField([row.name, "id"], "原主体编号", 36, disabled)}<Button disabled={disabled} onClick={() => remove(row.name)}>移除此主体</Button>
    </FormSection>)}<Button disabled={disabled || rows.length >= 500} onClick={() => add({})}>添加已核主体</Button></>}</Form.List></FormSection>
    <FormSection title="线路、货物与时效">
      <Form.Item name={["definition", "routes"]} label="原企业服务线路版本" rules={[{ required: true }]}><ReferenceSelect kind="service_route" label="服务线路" enterpriseId={enterpriseId} multiple disabled={disabled} /></Form.Item>
      <Form.Item name={["definition", "nodes"]} label="允许节点版本" rules={[{ required: true }]}><ReferenceSelect kind="node" label="公共节点" multiple disabled={disabled} /></Form.Item>
      {field(["definition", "modes"], "运输方式", disabled, modeLabels, true)}{linesField(["definition", "cargoClasses"], "允许原货类（每行一项）", disabled)}
      {field(["definition", "quantityUnit"], "统一货量单位", disabled, { tonne: "吨", kg: "千克", m3: "立方米", piece: "件", container: "箱", vehicle: "车辆" })}
      {quantityField(["definition", "minimumQuantity"], "最少货量", disabled)}{quantityField(["definition", "maximumQuantity"], "最多货量", disabled)}
      {dateField(["definition", "serviceFrom"], "履约窗口开始", disabled)}{dateField(["definition", "serviceUntil"], "履约窗口结束", disabled)}{numericField(["definition", "maximumTransitMinutes"], "最长履约分钟", disabled)}
    </FormSection>
    <FormSection title="价格、税与毛利">
      {field(["definition", "pricing", "currency"], "币种", disabled, { CNY: "人民币" })}
      {amount(["definition", "pricing", "minimumAmount"], "允许金额下限", disabled)}{amount(["definition", "pricing", "maximumAmount"], "允许金额上限", disabled)}
      {field(["definition", "pricing", "rules", "status"], "原规则适用性", disabled, applicability)}
      {pricing === "not_applicable" ? noteField(["definition", "pricing", "rules", "evidence"], "不适用计费规则依据", disabled) : <Form.List name={["definition", "pricing", "rules", "rules"]}>{(rows, { add, remove }) => <>{rows.map(row => <FormSection key={row.key} title={`原规则 ${row.name + 1}`}>
        {field([row.name, "kind"], "规则职责", disabled, { price: "价格规则", tax: "税规则", benefit: "优惠规则" })}{textField([row.name, "id"], "已批准原规则编号", 36, disabled)}
        {numericField([row.name, "version"], "已批准原版本", disabled)}<Button disabled={disabled} onClick={() => remove(row.name)}>移除此规则</Button>
      </FormSection>)}<Button disabled={disabled || rows.length >= 50} onClick={() => add({})}>添加原规则</Button></>}</Form.List>}
      {field(["definition", "pricing", "margin", "status"], "最低毛利门槛", disabled, applicability)}
      {margin === "not_applicable" ? noteField(["definition", "pricing", "margin", "evidence"], "不适用毛利门槛依据", disabled)
        : numericField(["definition", "pricing", "margin", "minimumGrossMarginBps"], "最低毛利率（万分比，1000为10%）", disabled)}
    </FormSection>
    <FormSection title="单笔与累计额度" description="同一业务从报价到接单不重复扣总额；动作限额分别计算，未决在途跨周期保留。">
      <PolicyLimitFields name={["definition", "businessPerOrder"]} title="每个业务来源" disabled={disabled} /><PolicyLimitFields name={["definition", "businessPerPeriod"]} title="每周期业务累计" disabled={disabled} />
      <Form.List name={["definition", "perAction"]}>{(rows, { add, remove }) => <>{rows.map(row => <FormSection key={row.key} title={`动作限额 ${row.name + 1}`}>
        {field([row.name, "action"], "原动作", disabled, policyActionLabels)}<PolicyLimitFields name={[row.name, "perOrder"]} title="每业务来源动作上限" disabled={disabled} />
        <PolicyLimitFields name={[row.name, "perPeriod"]} title="每周期动作上限" disabled={disabled} /><Button disabled={disabled} onClick={() => remove(row.name)}>移除此动作额度</Button>
      </FormSection>)}<Button disabled={disabled || rows.length >= 6} onClick={() => add({})}>添加动作额度</Button></>}</Form.List>
      <Form.List name={["definition", "periods"]}>{(rows, { add, remove }) => <>{rows.map(row => <FormSection key={row.key} title={`累计周期 ${row.name + 1}`}>
        {dateField([row.name, "from"], "周期开始", disabled)}{dateField([row.name, "until"], "周期结束", disabled)}<Button disabled={disabled} onClick={() => remove(row.name)}>移除此周期</Button>
      </FormSection>)}<Button disabled={disabled || rows.length >= 366} onClick={() => add({})}>添加连续周期</Button></>}</Form.List>
    </FormSection>
    <FormSection title="资源、班期与人员">{field(["definition", "resources", "status"], "资源范围适用性", disabled, applicability)}
      {resource === "not_applicable" ? noteField(["definition", "resources", "evidence"], "不适用资源范围依据", disabled) : <>
        {(["resources", "personnel", "schedules"] as const).map(name => <Form.Item key={name} name={["definition", "resources", name]} label={{ resources: "原实体资源", personnel: "原驾驶员等人员资源", schedules: "原班期" }[name]}>
          <ReferenceSelect kind={name === "schedules" ? "schedule" : "resource"} label="已发布原资源" enterpriseId={enterpriseId} multiple disabled={disabled} />
        </Form.Item>)}
      </>}
    </FormSection>
    <FormSection title="主办系统与标准通知">{field(["definition", "hosting", "system"], "领域主办", disabled, { core: "本Core办理", tms: "已核TMS原命令" })}
      {hosting === "tms" && <>{textField(["definition", "hosting", "interfaceId"], "正式接口编号", 36, disabled)}{numericField(["definition", "hosting", "version"], "接口版本", disabled)}</>}
      {field(["definition", "notification", "status"], "标准业务通知", disabled, applicability)}{notification === "not_applicable" ? noteField(["definition", "notification", "evidence"], "不适用对外通知依据", disabled) : <>
        {textField(["definition", "notification", "templateId"], "原消息模板编号", 36, disabled)}{numericField(["definition", "notification", "version"], "模板版本", disabled)}
        {field(["definition", "notification", "audience"], "受众", disabled, { customer: "原客户", counterparty: "本次合作方", enterprise: "本企业" })}
        {field(["definition", "notification", "channel"], "已配置渠道", disabled, { in_app: "站内", sms: "短信", email: "邮件" })}
      </>}
    </FormSection>
    <FormSection title="异常接管及暂停"><Form.Item name={["definition", "escalation", "userId"]} label="接管人" rules={[{ required: true }]}><AssigneeSelect enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
      {field(["definition", "escalation", "on"], "转人工的情况", disabled, { unknown: "结果未知", scope_changed: "范围变化", quota_exceeded: "额度不足", source_unavailable: "来源缺失", safety_changed: "安全变化", authority_revoked: "授权撤销" }, true)}
      <Form.Item name={["definition", "escalation", "pauseOn"]} label="同时暂停新动作的情况"><Select disabled={disabled} mode="multiple" options={options({ unknown: "结果未知", scope_changed: "范围变化", quota_exceeded: "额度不足", source_unavailable: "来源缺失", safety_changed: "安全变化", authority_revoked: "授权撤销" })} /></Form.Item>
      {noteField(["definition", "escalation", "evidence"], "责任分派与升级依据", disabled)}
    </FormSection>
  </>;
}
export function PolicySampleFields({ disabled }: { disabled: boolean }) {
  return <Form.List name="samples">{(rows, { add, remove }) => <>{rows.map(row => <FormSection key={row.key} title={`真实样本 ${row.name + 1}`}>
    {field([row.name, "action"], "拟办理动作", disabled, policyActionLabels)}
    {field([row.name, "object", "kind"], "原业务对象", disabled, { inquiry: "询价", quote: "报价", order: "合同订单", commission: "委托", plan: "旧单计划", project_plan: "项目计划", waybill: "运单" })}
    {textField([row.name, "object", "id"], "原对象编号", 36, disabled)}{numericField([row.name, "object", "revision"], "原对象修订", disabled)}
    {textField([row.name, "eventId"], "原事件编号", 36, disabled)}<Button disabled={disabled} onClick={() => remove(row.name)}>移除本样本</Button>
  </FormSection>)}<Button disabled={disabled || rows.length >= 20} onClick={() => add({ object: {} })}>添加原样本</Button></>}</Form.List>;
}
