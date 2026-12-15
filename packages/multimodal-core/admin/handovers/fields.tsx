/** 输入保留原字符串数量和真实计量凭证；差异、余量、检验结论及累计量均由Core决定。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, DataTableText, Form, Input, QueryState, Select, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { SafetyRecordSchema } from "../../src/resource-safety/contracts";
import type { TransportReference } from "../../src/transport-resources/contracts";
import { columnRole, StatusPill, TabularText } from "../list-ui";
import { AssigneeSelect, SafetyReferenceSelect } from "../resource-safety/fields";
import { dateField, noteField, numericField, quantityField, textField } from "../transport-resources/fields";
import { cargoUnitOptions, conditions, differences, options, processes, useHandoverNavigation } from "./shared";
export { dateField, noteField, numericField, quantityField, textField, ReferenceSelect } from "../transport-resources/fields";
type Name = (string | number)[];
export const blankMeasurement = () => ({ gross: null, tare: null, net: null, volumeM3: null, weightUnit: "kg", source: "", externalReference: "", evidence: "" });
export function MeasurementFields({ name, disabled }: { name: Name; disabled: boolean }) {
  return <><Form.Item name={[...name, "weightUnit"]} label="实测重量单位" rules={[{ required: true }]}><Select disabled={disabled} options={options({ kg: "千克", tonne: "吨" })} /></Form.Item>
    {quantityField([...name, "gross"], "毛重", disabled)}{quantityField([...name, "tare"], "皮重", disabled)}{quantityField([...name, "net"], "净重", disabled)}{quantityField([...name, "volumeM3"], "体积（立方米）", disabled)}
    {dateField([...name, "measuredAt"], "实际计量时间", disabled)}{textField([...name, "source"], "计量来源", 160, disabled)}{textField([...name, "externalReference"], "原计量凭证号", 160, disabled)}{noteField([...name, "evidence"], "计量依据", disabled)}</>;
}
export function CargoFields({ disabled, measured = false, accepted = false, positions, onPosition }: { disabled: boolean; measured?: boolean; accepted?: boolean;
  positions?: readonly { id: string; revision: number; available: string }[]; onPosition?: (index: number, revision: number) => void }) {
  return <FormSection title={accepted ? "本次实际接收" : "本次货物"} description={accepted ? "逐来源填写本次实收和差异；未收量与破损隔离由原服务处理。" : "引用原货物位置及版本；数量按原计量单位填写。"}>
    <Form.List name="lines">{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`货物 ${item.name + 1}`}>
      {positions ? <Form.Item name={[item.name, "positionId"]} label="本运单当前可交位置" rules={[{ required: true }]}><Select disabled={disabled || accepted}
        options={positions.map(value => ({ value: value.id, label: `${value.id} · 可交 ${value.available}` }))}
        onChange={id => { const value = positions.find(row => row.id === id); if (value) onPosition?.(item.name, value.revision); }} /></Form.Item>
        : textField([item.name, "positionId"], "原货物位置", 36, disabled || accepted)}
      {!accepted && numericField([item.name, "expectedRevision"], "原位置版本", disabled || Boolean(positions))}
      {quantityField([item.name, accepted ? "acceptedQuantity" : "quantity"], accepted ? "本次实收量" : "本次交出或作业量", disabled)}
      {measured && <><Form.Item name={[item.name, accepted ? "difference" : "condition"]} label={accepted ? "差异类型" : "交出货况"} rules={[{ required: true }]}><Select disabled={disabled} options={options(accepted ? differences : conditions)} /></Form.Item>
        <MeasurementFields name={[item.name, "measurement"]} disabled={disabled} />{noteField([item.name, "evidence"], "本行实际依据", disabled)}</>}
      {!accepted && <Button disabled={disabled} onClick={() => remove(item.name)}>移除本行</Button>}
    </FormSection>)}{!accepted && <Button disabled={disabled || fields.length >= 100} onClick={() => add(measured ? { containerMarks: [], measurement: blankMeasurement(), condition: "needs_review" } : {})}>添加货物行</Button>}</>}</Form.List>
  </FormSection>;
}
export function CapacityFields({ name, disabled }: { name: Name; disabled: boolean }) {
  return <Form.List name={name}>{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`容量维度 ${item.name + 1}`}>
    <Form.Item name={[item.name, "unit"]} label="存储单位" rules={[{ required: true }]}><Select disabled={disabled} options={options({ tonne: "吨", m3: "立方米", teu: "标准箱位" })} /></Form.Item>
    {quantityField([item.name, "quantity"], "数量", disabled)}<Button disabled={disabled} onClick={() => remove(item.name)}>移除容量</Button>
  </FormSection>)}<Button disabled={disabled || fields.length >= 3} onClick={() => add({})}>添加存储维度</Button></>}</Form.List>;
}
export function StationFields({ disabled }: { disabled: boolean }) {
  return <><FormSection title="经营时间窗口"><Form.List name="windows">{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`经营窗口 ${item.name + 1}`}>
    {dateField([item.name, "from"], "开始", disabled)}{dateField([item.name, "until"], "结束", disabled)}<Button disabled={disabled} onClick={() => remove(item.name)}>移除窗口</Button></FormSection>)}
    <Button disabled={disabled || fields.length >= 366} onClick={() => add({})}>添加经营窗口</Button></>}</Form.List></FormSection>
    <FormSection title="存储能力"><CapacityFields name={["storage"]} disabled={disabled} /></FormSection>
    <FormSection title="小时处理能力"><Form.List name="handling">{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`工序能力 ${item.name + 1}`}>
      <Form.Item name={[item.name, "process"]} label="工序" rules={[{ required: true }]}><Select disabled={disabled} options={options(processes)} /></Form.Item><Form.Item name={[item.name, "unit"]} label="原货物单位" rules={[{ required: true }]}><Select disabled={disabled} options={cargoUnitOptions} /></Form.Item>
      {quantityField([item.name, "perHour"], "每小时可处理量", disabled)}<Button disabled={disabled} onClick={() => remove(item.name)}>移除能力</Button></FormSection>)}
      <Button disabled={disabled || fields.length >= 40} onClick={() => add({})}>添加工序能力</Button></>}</Form.List></FormSection></>;
}
export function StaffingFields({ enterpriseId, disabled }: { enterpriseId: string; disabled: boolean }) {
  return <><FormSection title="实际作业人员"><Form.List name="assignedUserIds">{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`人员 ${item.name + 1}`}><Form.Item name={item.name} label="指派成员" rules={[{ required: true }]}><AssigneeSelect enterpriseId={enterpriseId} disabled={disabled} /></Form.Item><Button disabled={disabled} onClick={() => remove(item.name)}>移除此人</Button></FormSection>)}<Button disabled={disabled || fields.length >= 50} onClick={() => add(undefined)}>添加作业人</Button></>}</Form.List></FormSection>
    {(["equipment", "training"] as const).map(name => <FormSection key={name} title={name === "equipment" ? "场站设备" : "安全培训"}><Form.List name={name}>{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`原版本 ${item.name + 1}`}><Form.Item name={item.name} label={name === "equipment" ? "设备" : "已记录培训"} rules={[{ required: true }]}><SafetyReferenceSelect enterpriseId={enterpriseId} kind={name} state={name === "training" ? "recorded" : "active"} disabled={disabled} /></Form.Item><Button disabled={disabled} onClick={() => remove(item.name)}>移除引用</Button></FormSection>)}<Button disabled={disabled || fields.length >= (name === "training" ? 100 : 50)} onClick={() => add(null)}>添加原版本</Button></>}</Form.List></FormSection>)}</>;
}
/** 检验选择沿MM18公共及本企业目录；只有准确的当前版本才能展示标准，不拿新标准冒充历史。 */
export function QualityStandardSelect({ enterpriseId, disabled, value, onChange }: { enterpriseId: string; disabled: boolean; value?: TransportReference | null; onChange?: (value: TransportReference | null) => void }) {
  const [scope, setScope] = useState<"public" | "enterprise">("public"), { request, queryKey } = useCoreRequest(), { can } = useHandoverNavigation();
  const allowed = can("resource-safety:read"), query = useQuery({ queryKey: [...queryKey, "handover-quality-standard", value?.id, value?.version], enabled: Boolean(value) && allowed, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const row = SafetyRecordSchema.parse(await request(`/resource-safety/${value!.id}`, { signal, responseFormat: "raw-json" }));
    if (row.id !== value!.id || row.revision !== value!.version || row.state !== "active" || row.data.kind !== "standard" || row.data.purpose !== "cargo_quality") throw new Error("所选版本不是当前有效货物检验标准，请重新核对");
    return row.data;
  } });
  if (!allowed) return <Alert type="info" title="缺少检验标准读取权限" description="保存原引用仍须服务端核当前标准；不能从其他主体借用资料。" />;
  return <><Select aria-label="检验标准目录" value={scope} disabled={disabled} options={[{ value: "public", label: "公共检验标准" }, { value: "enterprise", label: "本企业检验标准" }]} onChange={next => setScope(next)} />
    <SafetyReferenceSelect key={scope} enterpriseId={scope === "public" ? null : enterpriseId} kind="standard" value={value} onChange={onChange} disabled={disabled} />
    {value && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{query.data && !query.error && !query.isFetching && <>
      <p>原采样方法：{query.data.samplingMethod}</p><Table dataSource={query.data.criteria} rowKey="code" pagination={false} columns={[
        { title: "项目", key: "title", ...columnRole.primary(200), render: (_, row) => <DataTableText primary={row.title} secondary={row.code} /> },
        { title: "单位", dataIndex: "unit", ...columnRole.compact(80) },
        { title: "必检", key: "required", ...columnRole.status(84), render: (_, row) => <StatusPill tone={row.required ? "info" : "neutral"}>{row.required ? "必检" : "选检"}</StatusPill> },
        { title: "最少样本", dataIndex: "samplesRequired", ...columnRole.compact(88), render: value => <TabularText>{value}</TabularText> },
        { title: "标准原值", key: "value", ...columnRole.code(160), render: (_, row) => <TabularText>{row.valueType === "pass_fail" ? "人工通过 / 不通过" : `下限 ${row.minimum ?? "未设"} · 上限 ${row.maximum ?? "未设"}`}</TabularText> },
        { title: "检查方法", dataIndex: "method", ...columnRole.text(160) }
      ]} /></>}</QueryState>}
  </>;
}
export function ObservationFields({ disabled }: { disabled: boolean }) {
  return <FormSection title="实际检验样本" description="按原标准的项目编码和单位逐项登记。每行一个数值、pass、fail；未取得的样本填 ?。结论由原服务计算。"><Form.List name="observations">{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`项目 ${item.name + 1}`}>
    {textField([item.name, "code"], "标准项目编码", 64, disabled)}{textField([item.name, "unit"], "测量单位", 40, disabled)}
    <Form.Item name={[item.name, "values"]} label="原样本值" getValueProps={value => ({ value: Array.isArray(value) ? value.map(v => v ?? "?").join("\n") : "" })} getValueFromEvent={event => String(event.target.value).split("\n").map(v => v.trim()).filter(Boolean).map(v => v === "?" ? null : v)}><Input.TextArea disabled={disabled} /></Form.Item>
    {noteField([item.name, "evidence"], "采样依据", disabled)}<Button disabled={disabled} onClick={() => remove(item.name)}>移除样本组</Button></FormSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => add({ values: [] })}>添加样本组</Button></>}</Form.List></FormSection>;
}
