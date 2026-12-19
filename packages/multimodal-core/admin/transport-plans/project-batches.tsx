/** 原项目页内的批次整理字段；只提供已读本方节点选择，最终数量和保管关系由原服务重核。 */
import { Alert, Button, Form, Select } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import type { ProjectPosition } from "../../src/transport-plans/project-contracts";
import { quantityField, textField } from "./shared";
export function ProjectBatchFields({ positions, lines, disabled }: { positions: readonly ProjectPosition[];
  lines: readonly { lineId: string; title: string }[]; disabled: boolean }) {
  const choices = positions.map(value => ({ value: value.id,
    label: `${lines.find(line => line.lineId === value.lineId)?.title ?? "原货物"} · ${value.quantity} ${value.unit} · 批次 ${value.batchId}` }));
  return <><Alert type="info" title="只整理同节点、同来源的可用货物" description="各去向数量合计须等于领用量。预留和冻结保留；不同合同或交接来源沿原运单逐项分配。" />
    <FormSection title="原批次领用"><Form.List name="sources">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`来源 ${field.name + 1}`}>
      <Form.Item name={[field.name, "positionId"]} label="本方节点货物" rules={[{ required: true }]}><Select disabled={disabled} options={choices} /></Form.Item>
      {quantityField([field.name, "quantity"], "本次领用量", disabled)}<Button disabled={disabled} onClick={() => remove(field.name)}>移除来源</Button>
    </FormSection>)}<Button disabled={disabled || !choices.length || fields.length >= 100} onClick={() => add({ positionId: undefined, quantity: "" })}>增加来源批次</Button></>}</Form.List></FormSection>
    <FormSection title="拆合去向"><Form.List name="targets">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`去向 ${field.name + 1}`}>
      {textField([field.name, "title"], "新批次名称", 160, disabled)}{quantityField([field.name, "quantity"], "新批次数量", disabled)}
      <Button disabled={disabled} onClick={() => remove(field.name)}>移除去向</Button>
    </FormSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => add({ title: "", quantity: "" })}>增加去向批次</Button></>}</Form.List></FormSection></>;
}
