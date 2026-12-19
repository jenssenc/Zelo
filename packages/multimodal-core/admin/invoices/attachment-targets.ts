/** 从原申请和费用读取附件归属；只定位原对象，不授文件权、不推算金额。 */
import { InvoiceId, InvoiceRequestSchema } from "../../src/invoices/contracts";
import { ChargeDetailSchema } from "../../src/settlements/contracts";
import type { AttachmentTarget } from "../../src/attachments/client";

export type InvoiceFileTarget = Extract<AttachmentTarget, { scene: "invoice_request" | "invoice_business" | "invoice_book" }>;
export interface InvoiceAttachmentOrigin {
  enterpriseId: string;
  requestId?: string | null;
  bookId?: string;
  chargeIds: readonly string[];
}
export const invoiceAttachmentScope = (origin: InvoiceAttachmentOrigin) => JSON.stringify([origin.enterpriseId, origin.requestId || null, origin.bookId || null, origin.chargeIds]);
export function validInvoiceAttachmentOrigin(origin: InvoiceAttachmentOrigin) {
  return InvoiceId.safeParse(origin.enterpriseId).success && (!origin.requestId || InvoiceId.safeParse(origin.requestId).success)
    && (!origin.bookId || InvoiceId.safeParse(origin.bookId).success) && origin.chargeIds.length > 0 && origin.chargeIds.length <= 100
    && origin.chargeIds.every(id => InvoiceId.safeParse(id).success);
}
export async function loadInvoiceAttachmentTargets(origin: InvoiceAttachmentOrigin,
  request: (path: string, options: { signal: AbortSignal }) => Promise<unknown>, signal: AbortSignal): Promise<InvoiceFileTarget[]> {
  if (!validInvoiceAttachmentOrigin(origin)) throw new Error("请先填写真实原申请或费用关联");
  const enterprise = encodeURIComponent(origin.enterpriseId), targets: InvoiceFileTarget[] = [], chargeIds = new Set(origin.chargeIds);
  if (origin.bookId) targets.push({ scene: "invoice_book", id: origin.bookId, enterpriseId: origin.enterpriseId });
  if (origin.requestId) {
    const original = InvoiceRequestSchema.parse(await request(`/enterprises/${enterprise}/invoices/requests/${encodeURIComponent(origin.requestId)}`, { signal }));
    if (original.id !== origin.requestId || original.enterpriseId !== origin.enterpriseId) throw new Error("附件原申请与当前企业不一致");
    original.lines.forEach(line => chargeIds.add(line.chargeId));
    targets.push({ scene: "invoice_request", id: original.id, enterpriseId: origin.enterpriseId });
  }
  const charges = await Promise.all([...chargeIds].map(async id => {
    const { charge } = ChargeDetailSchema.parse(await request(`/enterprises/${enterprise}/settlements/charges/${encodeURIComponent(id)}`, { signal }));
    if (charge.id !== id || charge.enterpriseId !== origin.enterpriseId) throw new Error("附件原费用与当前企业不一致");
    return charge;
  }));
  signal.throwIfAborted();
  for (const charge of charges) if (!targets.some(target => target.scene === "invoice_business" && target.id === charge.business.id))
    targets.push({ scene: "invoice_business", id: charge.business.id, enterpriseId: origin.enterpriseId });
  return targets;
}
