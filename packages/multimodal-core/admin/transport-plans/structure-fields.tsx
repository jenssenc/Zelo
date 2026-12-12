/** 普通计划与逆向提案复用原运输段及拆合表单；前序只提供已获权选择，服务端仍校验完整数量路径。 */
import { Button, Form, Input, Select } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import type { Order } from "../../src/orders/contracts";
import type { CargoLine, PlanFlow, PlanSegment } from "../../src/transport-plans/contracts";
import { CargoLinesEditor, dateField, modeLabels, noteField, options, ReferenceSelect, textField } from "./shared";

export function PlanStructureFields({ segments, flows, order, source, previousFlows = [], disabled }: { segments: readonly PlanSegment[]; flows: readonly PlanFlow[];
  order?: Order; source?: readonly (CargoLine & { title: string })[]; previousFlows?: readonly { id: string; title: string }[]; disabled: boolean }) {
  return <>
      <FormSection title="运输段"><Form.List name="segments">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`运输段 ${field.name + 1}`}>
        <Form.Item hidden name={[field.name, "id"]}><Input /></Form.Item>{textField([field.name, "title"], "段名称", 160, disabled)}
        <Form.Item name={[field.name, "from"]} label="起点节点版本" rules={[{ required: true }]}><ReferenceSelect kind="node" label="起点" disabled={disabled} /></Form.Item>
        <Form.Item name={[field.name, "to"]} label="终点节点版本" rules={[{ required: true }]}><ReferenceSelect kind="node" label="终点" disabled={disabled} /></Form.Item>
        <Form.Item name={[field.name, "mode"]} label="运输方式" rules={[{ required: true }]}><Select options={options(modeLabels)} disabled={disabled} /></Form.Item>
        {dateField([field.name, "departureFrom"], "预计最早出发", disabled)}{dateField([field.name, "departureUntil"], "预计最晚出发", disabled)}{dateField([field.name, "arrivalUntil"], "约定到达截止", disabled)}
        {noteField([field.name, "handlingEvidence"], "衔接与作业安排", disabled)}<Button disabled={disabled} onClick={() => remove(field.name)}>移除未执行段</Button>
      </FormSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => add({ id: crypto.randomUUID(), title: "", from: null, to: null, mode: "road", departureFrom: null, departureUntil: null, arrivalUntil: null, handlingEvidence: "" })}>添加运输段</Button></>}</Form.List></FormSection>
      <FormSection title="批次与拆合"><Form.List name="flows">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`计划批次 ${field.name + 1}`}>
        <Form.Item hidden name={[field.name, "id"]}><Input /></Form.Item>{textField([field.name, "title"], "批次名称", 160, disabled)}
        <Form.Item name={[field.name, "segmentId"]} label="执行运输段" rules={[{ required: true }]}><Select disabled={disabled} options={segments.map((segment, index) => ({ value: segment.id, label: segment.title || `运输段 ${index + 1}` }))} /></Form.Item>
        <Form.Item name={[field.name, "cargo"]} label="本批货物" rules={[{ required: true }]}><CargoLinesEditor order={order} source={source} disabled={disabled} /></Form.Item>
        <Form.List name={[field.name, "sources"]}>{(sources, controls) => <>{sources.map(sourceField => <FormSection key={sourceField.key} title={`前序来源 ${sourceField.name + 1}`}>
          <Form.Item name={[sourceField.name, "flowId"]} label="前序批次" rules={[{ required: true }]}><Select disabled={disabled} options={[...flows.filter(flow => flow.id !== flows[field.name]?.id), ...previousFlows].map((flow, index) => ({ value: flow.id, label: flow.title || `批次 ${index + 1}` }))} /></Form.Item>
          <Form.Item name={[sourceField.name, "cargo"]} label="从前序转入的数量" rules={[{ required: true }]}><CargoLinesEditor order={order} source={source} disabled={disabled} /></Form.Item>
          <Button disabled={disabled} onClick={() => controls.remove(sourceField.name)}>移除此来源</Button>
        </FormSection>)}<Button disabled={disabled || sources.length >= 100} onClick={() => controls.add({ flowId: undefined, cargo: [] })}>添加前序批次来源</Button></>}</Form.List>
        <Button disabled={disabled} onClick={() => remove(field.name)}>移除此计划批次</Button>
      </FormSection>)}<Button disabled={disabled || fields.length >= 500} onClick={() => add({ id: crypto.randomUUID(), title: "", segmentId: undefined, cargo: [], sources: [] })}>添加计划批次</Button></>}</Form.List></FormSection>
  </>;
}
