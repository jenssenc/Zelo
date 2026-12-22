/** 货主票据消费MM02成员与原订单范围；申请只进入待审，下载记录必须对应公共文件真实完成收据。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../contracts";
import type { Party } from "../directory-contracts";
import { BusinessReference } from "../settlements/contracts";
import { moneyCents } from "../settlements/ledger";
import { DecideInvoiceRequest, InvoiceAttachment, InvoiceBasisSchema, InvoiceEventSchema, InvoiceRequestSchema, SaveInvoiceRequest,
  type InvoiceAllocation, type InvoiceBasis, type InvoiceDocument, type InvoiceResult, type InvoiceRequest } from "./contracts";
import { CustomerBusinessInvoicesSchema, CustomerInvoiceBookSchema, CustomerInvoiceMergeOption, CustomerInvoiceOptionsQuery, CustomerInvoiceOptionsSchema,
  CustomerInvoiceReceiptSchema, CustomerInvoiceRequestSchema, CustomerInvoiceSelectionIds, DecideCustomerInvoiceRequest, RecordCustomerInvoiceDownload,
  ReviseCustomerInvoiceRequest, SubmitCustomerInvoice, customerInvoiceOptionEligible,
  type CustomerInvoiceBook, type CustomerInvoiceHistoricalBlueSource } from "./customer-contracts";
import type { InvoiceContext, InvoiceContextRunner } from "./context";
import type { InvoiceAccess, InvoiceStore, InvoiceStoredReceipt } from "./ports";
import type { InvoiceRequestService } from "./requests";
import { invoiceConflict, invoiceQuota } from "./ledger";
import { decodeInvoiceResult, InvoiceReceiptSchema } from "./receipts";
import { invoiceBookDocumentSource, invoiceBookMatchAt, invoiceBookMatchChain } from "./documents";
import { assertVerifiedInvoiceBasis } from "./basis";
import { customerFinanceSource } from "../settlements/customer-source";
import { readInvoiceDisputeQuotaIn, type InvoiceQuotaReadSources } from "./quota-read";
type CustomerContext = InvoiceContext & { customer: Party; memberRevision: number };
const unavailable = (): never => { throw new MultimodalError("not_found", "当前客户票据资料不存在或不可见"); };
export class InvoiceCustomerService {
  constructor(private readonly runner: InvoiceContextRunner, private readonly requests: InvoiceRequestService,
    private readonly quotaSources: InvoiceQuotaReadSources = {}) {}
  private async context(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string, customerId: string, write = false): Promise<CustomerContext> {
    Id.parse(enterpriseId); Id.parse(customerId);
    if (!access.invoicePermissions?.includes("invoices:self")) throw new MultimodalError("denied", "缺少当前客户票据权限");
    const enterprise = await store.find(enterpriseId), customer = await store.directory.party(enterpriseId, customerId);
    if (!enterprise || enterprise.id !== enterpriseId || enterprise.tenantId !== access.tenantId
      || !customer || customer.id !== customerId || customer.tenantId !== access.tenantId || customer.enterpriseId !== enterpriseId
      || customer.kind !== "customer" || customer.state === "deleted") unavailable();
    const matches = (await store.directory.customerMembers(enterpriseId, customerId)).filter(value => value.userId === access.userId);
    const member = matches.length === 1 && matches[0].enterpriseId === enterpriseId && matches[0].partyId === customerId
      && matches[0].active ? matches[0] : undefined;
    if (!member || write && !["administrator", "finance"].includes(member.role)) throw new MultimodalError("denied", "当前客户成员或发票办理岗位未授权");
    if (write && !["active", "suspended"].includes(enterprise!.state)) invoiceConflict("企业尚未开通票据办理");
    return { store, access, enterprise: enterprise!, customer: customer!, memberRevision: member.revision };
  }
  private async assertCurrentMember(context: CustomerContext) {
    const current = await this.context(context.store, context.access, context.enterprise.id, context.customer.id);
    if (current.memberRevision !== context.memberRevision) unavailable();
  }
  private async business(context: CustomerContext, business: BusinessReference, optional = false) {
    BusinessReference.parse(business);
    if (!this.runner.sources.customerBusiness) invoiceConflict("原客户订单与服务数据范围尚未接入");
    const fact = await this.runner.sources.customerBusiness!(context.store, context.access, context.enterprise.id, context.customer.id, business);
    const allowed = Boolean(fact && fact.tenantId === context.access.tenantId && fact.enterpriseId === context.enterprise.id && fact.customerId === context.customer.id
      && fact.userId === context.access.userId && fact.business.kind === business.kind && fact.business.id === business.id);
    if (!allowed && !optional) unavailable(); return allowed;
  }
  private async charge(context: CustomerContext, chargeId: string, optional = false) {
    const charge = await context.store.settlements.charge(context.enterprise.id, Id.parse(chargeId));
    if (!charge || charge.id !== chargeId || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
      || charge.direction !== "receivable" || charge.counterpartyId !== context.customer.id || charge.state !== "confirmed"
      || !await this.business(context, charge.business, optional)) { if (optional) return; unavailable(); }
    return charge;
  }
  private async request(context: CustomerContext, id: string, optional = false) {
    const value = await context.store.invoices.request(context.enterprise.id, Id.parse(id));
    if (!value || value.id !== id) { if (optional) return; return unavailable(); }
    return this.requestView(context, value, optional);
  }
  private async requestView(context: CustomerContext, value: InvoiceRequest, optional = false) {
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
      || value.counterpartyId !== context.customer.id || value.purpose !== "business") { if (optional) return; return unavailable(); }
    const lines = [];
    for (const line of value!.lines) {
      const charge = await this.charge(context, line.chargeId, optional);
      if (!charge || !line.basis || line.rawOriginal || line.basis.chargeId !== line.chargeId) { if (optional) return; return unavailable(); }
      lines.push({ chargeId: line.chargeId, originalAllocationId: line.originalAllocationId, business: line.basis.business, serviceName: line.basis.serviceName, amounts: line.amounts,
        ...await this.basisSource(context, line.basis) });
    }
    return CustomerInvoiceRequestSchema.parse({ id: value!.id, revision: value!.revision, colour: value!.colour, header: value!.header, state: value!.state,
      lines, amounts: value!.amounts, createdAt: value!.createdAt, sourceUpdatedAt: value!.updatedAt, documentId: value!.documentId,
      evidence: value.evidence, resultEvidence: value.resultEvidence });
  }
  private async basisSource(context: CustomerContext, basis: InvoiceBasis) {
    if (basis.tenantId !== context.access.tenantId || basis.enterpriseId !== context.enterprise.id || basis.counterpartyId !== context.customer.id || basis.direction !== "outgoing") unavailable();
    await this.business(context, basis.business);
    // 只找申请快照引用的原版本；当前最新人工核实版本不代表历史申请依据。
    const record = (await context.store.invoices.verifiedBases(context.enterprise.id, basis.chargeId)).find(value => value.id === basis.sourceVersion);
    if (record) {
      assertVerifiedInvoiceBasis(record, context.access.tenantId, context.enterprise.id, basis.chargeId);
      if (JSON.stringify(InvoiceBasisSchema.parse(record.basis)) !== JSON.stringify(InvoiceBasisSchema.parse(basis))) invoiceConflict("申请快照与原核实依据版本不符");
    }
    return { chargeRevision: basis.chargeRevision, sourceVersion: basis.sourceVersion, sourceUpdatedAt: record?.updatedAt ?? null, project: basis.project ?? null };
  }
  private async historicalBlueSources(context: CustomerContext, red: InvoiceDocument, redAllocations: readonly InvoiceAllocation[]): Promise<CustomerInvoiceHistoricalBlueSource[]> {
    const repository = context.store.invoices, { id: enterpriseId } = context.enterprise, { tenantId } = context.access;
    // allocation()在活动且未作废的分配上算额度。这里由红票原行定位候选账簿，再按原分配号核完整前驱链。
    const source = async (documentId: string) => {
      try {
        const book = await repository.bookByDocument(enterpriseId, documentId);
        if (!book || book.documentId !== documentId || book.tenantId !== tenantId || book.enterpriseId !== enterpriseId
          || book.counterpartyId !== context.customer.id || book.direction !== "outgoing" || !book.activeMatchId) return;
        const chain = await invoiceBookMatchChain(repository, book);
        const current = await this.book(context, book.id, true);
        if (!current || current.colour !== "blue" || current.documentId !== documentId || current.revision !== book.revision
          || current.matching?.id !== book.activeMatchId) return;
        return { book, chain };
      } catch (error) {
        if (error instanceof MultimodalError && ["denied", "not_found", "state_conflict"].includes(error.code)) return;
        throw error;
      }
    };
    const checked = new Map<string, Awaited<ReturnType<typeof source>>>(), result: CustomerInvoiceHistoricalBlueSource[] = [];
    for (const redAllocation of redAllocations) {
      if (!redAllocation.originalAllocationId) continue;
      const lines = red.lines.filter(row => row.lineId === redAllocation.documentLineId);
      const line = lines.length === 1 ? lines[0] : undefined;
      if (!line?.originalDocumentId || !line.originalLineId || line.originalDocumentId === red.id) continue;
      if (!checked.has(line.originalDocumentId)) checked.set(line.originalDocumentId, await source(line.originalDocumentId));
      const candidate = checked.get(line.originalDocumentId);
      if (!candidate) continue;
      const found = candidate.chain.flatMap(match => match.allocations.filter(row => row.id === redAllocation.originalAllocationId).map(allocation => ({ match, allocation })));
      if (found.length !== 1) continue;
      const { match, allocation } = found[0], basis = allocation.basis, business = redAllocation.basis.business;
      if (match.id === candidate.book.activeMatchId || allocation.colour !== "blue" || allocation.originalAllocationId !== null
        || allocation.documentLineId !== line.originalLineId || allocation.chargeId !== redAllocation.chargeId
        || basis.chargeId !== allocation.chargeId || basis.tenantId !== tenantId || basis.enterpriseId !== enterpriseId
        || basis.counterpartyId !== context.customer.id || basis.direction !== "outgoing" || basis.business.kind !== business.kind || basis.business.id !== business.id) continue;
      const charge = await this.charge(context, allocation.chargeId, true);
      if (!charge || charge.business.kind !== business.kind || charge.business.id !== business.id) continue;
      result.push({ redAllocationId: redAllocation.id, originalAllocationId: allocation.id, bookId: candidate.book.id, bookRevision: candidate.book.revision,
        documentId: allocation.documentId, documentLineId: allocation.documentLineId, matchId: match.id, matchRevision: match.revision, matchedAt: match.createdAt,
        chargeId: allocation.chargeId, business });
    }
    return result;
  }
  private async book(context: CustomerContext, id: string, optional = false, includeHistory = false): Promise<CustomerInvoiceBook | undefined> {
    const repository = context.store.invoices, book = await repository.book(context.enterprise.id, Id.parse(id));
    if (!book || book.id !== id || book.tenantId !== context.access.tenantId || book.enterpriseId !== context.enterprise.id || book.direction !== "outgoing" || book.counterpartyId !== context.customer.id || !book.activeMatchId || !["matched", "voided"].includes(book.state)) { if (optional) return; unavailable(); }
    const attachmentTargets: { scene: "invoice_book" | "invoice_request" | "invoice_business"; id: string; enterpriseId: string }[] = [
      { scene: "invoice_book", id: book!.id, enterpriseId: context.enterprise.id },
      ...(book!.requestId ? [{ scene: "invoice_request" as const, id: book!.requestId, enterpriseId: context.enterprise.id }] : [])
    ];
    const charges = new Map<string, NonNullable<Awaited<ReturnType<InvoiceCustomerService["charge"]>>>>();
    for (const chargeId of book!.affectedChargeIds) {
      const charge = await this.charge(context, chargeId, optional); if (!charge) return;
      charges.set(charge.id, charge);
      if (!attachmentTargets.some(target => target.scene === "invoice_business" && target.id === charge.business.id))
        attachmentTargets.push({ scene: "invoice_business", id: charge.business.id, enterpriseId: context.enterprise.id });
    }
    const { document, source: documentSource } = await invoiceBookDocumentSource(repository, book!);
    if (!document || document.tenantId !== context.access.tenantId) unavailable();
    const match = await invoiceBookMatchAt(repository, book!);
    if (!match || new Set(match.allocations.map(line => line.id)).size !== match.allocations.length
      || new Set(match.allocations.map(line => line.chargeId)).size !== charges.size) unavailable();
    // 关系只取原活动匹配；不拿登记时的候选费用或同合同其他票据当作已匹配。
    const allocations = match!.allocations.map(line => {
      const charge = charges.get(line.chargeId), basis = line.basis;
      if (!charge || basis.chargeId !== line.chargeId || basis.tenantId !== context.access.tenantId || basis.enterpriseId !== context.enterprise.id
        || basis.counterpartyId !== context.customer.id || basis.direction !== "outgoing" || line.colour !== document.colour
        || basis.business.kind !== charge.business.kind || basis.business.id !== charge.business.id
        || !document.lines.some(original => original.lineId === line.documentLineId)) unavailable();
      return { id: line.id, documentLineId: line.documentLineId, chargeId: line.chargeId, business: basis.business, originalAllocationId: line.originalAllocationId };
    });
    await this.runner.assertFiles(context, document.attachments);
    const legallyVoided = await repository.documentVoided(document!.id);
    const historicalBlueSources = includeHistory && document.colour === "red" ? await this.historicalBlueSources(context, document, match!.allocations) : undefined;
    for (const chargeId of charges.keys()) await this.charge(context, chargeId);
    await this.context(context.store, context.access, context.enterprise.id, context.customer.id);
    return CustomerInvoiceBookSchema.parse({ id: book!.id, revision: book!.revision, documentId: document!.id, identityNumber: document!.identityNumber, colour: document!.colour,
      sourceUpdatedAt: book!.updatedAt, documentSource, matching: { id: match!.id, revision: match!.revision, sourceUpdatedAt: match!.updatedAt, allocations },
      ...(historicalBlueSources?.length ? { historicalBlueSources } : {}),
      header: document!.header, issuedAt: document!.issuedAt, lines: document!.lines, amounts: document!.amounts, attachments: document!.attachments, attachmentTargets,
      state: book!.state, legallyVoided, automaticVerification: "not_connected" });
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string, customerId: string, work: (context: CustomerContext) => Promise<Result>) {
    if (principal.audience !== "client") throw new MultimodalError("denied", "此入口仅供原客户身份读取");
    return this.runner.execution.run({ principal, permission: "invoices:self", purpose: "business" }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId, customerId);
      const result = await work(context);
      await this.assertCurrentMember(context);
      return result;
    });
  }
  businessInvoices(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    const business = BusinessReference.parse(input);
    return this.read(principal, enterpriseId, customerId, async context => {
      await this.business(context, business);
      const requestIds = new Set<string>(), bookIds = new Set<string>();
      for (const charge of await context.store.settlements.businessCharges(enterpriseId, business)) {
        if (charge.direction !== "receivable" || charge.counterpartyId !== customerId || charge.state !== "confirmed") continue;
        for (const value of await context.store.invoices.chargeRequests(enterpriseId, charge.id)) requestIds.add(value.id);
        for (const value of await context.store.invoices.chargeBooks(enterpriseId, charge.id)) bookIds.add(value.id);
      }
      const requests = [], invoices = [];
      for (const id of requestIds) { const value = await this.request(context, id, true); if (value) requests.push(value); }
      for (const id of bookIds) { const value = await this.book(context, id, true); if (value) invoices.push(value); }
      return CustomerBusinessInvoicesSchema.parse({ enterpriseId, customerId, business, requests, invoices });
    });
  }
  getRequest(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string) { return this.read(principal, enterpriseId, customerId, async context => (await this.request(context, id))!); }
  private async option(context: CustomerContext, chargeId: string) {
    const enterpriseId = context.enterprise.id;
    const basis = await this.runner.basis(context, chargeId), facts = await this.runner.facts(context, chargeId);
    const source = await this.basisSource(context, basis);
    const matches = (await Promise.all(facts.books.map(book => context.store.invoices.matches(enterpriseId, book.id)))).flat();
    const quota = await readInvoiceDisputeQuotaIn(context,
      invoiceQuota(basis, facts.allocations, facts.requests, facts.books, facts.observations), this.quotaSources);
    const row = { chargeId, serviceName: basis.serviceName, header: basis.header, ...source, quota,
      quotaSource: customerFinanceSource({ basis: [{ id: source.sourceVersion, updatedAt: source.sourceUpdatedAt }],
        requests: facts.requests, books: facts.books, matches, observations: facts.observations,
        // 原争议源只有指纹，不能以票据更新时间冒充其发生时间。
        dispute: quota.dispute ? [{ id: quota.dispute.sourceFingerprint, updatedAt: null }] : [] }) };
    return { basis, row, selectionFingerprint: requestFingerprint({ basis, quota, source: row.quotaSource }) };
  }
  private async mergeOptions(context: CustomerContext, business: BusinessReference, anchorId: string, selectedIds: string[], after?: string) {
    const enterpriseId = context.enterprise.id, customerId = context.customer.id;
    const anchor = (await this.charge(context, anchorId))!;
    if (anchor.business.id !== business.id || anchor.business.kind !== business.kind) return unavailable();
    const anchorOption = await this.option(context, anchor.id), header = JSON.stringify(anchorOption.basis.header);
    const anchorRow = CustomerInvoiceMergeOption.parse({ ...anchorOption.row, selectionFingerprint: anchorOption.selectionFingerprint,
      business: anchor.business, chargeName: anchor.chargeName });
    const sameHeader = (value: Awaited<ReturnType<InvoiceCustomerService["option"]>>) => JSON.stringify(value.basis.header) === header;
    const selected = [anchorRow], excluded = new Set(selectedIds);
    for (const id of selectedIds.slice(1)) {
      const charge = (await this.charge(context, id))!, value = await this.option(context, id);
      if (!sameHeader(value)) return invoiceConflict("原选费用的销购主体、票种或渠道条件已变化，请重新选择");
      selected.push(CustomerInvoiceMergeOption.parse({ ...value.row, selectionFingerprint: value.selectionFingerprint,
        business: charge.business, chargeName: charge.chargeName }));
    }
    const candidates: typeof selected = [];
    const repository = context.store.settlements;
    let cursor = after;
    // 游标来自已显示的获权费用；未授权、无有效开票依据或抬头不合的原行不计入页数。
    while (candidates.length <= 20) {
      const ids = await repository.scanCustomerReceivableIds(enterpriseId, customerId, cursor, 100);
      for (const id of ids) {
        Id.parse(id);
        if (cursor && id <= cursor) return invoiceConflict("原费用候选顺序不符");
        cursor = id;
        if (excluded.has(id)) continue;
        try {
          const charge = await this.charge(context, id, true);
          if (!charge) continue;
          const value = await this.option(context, id);
          if (!sameHeader(value) || !customerInvoiceOptionEligible(value.row)) continue;
          candidates.push(CustomerInvoiceMergeOption.parse({ ...value.row, selectionFingerprint: value.selectionFingerprint,
            business: charge.business, chargeName: charge.chargeName }));
          if (candidates.length > 20) break;
        } catch (error) {
          if (!(error instanceof MultimodalError && ["not_found", "denied", "state_conflict", "revision_conflict"].includes(error.code))) throw error;
        }
      }
      if (ids.length < 100) break;
    }
    await this.context(context.store, context.access, enterpriseId, customerId);
    for (const row of [...selected, ...candidates]) await this.business(context, row.business);
    return { anchorId, selected, nextAfter: candidates.length > 20 ? candidates[19].chargeId : null, candidates: candidates.slice(0, 20) };
  }
  options(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    const query = CustomerInvoiceOptionsQuery.parse(input), business = BusinessReference.parse({ kind: query.kind, id: query.id });
    const selectedIds = query.selected ? CustomerInvoiceSelectionIds.parse(query.selected.split(",")) : query.mergeAnchorId ? [query.mergeAnchorId] : [];
    if (query.mergeAnchorId ? selectedIds[0] !== query.mergeAnchorId || new Set(selectedIds).size !== selectedIds.length : query.after || query.selected)
      return invoiceConflict("合票候选须从本合同的原费用开始，并且不能重复选择");
    return this.read(principal, enterpriseId, customerId, async context => {
      await this.business(context, business);
      if (query.mergeAnchorId) return CustomerInvoiceOptionsSchema.parse({ enterpriseId, customerId, business, charges: [],
        merge: await this.mergeOptions(context, business, query.mergeAnchorId, selectedIds, query.after) });
      const charges = [];
      for (const candidate of await context.store.settlements.businessCharges(enterpriseId, business)) {
        if (candidate.direction !== "receivable" || candidate.counterpartyId !== customerId || candidate.state !== "confirmed") continue;
        await this.charge(context, candidate.id);
        charges.push((await this.option(context, candidate.id)).row);
      }
      return CustomerInvoiceOptionsSchema.parse({ enterpriseId, customerId, business, charges });
    });
  }
  getBook(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string) { return this.read(principal, enterpriseId, customerId, async context => (await this.book(context, id, false, true))!); }
  private async projectReceipt(context: CustomerContext, receipt: InvoiceStoredReceipt) {
    if (receipt.actorId !== context.access.userId) unavailable();
    const result = decodeInvoiceResult(receipt.invoice, context.access.tenantId, context.enterprise.id);
    if (result?.kind === "request") {
      await this.request(context, result.value.id); await this.requestView(context, result.value);
      await this.assertCurrentMember(context);
      return CustomerInvoiceReceiptSchema.parse({ operationId: receipt.operationId, enterpriseId: context.enterprise.id, customerId: context.customer.id,
        kind: "request", recordId: result.value.id, bookId: null, revision: result.value.revision, sourceUpdatedAt: result.value.updatedAt, state: result.value.state,
        chargeIds: [...new Set(result.value.lines.map(line => line.chargeId))] });
    }
    if (result?.kind === "event" && result.value.kind === "download" && result.value.createdBy === context.access.userId) {
      await this.book(context, result.book.id);
      await this.assertCurrentMember(context);
      return CustomerInvoiceReceiptSchema.parse({ operationId: receipt.operationId, enterpriseId: context.enterprise.id, customerId: context.customer.id,
        kind: "download", recordId: result.value.id, bookId: result.book.id, revision: result.value.revision, sourceUpdatedAt: result.value.updatedAt, state: result.value.outcome });
    }
    return unavailable();
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, customerId: string, action: string, input: Input,
    finance: boolean, work: (context: CustomerContext) => Promise<InvoiceResult>) {
    if (principal.audience !== "client") throw new MultimodalError("denied", "须由原客户身份办理");
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, enterpriseId, customerId, "invoices:self", action, input])).digest("hex");
    return this.runner.execution.run({ principal, permission: "invoices:self", purpose: "business", write: true }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId, customerId), previous = await store.receipt(input.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint || !previous.invoice) throw new MultimodalError("operation_conflict", "操作号已用于其他请求");
        return this.projectReceipt(context, previous);
      }
      // 同号沿当前读取权限恢复原结果；只有新办理才要求当前财务岗位及企业可写状态。
      const writable = await this.context(store, access, enterpriseId, customerId, finance);
      const receipt = { ...InvoiceReceiptSchema.parse({ operationId: input.operationId, enterprise: writable.enterprise, invoice: await work(writable) }), actorId: access.userId, fingerprint };
      await store.saveReceipt(receipt); return this.projectReceipt(writable, receipt);
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    return this.createRequest(principal, enterpriseId, customerId, input, true);
  }
  saveDraft(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    return this.createRequest(principal, enterpriseId, customerId, input, false);
  }
  reviseRequest(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ReviseCustomerInvoiceRequest.parse(input);
    return this.change(principal, enterpriseId, customerId, `customer-invoice-revise:${id}`, parsed, true, async context => {
      const previous = (await this.request(context, id))!;
      for (const line of parsed.lines) await this.charge(context, line.chargeId);
      const command = SaveInvoiceRequest.parse({ ...parsed, id, colour: previous.colour });
      await this.runner.sources.changes?.beforeIn?.(context, { permission: "invoices:self", action: "invoice-request-save", input: command });
      return this.requests.saveIn(context, command);
    });
  }
  decideRequest(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = DecideCustomerInvoiceRequest.parse(input);
    return this.change(principal, enterpriseId, customerId, `customer-invoice-${parsed.decision}:${id}`, parsed, true, async context => {
      await this.request(context, id);
      const command = DecideInvoiceRequest.parse({ ...parsed, externalReference: null });
      await this.runner.sources.changes?.beforeIn?.(context, { permission: "invoices:self", action: `invoice-request-${command.decision}:${id}`, input: command });
      return this.requests.decideIn(context, id, command);
    });
  }
  private createRequest(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown, submit: boolean) {
    const parsed = SubmitCustomerInvoice.parse(input);
    return this.change(principal, enterpriseId, customerId, submit ? "customer-invoice-submit" : "customer-invoice-draft", parsed, true, async context => {
      const reviewSelection = parsed.lines.some(line => line.selectionFingerprint !== undefined);
      for (const line of parsed.lines) {
        await this.charge(context, line.chargeId);
        if (!reviewSelection) continue;
        const current = await this.option(context, line.chargeId);
        if (line.selectionFingerprint !== current.selectionFingerprint) return invoiceConflict("开票依据或可用额度已变化，请刷新后重新核对本次选择");
        if (!customerInvoiceOptionEligible(current.row) || moneyCents(line.amounts.gross) > moneyCents(current.row.quota.dispute!.availableGross))
          return invoiceConflict("本次申请金额超过原费用无争议可开额度");
      }
      const command = SaveInvoiceRequest.parse({ ...parsed, expectedRevision: 0, colour: "blue",
        lines: parsed.lines.map(({ chargeId, amounts }) => ({ chargeId, amounts, originalAllocationId: null })) });
      // 客户直接参加原申请事务，也须经过与企业入口相同的争议额度门槛。
      await this.runner.sources.changes?.beforeIn?.(context, { permission: "invoices:self", action: "invoice-request-save", input: command });
      const prepared = await this.requests.saveIn(context, command);
      if (!submit) return prepared;
      const value = InvoiceRequestSchema.parse({ ...prepared.value, ...this.runner.stamp(context, prepared.value), state: "submitted" });
      await context.store.invoices.saveRequest(value, prepared.value.revision); return { kind: "request", value };
    });
  }
  private async attachment(context: CustomerContext, id: string, attachmentId: string) {
    const book = (await this.book(context, id))!, attachment = book.attachments.find(value => value.attachmentId === attachmentId);
    if (!attachment || !this.runner.sources.attachment) unavailable();
    const original = await this.runner.sources.attachment!(context.store, context.access, context.enterprise.id, attachmentId);
    if (!original || original.attachmentId !== attachmentId || original.sha256 !== attachment!.sha256 || original.fileName !== attachment!.fileName) unavailable();
    return InvoiceAttachment.parse(original);
  }
  downloadAccess(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string, attachmentId: string) {
    return this.read(principal, enterpriseId, customerId, context => this.attachment(context, id, attachmentId));
  }
  recordDownload(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = RecordCustomerInvoiceDownload.parse(input);
    return this.change(principal, enterpriseId, customerId, `customer-invoice-download:${id}`, parsed, false, async context => {
      const attachment = await this.attachment(context, id, parsed.attachmentId);
      if (!this.runner.sources.downloadReceipt) invoiceConflict("公共文件实际下载完成收据尚未接入");
      const fact = await this.runner.sources.downloadReceipt!(context.store, context.access, enterpriseId, parsed.downloadReference);
      if (!fact || fact.status !== "completed" || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== enterpriseId || fact.userId !== context.access.userId
        || fact.reference !== parsed.downloadReference || fact.attachmentId !== attachment.attachmentId || !Number.isFinite(Date.parse(fact.completedAt)) || Date.parse(fact.completedAt) > this.runner.clock().getTime())
        invoiceConflict("未取得本客户实际原文件下载完成依据");
      const repository = context.store.invoices, book = (await repository.book(enterpriseId, id))!;
      const previous = (await repository.events(enterpriseId, id)).find(value => value.kind === "download" && value.externalReference === parsed.downloadReference);
      if (previous) {
        if (previous.createdBy !== context.access.userId || previous.outcome !== "confirmed" || previous.occurredAt !== fact!.completedAt) invoiceConflict("原下载引用已有不同事实");
        return { kind: "event", value: previous, book };
      }
      const value = InvoiceEventSchema.parse({ ...this.runner.stamp(context), bookId: id, documentId: book.documentId, kind: "download", outcome: "confirmed",
        externalReference: parsed.downloadReference, occurredAt: fact!.completedAt, evidence: `公共文件实际下载完成：${attachment.attachmentId}` });
      await repository.appendEvent(value); return { kind: "event", value, book };
    });
  }
  receipt(principal: CorePrincipal, enterpriseId: string, customerId: string, operationId: string) {
    Id.parse(operationId); if (principal.audience !== "client") throw new MultimodalError("denied", "须由原客户身份读取结果");
    return this.runner.execution.run({ principal, permission: "invoices:self", purpose: "original_receipt" }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId, customerId), previous = await store.receipt(operationId);
      if (!previous || previous.actorId !== access.userId) return { status: "unavailable" } as const;
      if (!previous.invoice) throw new MultimodalError("operation_conflict", "该操作号属于其他原办理结果");
      return { status: "recorded", receipt: await this.projectReceipt(context, previous) } as const;
    });
  }
}
