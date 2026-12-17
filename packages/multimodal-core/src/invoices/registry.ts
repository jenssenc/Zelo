/** 真实外部票据先留原始事实并隔离，匹配成功才从申请占用转实际分配；红票和退款分别处理。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { moneyCents } from "../settlements/ledger";
import { InvoiceBookPage, InvoiceBookQuery, InvoiceBookSchema, InvoiceDetailSchema, InvoiceDocumentSchema, InvoiceEventSchema,
  InvoiceObservationSchema, InvoiceQuery, InvoiceRequestSchema, MatchInvoice, RecordInvoiceEvent, redInformationSettled, RegisterExternalInvoice, ResolveInvoiceObservation,
  type InvoiceBook, type InvoiceBookChargeTrace, type InvoiceDocument, type InvoiceRequest, type InvoiceResult } from "./contracts";
import type { InvoiceContext, InvoiceContextRunner } from "./context";
import { prepareInvoiceRegistrationIn } from "./external-import/preparation";
import { assertInvoiceQuota, invoiceConflict, invoiceHeld, invoiceQuota, redInvoiceQuota, sameInvoiceAmounts, sumInvoiceAmounts } from "./ledger";
import { assertInvoiceOriginalResolved, buildInvoiceMatch, matchingHeader } from "./matching";
import { invoiceBookDocument, invoiceBookMatchAt, invoiceBookOriginalDocument, InvoiceBookSourceMissingError, invoiceTranscriptionDocument } from "./documents";
import { readSettlementScopeIn } from "../settlements/list-scope/service";
import { readInvoiceChargeIn, readInvoiceChargesIn, assertInvoiceReceiptAuthority } from "./read-authority";
import { assertInvoiceReissueMatch, invoiceReissueOptionIn } from "./reissue";
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
function assertLinkedRequest(book: InvoiceBook, request: InvoiceRequest) {
  if (book.direction !== "outgoing" || book.requestId !== request.id || book.tenantId !== request.tenantId
    || book.enterpriseId !== request.enterpriseId || book.counterpartyId !== request.counterpartyId || book.documentId !== request.documentId)
    invoiceConflict("原申请与本企业真实票据账簿的关联不一致，请先核实原登记");
}
export class InvoiceRegistryService {
  constructor(private readonly runner: InvoiceContextRunner) {}
  private async chargeTraceIn(context: InvoiceContext, book: InvoiceBook, chargeId: string): Promise<InvoiceBookChargeTrace> {
    const repository = context.store.invoices, legallyVoided = book.state === "voided" || await repository.documentVoided(book.documentId);
    let original: InvoiceDocument | undefined;
    try { original = await invoiceBookDocument(repository, book); }
    catch (error) { if (!(error instanceof InvoiceBookSourceMissingError)) throw error; }
    const matched = original && !legallyVoided && book.state === "matched";
    const match = matched ? await invoiceBookMatchAt(repository, book) : undefined;
    if (matched && (!match || match.id !== book.activeMatchId)) return invoiceConflict("来票账簿缺少当前有效匹配");
    if (original) await this.runner.assertResultAccess(context, { kind: "book", value: book, document: original, match: match ?? null });
    let matching: InvoiceBookChargeTrace["matching"] = null;
    if (original && match) {
      const document = original;
      const lines = match.allocations.filter(line => line.chargeId === chargeId);
      if (!lines.length || lines.some(line => line.basis.chargeId !== chargeId || line.colour !== document.colour
        || !document.lines.some(source => source.lineId === line.documentLineId))) return invoiceConflict("来票有效分配与本费用或原票行不符");
      matching = { id: match.id, amounts: sumInvoiceAmounts(lines.map(line => line.amounts)) };
    }
    return { bookId: book.id, documentId: book.documentId, legallyVoided, matching,
      document: original ? { identityNumber: original.identityNumber, issuedAt: original.issuedAt, colour: original.colour } : null };
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = InvoiceBookQuery.parse(input); return this.runner.read(principal, enterpriseId, async context => {
      const original = query.chargeTrace && query.chargeId ? await readInvoiceChargeIn(context, this.runner.sources, query.chargeId) : undefined;
      if (query.chargeTrace && (!original || original.direction !== "payable" || original.state !== "confirmed" || query.direction !== "incoming"
        || query.requestId || query.counterpartyId && query.counterpartyId !== original.counterpartyId))
        return invoiceConflict("来票核对须指定本企业已确认的原应付费用和进项方向");
      const request = query.requestId ? await context.store.invoices.request(enterpriseId, query.requestId) : undefined;
      if (query.requestId && (!request || request.id !== query.requestId)) throw new MultimodalError("not_found", "原开票申请不存在或不可见");
      if (request) await assertInvoiceReceiptAuthority(context, this.runner.sources, { kind: "request", value: request });
      const page = await context.store.invoices.books(enterpriseId, query, await readSettlementScopeIn(context, { readScope: this.runner.sources.readScope }));
      const trace: InvoiceBookChargeTrace[] = [];
      for (const book of page.rows) {
        if (request) assertLinkedRequest(book, request);
        if (original && (book.tenantId !== original.tenantId || book.enterpriseId !== enterpriseId || book.direction !== "incoming"
          || book.counterpartyId !== original.counterpartyId || !book.affectedChargeIds.includes(original.id)))
          return invoiceConflict("来票查询返回了与本费用不符的原账簿");
        await readInvoiceChargesIn(context, this.runner.sources, book);
        if (original) trace.push(await this.chargeTraceIn(context, book, original.id));
      }
      return InvoiceBookPage.parse({ ...page, rows: page.rows.map(book => ({ ...book, attachments: [], originalDocument: null })),
        ...(original ? { chargeTrace: { chargeId: original.id, rows: trace } } : {}) });
    });
  }
  async book(context: InvoiceContext, id: string) {
    Id.parse(id); const book = await context.store.invoices.book(context.enterprise.id, id);
    if (!book) throw new MultimodalError("not_found", "本企业票据账簿不存在或不可见");
    await readInvoiceChargesIn(context, this.runner.sources, book); return book;
  }
  async document(context: InvoiceContext, id: string) {
    const document = await context.store.invoices.document(id);
    if (!document || document.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "原票据不存在或不可见"); return document;
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      const book = await this.book(context, id), repository = context.store.invoices;
      const document = await invoiceBookDocument(repository, book), originalDocument = await invoiceBookOriginalDocument(repository, book), raw = await this.document(context, book.documentId);
      const transcriptions = (await repository.transcriptions(enterpriseId, id)).map(value => ({ ...value, document: invoiceTranscriptionDocument(value, book, raw) })),
        observations = await repository.documentObservations(enterpriseId, book.documentId);
      const matches = await repository.matches(enterpriseId, id), corrections = await repository.corrections(enterpriseId, id);
      await this.runner.assertResultAccess(context, { kind: "book", value: book, document, match: null });
      for (const match of matches) await assertInvoiceReceiptAuthority(context, this.runner.sources, { kind: "book", value: book, document, match });
      for (const value of observations) await this.runner.assertResultAccess(context, { kind: "observation", value });
      for (const correction of corrections) {
        const blue = await this.book(context, correction.blueBookId), red = await this.book(context, correction.redBookId);
        await assertInvoiceReceiptAuthority(context, this.runner.sources, { kind: "correction", value: correction, blue, red });
      }
      await this.runner.assertFiles(context, [...book.attachments, ...document.attachments, ...(originalDocument?.attachments ?? []), ...transcriptions.flatMap(value => value.document.attachments), ...observations.flatMap(value => value.registration.attachments)]);
      const reissue = document.colour === "red" ? await invoiceReissueOptionIn(context, this.runner.sources, book) : undefined;
      return InvoiceDetailSchema.parse({ book, document, matches,
        originalDocument: originalDocument ?? undefined, transcriptions, ...(reissue ? { reissue } : {}),
        events: await repository.events(enterpriseId, id), corrections, observations,
        legallyVoided: await repository.documentVoided(book.documentId), automaticVerification: "not_connected", automaticIssuing: "not_connected" });
    });
  }
  register(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = RegisterExternalInvoice.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:register", "invoice-external-register", parsed, context => this.registerIn(context, parsed));
  }
  /** 原Native参加者；调用方负责唯一操作收据，批量保存须核预检来源且不另开Execution。 */
  async registerIn(context: InvoiceContext, input: unknown, expectedSourceFingerprint?: string): Promise<InvoiceResult> {
    const parsed = RegisterExternalInvoice.parse(input), { operationId: _operationId, ...registration } = parsed;
    const prepared = await prepareInvoiceRegistrationIn(context, this.runner, registration);
    if (expectedSourceFingerprint && prepared.sourceFingerprint !== expectedSourceFingerprint)
      throw new MultimodalError("revision_conflict", "原费用、票据或申请已变化，请重新预检");
    const { fields, identityKey, fingerprint, differences, existing, existingBook, currentDocument, request, affectedChargeIds } = prepared;
    const enterpriseId = context.enterprise.id, repository = context.store.invoices;
    const localDocument = InvoiceDocumentSchema.parse({ ...fields, id: existing?.id ?? randomUUID(), tenantId: context.access.tenantId, identityKey, fingerprint,
      registeredBy: context.access.userId, registeredAt: this.runner.clock().toISOString(), registeredEnterpriseId: enterpriseId, channelResult: "external_manual" });
    const ensureBook = async (document: InvoiceDocument) => {
      if (existingBook) {
        if (existingBook.originalDocument || existingBook.activeTranscriptionId) return existingBook;
        if ((await repository.documentObservations(enterpriseId, document.id)).some(value => value.state === "pending"))
          invoiceConflict("旧账簿已有本方待核原文，请先沿原差异核实录入更正");
        if (existingBook.activeMatchId && localDocument.fingerprint !== document.fingerprint)
          invoiceConflict("已匹配票据须沿原纠错流程，不能借补录本方来源改写金额");
        const recovered = InvoiceBookSchema.parse({ ...existingBook, ...this.runner.stamp(context, existingBook), originalDocument: localDocument });
        await repository.saveBook(recovered, existingBook.revision); return recovered;
      }
      const value = InvoiceBookSchema.parse({ ...this.runner.stamp(context), documentId: document.id, originalDocument: localDocument, direction: parsed.direction,
        counterpartyId: parsed.counterpartyId, requestId: parsed.requestId, affectedChargeIds, state: "quarantined", activeMatchId: null,
        differences, attachments: parsed.attachments, evidence: parsed.evidence });
      await repository.saveBook(value, 0);
      if (request) await repository.saveRequest(InvoiceRequestSchema.parse({ ...request, ...this.runner.stamp(context, request), state: "unknown",
        externalOperationId: request.externalOperationId ?? randomUUID(), documentId: document.id, resultEvidence: "已登记真实票据，原占用保留至匹配或合法更正" }), request.revision);
      return value;
    };
    if (currentDocument && currentDocument.fingerprint !== fingerprint) {
      const { operationId: _operationId, ...registration } = parsed;
      // 同票首次在另一企业出现差异时也建立本方隔离账簿，否则无原账簿可核实更正。
      const book = await ensureBook(currentDocument);
      const originalFingerprint = book.activeTranscriptionId ? currentDocument.fingerprint : book.originalDocument?.fingerprint ?? currentDocument.fingerprint;
      const observationKey = digest([currentDocument.id, originalFingerprint, fingerprint, parsed.direction, parsed.counterpartyId, parsed.requestId, [...affectedChargeIds].sort()]);
      const previous = await repository.observationByKey(enterpriseId, observationKey);
      if (previous) return { kind: "observation", value: previous };
      const value = InvoiceObservationSchema.parse({ ...this.runner.stamp(context), documentId: currentDocument.id, originalFingerprint,
        fingerprint, observationKey, bookId: book.id, registration: { ...registration, affectedChargeIds }, counterpartyId: parsed.counterpartyId, state: "pending", resolution: null });
      await repository.saveObservation(value, 0); return { kind: "observation", value };
    }
    const document = currentDocument ?? localDocument;
    const book = existingBook;
    if (book) {
      if (book.direction !== parsed.direction || book.counterpartyId !== parsed.counterpartyId || book.requestId !== parsed.requestId) invoiceConflict("该真实票据已经登记本企业账簿，请在原记录办理匹配或纠错");
      if (JSON.stringify([...book.affectedChargeIds].sort()) !== JSON.stringify([...affectedChargeIds].sort())) invoiceConflict("原票已登记不同费用关联，须在原记录明确匹配或纠错，不能当作重复登记成功");
      const value = await ensureBook(document), own = await invoiceBookDocument(repository, value);
      await this.runner.assertFiles(context, [...value.attachments, ...own.attachments]);
      return { kind: "book", value, document: own, match: null };
    }
    if (!existing) await repository.appendDocument(document);
    const value = await ensureBook(document);
    return { kind: "book", value, document: await invoiceBookDocument(repository, value), match: null };
  }
  observations(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = InvoiceQuery.parse(input); return this.runner.read(principal, enterpriseId, async context => {
      const page = await context.store.invoices.observations(enterpriseId, query, await readSettlementScopeIn(context, { readScope: this.runner.sources.readScope }));
      for (const value of page.rows) await this.runner.assertResultAccess(context, { kind: "observation", value }); return page;
    });
  }
  observation(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id); return this.runner.read(principal, enterpriseId, async context => {
      const value = await context.store.invoices.observation(enterpriseId, id);
      if (!value) throw new MultimodalError("not_found", "同号差异记录不存在或不可见");
      await this.runner.assertResultAccess(context, { kind: "observation", value }); return value;
    });
  }
  resolveObservation(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ResolveInvoiceObservation.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:match", `invoice-observation:${id}`, parsed, async context => {
      const repository = context.store.invoices, previous = await repository.observation(enterpriseId, id);
      if (!previous) throw new MultimodalError("not_found", "同号差异记录不存在或不可见"); this.runner.expected(previous, parsed.expectedRevision);
      if (previous.state !== "pending") invoiceConflict("原同号差异已完成核实，不能覆盖记录");
      const book = await this.book(context, parsed.bookId); this.runner.expected(book, parsed.expectedBookRevision);
      const document = await invoiceBookDocument(repository, book);
      if (book.documentId !== previous.documentId || document.fingerprint !== previous.originalFingerprint || book.counterpartyId !== previous.counterpartyId
        || previous.bookId !== null && previous.bookId !== book.id
        || book.direction !== previous.registration.direction || previous.registration.affectedChargeIds.some(chargeId => !book.affectedChargeIds.includes(chargeId)))
        invoiceConflict("须先在本企业登记并核实同一真实原票及全部受影响费用，不能以另一张票消除原差异");
      const value = InvoiceObservationSchema.parse({ ...previous, ...this.runner.stamp(context, previous), state: "resolved", resolution: {
        bookId: book.id, bookRevision: book.revision, externalReference: parsed.externalReference, evidence: parsed.evidence,
        resolvedAt: this.runner.clock().toISOString(), resolvedBy: context.access.userId } });
      await repository.saveObservation(value, previous.revision); return { kind: "observation", value };
    });
  }
  private async replaceable(context: InvoiceContext, book: InvoiceBook) {
    if (!book.activeMatchId) return;
    const previous = (await context.store.invoices.matches(context.enterprise.id, book.id)).find(value => value.id === book.activeMatchId);
    if (!previous) invoiceConflict("原匹配版本缺失");
    for (const allocation of previous!.allocations) {
      if (allocation.colour !== "blue") continue;
      const facts = await this.runner.facts(context, allocation.chargeId);
      if (facts.allocations.some(value => value.originalAllocationId === allocation.id) || facts.requests.some(value => invoiceHeld(value) && value.lines.some(line => line.originalAllocationId === allocation.id)))
        invoiceConflict("原蓝票分配已有真实红票或在途红冲，须先核对原红字链，不能改配或作废");
    }
  }
  match(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = MatchInvoice.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:match", `invoice-match:${id}`, parsed, async context => {
      const book = await this.book(context, id); this.runner.expected(book, parsed.expectedRevision);
      if (["voided", "corrected"].includes(book.state) || await context.store.invoices.documentVoided(book.documentId)) invoiceConflict("依法作废或已完成原票更正的票据不能重新匹配");
      if ((await context.store.invoices.corrections(enterpriseId, id)).length
        || (await context.store.invoices.rawRedRequests(enterpriseId, book.documentId)).some(value => invoiceHeld(value))) invoiceConflict("原票已进入隔离红冲纠错链，须继续沿原票更正办理");
      await this.replaceable(context, book);
      const repository = context.store.invoices, document = await invoiceBookDocument(repository, book);
      if (document.colour === "blue" && await repository.documentHasRed(document.id)) invoiceConflict("原蓝票已有真实红票，须在红字更正配对入口共同核对剩余金额");
      const request = book.requestId ? await repository.request(enterpriseId, book.requestId) : undefined;
      if (book.requestId && !request) invoiceConflict("原开票申请记录缺失");
      if (request?.purpose === "correction") invoiceConflict("隔离原票纠错申请只在真实蓝红票更正入口转换，不形成费用分配");
      if (request?.colour === "red" && request.state !== "completed" && !redInformationSettled(request.redConfirmation))
        invoiceConflict("请先核明原红冲申请的红字信息确认，真实红票及原占用继续保留");
      if (request) {
        assertLinkedRequest(book, request);
        await assertInvoiceReceiptAuthority(context, this.runner.sources, { kind: "request", value: request });
        if (request.state !== "completed" && !invoiceHeld(request)) invoiceConflict("原开票申请没有可转换占用");
        if (request.colour !== document.colour || !matchingHeader(request.header, document.header)) invoiceConflict("真实票据不能转换为不同颜色或主体的原申请");
      }
      const match = await buildInvoiceMatch(this.runner, context, book, document, parsed.lines, parsed.evidence), allocations = match.allocations;
      assertInvoiceReissueMatch(request, allocations.map(line => line.chargeId));
      const groups = new Set(allocations.map(value => `${value.chargeId}:${value.originalAllocationId ?? "blue"}`));
      for (const key of groups) {
        const values = allocations.filter(value => `${value.chargeId}:${value.originalAllocationId ?? "blue"}` === key), first = values[0], total = sumInvoiceAmounts(values.map(value => value.amounts));
        const facts = await this.runner.facts(context, first.chargeId);
        if (document.colour === "blue") assertInvoiceQuota(total, invoiceQuota(first.basis, facts.allocations, facts.requests, facts.books, facts.observations, request?.id, id));
        else assertInvoiceQuota(total, redInvoiceQuota((await repository.allocation(enterpriseId, first.originalAllocationId!))!, facts.allocations, facts.requests, request?.id, id));
      }
      if (request && request.state !== "completed") {
        const requestAmounts = new Map(request.lines.map(line => [`${line.chargeId}:${line.originalAllocationId ?? "blue"}`, line.amounts]));
        const actualAmounts = new Map([...groups].map(key => [key, sumInvoiceAmounts(allocations.filter(line => `${line.chargeId}:${line.originalAllocationId ?? "blue"}` === key).map(line => line.amounts))]));
        if ((requestAmounts.size !== actualAmounts.size || [...requestAmounts].some(([key, amounts]) => !actualAmounts.has(key) || !sameInvoiceAmounts(amounts, actualAmounts.get(key)!)))
          && !parsed.discrepancyEvidence) invoiceConflict("真实票据与原申请逐行价税不同，须明确核实差异后才转换原占用");
        const value = InvoiceRequestSchema.parse({ ...request, ...this.runner.stamp(context, request), state: "completed", documentId: document.id,
          resultEvidence: parsed.discrepancyEvidence ?? parsed.evidence, externalReference: request.externalReference ?? document.identityNumber });
        await repository.saveRequest(value, request.revision);
      }
      await repository.appendMatch(match);
      const value = InvoiceBookSchema.parse({ ...book, ...this.runner.stamp(context, book), state: "matched", activeMatchId: match.id,
        affectedChargeIds: [...new Set(allocations.map(line => line.chargeId))], differences: [], evidence: parsed.evidence });
      await repository.saveBook(value, book.revision); return { kind: "book", value, document, match };
    });
  }
  recordEvent(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = RecordInvoiceEvent.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:tax-facts", `invoice-event:${id}`, parsed, async context => {
      const book = await this.book(context, id); this.runner.expected(book, parsed.expectedRevision);
      if (parsed.kind === "download") invoiceConflict("客户下载须由原文件下载完成收据记录");
      const repository = context.store.invoices, document = await invoiceBookDocument(repository, book);
      if (Date.parse(parsed.occurredAt) > this.runner.clock().getTime() || Date.parse(parsed.occurredAt) < Date.parse(document.issuedAt)) invoiceConflict("票据事实日期须在开具后且不晚于当前时间");
      const events = await repository.events(enterpriseId, id);
      const related = events.filter(event => event.kind === parsed.kind && event.externalReference === parsed.externalReference);
      const original = related.find(event => !event.resolvesEventId), resolution = related.find(event => Boolean(event.resolvesEventId));
      if (related.some(event => event.tenantId !== book.tenantId || event.enterpriseId !== enterpriseId || event.bookId !== book.id || event.documentId !== document.id)
        || related.length !== Number(Boolean(original)) + Number(Boolean(resolution))
        || resolution && (!original || original.outcome !== "unknown" || resolution.resolvesEventId !== original.id || resolution.outcome === "unknown"))
        invoiceConflict("原外部票据记录的范围或待核关联不一致");
      if (parsed.resolvesEventId && (!original || original.id !== parsed.resolvesEventId || original.outcome !== "unknown" || parsed.outcome === "unknown"))
        invoiceConflict("须沿同一票据、事实类型和原外部引用登记已核实结果");
      if (!parsed.resolvesEventId && resolution) invoiceConflict("原外部引用已有核实结果，请查看原记录");
      const duplicate = parsed.resolvesEventId ? resolution : original;
      if (duplicate) {
        if (duplicate.outcome !== parsed.outcome || duplicate.occurredAt !== parsed.occurredAt || duplicate.evidence !== parsed.evidence)
          invoiceConflict(duplicate.outcome === "unknown" ? "请从原待核记录核实结果，沿用同一外部引用"
            : "原外部票据记录已有不同结果，须核对原凭据");
        return { kind: "event", value: duplicate, book };
      }
      let state = book.state;
      if (parsed.kind === "legal_void" && parsed.outcome === "confirmed") {
        await assertInvoiceOriginalResolved(repository, enterpriseId, document.id);
        if (document.header.invoiceType !== "other_legal" || document.colour !== "blue") invoiceConflict("数字化电子票据或红票不能用统一作废替代原红字流程");
        if (["voided", "corrected"].includes(book.state) || await repository.documentVoided(document.id)) invoiceConflict("该票据已依法作废或完成原票更正");
        if (await repository.documentHasRed(document.id) || await repository.documentRedPending(document.id))
          invoiceConflict("原票已有真实红票或在途红冲，不可重复以作废移出有效金额");
        await this.replaceable(context, book); state = "voided";
        if (book.requestId) {
          const request = await repository.request(enterpriseId, book.requestId);
          if (request && invoiceHeld(request)) await repository.saveRequest(InvoiceRequestSchema.parse({ ...request, ...this.runner.stamp(context, request), state: "failed",
            resultEvidence: parsed.evidence, externalReference: request.externalReference ?? parsed.externalReference }), request.revision);
        }
      }
      const { operationId: _operationId, expectedRevision: _expectedRevision, ...fields } = parsed;
      const value = InvoiceEventSchema.parse({ ...fields, ...this.runner.stamp(context), bookId: id, documentId: document.id });
      await repository.appendEvent(value);
      const updated = InvoiceBookSchema.parse({ ...book, ...this.runner.stamp(context, book), state });
      await repository.saveBook(updated, book.revision); return { kind: "event", value, book: updated };
    });
  }
}
