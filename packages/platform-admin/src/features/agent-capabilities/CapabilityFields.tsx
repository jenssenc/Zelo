/** 只呈现模板公开的收紧字段；强制策略只读，原人员和角色ID沿公共目录。 */
import type { SystemRoleRow, SystemUserRow } from "@rental-os/platform-contracts";
import { constrainCoreAiPreset, type CoreAiPreset, type CoreAiTenantConfiguration, type CoreAiTenantRestrictions } from "@rental-os/core-contracts/ai";
import { Form, FormSection, Input, Select, Switch } from "../../components/ui";
import { useLocale } from "../../app/locale";
import type { TemplateEntry } from "./client";

export type CapabilityValues = { enabled: boolean; users: string[]; roles: string[]; capabilities: string[]; modelPolicies: string[];
  resourceLimits: Record<string, number>; scopePolicies: string[]; requireApprovalFor: string[] };
const key = (ref: { id: string; version: string }) => `${ref.id}@${ref.version}`;
export function capabilityValues(template: CoreAiPreset, current?: CoreAiTenantConfiguration): CapabilityValues {
  const effective = constrainCoreAiPreset(template, current?.restrictions ?? {});
  return { enabled: current?.enabled ?? false, users: [...current?.assignees.users ?? []], roles: [...current?.assignees.roles ?? []],
    capabilities: effective.capabilities.map(key), modelPolicies: effective.modelPolicies, resourceLimits: effective.resourceLimits,
    scopePolicies: current?.restrictions.scopePolicies ?? [], requireApprovalFor: effective.requireApprovalFor.map(key) };
}
export function capabilityRestrictions(template: CoreAiPreset, values: CapabilityValues): CoreAiTenantRestrictions {
  const refs = (values: string[]) => values.map(value => {
    const found = template.capabilities.find(ref => key(ref) === value);
    if (!found) throw new Error("所选工具不属于当前模板");
    return found;
  });
  const all: CoreAiTenantRestrictions = { capabilities: refs(values.capabilities), modelPolicies: values.modelPolicies,
    resourceLimits: values.resourceLimits, scopePolicies: values.scopePolicies, requireApprovalFor: refs(values.requireApprovalFor) };
  const restrictions = Object.fromEntries(template.configurable.map(field => [field, all[field]]));
  constrainCoreAiPreset(template, restrictions);
  return restrictions;
}
export function CapabilityFields({ template, tools, users, roles, current, disabled }: {
  template: CoreAiPreset; tools: TemplateEntry["capabilities"]; users: SystemUserRow[]; roles: SystemRoleRow[];
  current?: CoreAiTenantConfiguration; disabled: boolean;
}) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const editable = (field: CoreAiPreset["configurable"][number]) => template.configurable.includes(field);
  const levels = { read: text("读取", "Read"), simulate: text("模拟", "Simulate"), draft: text("保存草稿", "Save draft"), commit: text("正式提交", "Commit") };
  const options = tools.map(tool => ({ value: key(tool), label: `${key(tool)} · ${levels[tool.effectLevel]}` }));
  const missing = (ids: string[], rows: { id: string }[]) => ids.filter(id => !rows.some(row => row.id === id))
    .map(id => ({ value: id, label: text("原分配对象已不可用", "Previous assignee unavailable"), disabled: true }));
  return <>
    <FormSection title={text("启用与人员分配", "Availability and assignments")}
      description={text("分配后仍须具备对应业务权限；未分配人员和角色时，无员工可使用。", "Assignments also require business permissions. Without assignees, no employee can use this capability.")}>
      <Form.Item name="enabled" label={text("启用此能力", "Enable capability")} valuePropName="checked"><Switch /></Form.Item>
      <Form.Item name="users" label={text("员工", "Employees")}><Select mode="multiple" showSearch={{ optionFilterProp: "label" }}
        options={[...users.map(user => ({ value: user.id, label: `${user.displayName} (${user.account})${user.isActive ? "" : text(" · 已停用", " · Disabled")}`,
          disabled: !user.isActive || user.isSaasAdmin === true })), ...missing(current?.assignees.users ?? [], users)]} /></Form.Item>
      <Form.Item name="roles" label={text("角色", "Roles")}><Select mode="multiple" showSearch={{ optionFilterProp: "label" }}
        options={[...roles.map(role => ({ value: role.id, label: `${role.name}${role.isActive ? "" : text(" · 已停用", " · Disabled")}`,
          disabled: !role.isActive })), ...missing(current?.assignees.roles ?? [], roles)]} /></Form.Item>
    </FormSection>
    <FormSection title={text("工具与模型范围", "Tools and model policies")}
      description={text("仅能选择模板内的项目；未开放的配置保持只读。", "Choose within the template. Settings not exposed by the template remain read-only.")}>
      <Form.Item name="capabilities" label={text("允许的工具版本", "Allowed tool versions")} rules={[{ validator: async (_, values: string[]) => {
        const missingRead = tools.find(tool => values?.includes(key(tool)) && tool.reconcileRead && !values.includes(key(tool.reconcileRead)));
        if (missingRead) throw new Error(text("保留写入工具时，须同时保留其原结果读取工具。", "Keep the original-result read tool when retaining its write tool."));
      } }]}><Select mode="multiple"
        disabled={disabled || !editable("capabilities")} options={options} /></Form.Item>
      <Form.Item name="modelPolicies" label={text("模型策略", "Model policies")}><Select mode="multiple"
        disabled={disabled || !editable("modelPolicies")} options={template.modelPolicies.map(value => ({ value, label: value }))} /></Form.Item>
    </FormSection>
    <FormSection title={text("数据范围与审批", "Scope and approval")}
      description={text("附加范围只会收紧数据访问，强制范围和审批始终保留。", "Additional policies narrow access. Mandatory scope and approval rules remain in effect.")}>
      <Form.Item label={text("强制范围策略", "Required scope policies")}><Select mode="multiple" disabled
        value={template.requiredScopePolicies} options={template.requiredScopePolicies.map(value => ({ value, label: value }))} /></Form.Item>
      <Form.Item name="scopePolicies" label={text("附加范围策略", "Additional scope policies")}><Select mode="multiple"
        disabled={disabled || !editable("scopePolicies")} options={template.optionalScopePolicies.map(value => ({ value, label: value }))} /></Form.Item>
      <Form.Item name="requireApprovalFor" label={text("必须审批的工具", "Tools requiring approval")}><Select mode="multiple"
        disabled={disabled || !editable("requireApprovalFor")} options={options.map(option => ({ ...option,
          disabled: template.requireApprovalFor.some(ref => key(ref) === option.value) }))} /></Form.Item>
    </FormSection>
    {Object.keys(template.resourceLimits).length > 0 && <FormSection title={text("资源上限", "Resource limits")}
      description={text("各项按原策略独立计量，不能高于模板上限。", "Each policy has its own unit. Limits cannot exceed the template.")}>
      {Object.entries(template.resourceLimits).map(([name, maximum]) => <Form.Item key={name} name={["resourceLimits", name]}
        label={`${name} · ${text("上限", "Maximum")} ${maximum}`} rules={[{ required: true }, { type: "integer", min: 0, max: maximum }]}
        getValueFromEvent={event => event.target.value === "" ? undefined : Number(event.target.value)}>
        <Input type="number" min={0} max={maximum} step={1} disabled={disabled || !editable("resourceLimits")} />
      </Form.Item>)}
    </FormSection>}
  </>;
}
