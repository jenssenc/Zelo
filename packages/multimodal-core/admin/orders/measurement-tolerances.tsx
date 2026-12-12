/** 原报价表单中的复磅约定；阈值由企业明确填写，条款随原报价由客户接受。 */
import { Button, Form, Input, Select } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { TransportQuantity } from "../../src/transport-resources/contracts";
import { noteField } from "./shared";

export function MeasurementToleranceFields({ cargo, disabled }: { cargo: readonly { lineId: string; title: string }[]; disabled: boolean }) {
  return <FormSection title="合同复磅约定"><p>净重差容差以原发货物净重为基数，按差额的绝对千分比核对。未约定的货物行保留待核。</p>
    <Form.List name={["terms", "measurementTolerances"]}>{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`货物复磅约定 ${field.name + 1}`}>
      <Form.Item name={[field.name, "lineId"]} label="本合同货物行" rules={[{ required: true }]}><Select disabled={disabled} options={cargo.map(value => ({ value: value.lineId, label: value.title }))} /></Form.Item>
      <Form.Item name={[field.name, "maximumDifference"]} label="最大净重差（‰）" rules={[{ required: true }, {
        validator: (_rule, value) => TransportQuantity.safeParse(value).success ? Promise.resolve() : Promise.reject(new Error("填写最多六位小数的非负千分比"))
      }]}><Input inputMode="decimal" disabled={disabled} /></Form.Item>
      {noteField([field.name, "evidence"], "测量口径与容差约定", disabled)}
      <Button disabled={disabled} onClick={() => remove(field.name)}>移除此条约定</Button>
    </FormSection>)}<Button disabled={disabled || fields.length >= cargo.length} onClick={() => add({ maximumDifference: "", evidence: "" })}>添加货物复磅约定</Button></>}</Form.List>
  </FormSection>;
}
