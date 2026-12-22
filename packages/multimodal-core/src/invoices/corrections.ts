/** 隔离原票按原行申请红冲；真实红票逐次累计，全额更正后才解除冻结，不生成虚构费用分配。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { z } from "zod";
import { Id, MultimodalError } from "../contracts";
import { moneyCents, requireBalancedAmounts, signedMoney } from "../settlements/ledger";
import { InvoiceBookSchema, InvoiceCorrectionSchema, InvoiceRequestSchema, redInformationSettled, ResolveInvoiceCorrection, SaveInvoiceCorrectionRequest,
  type InvoiceBook, type InvoiceDocument, type InvoiceRequest } from "./contracts";
import type { InvoiceContext, InvoiceContextRunner } from "./context";
import { invoiceBookDocument } from "./documents";
import { matchingHeader } from "./matching";
import { amountFields, assertInvoiceQuota, invoiceConflict, invoiceHeld, sameInvoiceAmounts, sumInvoiceAmounts, validateInvoiceAmounts } from "./ledger";
export class InvoiceCorrectionService {
  constructor(private readonly runner: InvoiceContextRunner) {}
  private async original(context: InvoiceContext, bookId: string) {
    Id.parse(bookId); const repository = context.store.invoices, book = await repository.book(context.enterprise.id, bookId);
    if (!book || book.state !== "quarantined" || book.activeMatchId) invoiceConflict("只可处理尚未进入费用分配的隔离原票");
    const document = await invoiceBookDocument(repository, book!);
    if (!document || document.tenantId !== context.access.tenantId || document.colour !== "blue" || await repository.documentVoided(document.id)) invoiceConflict("须为未依法作废的真实隔离蓝票");
    return { book: book!, document: document! };
  }
  private async available(context: InvoiceContext, book: InvoiceBook, document: InvoiceDocument, lineId: string, excludingRequestId?: string) {
    const original = document.lines.find(line => line.lineId === lineId);
    if (!original) invoiceConflict("原蓝票行不存在");
    const repository = context.store.invoices, corrections = await repository.corrections(context.enterprise.id, book.id);
    const red = sumInvoiceAmounts(corrections.filter(value => value.blueBookId === book.id).flatMap(value => value.lines).filter(value => value.originalLineId === lineId).map(value => value.amounts));
    const requests = await repository.rawRedRequests(context.enterprise.id, document.id);
    const reserved = sumInvoiceAmounts(requests.filter(value => value.id !== excludingRequestId && invoiceHeld(value)).flatMap(value => value.lines)
      .filter(value => value.rawOriginal?.documentId === document.id && value.rawOriginal.line.lineId === lineId).map(value => value.amounts));
    return { original: original!, available: Object.fromEntries(amountFields.map(field => [field,
      signedMoney(moneyCents(original!.amounts[field]) - moneyCents(red[field]) - moneyCents(reserved[field]))])) as Record<typeof amountFields[number], string> };
  }
  private async prepareLines(context: InvoiceContext, bookId: string, selections: z.infer<typeof SaveInvoiceCorrectionRequest>["lines"], excludingRequestId?: string) {
    const { book, document } = await this.original(context, bookId);
    const known = (await context.store.invoices.corrections(context.enterprise.id, bookId)).filter(value => value.blueBookId === bookId);
    if ((await context.store.invoices.documentRedIds(document.id)).some(id => !known.some(value => value.redDocumentId === id)))
      invoiceConflict("原税票已有尚未在本企业核实的真实红票，须先核明原结果再申请红冲");
    if (book.direction !== "outgoing" || document.header.seller.legalName !== context.enterprise.legalName || document.header.seller.taxId !== context.enterprise.creditCode)
      invoiceConflict("原票纠错申请须属于本企业真实销售方；其他主体的错票只能登记其真实更正结果");
    if (new Set(selections.map(value => value.documentLineId)).size !== selections.length) invoiceConflict("同一原蓝票行不能重复申请红冲");
    const lines: InvoiceRequest["lines"] = [];
    for (const selection of selections) {
      const charge = await this.runner.charge(context, selection.chargeId);
      if (!book.affectedChargeIds.includes(charge.id) || charge.direction !== "receivable" || charge.counterpartyId !== book.counterpartyId) invoiceConflict("纠错申请须保留原隔离票据的实际费用关系");
      const quota = await this.available(context, book, document, selection.documentLineId, excludingRequestId);
      assertInvoiceQuota(selection.amounts, quota); validateInvoiceAmounts(selection.amounts, quota.original.tax, true);
      lines.push({ chargeId: charge.id, amounts: selection.amounts, originalAllocationId: null, basis: null,
        rawOriginal: { bookId, documentId: document.id, line: quota.original, header: document.header, registeredEnterpriseId: document.registeredEnterpriseId } });
    }
    return { book, document, lines };
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveInvoiceCorrectionRequest.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:prepare", "invoice-correction-request", parsed, async context => {
      const previous = parsed.id ? await context.store.invoices.request(enterpriseId, parsed.id) : undefined;
      if (parsed.id && !previous) throw new MultimodalError("not_found", "原纠错申请不存在");
      this.runner.expected(previous, parsed.expectedRevision);
      if (previous && (previous.purpose !== "correction" || !["draft", "returned"].includes(previous.state))) invoiceConflict("只有尚未外发的原纠错草稿可以重新准备");
      const { book, document, lines } = await this.prepareLines(context, parsed.bookId, parsed.lines, previous?.id);
      const value = InvoiceRequestSchema.parse({ ...this.runner.stamp(context, previous), purpose: "correction", colour: "red", counterpartyId: book.counterpartyId,
        header: document.header, lines, amounts: sumInvoiceAmounts(lines.map(line => line.amounts)), state: "draft", redConfirmation: null,
        externalOperationId: null, externalReference: null, resultEvidence: null, documentId: null, evidence: parsed.evidence });
      await context.store.invoices.saveRequest(value, parsed.expectedRevision); return { kind: "request", value };
    });
  }
  async revalidate(context: InvoiceContext, value: InvoiceRequest) {
    const first = value.lines[0].rawOriginal;
    if (value.purpose !== "correction" || value.colour !== "red" || !first || value.lines.some(line => line.basis !== null || line.originalAllocationId !== null || line.rawOriginal?.bookId !== first.bookId))
      invoiceConflict("原纠错申请的原票行快照不完整");
    const { lines } = await this.prepareLines(context, first!.bookId, value.lines.map(line => ({ chargeId: line.chargeId, documentLineId: line.rawOriginal!.line.lineId, amounts: line.amounts })), value.id);
    if (JSON.stringify(lines) !== JSON.stringify(value.lines)) invoiceConflict("原票纠错依据已变化，须退回重审");
  }
  resolve(principal: CorePrincipal, enterpriseId: string, bookId: string, input: unknown) {
    const parsed = ResolveInvoiceCorrection.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:match", `invoice-correction:${Id.parse(bookId)}`, parsed, async context => {
      const { book: blue, document: original } = await this.original(context, bookId), repository = context.store.invoices;
      this.runner.expected(blue, parsed.expectedRevision);
      const red = await repository.book(enterpriseId, parsed.redBookId);
      if (!red || red.state !== "quarantined" || red.activeMatchId || red.counterpartyId !== blue.counterpartyId || red.direction !== blue.direction) invoiceConflict("须关联本企业同一对方尚未匹配的真实红票");
      this.runner.expected(red, parsed.expectedRedRevision);
      const document = await invoiceBookDocument(repository, red!);
      if (!document || document.tenantId !== context.access.tenantId || document.colour !== "red") invoiceConflict("更正结果须为真实红票");
      for (const documentId of [original.id, document!.id]) if ((await repository.documentObservations(enterpriseId, documentId)).some(value => value.state === "pending"))
        invoiceConflict("原蓝红票仍有同号内容差异，须先核实原票内容");
      const headerKey = (value: InvoiceDocument) => JSON.stringify([value.header.seller.kind, value.header.seller.legalName, value.header.seller.taxId,
        value.header.buyer.kind, value.header.buyer.legalName, value.header.buyer.taxId, value.header.currency, value.header.invoiceType, value.header.channel]);
      if (headerKey(original) !== headerKey(document!)) invoiceConflict("更正红票须保留原蓝票销购主体、币种和渠道");
      const request = red!.requestId ? await repository.request(enterpriseId, red!.requestId) : undefined;
      if (red!.requestId && (!request || request.purpose !== "correction" || request.colour !== "red" || !invoiceHeld(request)
        || request.documentId !== document!.id || !matchingHeader(request.header, document!.header))) invoiceConflict("该红票须核对同一原纠错申请占用、主体和真实结果，不能转接其他申请");
      if (request && !redInformationSettled(request.redConfirmation)) invoiceConflict("请先核明原纠错申请的红字信息确认，真实红票及原占用继续保留");
      const lines: z.infer<typeof InvoiceCorrectionSchema>["lines"] = [];
      for (const originalLine of original.lines) {
        const actual = document!.lines.filter(line => line.originalDocumentId === original.id && line.originalLineId === originalLine.lineId);
        if (!actual.length) continue;
        for (const line of actual) {
          if (line.serviceName !== originalLine.serviceName || line.unit !== originalLine.unit || JSON.stringify(line.tax) !== JSON.stringify(originalLine.tax)) invoiceConflict("红票服务及税目须与被更正原蓝票行一致");
          validateInvoiceAmounts(line.amounts, line.tax, true);
        }
        const amounts = sumInvoiceAmounts(actual.map(line => line.amounts));
        assertInvoiceQuota(amounts, await this.available(context, blue, original, originalLine.lineId, request?.id));
        lines.push({ originalLineId: originalLine.lineId, amounts });
      }
      requireBalancedAmounts(original.amounts); requireBalancedAmounts(document!.amounts);
      if (document!.lines.some(line => line.originalDocumentId !== original.id || !original.lines.some(value => value.lineId === line.originalLineId))
        || !sameInvoiceAmounts(sumInvoiceAmounts(lines.map(line => line.amounts)), document!.amounts)
        || !sameInvoiceAmounts(sumInvoiceAmounts(original.lines.map(line => line.amounts)), original.amounts)) invoiceConflict("真实蓝红票原行及票面合计须完整守恒后才能确认更正");
      if (request) {
        if (request.lines.some(line => line.basis !== null || line.originalAllocationId !== null || line.rawOriginal?.bookId !== blue.id
          || line.rawOriginal.documentId !== original.id || !original.lines.some(value => value.lineId === line.rawOriginal!.line.lineId)))
          invoiceConflict("纠错申请必须保留本张原蓝票的完整行关联，不能借差异依据改接其他原票");
        const expected = new Map(request.lines.map(line => [line.rawOriginal!.line.lineId, line.amounts]));
        if (expected.size !== request.lines.length || !sameInvoiceAmounts(sumInvoiceAmounts(request.lines.map(line => line.amounts)), request.amounts))
          invoiceConflict("原纠错申请的行引用或价税合计不完整");
        const differs = expected.size !== lines.length || lines.some(line => !expected.has(line.originalLineId)
          || !sameInvoiceAmounts(line.amounts, expected.get(line.originalLineId)!)) || !sameInvoiceAmounts(request.amounts, document!.amounts);
        // 真实部分红票已经留存，但不能因此自动释放原申请其余尚未核明的红冲占用。
        if (differs && !parsed.discrepancyEvidence) invoiceConflict("真实红票与原纠错申请逐行价税不同，须核明原请求完整结果及差异后才转换占用");
      }
      const value = InvoiceCorrectionSchema.parse({ ...this.runner.stamp(context), blueBookId: blue.id, redBookId: red!.id,
        blueDocumentId: original.id, redDocumentId: document!.id, lines, evidence: parsed.evidence });
      const previous = (await repository.corrections(enterpriseId, blue.id)).filter(item => item.blueBookId === blue.id);
      const fullyReversed = original.lines.every(line => sameInvoiceAmounts(line.amounts, sumInvoiceAmounts([...previous, value].flatMap(item => item.lines)
        .filter(item => item.originalLineId === line.lineId).map(item => item.amounts))))
        && (await repository.documentRedIds(original.id)).every(id => [...previous, value].some(item => item.redDocumentId === id));
      const blueRequest = fullyReversed && blue.requestId ? await repository.request(enterpriseId, blue.requestId) : undefined;
      if (fullyReversed && blue.requestId && (!blueRequest || blueRequest.purpose !== "business" || blueRequest.colour !== "blue" || blueRequest.documentId !== original.id))
        invoiceConflict("完整红冲只能结束本张原蓝票关联的开具请求，原申请与结果关系尚待核实");
      if (blueRequest && invoiceHeld(blueRequest) && (!matchingHeader(blueRequest.header, original.header)
        || !sameInvoiceAmounts(blueRequest.amounts, original.amounts)) && !parsed.discrepancyEvidence)
        invoiceConflict("完整红冲票面与原蓝票申请不一致，须核明原申请完整结果后才结束剩余占用");
      await repository.appendCorrection(value);
      const correctedRed = InvoiceBookSchema.parse({ ...red, ...this.runner.stamp(context, red!), state: "corrected", differences: [], evidence: parsed.evidence });
      const correctedBlue = InvoiceBookSchema.parse({ ...blue, ...this.runner.stamp(context, blue), state: fullyReversed ? "corrected" : "quarantined",
        differences: fullyReversed ? [] : [...blue.differences, "已登记部分真实红冲，原票剩余差异待处理"], evidence: parsed.evidence });
      await repository.saveBook(correctedRed, red!.revision); await repository.saveBook(correctedBlue, blue.revision);
      for (const candidate of [request, blueRequest]) {
        if (candidate && invoiceHeld(candidate)) await repository.saveRequest(InvoiceRequestSchema.parse({ ...candidate, ...this.runner.stamp(context, candidate), state: "completed",
          resultEvidence: parsed.discrepancyEvidence ?? parsed.evidence,
          documentId: candidate === request ? document!.id : original.id }), candidate.revision);
      }
      return { kind: "correction", value, blue: correctedBlue, red: correctedRed };
    });
  }
}
