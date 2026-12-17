/** 官网表单使用公共适配控件；文件只提交原文件ID和版本，不接受下载地址或HTML。 */
import { Button, Form, Input, Select } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection } from "@rental-os/platform-admin/ui";
import dayjs, { type Dayjs } from "dayjs";
import { options } from "./shared";
type Name = (string | number)[];
export const field = (name: Name, label: string, max = 2000, multiline = false, required = true) => <Form.Item key={name.join(".")} name={name} label={label} rules={[{ required }, { max }]}>
  {multiline ? <Input.TextArea maxLength={max} /> : <Input maxLength={max} />}</Form.Item>;
export const choose = (name: Name, label: string, labels: Record<string, string>, multiple = false) => <Form.Item key={name.join(".")} name={name} label={label} rules={[{ required: true }]}>
  <Select options={options(labels)} mode={multiple ? "multiple" : undefined} /></Form.Item>;
export const bool = (name: Name, label: string) => <Form.Item key={name.join(".")} name={name} label={label} rules={[{ required: true }]}><Select options={[{ value: true, label: "是" }, { value: false, label: "否" }]} /></Form.Item>;
export const number = (name: Name, label: string) => <Form.Item key={name.join(".")} name={name} label={label} normalize={value => Number(value)} rules={[{ required: true }, { type: "integer", min: 0 }]}><Input type="number" min={0} /></Form.Item>;
export const timestamp = (name: Name, label: string, optional = false) => <Form.Item key={name.join(".")} name={name} label={label} rules={[{ required: !optional }]}
  getValueProps={value => ({ value: value ? dayjs(value as string) : null })} getValueFromEvent={(value: Dayjs | null) => value?.toISOString() ?? null}>
  <DatePicker showTime format="YYYY-MM-DD HH:mm" /></Form.Item>;
export const lines = (name: Name, label: string, required = true) => <Form.Item key={name.join(".")} name={name} label={label} extra="每行一项。" getValueProps={value => ({ value: Array.isArray(value) ? value.join("\n") : "" })}
  normalize={value => String(value).split("\n").map(item => item.trim()).filter(Boolean)} rules={[{ required }]}><Input.TextArea /></Form.Item>;
export function ContactFields({ name = ["data", "contact"], consent = true }: { name?: Name; consent?: boolean }) {
  return <>{field([...name, "name"], "联系人", 160)}{field([...name, "phone"], "电话", 80)}
    <Form.Item name={[...name, "email"]} label="邮箱" normalize={value => value || null} rules={[{ type: "email" }]}><Input /></Form.Item>
    {field([...name, "address"], "联系地址", 500)}{consent && field([...name, "publicationConsent"], "联系信息公开授权依据", 2000, true)}</>;
}
export function MediaFields({ name, label }: { name: Name; label: string }) {
  return <FormSection title={label}><Form.List name={name}>{(fields, { add, remove }) => <>{fields.map(item => <FormSection key={item.key} title={`文件 ${item.name + 1}`}>
    {field([item.name, "fileId"], "原文件标识", 191)}{field([item.name, "version"], "原文件版本", 100)}
    {choose([item.name, "kind"], "媒体类型", { image: "图片", video: "视频", chart: "图表", document: "文档" })}{field([item.name, "caption"], "说明", 300)}
    <Button danger onClick={() => remove(item.name)}>移除此文件</Button></FormSection>)}
    <Button onClick={() => add({ kind: "document", caption: "", fileId: "", version: "" })}>添加已上传文件</Button>
  </>}</Form.List></FormSection>;
}
