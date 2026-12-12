/** 隔离原票纠错只选择本票原行和登记费用；原行价税用于核对，本次金额由财务填写。 */
import { Alert, Form, Select, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import type { InvoiceCorrectionRequestSource } from "./correction-request-source";
import { useInvoiceNavigation } from "./shared";

export function InvoiceCorrectionRequestLine({ enterpriseId, source, line, disabled, onSourceChange }: {
  enterpriseId: string; source?: InvoiceCorrectionRequestSource; line: number; disabled: boolean; onSourceChange(): void;
}) {
  const form = Form.useFormInstance(), session = useCoreSession(), { can } = useInvoiceNavigation();
  const lineId = Form.useWatch(["lines", line, "documentLineId"], form);
  const readable = Boolean(source && source.book.enterpriseId === enterpriseId && source.book.tenantId === session.data?.tenantId
    && session.isCurrent("multimodal") && can("invoices:read")), locked = disabled || !readable;
  const actual = readable ? source?.document.lines.find(value => value.lineId === lineId) : undefined;
  const current = () => !locked && session.isCurrent("multimodal") && can("invoices:read");
  return <>
    <Form.Item name={[line, "documentLineId"]} label="被更正的真实蓝票行" rules={[{ required: true }]}>
      <Select disabled={locked} options={readable ? source?.document.lines.map(value => ({ value: value.lineId,
        label: `${value.lineId} · ${value.serviceName} · 原含税 CNY ${value.amounts.gross}` })) : []} onChange={value => {
        if (!current() || !source?.document.lines.some(item => item.lineId === value)) throw new Error("原票面行已变化，请重新读取");
        onSourceChange();
      }} />
    </Form.Item>
    <Form.Item name={[line, "chargeId"]} label="本票原登记费用" rules={[{ required: true }]}>
      <Select disabled={locked} options={readable ? source?.book.affectedChargeIds.map((id, index) => ({ value: id, label: `原登记费用 ${index + 1} · ${id}` })) : []}
        onChange={value => {
          if (!current() || !source?.book.affectedChargeIds.includes(value)) throw new Error("原登记费用已变化，请重新读取");
          onSourceChange();
        }} />
    </Form.Item>
    {!readable && <Alert type="info" title="请先读取被更正的原销项蓝票" />}
    {actual && <>
      <RecordFacts items={[
        { key: "service", label: "原票服务", value: actual.serviceName },
        { key: "quantity", label: "原票数量", value: `${actual.quantity} ${actual.unit}` },
        { key: "net", label: "原行未税额", value: `CNY ${actual.amounts.net}` },
        { key: "tax", label: "原行税额", value: `CNY ${actual.amounts.tax}` },
        { key: "gross", label: "原行含税额", value: `CNY ${actual.amounts.gross}` }
      ]} />
      <Alert type="info" title="填写财务已核实的本次红冲金额" description="原行金额供核对；已红冲和在途占用仍由原服务核定。" />
    </>}
  </>;
}
