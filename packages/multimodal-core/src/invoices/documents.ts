/** 首次登记原文永久保留；本企业核实的录入更正通过不可变版本读取，历史截止不能被当前版本替换。 */
import { MultimodalError } from "../contracts";
import type { InvoiceBook, InvoiceDocument, InvoiceTranscription } from "./contracts";
import type { InvoiceRepository } from "./ports";
export function assertInvoiceTranscriptionScope(value: InvoiceTranscription, book: InvoiceBook, raw: InvoiceDocument) {
  if (raw.id !== book.documentId || raw.tenantId !== book.tenantId || value.tenantId !== book.tenantId || value.enterpriseId !== book.enterpriseId || value.bookId !== book.id
    || value.documentId !== raw.id || value.document.id !== raw.id || value.document.tenantId !== raw.tenantId || value.document.identityKey !== raw.identityKey
    || value.document.identityNumber !== raw.identityNumber || value.document.colour !== raw.colour || value.document.header.invoiceType !== raw.header.invoiceType
    || value.document.header.channel !== raw.header.channel || value.document.header.seller.taxId !== raw.header.seller.taxId
    || value.document.registeredAt !== raw.registeredAt || value.document.registeredBy !== raw.registeredBy)
    throw new MultimodalError("denied", "录入更正不属于同企业原税票或改变了唯一身份");
  if ((value.previousId === null) !== (value.version === 1)) throw new MultimodalError("state_conflict", "录入更正前驱与版本不连续");
}
export async function invoiceBookDocumentSource(repository: InvoiceRepository, book: InvoiceBook, cutoff?: string) {
  const raw = await repository.document(book.documentId);
  if (!raw || raw.id !== book.documentId || raw.tenantId !== book.tenantId) throw new MultimodalError("not_found", "真实原票不存在或范围不符");
  let transcription = book.activeTranscriptionId ? await repository.transcription(book.enterpriseId, book.activeTranscriptionId) : undefined;
  if (book.activeTranscriptionId && !transcription) throw new MultimodalError("state_conflict", "原票录入更正版本缺失");
  if (transcription) assertInvoiceTranscriptionScope(transcription, book, raw);
  while (cutoff && transcription && Date.parse(transcription.createdAt) > Date.parse(cutoff)) {
    const previous = transcription.previousId ? await repository.transcription(book.enterpriseId, transcription.previousId) : undefined;
    if (transcription.previousId && !previous) throw new MultimodalError("state_conflict", "原票历史更正链缺失");
    if (previous) {
      assertInvoiceTranscriptionScope(previous, book, raw);
      if (previous.version + 1 !== transcription.version || previous.document.fingerprint !== transcription.previousFingerprint
        || Date.parse(previous.createdAt) > Date.parse(transcription.createdAt)) throw new MultimodalError("state_conflict", "原票历史更正链不连续");
    } else if (transcription.previousFingerprint !== raw.fingerprint) throw new MultimodalError("state_conflict", "首次录入更正未引用原票原文");
    transcription = previous;
  }
  const document = transcription ? transcription.document : { ...raw, attachments: book.attachments };
  return { document, source: { fingerprint: document.fingerprint, registeredAt: raw.registeredAt,
    sourceUpdatedAt: transcription?.updatedAt ?? raw.registeredAt, transcriptionId: transcription?.id ?? null, transcriptionVersion: transcription?.version ?? null } };
}
export async function invoiceBookDocument(repository: InvoiceRepository, book: InvoiceBook, cutoff?: string) {
  return (await invoiceBookDocumentSource(repository, book, cutoff)).document;
}
