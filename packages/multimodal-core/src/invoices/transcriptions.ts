/** 人工录入纠错只为本企业尚未匹配的原票追加核实版本；不更改官方税票、不覆盖首次原文或对方账簿。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { InvoiceBookSchema, InvoiceDocumentSchema, InvoiceObservationSchema, InvoiceTranscriptionSchema, ResolveInvoiceObservation } from "./contracts";
import type { InvoiceContextRunner } from "./context";
import { invoiceBookDocument } from "./documents";
import { readInvoiceChargesIn } from "./read-authority";
import { invoiceConflict, sameInvoiceAmounts, sumInvoiceAmounts, validateInvoiceAmounts } from "./ledger";
export class InvoiceTranscriptionService {
  constructor(private readonly runner: InvoiceContextRunner) {}
  correct(principal: CorePrincipal, enterpriseId: string, observationId: string, input: unknown) {
    Id.parse(observationId); const parsed = ResolveInvoiceObservation.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:match", `invoice-transcription:${observationId}`, parsed, async context => {
      const repository = context.store.invoices, observation = await repository.observation(enterpriseId, observationId), book = await repository.book(enterpriseId, parsed.bookId);
      if (!observation || !book) throw new MultimodalError("not_found", "原票或录入差异不存在或不可见");
      this.runner.expected(observation, parsed.expectedRevision); this.runner.expected(book, parsed.expectedBookRevision);
      if (observation.state !== "pending" || book.state !== "quarantined" || book.activeMatchId || book.documentId !== observation.documentId
        || observation.bookId !== null && observation.bookId !== book.id
        || book.counterpartyId !== observation.counterpartyId || book.direction !== observation.registration.direction
        || book.requestId !== observation.registration.requestId) invoiceConflict("录入更正须引用本企业同一待核票据及原申请，已匹配原票须走原业务纠错");
      const raw = await repository.document(book.documentId);
      // 旧账簿的租户原文只作内部前驱校验；确认后返回的是本方观察与核实版本。
      const previous = book.originalDocument || book.activeTranscriptionId ? await invoiceBookDocument(repository, book) : raw;
      if (!raw || !previous || previous.fingerprint !== observation.originalFingerprint) return invoiceConflict("该录入差异基于的原文版本已变化，请核对最新版本再登记");
      if (await repository.documentVoided(previous.id) || await repository.documentHasRed(previous.id) || await repository.documentRedPending(previous.id)
        || (await repository.corrections(enterpriseId, book.id)).length || (await repository.matches(enterpriseId, book.id)).length)
        invoiceConflict("原票已有匹配、红冲或作废事实，不能通过录入更正改写其业务历史");
      const fields = observation.registration;
      if (fields.colour !== previous.colour || fields.identityNumber !== previous.identityNumber || fields.header.invoiceType !== previous.header.invoiceType
        || fields.header.channel !== previous.header.channel || fields.header.seller.taxId !== previous.header.seller.taxId)
        invoiceConflict("录入更正不能变更真实税票的唯一身份或蓝红颜色");
      if (new Set(fields.lines.map(line => line.lineId)).size !== fields.lines.length) invoiceConflict("核实后的原票行号不能重复");
      if (fields.colour === "blue" && fields.lines.some(line => line.originalDocumentId || line.originalLineId)) invoiceConflict("蓝票录入不能带有红冲指向");
      if (fields.colour === "red" && (fields.lines.length !== previous.lines.length || fields.lines.some(line => {
        const original = previous.lines.find(value => value.lineId === line.lineId);
        return !original || !line.originalDocumentId || !line.originalLineId || line.originalDocumentId !== original.originalDocumentId || line.originalLineId !== original.originalLineId;
      }))) invoiceConflict("红票原行关联改变时，须先核清原官方蓝红票据关系，不能静默转接");
      for (const line of fields.lines) validateInvoiceAmounts(line.amounts, line.tax, true);
      if (!sameInvoiceAmounts(sumInvoiceAmounts(fields.lines.map(line => line.amounts)), fields.amounts)) invoiceConflict("核实后的原票行及票面价税须完整守恒");
      const charges = await readInvoiceChargesIn(context, this.runner.sources, { ...fields, affectedChargeIds: [...new Set([...book.affectedChargeIds, ...fields.affectedChargeIds])] });
      await this.runner.assertFiles(context, fields.attachments, { write: true,
        targets: [{ scene: "invoice_book", id: book.id }, ...(book.requestId ? [{ scene: "invoice_request" as const, id: book.requestId }] : []),
          ...charges.map(charge => ({ scene: "invoice_business" as const, id: charge.business.id }))] });
      const history = await repository.transcriptions(enterpriseId, book.id), version = history.reduce((max, value) => Math.max(max, value.version), 0) + 1;
      const document = InvoiceDocumentSchema.parse({ ...previous, registeredEnterpriseId: enterpriseId,
        registeredBy: book.originalDocument?.registeredBy ?? context.access.userId, registeredAt: book.originalDocument?.registeredAt ?? this.runner.clock().toISOString(),
        identityNumber: fields.identityNumber, colour: fields.colour, header: fields.header, issuedAt: fields.issuedAt,
        lines: fields.lines, amounts: fields.amounts, attachments: fields.attachments, evidence: fields.evidence, fingerprint: observation.fingerprint });
      const transcription = InvoiceTranscriptionSchema.parse({ ...this.runner.stamp(context), bookId: book.id, documentId: document.id, observationId, version,
        previousId: book.activeTranscriptionId, previousFingerprint: previous.fingerprint, document, externalReference: parsed.externalReference, evidence: parsed.evidence });
      await repository.appendTranscription(transcription);
      const updatedBook = InvoiceBookSchema.parse({ ...book, ...this.runner.stamp(context, book), activeTranscriptionId: transcription.id,
        affectedChargeIds: [...new Set([...book.affectedChargeIds, ...fields.affectedChargeIds])], differences: ["已核实人工录入更正，待按原费用重新匹配"], evidence: parsed.evidence });
      await repository.saveBook(updatedBook, book.revision);
      const value = InvoiceObservationSchema.parse({ ...observation, ...this.runner.stamp(context, observation), state: "resolved", resolution: {
        bookId: book.id, bookRevision: updatedBook.revision, externalReference: parsed.externalReference, evidence: parsed.evidence,
        resolvedAt: this.runner.clock().toISOString(), resolvedBy: context.access.userId, transcriptionId: transcription.id } });
      await repository.saveObservation(value, observation.revision); return { kind: "observation", value };
    });
  }
}
