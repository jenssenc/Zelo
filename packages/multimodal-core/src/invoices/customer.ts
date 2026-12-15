/** 货主票据消费MM02成员与原订单范围；申请只进入待审，下载记录必须对应公共文件真实完成收据。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import type { Party } from "../directory-contracts";
import { BusinessReference } from "../settlements/contracts";
import { InvoiceAttachment, InvoiceBasisSchema, InvoiceEventSchema, InvoiceRequestSchema, type InvoiceBasis, type InvoiceResult } from "./contracts";
import { CustomerBusinessInvoicesSchema, CustomerInvoiceBookSchema, CustomerInvoiceOptionsSchema, CustomerInvoiceReceiptSchema, CustomerInvoiceRequestSchema,
  RecordCustomerInvoiceDownload, SubmitCustomerInvoice } from "./customer-contracts";
import type { InvoiceContext, InvoiceContextRunner } from "./context";
import type { InvoiceAccess, InvoiceStore, InvoiceStoredReceipt } from "./ports";
import type { InvoiceRequestService } from "./requests";
import { invoiceConflict, invoiceQuota } from "./ledger";
import { decodeInvoiceResult, InvoiceReceiptSchema } from "./receipts";
import { invoiceBookDocumentSource } from "./documents";
import { assertVerifiedInvoiceBasis } from "./basis";
import { customerFinanceSource } from "../settlements/customer-source";
type CustomerContext = InvoiceContext & { customer: Party };
const unavailable = (): never => { throw new MultimodalError("not_found", "当前客户票据资料不存在或不可见"); };
export class InvoiceCustomerService {
  constructor(private readonly runner: InvoiceContextRunner, private readonly requests: InvoiceRequestService) {}
  private async context(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string, customerId: string, write = false): Promise<CustomerContext> {
    Id.parse(enterpriseId); Id.parse(customerId);
    if (!access.invoicePermissions?.includes("invoices:self")) throw new MultimodalError("denied", "缺少当前客户票据权限");
    const enterprise = await store.find(enterpriseId), customer = await store.directory.party(enterpriseId, customerId);
    if (!enterprise || enterprise.tenantId !== access.tenantId || !customer || customer.kind !== "customer" || customer.state === "deleted") unavailable();
    const member = (await store.directory.customerMembers(enterpriseId, customerId)).find(value => value.userId === access.userId && value.active);
    if (!member || write && !["administrator", "finance"].includes(member.role)) throw new MultimodalError("denied", "当前客户成员或发票办理岗位未授权");
    if (write && !["active", "suspended"].includes(enterprise!.state)) invoiceConflict("企业尚未开通票据办理");
    return { store, access, enterprise: enterprise!, customer: customer! };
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
    if (!charge || charge.tenantId !== context.access.tenantId || charge.direction !== "receivable" || charge.counterpartyId !== context.customer.id || charge.state !== "confirmed"
      || !await this.business(context, charge.business, optional)) { if (optional) return; unavailable(); }
    return charge;
  }
  private async request(context: CustomerContext, id: string, optional = false) {
    const value = await context.store.invoices.request(context.enterprise.id, Id.parse(id));
    if (!value || value.counterpartyId !== context.customer.id || value.purpose !== "business") { if (optional) return; unavailable(); }
    const lines = [];
    for (const line of value!.lines) {
      const charge = await this.charge(context, line.chargeId, optional);
      if (!charge || !line.basis || line.rawOriginal || line.basis.chargeId !== line.chargeId) { if (optional) return; return unavailable(); }
      lines.push({ chargeId: line.chargeId, business: line.basis.business, serviceName: line.basis.serviceName, amounts: line.amounts,
        ...await this.basisSource(context, line.basis) });
    }
    return CustomerInvoiceRequestSchema.parse({ id: value!.id, revision: value!.revision, colour: value!.colour, header: value!.header, state: value!.state,
      lines, amounts: value!.amounts, createdAt: value!.createdAt, sourceUpdatedAt: value!.updatedAt, documentId: value!.documentId });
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
  private async book(context: CustomerContext, id: string, optional = false) {
    const repository = context.store.invoices, book = await repository.book(context.enterprise.id, Id.parse(id));
    if (!book || book.direction !== "outgoing" || book.counterpartyId !== context.customer.id || !book.activeMatchId || !["matched", "voided"].includes(book.state)) { if (optional) return; unavailable(); }
    for (const chargeId of book!.affectedChargeIds) if (!await this.charge(context, chargeId, optional)) return;
    const { document, source: documentSource } = await invoiceBookDocumentSource(repository, book!);
    if (!document || document.tenantId !== context.access.tenantId) unavailable();
    await this.runner.assertFiles(context, document.attachments);
    return CustomerInvoiceBookSchema.parse({ id: book!.id, revision: book!.revision, documentId: document!.id, identityNumber: document!.identityNumber, colour: document!.colour,
      sourceUpdatedAt: book!.updatedAt, documentSource,
      header: document!.header, issuedAt: document!.issuedAt, lines: document!.lines, amounts: document!.amounts, attachments: document!.attachments,
      state: book!.state, legallyVoided: await repository.documentVoided(document!.id), automaticVerification: "not_connected" });
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string, customerId: string, work: (context: CustomerContext) => Promise<Result>) {
    if (principal.audience !== "client") throw new MultimodalError("denied", "此入口仅供原客户身份读取");
    return this.runner.execution.run({ principal, permission: "invoices:self", purpose: "business" }, async (store, access) => work(await this.context(store, access, enterpriseId, customerId)));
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
  options(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    const business = BusinessReference.parse(input);
    return this.read(principal, enterpriseId, customerId, async context => {
      await this.business(context, business); const charges = [];
      for (const candidate of await context.store.settlements.businessCharges(enterpriseId, business)) {
        if (candidate.direction !== "receivable" || candidate.counterpartyId !== customerId || candidate.state !== "confirmed") continue;
        await this.charge(context, candidate.id);
        const basis = await this.runner.basis(context, candidate.id), facts = await this.runner.facts(context, candidate.id);
        const source = await this.basisSource(context, basis);
        const matches = (await Promise.all(facts.books.map(book => context.store.invoices.matches(enterpriseId, book.id)))).flat();
        charges.push({ chargeId: candidate.id, serviceName: basis.serviceName, header: basis.header, ...source,
          quota: invoiceQuota(basis, facts.allocations, facts.requests, facts.books, facts.observations),
          quotaSource: customerFinanceSource({ basis: [{ id: source.sourceVersion, updatedAt: source.sourceUpdatedAt }],
            requests: facts.requests, books: facts.books, matches, observations: facts.observations }) });
      }
      return CustomerInvoiceOptionsSchema.parse({ enterpriseId, customerId, business, charges });
    });
  }
  getBook(principal: CorePrincipal, enterpriseId: string, customerId: string, id: string) { return this.read(principal, enterpriseId, customerId, async context => (await this.book(context, id))!); }
  private async projectReceipt(context: CustomerContext, receipt: InvoiceStoredReceipt) {
    if (receipt.actorId !== context.access.userId) unavailable();
    const result = decodeInvoiceResult(receipt.invoice, context.access.tenantId, context.enterprise.id);
    if (result?.kind === "request") {
      await this.request(context, result.value.id);
      return CustomerInvoiceReceiptSchema.parse({ operationId: receipt.operationId, enterpriseId: context.enterprise.id, customerId: context.customer.id,
        kind: "request", recordId: result.value.id, bookId: null, revision: result.value.revision, sourceUpdatedAt: result.value.updatedAt, state: result.value.state });
    }
    if (result?.kind === "event" && result.value.kind === "download" && result.value.createdBy === context.access.userId) {
      await this.book(context, result.book.id);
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
      const context = await this.context(store, access, enterpriseId, customerId, finance), previous = await store.receipt(input.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint || !previous.invoice) throw new MultimodalError("operation_conflict", "操作号已用于其他请求");
        return this.projectReceipt(context, previous);
      }
      const receipt = { ...InvoiceReceiptSchema.parse({ operationId: input.operationId, enterprise: context.enterprise, invoice: await work(context) }), actorId: access.userId, fingerprint };
      await store.saveReceipt(receipt); return this.projectReceipt(context, receipt);
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    return this.createRequest(principal, enterpriseId, customerId, input, true);
  }
  saveDraft(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    return this.createRequest(principal, enterpriseId, customerId, input, false);
  }
  private createRequest(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown, submit: boolean) {
    const parsed = SubmitCustomerInvoice.parse(input);
    return this.change(principal, enterpriseId, customerId, submit ? "customer-invoice-submit" : "customer-invoice-draft", parsed, true, async context => {
      for (const line of parsed.lines) await this.charge(context, line.chargeId);
      const prepared = await this.requests.saveIn(context, { ...parsed, expectedRevision: 0, colour: "blue", lines: parsed.lines.map(line => ({ ...line, originalAllocationId: null })) });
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
