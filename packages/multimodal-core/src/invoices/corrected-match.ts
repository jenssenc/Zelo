/** 隔离蓝票与已确认红票整体进入原费用分配，保留双方完整票面；只以净额核额度，不重复恢复红冲金额。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { InvoiceBookSchema, InvoiceRequestSchema, MatchCorrectedInvoice, type InvoiceBook, type InvoiceDocument, type InvoiceMatch } from "./contracts";
import type { InvoiceContext, InvoiceContextRunner } from "./context";
import { assertInvoiceQuota, invoiceConflict, invoiceHeld, invoiceQuota, sameInvoiceAmounts, sumInvoiceAmounts } from "./ledger";
import { buildInvoiceMatch, matchingHeader } from "./matching";
import { invoiceBookDocument } from "./documents";
import { assertInvoiceReissueMatch } from "./reissue";
export class InvoiceCorrectedMatchService {
  constructor(private readonly runner: InvoiceContextRunner) {}
  private async document(context: InvoiceContext, book: InvoiceBook, colour: "blue" | "red"): Promise<InvoiceDocument> {
    const repository = context.store.invoices, document = await invoiceBookDocument(repository, book);
    if (book.tenantId !== context.access.tenantId || book.enterpriseId !== context.enterprise.id || !document || document.tenantId !== context.access.tenantId
      || document.colour !== colour || await repository.documentVoided(book.documentId)) invoiceConflict("配对须来自本企业未依法作废的真实蓝红票");
    if ((await repository.documentObservations(context.enterprise.id, book.documentId)).some(value => value.state === "pending"))
      invoiceConflict("原票仍有未核明的同号内容差异，不能用费用匹配解除冻结");
    return document!;
  }
  match(principal: CorePrincipal, enterpriseId: string, bookId: string, input: unknown) {
    Id.parse(bookId); const parsed = MatchCorrectedInvoice.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:match", `invoice-corrected-match:${bookId}`, parsed, async context => {
      const repository = context.store.invoices, blue = await repository.book(enterpriseId, bookId);
      if (!blue) throw new MultimodalError("not_found", "原蓝票账簿不存在或不可见");
      this.runner.expected(blue, parsed.expectedRevision);
      if (blue.state !== "quarantined" || blue.activeMatchId) invoiceConflict("此入口只办理尚未进入业务分配的部分红冲蓝票");
      const original = await this.document(context, blue, "blue"), corrections = (await repository.corrections(enterpriseId, blue.id)).filter(value => value.blueBookId === blue.id);
      if (!corrections.length || corrections.some(value => value.blueDocumentId !== original.id)) invoiceConflict("须先核实本企业原蓝票真实红冲链");
      const selected = new Set(parsed.reds.map(value => value.bookId)), redIds = new Set(corrections.map(value => value.redDocumentId));
      if (selected.size !== parsed.reds.length || selected.size !== corrections.length || corrections.some(value => !selected.has(value.redBookId)))
        invoiceConflict("须一次配对原蓝票全部已确认红票，不能遗漏或重复抵减");
      // 同一税票只有一个租户级原文；另一方登记的红票也必须先在本企业核实，不能继续用过期蓝票净额。
      const knownReds = await repository.documentRedIds(original.id);
      if (knownReds.length !== redIds.size || knownReds.some(id => !redIds.has(id))) invoiceConflict("原税票还有未在本企业核实的真实红票，请先补齐双方原票更正事实");
      if (await repository.documentRedPending(original.id)) invoiceConflict("原蓝票仍有在途或结果未知的红冲，须先核明原外发结果");
      const blueMatch = await buildInvoiceMatch(this.runner, context, blue, original,
        parsed.lines.map(value => ({ ...value, originalAllocationId: null })), parsed.evidence);
      const originals = new Map(blueMatch.allocations.map(value => [value.id, value]));
      const related: Array<{ book: InvoiceBook; match: InvoiceMatch }> = [];
      for (const selection of parsed.reds) {
        const correction = corrections.find(value => value.redBookId === selection.bookId)!, red = await repository.book(enterpriseId, selection.bookId);
        if (!red || red.state !== "corrected" || red.activeMatchId || red.documentId !== correction.redDocumentId
          || red.counterpartyId !== blue.counterpartyId || red.direction !== blue.direction) invoiceConflict("更正红票不属于当前未分配的原蓝红链");
        this.runner.expected(red, selection.expectedRevision);
        const document = await this.document(context, red!, "red");
        if (red!.requestId) {
          const request = await repository.request(enterpriseId, red!.requestId);
          if (!request || request.purpose !== "correction" || request.state !== "completed" || request.documentId !== document.id)
            invoiceConflict("真实更正红票须已核明其原申请占用转换");
        }
        for (const line of correction.lines) if (!sameInvoiceAmounts(line.amounts, sumInvoiceAmounts(document.lines
          .filter(value => value.originalDocumentId === original.id && value.originalLineId === line.originalLineId).map(value => value.amounts))))
          invoiceConflict("真实红票与原更正行金额不一致");
        const lines = selection.lines.map(line => {
          const actual = document.lines.find(value => value.lineId === line.documentLineId);
          const allocation = blueMatch.allocations.find(value => value.documentLineId === actual?.originalLineId && value.chargeId === line.chargeId);
          if (!allocation || actual?.originalDocumentId !== original.id) invoiceConflict("每笔红票须配对本次原蓝票同费用行");
          return { ...line, originalAllocationId: allocation!.id };
        });
        related.push({ book: red!, match: await buildInvoiceMatch(this.runner, context, red!, document, lines, parsed.evidence, originals) });
      }
      const redAllocations = related.flatMap(value => value.match.allocations);
      for (const allocation of blueMatch.allocations) assertInvoiceQuota(sumInvoiceAmounts(redAllocations.filter(value => value.originalAllocationId === allocation.id).map(value => value.amounts)), { available: allocation.amounts });
      const request = blue.requestId ? await repository.request(enterpriseId, blue.requestId) : undefined;
      if (blue.requestId && (!request || request.purpose !== "business" || request.colour !== "blue" || !invoiceHeld(request)
        || request.documentId !== original.id || !matchingHeader(request.header, original.header))) invoiceConflict("原蓝票申请须仍保留同一外发结果的有效占用");
      if (request) {
        assertInvoiceReissueMatch(request, blueMatch.allocations.map(line => line.chargeId));
        if (request.lines.some(line => line.originalAllocationId !== null || line.rawOriginal !== null)
          || !sameInvoiceAmounts(sumInvoiceAmounts(request.lines.map(line => line.amounts)), request.amounts)) invoiceConflict("原蓝票申请的逐行开具依据不完整");
        const expected = new Map(request.lines.map(line => [line.chargeId, line.amounts]));
        const actual = new Map([...new Set(blueMatch.allocations.map(line => line.chargeId))].map(chargeId => [chargeId,
          sumInvoiceAmounts(blueMatch.allocations.filter(line => line.chargeId === chargeId).map(line => line.amounts))]));
        if (expected.size !== request.lines.length) invoiceConflict("原蓝票申请不能重复归集同一费用");
        if ((expected.size !== actual.size || [...expected].some(([chargeId, amounts]) => !actual.has(chargeId) || !sameInvoiceAmounts(amounts, actual.get(chargeId)!))
          || !sameInvoiceAmounts(request.amounts, original.amounts)) && !parsed.discrepancyEvidence)
          invoiceConflict("原蓝票与申请逐行价税不同，蓝红票配对前须核明原请求完整结果及差异，不能自动释放占用");
      }
      for (const chargeId of new Set(blueMatch.allocations.map(value => value.chargeId))) {
        const allocations = blueMatch.allocations.filter(value => value.chargeId === chargeId), facts = await this.runner.facts(context, chargeId);
        // 只在本次原事务的额度校验中加入真实红票；落库时仍保存蓝票全额及红票全额各一次。
        assertInvoiceQuota(sumInvoiceAmounts(allocations.map(value => value.amounts)), invoiceQuota(allocations[0].basis,
          [...facts.allocations, ...redAllocations.filter(value => value.chargeId === chargeId)], facts.requests, facts.books, facts.observations, request?.id, blue.id));
      }
      await repository.appendMatch(blueMatch);
      for (const value of related) await repository.appendMatch(value.match);
      const matchedBook = (book: InvoiceBook, match: InvoiceMatch) => InvoiceBookSchema.parse({ ...book, ...this.runner.stamp(context, book),
        state: "matched", activeMatchId: match.id, affectedChargeIds: [...new Set(match.allocations.map(value => value.chargeId))], differences: [], evidence: parsed.evidence });
      const value = matchedBook(blue, blueMatch), relatedMatches = related.map(item => ({ book: matchedBook(item.book, item.match), match: item.match }));
      await repository.saveBook(value, blue.revision);
      for (let index = 0; index < related.length; index++) await repository.saveBook(relatedMatches[index].book, related[index].book.revision);
      if (request) await repository.saveRequest(InvoiceRequestSchema.parse({ ...request, ...this.runner.stamp(context, request), state: "completed",
        resultEvidence: parsed.discrepancyEvidence ?? parsed.evidence, externalReference: request.externalReference ?? original.identityNumber, documentId: original.id }), request.revision);
      return { kind: "book", value, document: original, match: blueMatch, relatedMatches };
    });
  }
}
