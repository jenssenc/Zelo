/** 从本企业原蓝票登记真实红票，只带原票关系与待核抬头；不生成票号、金额、税务批准或退款。 */
import type { z } from "zod";
import { Alert, Form, Input, Select, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { InvoiceDetailSchema, InvoiceRequestSchema, RegisterExternalInvoice } from "../../src/invoices/contracts";
import { destination, permit, useInvoiceNavigation } from "./shared";

function originalBlue(detail: z.infer<typeof InvoiceDetailSchema>, enterpriseId: string) {
  const { book, document } = detail;
  return book.enterpriseId === enterpriseId && document.tenantId === book.tenantId && document.id === book.documentId
    && document.colour === "blue" && ["matched", "quarantined"].includes(book.state) && !detail.legallyVoided
    && !detail.observations.some(value => value.state === "pending")
    && new Set(document.lines.map(value => value.lineId)).size === document.lines.length;
}
export function invoiceRedRegistrationAction(enterpriseId: string, detail: z.infer<typeof InvoiceDetailSchema>): CoreAdminPageAction<unknown> | undefined {
  if (!originalBlue(detail, enterpriseId)) return;
  return { id: "register-red-from-book", kind: "navigate", label: "登记本票实际红票", permissions: permit("invoices:register"),
    to: destination("invoice-form", { enterpriseId: detail.book.enterpriseId, action: "register-red-from-book", recordId: detail.book.id }) };
}
export function invoiceRedRegistrationSource(input: unknown, scope: { tenantId: string; enterpriseId: string; bookId: string }) {
  const detail = InvoiceDetailSchema.parse(input), { book, document } = detail;
  if (book.tenantId !== scope.tenantId || book.id !== scope.bookId || !originalBlue(detail, scope.enterpriseId))
    throw new Error("请先读取本企业已核明的原蓝票，待核差异或依法作废原票不能沿此入口选入");
  const active = detail.matches.filter(value => value.id === book.activeMatchId), match = active[0];
  if ((book.state === "matched") !== Boolean(book.activeMatchId) || book.activeMatchId && (active.length !== 1 || match.tenantId !== scope.tenantId || match.enterpriseId !== scope.enterpriseId
    || match.bookId !== book.id || match.documentId !== document.id || match.allocations.some(value => value.tenantId !== scope.tenantId
      || value.enterpriseId !== scope.enterpriseId || value.bookId !== book.id || value.documentId !== document.id
      || value.matchId !== match.id || value.colour !== "blue" || !book.affectedChargeIds.includes(value.chargeId))))
    throw new Error("原蓝票缺少准确有效的费用匹配，请先返回原票核对");
  return { book, document, match, fingerprint: JSON.stringify([book, document, match ?? null]), fields: {
    colour: "red" as const, direction: book.direction, counterpartyId: book.counterpartyId, requestId: null,
    affectedChargeIds: match ? [] : [...book.affectedChargeIds], header: { ...document.header, seller: { ...document.header.seller }, buyer: { ...document.header.buyer } },
    attachments: [], lines: []
  } };
}
export type RedRegistrationSource = ReturnType<typeof invoiceRedRegistrationSource>;
type OriginalLineLink = { originalDocumentId?: string | null; originalLineId?: string | null };
export function invoiceRedRegistrationCharges(lines: readonly OriginalLineLink[], source: RedRegistrationSource) {
  // 未匹配的原票没有可信逐行分配，须保留原待核范围；已匹配的红票只带本次原蓝票行。
  if (!source.match) return [...source.book.affectedChargeIds];
  const linked = new Set(lines.filter(line => line?.originalDocumentId === source.document.id).map(line => line.originalLineId));
  return [...new Set(source.match.allocations.filter(value => linked.has(value.documentLineId)).map(value => value.chargeId))].sort();
}
export function invoiceRedRegistrationLines(input: unknown, source: RedRegistrationSource) {
  const lines = RegisterExternalInvoice.shape.lines.element.pick({ originalDocumentId: true, originalLineId: true }).strip().array().min(1).max(100).parse(input);
  if (lines.some(value => value.originalDocumentId !== source.document.id || !source.document.lines.some(line => line.lineId === value.originalLineId)))
    throw new Error("真实红票各行须明确关联本次已读原蓝票行；其他原票请从对应蓝票办理");
  if (source.match && lines.some(line => !source.match.allocations.some(allocation => allocation.documentLineId === line.originalLineId)))
    throw new Error("所选原蓝票行缺少有效费用分配，请回原票核对");
  return lines;
}
export function assertRedRegistrationRequest(input: unknown, source: RedRegistrationSource, requestId: string, links: readonly OriginalLineLink[], chargeIds: readonly string[]) {
  const request = InvoiceRequestSchema.parse(input), { book, document, match } = source;
  if (request.id !== requestId || request.tenantId !== book.tenantId || request.enterpriseId !== book.enterpriseId
    || request.counterpartyId !== book.counterpartyId || book.direction !== "outgoing" || request.colour !== "red"
    || !["approved", "issuing", "unknown"].includes(request.state) || request.lines.some(line => {
      if (!chargeIds.includes(line.chargeId)) return true;
      const original = line.rawOriginal, allocated = match?.allocations.find(value => value.id === line.originalAllocationId && value.chargeId === line.chargeId);
      const originalLineId = original?.bookId === book.id && original.documentId === document.id ? original.line.lineId : allocated?.documentLineId;
      return !originalLineId || !links.some(link => link.originalLineId === originalLineId);
    })) throw new Error("输入的红冲申请未对应本张蓝票及所选原票行，请核对原申请或另行登记真实票据");
}
export function InvoiceRedRegistrationLine({ source, line, disabled, onSelect }: {
  source?: RedRegistrationSource; line: number; disabled: boolean; onSelect(value: { originalDocumentId: string; originalLineId: string }): void;
}) {
  const form = Form.useFormInstance(), session = useCoreSession(), { can } = useInvoiceNavigation();
  const lineId = Form.useWatch(["lines", line, "originalLineId"], form);
  const readable = Boolean(source && source.book.tenantId === session.data?.tenantId && session.isCurrent("multimodal") && can("invoices:read"));
  const original = readable ? source?.document.lines.find(value => value.lineId === lineId) : undefined;
  return <>
    <Form.Item name={[line, "originalDocumentId"]} label="关联原蓝票记录" rules={[{ required: true }]}><Input disabled /></Form.Item>
    <Form.Item name={[line, "originalLineId"]} label="关联原蓝票行" rules={[{ required: true }]}>
      <Select disabled={disabled || !readable} options={readable ? source?.document.lines.map(value => ({ value: value.lineId,
        label: `${source.document.identityNumber} · ${value.lineId} · ${value.serviceName} · CNY ${value.amounts.gross}` })) : []}
        onChange={value => {
          if (disabled || !readable || !source || !session.isCurrent("multimodal") || !can("invoices:read")
            || !source.document.lines.some(item => item.lineId === value)) throw new Error("原蓝票读取已变化，请重新核对后选择");
          onSelect({ originalDocumentId: source.document.id, originalLineId: value });
        }} />
    </Form.Item>
    {original && <RecordFacts items={[
      { key: "service", label: "原蓝票服务及数量", value: `${original.serviceName} · ${original.quantity} ${original.unit}` },
      { key: "net", label: "原蓝票行未税额", value: `CNY ${original.amounts.net}` },
      { key: "tax", label: "原蓝票行税额", value: `CNY ${original.amounts.tax}` },
      { key: "gross", label: "原蓝票行含税额", value: `CNY ${original.amounts.gross}` }
    ]} />}
    <Alert type="info" title="按实际红票填写本行价税" description="原蓝票金额仅供核对；部分红冲填写本次真实红票金额，登记后仍须沿原匹配或更正办理。" />
  </>;
}
