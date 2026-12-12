/** 红冲行沿当前已读原蓝票分配选择；数量和金额只展示，实际红冲额由原额度与保存服务核定。 */
import { Form, Input, Select, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import type { InvoiceRedRequestSource } from "./red-request";

export function InvoiceRedRequestLine({ source, line, disabled, onSelect }: {
  source: InvoiceRedRequestSource | undefined; line: number; disabled: boolean;
  onSelect(value: { chargeId: string; originalAllocationId: string }): void;
}) {
  const form = Form.useFormInstance(), session = useCoreSession(), id = Form.useWatch(["lines", line, "originalAllocationId"], form);
  const readable = source && source.book.tenantId === session.data?.tenantId ? source : undefined;
  const selected = readable?.allocations.find(value => value.id === id), locked = disabled || !readable;
  return <>
    <Form.Item name={[line, "originalAllocationId"]} label="原蓝票费用分配" rules={[{ required: true }]}>
      <Select disabled={locked} options={readable?.allocations.map(value => ({ value: value.id,
        label: `${value.documentLineId} · ${value.basis.serviceName} · 费用 ${value.chargeId} · 原含税 CNY ${value.amounts.gross}` })) ?? []}
        onChange={value => {
          const original = readable?.allocations.find(item => item.id === value);
          if (locked || !original || !session.isCurrent("multimodal")) throw new Error("原蓝票分配已变化，请重新读取");
          onSelect({ chargeId: original.chargeId, originalAllocationId: original.id });
        }} />
    </Form.Item>
    <Form.Item name={[line, "chargeId"]} hidden rules={[{ required: true }]}><Input readOnly /></Form.Item>
    {selected && <RecordFacts items={[
      { key: "charge", label: "原费用", value: selected.chargeId },
      { key: "allocation", label: "原分配", value: selected.id },
      { key: "net", label: "原蓝票分配未税额", value: `CNY ${selected.amounts.net}` },
      { key: "tax", label: "原蓝票分配税额", value: `CNY ${selected.amounts.tax}` },
      { key: "gross", label: "原蓝票分配含税额", value: `CNY ${selected.amounts.gross}` }
    ]} />}
  </>;
}
