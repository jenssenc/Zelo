/** 匹配只选择当前已读真实票面行与同关系原费用；金额可明确采用原行，不推算或自动核销。 */
import { Button, Form, Select, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import type { BillingTotals } from "../../src/billing/contracts";
import type { InvoiceBook, InvoiceDocument } from "../../src/invoices/contracts";
import { ConfirmedChargeSelect } from "../settlements/charge-select";
import { RedInvoiceMatchAllocation } from "./red-match-allocation";

export function InvoiceMatchLine({ enterpriseId, book, document, line, disabled, onAmounts }: {
  enterpriseId: string; book: InvoiceBook; document: InvoiceDocument; line: number; disabled: boolean;
  onAmounts(value: BillingTotals | undefined): void;
}) {
  const form = Form.useFormInstance(), session = useCoreSession(), lineId = Form.useWatch(["lines", line, "documentLineId"], form),
    chargeId = Form.useWatch(["lines", line, "chargeId"], form);
  const readable = book.enterpriseId === enterpriseId && book.tenantId === session.data?.tenantId
    && document.tenantId === book.tenantId && document.id === book.documentId;
  const actual = readable ? document.lines.find(value => value.lineId === lineId) : undefined, locked = disabled || !readable;
  const clearOriginal = () => { form.setFieldValue(["lines", line, "originalAllocationId"], null); onAmounts(undefined); };
  return <>
    <Form.Item name={[line, "documentLineId"]} label="真实票面行" rules={[{ required: true }]}>
      <Select disabled={locked} options={readable ? document.lines.map(value => ({ value: value.lineId,
        label: `${value.lineId} · ${value.serviceName} · CNY ${value.amounts.gross}` })) : []} onChange={clearOriginal} />
    </Form.Item>
    <Form.Item name={[line, "chargeId"]} label="同一往来方的已确认费用" rules={[{ required: true }]}>
      <ConfirmedChargeSelect enterpriseId={enterpriseId} counterpartyId={book.counterpartyId}
        direction={book.direction === "outgoing" ? "receivable" : "payable"} disabled={locked} onChange={clearOriginal} />
    </Form.Item>
    {document.colour === "red" && actual && <Form.Item name={[line, "originalAllocationId"]} label="红票关联的原蓝票分配" rules={[{ required: true }]}>
      <RedInvoiceMatchAllocation target={{ tenantId: book.tenantId, enterpriseId, counterpartyId: book.counterpartyId, direction: book.direction,
        documentId: actual.originalDocumentId ?? "", documentLineId: actual.originalLineId ?? "", chargeId: chargeId ?? "" }} disabled={locked} />
    </Form.Item>}
    {actual && <>
      <RecordFacts items={[
        { key: "quantity", label: "票面数量", value: `${actual.quantity} ${actual.unit}` },
        { key: "net", label: "票面行未税额", value: `CNY ${actual.amounts.net}` },
        { key: "tax", label: "票面行税额", value: `CNY ${actual.amounts.tax}` },
        { key: "gross", label: "票面行含税额", value: `CNY ${actual.amounts.gross}` }
      ]} />
      <Button disabled={locked} onClick={() => {
        if (locked || !session.isCurrent("multimodal") || form.getFieldValue(["lines", line, "documentLineId"]) !== actual.lineId)
          throw new Error("原票面行已变化，请重新选择");
        onAmounts({ ...actual.amounts });
      }}>采用票面行完整价税</Button>
    </>}
  </>;
}
