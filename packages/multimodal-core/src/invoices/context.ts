/** 票据共用原身份事务和MM02财务成员，逐费用复核事实与主体；政府读取不授票据办理权。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError, type Enterprise } from "../contracts";
import { chargeAmounts } from "../settlements/ledger";
import { InvoiceBasisSchema, type InvoicePermission, type InvoiceResult, type InvoiceDocument } from "./contracts";
import type { InvoiceAccess, InvoiceAttachmentUse, InvoiceEnterpriseReader, InvoiceExecution, InvoiceSources, InvoiceStore, InvoiceStoredReceipt } from "./ports";
import { decodeInvoiceResult, InvoiceReceiptSchema } from "./receipts";
import { invoiceConflict, withinInvoiceAmounts } from "./ledger";
import { assertOperationsEnterprises } from "../reporting/operations/access";
import { assertInvoiceRequestOriginalScope } from "./documents";
import { assertInvoiceReceiptAuthority } from "./read-authority";
import { readVerifiedInvoiceBasis } from "./basis";
export interface InvoiceContext { store: InvoiceStore; access: InvoiceAccess; enterprise: Enterprise; write?: boolean }
export class InvoiceContextRunner {
  constructor(readonly execution: InvoiceExecution, private readonly visible: InvoiceEnterpriseReader,
    readonly sources: Partial<InvoiceSources>, readonly clock: () => Date) {}
  async context(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string): Promise<InvoiceContext> {
    Id.parse(enterpriseId); if (access.operationsRead) assertOperationsEnterprises(access, [enterpriseId]);
    const enterprise = access.operationsRead ? await store.find(enterpriseId) : await this.visible(store, enterpriseId, access);
    if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见"); return { store, access, enterprise };
  }
  async authorize(context: InvoiceContext, permission: InvoicePermission, write = false) {
    if (context.access.operationsRead) {
      if (write || permission !== "invoices:read") throw new MultimodalError("denied", "独立运营读权不能代企业办理票据或准备经营草稿");
      assertOperationsEnterprises(context.access, [context.enterprise.id]); return;
    }
    if (!context.access.invoicePermissions?.includes(permission) || !context.access.invoicePermissions.includes("invoices:read")) throw new MultimodalError("denied", "缺少当前票据业务权限");
    if (write && context.access.supervisionRead) throw new MultimodalError("denied", "政府监管身份不能代企业办理票据");
    if (!write && context.access.supervisionRead) return;
    const member = (await context.store.members(context.enterprise.id)).find(value => value.userId === context.access.userId && value.active);
    if (!member || !["administrator", "finance"].includes(member.role)) throw new MultimodalError("denied", "只有本企业当前财务岗位可以办理票据");
  }
  read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: InvoiceContext) => Promise<Result>) {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "此票据入口仅供已授权财务、政府监管或独立运营读取");
    return this.execution.run({ principal, permission: "invoices:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId); await this.authorize(context, "invoices:read");
      const result = await work(context);
      await this.authorize(await this.context(store, access, enterpriseId), "invoices:read"); return result;
    });
  }
  change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: InvoicePermission, action: string, input: Input,
    work: (context: InvoiceContext) => Promise<InvoiceResult>) {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "票据财务确认须由当前获权人工入口办理");
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, enterpriseId, permission, action, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId); context.write = true; await this.authorize(context, permission, true);
      const previous = await store.receipt(input.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint || !previous.invoice) throw new MultimodalError("operation_conflict", "操作号已用于其他请求");
        await this.assertResultAccess(context, decodeInvoiceResult(previous.invoice, access.tenantId, enterpriseId)!);
        await this.authorize(await this.context(store, access, enterpriseId), permission, true);
        return InvoiceReceiptSchema.parse({ operationId: previous.operationId, enterprise: previous.enterprise, invoice: decodeInvoiceResult(previous.invoice, access.tenantId, enterpriseId) });
      }
      if (!["active", "suspended"].includes(context.enterprise.state)) invoiceConflict("企业尚未开通票据业务");
      const previousChargeIds = await this.sources.changes?.beforeIn?.(context, { permission, action, input }) ?? [];
      const receipt = InvoiceReceiptSchema.parse({ operationId: input.operationId, enterprise: context.enterprise, invoice: await work(context) });
      await this.assertResultAccess(context, receipt.invoice);
      const stored = { ...receipt, actorId: access.userId, fingerprint };
      await store.saveReceipt(stored);
      await this.sources.changes?.afterIn(context, { permission, action, receipt: stored, previousChargeIds });
      return receipt;
    });
  }
  expected(value: { revision: number } | undefined, expected: number) {
    if ((value?.revision ?? 0) !== expected) throw new MultimodalError("revision_conflict", "票据记录已变化，请重新读取");
    if (expected >= Number.MAX_SAFE_INTEGER) invoiceConflict("票据修订序号已达上限");
  }
  stamp(context: InvoiceContext, previous?: { id: string; revision: number; createdAt: string; createdBy: string }) {
    this.expected(previous, previous?.revision ?? 0); const now = this.clock().toISOString();
    return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId: context.enterprise.id, revision: (previous?.revision ?? 0) + 1,
      createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now };
  }
  async charge(context: InvoiceContext, chargeId: string) {
    Id.parse(chargeId);
    const charge = await context.store.settlements.charge(context.enterprise.id, chargeId);
    if (!charge || charge.state !== "confirmed" || charge.tenantId !== context.access.tenantId) invoiceConflict("开票须关联本企业已确认实际费用");
    return charge!;
  }
  async basis(context: InvoiceContext, chargeId: string) {
    const charge = await this.charge(context, chargeId);
    if (!this.sources.basis) invoiceConflict("实际费用的已核开票资料及依据尚未接入");
    const raw = await this.sources.basis!(context.store, context.access, context.enterprise.id, chargeId);
    if (!raw) invoiceConflict("缺少当前费用的真实开票依据");
    const basis = InvoiceBasisSchema.parse(raw), amounts = chargeAmounts(charge!, await context.store.settlements.adjustments(context.enterprise.id, chargeId));
    if (basis.tenantId !== context.access.tenantId || basis.enterpriseId !== context.enterprise.id || basis.chargeId !== chargeId
      || basis.tradeId !== charge!.tradeId || basis.counterpartyId !== charge!.counterpartyId || basis.business.kind !== charge!.business.kind || basis.business.id !== charge!.business.id
      || basis.direction !== (charge!.direction === "receivable" ? "outgoing" : "incoming") || !withinInvoiceAmounts(basis.eligible, amounts)) invoiceConflict("开票依据与当前实际费用主体、修订或价税范围不符");
    if (basis.chargeRevision !== charge!.revision && (basis.direction !== "incoming" || basis.chargeRevision > charge!.revision
      || JSON.stringify(basis) !== JSON.stringify(await readVerifiedInvoiceBasis(context.store, context.access, context.enterprise.id, chargeId))))
      invoiceConflict("开票依据与当前实际费用修订不符");
    const own = basis.direction === "outgoing" ? basis.header.seller : basis.header.buyer, other = basis.direction === "outgoing" ? basis.header.buyer : basis.header.seller;
    const party = await context.store.directory.party(context.enterprise.id, basis.counterpartyId);
    if (!party || party.state === "deleted") invoiceConflict("开票对方不属于原主体目录");
    if (!basis.header.agencyEvidence && (own.legalName !== context.enterprise.legalName || own.taxId !== context.enterprise.creditCode
      || other.legalName !== party!.legalName || other.kind !== party!.entityKind || other.taxId !== party!.registrationCode)) invoiceConflict("销购税务资料与实际法律主体不符，特殊代理须有核实依据");
    return basis;
  }
  async facts(context: InvoiceContext, chargeId: string) {
    const repository = context.store.invoices, enterpriseId = context.enterprise.id;
    return { allocations: await repository.chargeAllocations(enterpriseId, chargeId), requests: await repository.chargeRequests(enterpriseId, chargeId), books: await repository.chargeBooks(enterpriseId, chargeId),
      observations: await repository.chargeObservations(enterpriseId, chargeId) };
  }
  async assertFiles(context: InvoiceContext, attachments: InvoiceDocument["attachments"], use?: InvoiceAttachmentUse) {
    if (attachments.length && !this.sources.attachment) throw new MultimodalError("denied", "当前票据文件权限尚未接入");
    for (const attachment of attachments) {
      const current = await this.sources.attachment!(context.store, context.access, context.enterprise.id, attachment.attachmentId, use);
      if (!current || current.attachmentId !== attachment.attachmentId || current.sha256 !== attachment.sha256 || current.fileName !== attachment.fileName)
        throw new MultimodalError("denied", "当前身份不可读取原票据文件或文件内容已变化");
    }
  }
  async assertResultAccess(context: InvoiceContext, result: InvoiceResult) {
    await assertInvoiceReceiptAuthority(context, this.sources, result);
    if (result.kind === "request") assertInvoiceRequestOriginalScope(result.value, context.enterprise.id);
    if (result.kind === "book" && result.document.registeredEnterpriseId !== context.enterprise.id)
      throw new MultimodalError("denied", "旧原收据未证明本方票面归属，不能返回租户首录方原文；请沿本企业原账簿核实来源");
    const originalFiles = (book: import("./contracts").InvoiceBook) => {
      if (book.originalDocument && book.originalDocument.registeredEnterpriseId !== context.enterprise.id) throw new MultimodalError("denied", "原收据本方票面归属不符");
      return [...book.attachments, ...(book.originalDocument?.attachments ?? [])];
    };
    const files = result.kind === "book" ? [...originalFiles(result.value), ...result.document.attachments, ...(result.relatedMatches ?? []).flatMap(item => originalFiles(item.book))]
      : result.kind === "observation" ? result.value.registration.attachments : result.kind === "event" ? originalFiles(result.book)
      : result.kind === "correction" ? [...originalFiles(result.blue), ...originalFiles(result.red)] : [];
    await this.assertFiles(context, files);
  }
  async assertReceipt(store: InvoiceStore, access: InvoiceAccess, receipt: InvoiceStoredReceipt) {
    const result = decodeInvoiceResult(receipt.invoice, access.tenantId, receipt.enterprise.id);
    if (!result) return;
    const context = await this.context(store, access, receipt.enterprise.id);
    await this.authorize(context, "invoices:read"); await this.assertResultAccess(context, result);
    await this.authorize(await this.context(store, access, receipt.enterprise.id), "invoices:read");
  }
}
