/** 首次登记原文永久保留；录入更正和费用匹配沿各自原版本链读取，历史截止不能被当前版本替换。 */
import { MultimodalError } from "../contracts";
import { InvoiceDocumentSchema, InvoiceMatchSchema, type InvoiceBook, type InvoiceDocument, type InvoiceMatch, type InvoiceRequest, type InvoiceTranscription } from "./contracts";
import type { InvoiceRepository } from "./ports";
export class InvoiceBookSourceMissingError extends MultimodalError {
  constructor() { super("state_conflict", "该时点缺少本企业票面来源；须核实本方原票，不能借用另一企业首次原文"); }
}
export function assertInvoiceRequestOriginalScope(request: InvoiceRequest, enterpriseId: string) {
  if (request.enterpriseId !== enterpriseId || request.lines.some(line => line.rawOriginal && line.rawOriginal.registeredEnterpriseId !== enterpriseId))
    throw new MultimodalError("denied", "原票红冲申请未证明本方票面归属；须沿原账簿核实，不能返回另一企业的旧票面快照");
}
export function assertInvoiceDocumentIdentity(document: InvoiceDocument, book: InvoiceBook, raw: InvoiceDocument) {
  if (document.id !== book.documentId || document.tenantId !== book.tenantId || raw.id !== book.documentId || raw.tenantId !== book.tenantId
    || document.identityKey !== raw.identityKey || document.identityNumber !== raw.identityNumber
    || document.header.invoiceType !== raw.header.invoiceType || document.header.channel !== raw.header.channel
    || document.header.seller.taxId !== raw.header.seller.taxId)
    throw new MultimodalError("denied", "本方票面与原税票唯一身份不符");
}
/** 租户唯一文档只用于查重；未经本方保存的原文不能作为本方票面或附件来源。 */
export function originalInvoiceBookDocument(book: InvoiceBook, raw: InvoiceDocument): InvoiceDocument | null {
  const original = book.originalDocument ?? (raw.registeredEnterpriseId === book.enterpriseId ? raw : null);
  if (!original) return null;
  const value = InvoiceDocumentSchema.parse(original); assertInvoiceDocumentIdentity(value, book, raw);
  if (value.registeredEnterpriseId !== book.enterpriseId) throw new MultimodalError("denied", "首次本方票面不属于本企业");
  return value;
}
export async function invoiceBookOriginalDocument(repository: Pick<InvoiceRepository, "document">, book: InvoiceBook) {
  const raw = await repository.document(book.documentId);
  if (!raw) throw new MultimodalError("not_found", "原税票唯一记录缺失");
  return originalInvoiceBookDocument(book, raw);
}
export function assertInvoiceTranscriptionScope(value: InvoiceTranscription, book: InvoiceBook, raw: InvoiceDocument) {
  assertInvoiceDocumentIdentity(value.document, book, raw);
  if (value.tenantId !== book.tenantId || value.enterpriseId !== book.enterpriseId || value.bookId !== book.id || value.documentId !== raw.id
    || value.document.colour !== (book.originalDocument?.colour ?? raw.colour)
    || value.document.registeredEnterpriseId !== undefined && value.document.registeredEnterpriseId !== book.enterpriseId)
    throw new MultimodalError("denied", "录入更正不属于同企业原税票或改变了唯一身份");
  if ((value.previousId === null) !== (value.version === 1)) throw new MultimodalError("state_conflict", "录入更正前驱与版本不连续");
}
/** 旧更正记录可能带首录方的登记人/时间；本方正文已核实，元数据只取本方实际记录。 */
export function invoiceTranscriptionDocument(value: InvoiceTranscription, book: InvoiceBook, raw: InvoiceDocument) {
  assertInvoiceTranscriptionScope(value, book, raw);
  const original = originalInvoiceBookDocument(book, raw);
  return InvoiceDocumentSchema.parse({ ...value.document, registeredEnterpriseId: book.enterpriseId,
    registeredBy: original?.registeredBy ?? value.createdBy, registeredAt: original?.registeredAt ?? value.createdAt });
}
export async function invoiceBookDocumentSource(repository: InvoiceRepository, book: InvoiceBook, cutoff?: string) {
  const raw = await repository.document(book.documentId);
  if (!raw || raw.id !== book.documentId || raw.tenantId !== book.tenantId) throw new MultimodalError("not_found", "真实原票不存在或范围不符");
  const original = originalInvoiceBookDocument(book, raw);
  if (cutoff !== undefined && !Number.isFinite(Date.parse(cutoff))) throw new MultimodalError("state_conflict", "票面来源截止时间无效");
  let transcription = book.activeTranscriptionId ? await repository.transcription(book.enterpriseId, book.activeTranscriptionId) : undefined;
  if (book.activeTranscriptionId && !transcription) throw new MultimodalError("state_conflict", "原票录入更正版本缺失");
  if (transcription) assertInvoiceTranscriptionScope(transcription, book, raw);
  const seen = new Set<string>();
  while (cutoff && transcription && Date.parse(transcription.createdAt) > Date.parse(cutoff)) {
    if (seen.has(transcription.id)) throw new MultimodalError("state_conflict", "原票历史更正链循环"); seen.add(transcription.id);
    const previous = transcription.previousId ? await repository.transcription(book.enterpriseId, transcription.previousId) : undefined;
    if (transcription.previousId && !previous) throw new MultimodalError("state_conflict", "原票历史更正链缺失");
    if (previous) {
      assertInvoiceTranscriptionScope(previous, book, raw);
      if (previous.version + 1 !== transcription.version || previous.document.fingerprint !== transcription.previousFingerprint
        || Date.parse(previous.createdAt) > Date.parse(transcription.createdAt)) throw new MultimodalError("state_conflict", "原票历史更正链不连续");
    } else if (transcription.previousFingerprint !== (original?.fingerprint ?? raw.fingerprint)) throw new MultimodalError("state_conflict", "首次录入更正未引用原票原文");
    transcription = previous;
  }
  const document = transcription ? invoiceTranscriptionDocument(transcription, book, raw) : original;
  if (!document || cutoff && Date.parse(document.registeredAt) > Date.parse(cutoff))
    throw new InvoiceBookSourceMissingError();
  return { document, source: { fingerprint: document.fingerprint, registeredAt: document.registeredAt,
    sourceUpdatedAt: transcription?.updatedAt ?? document.registeredAt, transcriptionId: transcription?.id ?? null, transcriptionVersion: transcription?.version ?? null } };
}
export async function invoiceBookDocument(repository: InvoiceRepository, book: InvoiceBook, cutoff?: string) {
  return (await invoiceBookDocumentSource(repository, book, cutoff)).document;
}
/** 同一毫秒可有多次真实更正；按原活动匹配的前驱链回溯，不能按时间或UUID任选一版。 */
export async function invoiceBookMatchChain(repository: Pick<InvoiceRepository, "matches">, book: InvoiceBook): Promise<InvoiceMatch[]> {
  if (!book.activeMatchId) return [];
  const versions = new Map<string, InvoiceMatch>();
  for (const raw of await repository.matches(book.enterpriseId, book.id)) {
    const value = InvoiceMatchSchema.parse(raw);
    if (value.tenantId !== book.tenantId || value.enterpriseId !== book.enterpriseId || value.bookId !== book.id || value.documentId !== book.documentId
      || value.allocations.some(line => line.tenantId !== book.tenantId || line.enterpriseId !== book.enterpriseId || line.bookId !== book.id
        || line.documentId !== book.documentId || line.matchId !== value.id)) throw new MultimodalError("denied", "原票匹配版本或分配范围不符");
    if (versions.has(value.id)) throw new MultimodalError("state_conflict", "原票匹配版本重复");
    versions.set(value.id, value);
  }
  const seen = new Set<string>(), chain: InvoiceMatch[] = []; let id: string | null = book.activeMatchId, laterAt = Infinity;
  while (id) {
    if (seen.has(id)) throw new MultimodalError("state_conflict", "原票匹配版本链循环");
    seen.add(id); const value = versions.get(id);
    if (!value) throw new MultimodalError("state_conflict", "原票匹配历史版本缺失");
    const createdAt = Date.parse(value.createdAt);
    if (createdAt > laterAt) throw new MultimodalError("state_conflict", "原票匹配前驱时间晚于后继");
    chain.push(value);
    laterAt = createdAt; id = value.replacesMatchId;
  }
  return chain;
}
export async function invoiceBookMatchAt(repository: Pick<InvoiceRepository, "matches">, book: InvoiceBook, cutoff?: string): Promise<InvoiceMatch | undefined> {
  const until = cutoff === undefined ? Infinity : Date.parse(cutoff);
  if (!Number.isFinite(until) && cutoff !== undefined) throw new MultimodalError("state_conflict", "票据匹配截止时间无效");
  return (await invoiceBookMatchChain(repository, book)).find(match => Date.parse(match.createdAt) <= until);
}
