/** 只编辑明确登记的服务端引用与逐字段责任；不接收URL、凭据明文或自行计算业务结果。 */
import { Alert, Button, Form, Select } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import type { CarrierCapability, CarrierCatalog } from "../../../src/integrations/carriers/contracts";
import { AssigneeSelect } from "../../resource-safety/fields";
import { dateField, linesField, noteField, numericField, textField } from "../../transport-resources/fields";
import { directions, domains, options, sides } from "./shared";
import { CarrierContractScopeSelect, CarrierScopeSelect } from "./sources";
export { dateField, noteField, numericField, textField } from "../../transport-resources/fields";
type Reference = { id: string; version: number };
function StaticReference({ value, onChange, entries, disabled }: { value?: Reference | null; onChange?: (value: Reference | null) => void; entries: (Reference & { title: string })[]; disabled: boolean }) {
  const choices = entries.map(row => ({ value: JSON.stringify({ id: row.id, version: row.version }), label: `${row.title} · 版本 ${row.version}` })), key = value ? JSON.stringify(value) : undefined;
  if (key && !choices.some(row => row.value === key)) choices.push({ value: key, label: `已保存引用 · ${value!.id} · 版本 ${value!.version}（待复核）` });
  return <Select value={key} allowClear disabled={disabled} options={choices} onChange={next => onChange?.(next ? JSON.parse(next) as Reference : null)} />;
}
function CapabilityChoice({ value, onChange, entries, disabled }: { value?: CarrierCapability; onChange?: (value: CarrierCapability | undefined) => void; entries: CarrierCatalog["capabilities"]; disabled: boolean }) {
  const choices = entries.map(row => ({ value: `${row.operation}:${row.version}`, label: `${row.title} · v${row.version}${row.available ? "" : "（未接通）"}` })), key = value ? `${value.operation}:${value.version}` : undefined;
  if (key && !choices.some(row => row.value === key)) choices.push({ value: key, label: `${key}（已保存，待复核）` });
  return <><Select aria-label="业务能力与版本" value={key} disabled={disabled} options={choices} onChange={next => { const row = entries.find(item => `${item.operation}:${item.version}` === next); if (row) { const { title: _title, available: _available, ...cap } = row; onChange?.(cap); } }} />
    {value && <><p>{domains[value.domain]} · {value.kind === "command" ? "命令" : value.kind === "query" ? "查询" : "事件"}</p><Select aria-label="允许字段" mode="multiple" value={value.fields} disabled={disabled} options={(entries.find(row => `${row.operation}:${row.version}` === key)?.fields ?? value.fields).map(field => ({ value: field, label: field }))} onChange={fields => onChange?.({ ...value, fields })} /></>}
  </>;
}
function AuthorityGroup({ index, disabled }: { index: number; disabled: boolean }) {
  const form = Form.useFormInstance(), domain = Form.useWatch(["authorities", index, "domain"], form) as string | undefined, caps = Form.useWatch("capabilities", form) as CarrierCapability[] | undefined;
  const choices = (caps ?? []).filter(Boolean).filter(cap => cap.domain === domain);
  return <><Form.Item name={[index, "domain"]} label="业务领域" rules={[{ required: true }]}><Select disabled={disabled} options={options(domains)} /></Form.Item>
    <Form.Item name={[index, "mode"]} label="主办方式" rules={[{ required: true }]}><Select disabled={disabled} options={options({ ...sides, cooperative: "分领域／字段协同" })} /></Form.Item>
    <Form.List name={[index, "rules"]}>{(rows, { add, remove }) => <>{rows.map(row => <FormSection key={row.key} title={`动作责任 ${row.name + 1}`}>
      <Form.Item name={[row.name, "operation"]} label="原动作" rules={[{ required: true }]}><Select disabled={disabled} options={choices.map(cap => ({ value: cap.operation, label: `${cap.operation} · v${cap.version}` }))} /></Form.Item>
      {linesField([row.name, "fields"], "本组责任字段（每行一项）", disabled)}
      {(["authority", "creates", "approves", "confirms", "corrects"] as const).map(name => <Form.Item key={name} name={[row.name, name]} label={{ authority: "数据主办", creates: "创建责任", approves: "审批责任", confirms: "确认责任", corrects: "纠错责任" }[name]} rules={[{ required: true }]}><Select disabled={disabled} options={options(sides)} /></Form.Item>)}
      <Form.Item name={[row.name, "platformAccess"]} label="平台办理方式" rules={[{ required: true }]}><Select disabled={disabled} options={options({ edit: "在原领域编辑", read_only: "只读", request: "向主办方申请" })} /></Form.Item>
      {noteField([row.name, "evidence"], "双方责任依据", disabled)}<Button disabled={disabled} onClick={() => remove(row.name)}>移除此责任组</Button>
    </FormSection>)}<Button disabled={disabled || rows.length >= 100} onClick={() => add({ fields: [] })}>添加动作责任</Button></>}</Form.List>
  </>;
}
export function ConnectionFields({ enterpriseId, catalog, disabled }: { enterpriseId: string; catalog: CarrierCatalog; disabled: boolean }) {
  return <><FormSection title="连接和责任人">
    {textField(["name"], "连接名称", 160, disabled)}{textField(["provider"], "系统提供方", 160, disabled)}{textField(["sourceSystem"], "来源系统标识", 128, disabled)}
    <Form.Item name="environment" label="环境" rules={[{ required: true }]}><Select disabled={disabled} options={options({ test: "测试环境", production: "正式环境" })} /></Form.Item>
    <Form.Item name="direction" label="交换方向" rules={[{ required: true }]}><Select disabled={disabled} options={options(directions)} /></Form.Item>
    {textField(["apiVersion"], "双方API版本", 160, disabled)}{numericField(["mappingVersion"], "对象映射协议版本", disabled)}
    <Form.Item name="ownerUserId" label="当前企业责任人" rules={[{ required: true }]}><AssigneeSelect enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
    {noteField(["stopPlan"], "停用及人工接续方案", disabled)}{noteField(["evidence"], "本次登记依据", disabled)}
  </FormSection><FormSection title="已登记的身份和目标" description="只保存服务端引用；未配置的项目可先留空保存草稿，启用须通过真实核验。">
    <Form.Item name="serviceIdentityId" label="原服务身份"><Select disabled={disabled} allowClear options={catalog.serviceIdentities.map(row => ({ value: row.id, label: row.name }))} /></Form.Item>
    <Form.Item name="target" label="静态出站目标"><StaticReference entries={catalog.targets} disabled={disabled} /></Form.Item>
    <Form.Item name="credentialReference" label="本企业出站授权引用"><StaticReference entries={catalog.credentials} disabled={disabled} /></Form.Item>
    <Form.Item name="callbackPolicy" label="入站回调验证策略"><StaticReference entries={catalog.callbackPolicies} disabled={disabled} /></Form.Item>
    {numericField(["timeoutSeconds"], "单次请求超时（秒）", disabled)}{numericField(["perMinute"], "每分钟允许请求数", disabled)}{dateField(["historyFrom"], "允许历史起点", disabled, false)}
  </FormSection><FormSection title="业务范围" description="方向不授予业务权；选择范围仍须原企业、合同和客户关系逐次复权。">
    <Form.Item name={["scope", "mode"]} label="范围方式" rules={[{ required: true }]}><Select disabled={disabled} options={options({ selected: "仅选定业务范围", enterprise: "企业范围（须明确授权）" })} /></Form.Item>
    <Form.Item name={["scope", "customers"]} label="本企业原客户"><CarrierScopeSelect enterpriseId={enterpriseId} kind="customer" disabled={disabled} /></Form.Item>
    <Form.Item name={["scope", "projects"]} label="本方合同关联项目"><CarrierScopeSelect enterpriseId={enterpriseId} kind="project" disabled={disabled} /></Form.Item>
    <Form.Item name={["scope", "contracts"]} label="原合同范围"><CarrierContractScopeSelect enterpriseId={enterpriseId} disabled={disabled} /></Form.Item>
  </FormSection><FormSection title="允许能力与字段" description="按原静态目录选择准确版本；没有真实实现的能力保持未接通。">
    {!catalog.capabilities.length && <Alert type="info" title="当前尚未登记业务能力" description="可先保存连接资料；业务继续沿本平台原人工入口办理。" />}
    <Form.List name="capabilities">{(rows, { add, remove }) => <>{rows.map(row => <FormSection key={row.key} title={`业务能力 ${row.name + 1}`}><Form.Item name={row.name} label="原能力" rules={[{ required: true }]}><CapabilityChoice entries={catalog.capabilities} disabled={disabled} /></Form.Item><Button disabled={disabled} onClick={() => remove(row.name)}>移除此能力</Button></FormSection>)}<Button disabled={disabled || !catalog.capabilities.length || rows.length >= 100} onClick={() => add(undefined)}>添加业务能力</Button></>}</Form.List>
  </FormSection><FormSection title="逐领域主办与责任" description="同一动作可按不同字段分组，字段不能交叉主办；资金、税票和确认仍受原审批约束。"><Form.List name="authorities">{(rows, { add, remove }) => <>{rows.map(row => <FormSection key={row.key} title={`领域 ${row.name + 1}`}><AuthorityGroup index={row.name} disabled={disabled} /><Button disabled={disabled} onClick={() => remove(row.name)}>移除此领域</Button></FormSection>)}<Button disabled={disabled || rows.length >= 12} onClick={() => add({ rules: [] })}>添加主办领域</Button></>}</Form.List></FormSection></>;
}
