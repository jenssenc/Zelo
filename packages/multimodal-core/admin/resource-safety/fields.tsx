/** 安全资料选择保留原版本；数值和样本只准备输入，检查结论由原服务计算。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Form, Input, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { EnterpriseMembers } from "@rental-os/multimodal-core/contracts";
import { SafetyPage, type SafetyKind, type SafetyRecord, type SafetyTarget } from "../../src/resource-safety/contracts";
import type { TransportReference } from "../../src/transport-resources/contracts";
import { InlineControls, RepeaterAddButton, RepeaterFooter, RepeaterRemoveButton } from "../list-ui";
import { ReferenceSelect, noteField, numericField, textField } from "../transport-resources/fields";
import { options, useSafetyNavigation } from "./shared";

export function SafetyReferenceSelect({ value, onChange, enterpriseId, kind, state = "active", disabled, onSelected }: {
  value?: TransportReference | null; onChange?: (value: TransportReference | null) => void; enterpriseId: string | null;
  kind: SafetyKind; state?: "active" | "recorded"; disabled?: boolean; onSelected?: (record: SafetyRecord) => void;
}) {
  const { request, queryKey } = useCoreRequest(), [search, setSearch] = useState(""), [offset, setOffset] = useState(0);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "safety-reference", enterpriseId, kind, state, search, offset], queryFn: async ({ signal }) => SafetyPage.parse(await request("/resource-safety-pages",
    { params: { enterpriseId: enterpriseId ?? undefined, kind, state, search, offset, limit: 20 }, signal })) });
  const choices = (query.error ? [] : query.data?.rows ?? []).map(row => ({ value: `${row.id}:${row.revision}`, label: `${row.title} · 版本 ${row.revision}` })), selected = value ? `${value.id}:${value.version}` : undefined;
  if (selected && !choices.some(choice => choice.value === selected)) choices.push({ value: selected, label: `已保存引用 · ${selected}` });
  return <><InlineControls><Input value={search} aria-label="搜索安全资料" placeholder="按名称搜索" disabled={disabled} onChange={event => { setSearch(event.target.value); setOffset(0); }} />
    <Select value={selected} disabled={disabled || Boolean(query.error)} options={choices} allowClear onChange={(next: string | undefined) => {
      if (!next) { onChange?.(null); return; } const [id, version] = next.split(":"); onChange?.({ id, version: Number(version) });
      const record = query.data?.rows.find(row => row.id === id && row.revision === Number(version)); if (record) onSelected?.(record);
    }} />
    <Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页</Button><Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页</Button></InlineControls>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState></>;
}
export function SafetyTargetSelect({ value, onChange, enterpriseId, disabled }: { value?: SafetyTarget | null; onChange?: (value: unknown) => void; enterpriseId: string | null; disabled?: boolean }) {
  const kind = value?.kind ?? "transport";
  return <InlineControls><Select aria-label="安全对象类别" value={kind} disabled={disabled} options={options({ transport: enterpriseId ? "运输资源" : "公共场站", equipment: "场站设备" })}
    onChange={next => onChange?.({ kind: next, reference: null })} />
    {kind === "transport" ? <ReferenceSelect value={value?.reference} kind={enterpriseId ? "resource" : "node"} enterpriseId={enterpriseId ?? undefined} label="安全对象" disabled={disabled}
      onChange={reference => onChange?.({ kind, reference })} /> : <SafetyReferenceSelect value={value?.reference} kind="equipment" enterpriseId={enterpriseId} disabled={disabled}
      onChange={reference => onChange?.({ kind, reference })} />}</InlineControls>;
}
export function AssigneeSelect({ value, onChange, enterpriseId, disabled }: { value?: string; onChange?: (value: string) => void; enterpriseId: string | null; disabled?: boolean }) {
  const { request, queryKey } = useCoreRequest(), { can } = useSafetyNavigation(), session = useCoreSession();
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "safety-assignees", enterpriseId], enabled: Boolean(enterpriseId && can("members:read")),
    queryFn: async ({ signal }) => EnterpriseMembers.parse(await request(`/enterprises/${enterpriseId}/members`, { signal })) });
  const choices = (query.error ? [] : query.data ?? []).filter(row => row.active).map(row => ({ value: row.userId, label: `${row.userId} · ${row.role}` }));
  const currentUserId = session.data?.subjectId;
  if (currentUserId && !choices.some(choice => choice.value === currentUserId)) choices.unshift({ value: currentUserId, label: "当前办理人" });
  if (value && !choices.some(choice => choice.value === value)) choices.push({ value, label: `原负责人 · ${value}` });
  return <><Select value={value} disabled={disabled || Boolean(query.error)} options={choices} onChange={onChange} />
    {query.error && <QueryState loading={false} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}</>;
}
const signed = (name: (string | number)[], label: string, disabled: boolean) => <Form.Item key={name.join(".")} name={name} label={label}
  normalize={value => value === "" || value === undefined ? null : value} rules={[{ pattern: /^-?(0|[1-9]\d{0,11})(\.\d{1,6})?$/, message: "填写最多六位小数；无此界限留空" }]}><Input disabled={disabled} inputMode="decimal" /></Form.Item>;
export function CriteriaFields({ disabled }: { disabled: boolean }) {
  return <FormSection title="检验项目与阈值"><Form.List name={["data", "criteria"]}>{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`项目 ${field.name + 1}`}>
    {textField([field.name, "code"], "项目编码", 64, disabled)}{textField([field.name, "title"], "项目名称", 160, disabled)}
    <Form.Item name={[field.name, "valueType"]} label="值类型" rules={[{ required: true }]}><Select disabled={disabled} options={options({ decimal: "数值测量", pass_fail: "人工通过／不通过" })} /></Form.Item>
    {textField([field.name, "unit"], "测量单位或判定单位", 40, disabled)}{signed([field.name, "minimum"], "最低合格值", disabled)}{signed([field.name, "maximum"], "最高合格值", disabled)}
    <Form.Item name={[field.name, "required"]} label="必检项目" rules={[{ required: true }]}><Select disabled={disabled} options={[{ value: true, label: "是" }, { value: false, label: "选检，缺样不标通过" }]} /></Form.Item>
    {numericField([field.name, "samplesRequired"], "最少有效样本数", disabled)}{textField([field.name, "method"], "检查方法及条件", 1000, disabled)}
    <RepeaterFooter><RepeaterRemoveButton disabled={disabled} onClick={() => remove(field.name)}>移除本项目</RepeaterRemoveButton></RepeaterFooter>
  </FormSection>)}<RepeaterAddButton disabled={disabled || fields.length >= 100} onClick={() => add({ code: "", title: "", valueType: "decimal", unit: "", minimum: null, maximum: null, required: true, samplesRequired: 1, method: "" })}>添加检验项目</RepeaterAddButton></>}</Form.List></FormSection>;
}
export function ObservationFields({ disabled }: { disabled: boolean }) {
  return <FormSection title="真实检验值" description="按原标准编码及单位逐项登记。每行一个样本：数值、pass、fail，未取得填 ?；服务端按原标准判定。">
    <Form.List name={["data", "observations"]}>{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`样本组 ${field.name + 1}`}>
      {textField([field.name, "code"], "原标准项目编码", 64, disabled)}{textField([field.name, "unit"], "实际测量单位", 40, disabled)}
      <Form.Item name={[field.name, "values"]} label="逐个样本值" getValueProps={value => ({ value: Array.isArray(value) ? value.map(item => item ?? "?").join("\n") : "" })}
        getValueFromEvent={event => String(event.target.value).split("\n").map(value => value.trim()).filter(Boolean).map(value => value === "?" ? null : value)}><Input.TextArea disabled={disabled} /></Form.Item>
      {noteField([field.name, "evidence"], "采样与检验凭证", disabled)}
      <RepeaterFooter><RepeaterRemoveButton disabled={disabled} onClick={() => remove(field.name)}>移除本样本组</RepeaterRemoveButton></RepeaterFooter>
    </FormSection>)}<RepeaterAddButton disabled={disabled || fields.length >= 100} onClick={() => add({ code: "", unit: "", values: [], evidence: "" })}>添加样本组</RepeaterAddButton></>}</Form.List>
  </FormSection>;
}
