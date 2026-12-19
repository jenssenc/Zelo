/** 逆向方案沿原Form、公共节点及批次编辑器；只准备本合同企业的自营安排，实际接回另行登记。 */
import { Button, Form, Input, ListSection, Select, Table } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { compare, decimal, exact } from "../../src/billing/decimal";
import { TransportQuantity } from "../../src/transport-resources/contracts";
import type { CargoLine, PlanFlow, PlanSegment } from "../../src/transport-plans/contracts";
import { quantity, sumQuantity } from "../../src/transport-plans/rules";
import type { ReverseTransportArrangement } from "../../src/exceptions/reverse-arrangement-contracts";
import type { DispositionOptionsSchema } from "../../src/exceptions/contracts";
import type { z } from "zod";
import { CargoLinesEditor } from "../transport-plans/shared";
import { at, modeLabels, options } from "../transport-resources/shared";
import { dateField, noteField, ReferenceSelect, textField } from "../transport-resources/fields";

type Values = Record<string, unknown>;
export function ReverseArrangementFields({ form, positions, disabled, fixedLines, retained = false }: {
  form: ReturnType<typeof Form.useForm<Values>>[0]; positions: z.infer<typeof DispositionOptionsSchema>["positions"]; disabled: boolean;
  fixedLines?: Array<{ positionId: string; quantity: string }>; retained?: boolean;
}) {
  const segments = (Form.useWatch(["reverseArrangement", "segments"], form) ?? []) as PlanSegment[],
    flows = (Form.useWatch(["reverseArrangement", "flows"], form) ?? []) as PlanFlow[],
    watched = (Form.useWatch("lines", form) ?? []) as Array<{ positionId?: string; quantity?: string }>, selected = fixedLines ?? watched;
  const seen = new Set<string>(), amounts = selected.flatMap(line => {
    const position = positions.find(position => position.id === line.positionId), amount = TransportQuantity.safeParse(line.quantity);
    if (!position || seen.has(position.id) || (retained ? position.location.kind !== "waybill" || position.location.phase !== "arrived" : position.location.kind !== "delivered") || !amount.success
      || compare(decimal(amount.data), exact(0n)) <= 0 || compare(decimal(amount.data), decimal(position.quantity)) > 0) return [];
    seen.add(position.id); return [{ lineId: position.lineId, unit: position.unit, quantity: amount.data, title: position.title }];
  });
  const cargo: Array<CargoLine & { title: string }> = [...new Set(amounts.map(line => line.lineId))].map(lineId => {
    const lines = amounts.filter(line => line.lineId === lineId);
    return { lineId, unit: lines[0].unit, title: lines[0].title, quantity: quantity(sumQuantity(lines, line => line.quantity)) };
  });
  return <>
    <ListSection title="逆向接回与最终接收">
      <RecordFacts items={[{ key: "carrier", label: "承运安排", value: "本合同企业自营" }]} />
      {textField(["reverseArrangement", "pickupSignerName"], "本次交货人", 160, disabled)}
      {noteField(["reverseArrangement", "pickupAuthorityEvidence"], "交货人授权依据", disabled)}
      <Form.Item name={["reverseArrangement", "receiver", "node"]} label="最终接收节点" rules={[{ required: true }]}><ReferenceSelect kind="node" label="逆向最终接收地" disabled={disabled} /></Form.Item>
      {textField(["reverseArrangement", "receiver", "name"], "最终接收人", 160, disabled)}
      {noteField(["reverseArrangement", "receiver", "authorityEvidence"], "最终接收人授权依据", disabled)}
      <Form.Item name={["reverseArrangement", "fees", "payer"]} label="退运费用承担方" rules={[{ required: true }]}><Select disabled={disabled}
        options={[{ value: "customer", label: "本合同客户" }, { value: "contract_carrier", label: "本合同责任企业" }]} /></Form.Item>
      {noteField(["reverseArrangement", "fees", "basis"], "费用承担及计费依据", disabled)}
    </ListSection>
    <FormSection title="逆向运输路径"><Form.List name={["reverseArrangement", "segments"]}>{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`逆向运输段 ${field.name + 1}`}>
      <Form.Item hidden name={[field.name, "id"]}><Input /></Form.Item>{textField([field.name, "title"], "段名称", 160, disabled)}
      <Form.Item name={[field.name, "from"]} label="起点节点" rules={[{ required: true }]}><ReferenceSelect kind="node" label="逆向起点" disabled={disabled} /></Form.Item>
      <Form.Item name={[field.name, "to"]} label="终点节点" rules={[{ required: true }]}><ReferenceSelect kind="node" label="逆向终点" disabled={disabled} /></Form.Item>
      <Form.Item name={[field.name, "mode"]} label="运输方式" rules={[{ required: true }]}><Select disabled={disabled} options={options(modeLabels)} /></Form.Item>
      {dateField([field.name, "departureFrom"], "最早接回或出发时间", disabled)}{dateField([field.name, "departureUntil"], "最晚接回或出发时间", disabled)}
      {dateField([field.name, "arrivalUntil"], "到达截止时间", disabled)}{noteField([field.name, "handlingEvidence"], "衔接与保管安排", disabled)}
      <Button disabled={disabled} onClick={() => remove(field.name)}>移除本段</Button>
    </FormSection>)}<Button disabled={disabled || fields.length >= 100} onClick={() => add({ id: crypto.randomUUID(), title: "", from: null, to: null, mode: "road",
      departureFrom: null, departureUntil: null, arrivalUntil: null, handlingEvidence: "" })}>添加逆向运输段</Button></>}</Form.List></FormSection>
    <FormSection title="逆向批次及原货物来源"><Form.List name={["reverseArrangement", "flows"]}>{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`逆向批次 ${field.name + 1}`}>
      <Form.Item hidden name={[field.name, "id"]}><Input /></Form.Item>{textField([field.name, "title"], "批次名称", 160, disabled)}
      <Form.Item name={[field.name, "segmentId"]} label="运输段" rules={[{ required: true }]}><Select disabled={disabled}
        options={segments.map((segment, index) => ({ value: segment.id, label: segment.title || `运输段 ${index + 1}` }))} /></Form.Item>
      <Form.Item name={[field.name, "cargo"]} label={retained ? "本批原站退运货物" : "本批接回货物"} rules={[{ required: true }]}><CargoLinesEditor source={cargo} disabled={disabled} /></Form.Item>
      <Form.List name={[field.name, "sources"]}>{(sources, controls) => <>{sources.map(source => <FormSection key={source.key} title={`前序逆向来源 ${source.name + 1}`}>
        <Form.Item name={[source.name, "flowId"]} label="前序批次" rules={[{ required: true }]}><Select disabled={disabled}
          options={flows.filter(flow => flow.id !== flows[field.name]?.id).map((flow, index) => ({ value: flow.id, label: flow.title || `批次 ${index + 1}` }))} /></Form.Item>
        <Form.Item name={[source.name, "cargo"]} label="从前序转入数量" rules={[{ required: true }]}><CargoLinesEditor source={cargo} disabled={disabled} /></Form.Item>
        <Button disabled={disabled} onClick={() => controls.remove(source.name)}>移除此来源</Button>
      </FormSection>)}<Button disabled={disabled || sources.length >= 100} onClick={() => controls.add({ flowId: undefined, cargo: [] })}>添加前序批次</Button></>}</Form.List>
      <Button disabled={disabled} onClick={() => remove(field.name)}>移除此批次</Button>
    </FormSection>)}<Button disabled={disabled || fields.length >= 500} onClick={() => add({ id: crypto.randomUUID(), title: "", segmentId: undefined, cargo: [], sources: [] })}>添加逆向批次</Button></>}</Form.List></FormSection>
  </>;
}
export function ReverseArrangementFacts({ arrangement }: { arrangement: ReverseTransportArrangement }) {
  const node = (reference: { id: string; version: number }) => {
    const source = arrangement.nodes.find(node => node.reference.id === reference.id && node.reference.version === reference.version);
    return source ? `${source.title} · ${source.address}` : "原节点资料缺失";
  };
  return <ListSection title="原逆向运输安排"><RecordFacts items={[
    { key: "carrier", label: "逆向承运企业", value: arrangement.carrier.legalName },
    { key: "pickup", label: arrangement.source.lines[0]?.uncollectedOrigin ? "原站卸货地点" : "接回地点", value: node(arrangement.source.pickupNode), wide: true },
    { key: "pickupSigner", label: "交货人", value: arrangement.pickupSignerName }, { key: "pickupAuthority", label: "交货授权", value: arrangement.pickupAuthorityEvidence, wide: true },
    { key: "receiver", label: "最终接收人", value: arrangement.receiver.name }, { key: "destination", label: "最终接收地", value: node(arrangement.receiver.node), wide: true },
    { key: "receiverAuthority", label: "接收授权", value: arrangement.receiver.authorityEvidence, wide: true },
    { key: "payer", label: "退运费用承担", value: arrangement.fees.payer === "customer" ? "本合同客户" : "本合同责任企业" },
    { key: "fees", label: "费用依据", value: arrangement.fees.basis, wide: true }
  ]} /><Table rowKey="id" dataSource={arrangement.segments} pagination={false} columns={[
    { title: "运输段", dataIndex: "title" }, { title: "方式", key: "mode", render: (_, segment) => modeLabels[segment.mode] },
    { title: "路径", key: "nodes", render: (_, segment) => `${node(segment.from)} → ${node(segment.to)}` },
    { title: "起运窗口", key: "window", render: (_, segment) => `${at(segment.departureFrom)} → ${at(segment.departureUntil)}` },
    { title: "到达截止", key: "arrival", render: (_, segment) => at(segment.arrivalUntil) }
  ]} /><Table rowKey="id" dataSource={arrangement.flows} pagination={false} columns={[
    { title: "逆向批次", dataIndex: "title" }, { title: "运输段", key: "segment", render: (_, flow) => arrangement.segments.find(segment => segment.id === flow.segmentId)?.title },
    { title: "本批数量", key: "quantity", render: (_, flow) => flow.cargo.map(line => `${line.quantity} ${line.unit}`).join("、") },
    { title: "前序来源", key: "source", render: (_, flow) => flow.sources.length ? flow.sources.map(source => arrangement.flows.find(flow => flow.id === source.flowId)?.title ?? "原来源缺失").join("、") : arrangement.source.lines[0]?.uncollectedOrigin ? "未交付原站卸货量" : "原签收接回量" }
  ]} /></ListSection>;
}
