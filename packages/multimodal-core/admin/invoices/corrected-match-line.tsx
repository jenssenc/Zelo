/** 整体配对只选择已读原票行和本次蓝票费用；不计算净额、不创建原蓝票分配或改写票面。 */
import { Alert, Button, Form, Select, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import type { BillingTotals } from "../../src/billing/contracts";
import { InvoiceId, MatchCorrectedInvoice, type InvoiceBook, type InvoiceDocument } from "../../src/invoices/contracts";
import { ConfirmedChargeSelect } from "../settlements/charge-select";
import { useInvoiceNavigation } from "./shared";

type Original = { book: InvoiceBook; document: InvoiceDocument };
interface Props {
  enterpriseId: string; blue?: Original; red?: Original & { index: number }; line: number; disabled: boolean;
  onAmounts(value: BillingTotals | undefined): void;
}
const selection = MatchCorrectedInvoice.shape.lines.element.pick({ documentLineId: true, chargeId: true });

export function correctedRedChargeIds(blue: InvoiceDocument, red: InvoiceDocument, lineId: unknown, draft: unknown) {
  const actual = red.lines.find(value => value.lineId === lineId);
  if (blue.colour !== "blue" || red.colour !== "red" || blue.tenantId !== red.tenantId || !actual
    || actual.originalDocumentId !== blue.id || !blue.lines.some(value => value.lineId === actual.originalLineId) || !Array.isArray(draft)) return [];
  const ids = new Set<string>();
  for (const value of draft) {
    if (!value || typeof value !== "object") continue;
    const fields = value as { documentLineId?: unknown; chargeId?: unknown }, parsed = selection.safeParse({ documentLineId: fields.documentLineId, chargeId: fields.chargeId });
    if (parsed.success && parsed.data.documentLineId === actual.originalLineId) ids.add(parsed.data.chargeId);
  }
  return [...ids];
}

export function CorrectedInvoiceMatchLine({ enterpriseId, blue, red, line, disabled, onAmounts }: Props) {
  const form = Form.useFormInstance(), session = useCoreSession(), { can } = useInvoiceNavigation();
  const root = red ? ["reds", red.index, "lines"] : ["lines"], lineId = Form.useWatch([...root, line, "documentLineId"], form),
    chargeId = Form.useWatch([...root, line, "chargeId"], form), blueLines = Form.useWatch("lines", form);
  const book = red?.book ?? blue?.book, document = red?.document ?? blue?.document;
  const readable = Boolean(blue && book && document && can("invoices:read") && session.isCurrent("multimodal")
    && blue.book.enterpriseId === enterpriseId && blue.book.tenantId === session.data?.tenantId
    && blue.document.id === blue.book.documentId && blue.document.tenantId === blue.book.tenantId && blue.document.colour === "blue"
    && book.enterpriseId === enterpriseId && book.tenantId === blue.book.tenantId && document.tenantId === book.tenantId
    && document.id === book.documentId && book.counterpartyId === blue.book.counterpartyId && book.direction === blue.book.direction
    && document.colour === (red ? "red" : "blue"));
  const actual = readable ? document?.lines.find(value => value.lineId === lineId) : undefined, locked = disabled || !readable;
  const chargeIds = blue && red && readable ? correctedRedChargeIds(blue.document, red.document, lineId, blueLines) : [];
  const selected = red ? chargeIds.includes(chargeId) : InvoiceId.safeParse(chargeId).success;
  const changed = () => { onAmounts(undefined); };
  const current = () => !locked && session.isCurrent("multimodal") && can("invoices:read");
  return <>
    <Form.Item name={[line, "documentLineId"]} label={red ? "真实红票行" : "真实蓝票行"} rules={[{ required: true }]}>
      <Select disabled={locked} options={readable ? document?.lines.map(value => ({ value: value.lineId,
        label: `${value.lineId} · ${value.serviceName} · CNY ${value.amounts.gross}` })) : []} onChange={value => {
        if (!current() || !document?.lines.some(item => item.lineId === value)) throw new Error("原票面行已变化，请重新读取");
        if (red) form.setFieldValue([...root, line, "chargeId"], undefined);
        changed();
      }} />
    </Form.Item>
    <Form.Item name={[line, "chargeId"]} label={red ? "本次蓝票同一原行的费用" : "同一往来方的已确认费用"} rules={[{ required: true },
      { validator: (_rule, value) => !value || !red || chargeIds.includes(value) ? Promise.resolve() : Promise.reject(new Error("请从本次蓝票同一原行重新选择费用")) }]}>
      {red ? <Select disabled={locked || !actual || !chargeIds.length} options={chargeIds.map(id => ({ value: id,
        label: `原蓝票行 ${actual?.originalLineId} · 费用 ${id}` }))} onChange={value => {
        if (!current() || !chargeIds.includes(value)) throw new Error("本次蓝票分配已变化，请重新选择");
        changed();
      }} /> : <ConfirmedChargeSelect enterpriseId={enterpriseId} counterpartyId={book?.counterpartyId}
        direction={book?.direction === "outgoing" ? "receivable" : "payable"} disabled={locked} onChange={() => {
          if (!current()) throw new Error("当前原费用读取权限已变化");
          changed();
        }} />}
    </Form.Item>
    {red && actual && !chargeIds.length && <Alert type="info" title="请先为对应的真实蓝票行选择费用" />}
    {red && chargeId && !selected && <Alert type="warning" title="该费用已不在本次蓝票同一原行中，请重新选择" />}
    {actual && <>
      <RecordFacts items={[
        ...(red ? [{ key: "original", label: "关联原蓝票行", value: actual.originalLineId }] : []),
        { key: "quantity", label: "票面数量", value: `${actual.quantity} ${actual.unit}` },
        { key: "net", label: "票面行未税额", value: `CNY ${actual.amounts.net}` },
        { key: "tax", label: "票面行税额", value: `CNY ${actual.amounts.tax}` },
        { key: "gross", label: "票面行含税额", value: `CNY ${actual.amounts.gross}` }
      ]} />
      <Button disabled={locked || !selected} onClick={() => {
        if (!current() || !selected || form.getFieldValue([...root, line, "documentLineId"]) !== actual.lineId
          || form.getFieldValue([...root, line, "chargeId"]) !== chargeId) throw new Error("本次原票或费用分配已变化，请重新选择");
        onAmounts({ ...actual.amounts });
      }}>采用票面行完整价税</Button>
    </>}
  </>;
}
