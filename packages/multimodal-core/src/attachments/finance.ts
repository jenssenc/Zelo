/** 原账票/结单的对象级文件投影。只读原业务和费用，不计算资金、不发明下载完成事实。 */
import type { StoredFileAsset } from "@rental-os/platform-server/files";
import type { InvoiceContextRunner } from "../invoices/context";
import type { InvoiceBook, InvoiceTranscription } from "../invoices/contracts";
import { assertInvoiceTranscriptionScope, invoiceBookDocumentSource, originalInvoiceBookDocument } from "../invoices/documents";
import type { InvoiceAccess, InvoiceSources, InvoiceStore } from "../invoices/ports";
import type { SettlementContextRunner } from "../settlements/context";
import type { BusinessReference } from "../settlements/contracts";
import type { SettlementAccess, SettlementSources, SettlementStore } from "../settlements/ports";
import type { AttachmentTarget } from "./contracts";
import type { AttachmentContext, AttachmentFiles, AttachmentOwner } from "./ports";
import { attachmentDenied, attachmentTarget, attachmentUnavailable, currentAttachmentActor, frozenAttachmentProof, inspectAttachmentIn } from "./shared";

export interface FinanceAttachmentDependencies<Native> {
  invoices: Pick<InvoiceContextRunner, "context" | "authorize">;
  settlements: Pick<SettlementContextRunner, "context" | "authorize">;
  business: SettlementSources["business"];
  customerBusiness: SettlementSources["customerBusiness"];
  /** 原领域执行闭包取同一Native，不能另开事务或根据access补造operator。 */
  contextIn(store: InvoiceStore | SettlementStore, access: InvoiceAccess | SettlementAccess, write: boolean): AttachmentContext<Native>;
}
type FinanceTarget = Extract<AttachmentTarget, { enterpriseId: string }>;
export function createFinanceAttachmentSources<Native>(files: AttachmentFiles<Native>, input: FinanceAttachmentDependencies<Native>) {
  async function business(context: AttachmentContext<Native>, enterpriseId: string, ref: BusinessReference, customerId?: string) {
    if (customerId) {
      const fact = await input.customerBusiness(context.store, context.access, enterpriseId, customerId, ref);
      if (!fact || fact.tenantId !== context.tenantId || fact.enterpriseId !== enterpriseId || fact.customerId !== customerId
        || fact.userId !== context.access.userId || fact.business.id !== ref.id || fact.business.kind !== ref.kind) return attachmentDenied();
    } else {
      const fact = await input.business(context.store, context.access, enterpriseId, ref);
      if (!fact || fact.tenantId !== context.tenantId || fact.enterpriseId !== enterpriseId || fact.business.id !== ref.id || fact.business.kind !== ref.kind) return attachmentDenied();
    }
  }
  async function customerBook(context: AttachmentContext<Native>, target: FinanceTarget, bookId: string) {
    if (!context.access.invoicePermissions?.includes("invoices:self")) return attachmentDenied();
    const book = await context.store.invoices.book(target.enterpriseId, bookId);
    if (!book || book.id !== bookId || book.tenantId !== context.tenantId || book.enterpriseId !== target.enterpriseId || book.direction !== "outgoing"
      || !book.activeMatchId || !["matched", "voided"].includes(book.state) || !book.affectedChargeIds.length) return attachmentDenied();
    const customer = await context.store.directory.party(target.enterpriseId, book.counterpartyId);
    const member = (await context.store.directory.customerMembers(target.enterpriseId, book.counterpartyId)).find(m => m.userId === context.access.userId && m.active);
    const enterprise = await context.store.find(target.enterpriseId);
    if (!enterprise || enterprise.tenantId !== context.tenantId || !customer || customer.kind !== "customer" || customer.state === "deleted" || !member) return attachmentDenied();
    for (const chargeId of book.affectedChargeIds) {
      const charge = await context.store.settlements.charge(target.enterpriseId, chargeId);
      if (!charge || charge.id !== chargeId || charge.tenantId !== context.tenantId || charge.enterpriseId !== target.enterpriseId
        || charge.counterpartyId !== book.counterpartyId || charge.direction !== "receivable" || charge.state !== "confirmed") return attachmentDenied();
      await business(context, target.enterpriseId, charge.business, book.counterpartyId);
    }
    return book;
  }
  async function original(context: AttachmentContext<Native>, target: FinanceTarget) {
    if (target.scene === "invoice_business" || target.scene === "closeout_business") {
      const order = await context.store.orders.get("order", target.id);
      if (!order || order.id !== target.id || order.tenantId !== context.tenantId || order.enterpriseId !== target.enterpriseId) return attachmentDenied();
      const ref = { id: order.id, kind: order.kind }; await business(context, target.enterpriseId, ref); return ref;
    }
    if (target.scene === "invoice_request") {
      const request = await context.store.invoices.request(target.enterpriseId, target.id);
      if (!request || request.id !== target.id || request.tenantId !== context.tenantId || request.enterpriseId !== target.enterpriseId) return attachmentDenied();
      for (const line of request.lines) {
        const charge = await context.store.settlements.charge(target.enterpriseId, line.chargeId);
        if (!charge || charge.id !== line.chargeId || charge.tenantId !== context.tenantId || charge.enterpriseId !== target.enterpriseId) return attachmentDenied();
        await business(context, target.enterpriseId, charge.business);
      }
      return;
    }
    const book = await context.store.invoices.book(target.enterpriseId, target.id);
    if (!book || book.id !== target.id || book.tenantId !== context.tenantId || book.enterpriseId !== target.enterpriseId) return attachmentDenied();
    for (const chargeId of book.affectedChargeIds) {
      const charge = await context.store.settlements.charge(target.enterpriseId, chargeId);
      if (!charge || charge.id !== chargeId || charge.tenantId !== context.tenantId || charge.enterpriseId !== target.enterpriseId) return attachmentDenied();
      await business(context, target.enterpriseId, charge.business);
    }
  }
  async function authorizeTargetIn(context: AttachmentContext<Native>, target: AttachmentTarget, write: boolean) {
    currentAttachmentActor(context);
    if (!("enterpriseId" in target)) return attachmentDenied();
    if (context.principal.audience === "client" && !write && target.scene !== "closeout_business") {
      for (const candidate of await candidateBooks(context, target)) {
        if (target.scene === "invoice_book" && candidate.id !== target.id || target.scene === "invoice_request" && candidate.requestId !== target.id) continue;
        if (target.scene === "invoice_business") {
          let linked = false;
          for (const chargeId of candidate.affectedChargeIds) {
            const charge = await context.store.settlements.charge(target.enterpriseId, chargeId);
            if (charge?.tenantId === context.tenantId && charge.enterpriseId === target.enterpriseId && charge.business.id === target.id) linked = true;
          }
          if (!linked) continue;
        }
        if (candidate.direction !== "outgoing" || !candidate.activeMatchId || !["matched", "voided"].includes(candidate.state)) continue;
        if (!(await context.store.directory.customerMembers(target.enterpriseId, candidate.counterpartyId)).some(m => m.active && m.userId === context.access.userId)) continue;
        await customerBook(context, target, candidate.id); return;
      }
      return attachmentDenied("当前客户无该原对象的已释放票据");
    }
    if (context.principal.audience !== "operator") return attachmentDenied();
    if (target.scene === "closeout_business") {
      const domain = await input.settlements.context(context.store, context.access, target.enterpriseId);
      await input.settlements.authorize(domain, write ? "settlements:close" : "settlements:read", write);
    } else {
      const domain = await input.invoices.context(context.store, context.access, target.enterpriseId);
      await input.invoices.authorize(domain, write ? "invoices:register" : "invoices:read", write);
    }
    await original(context, target);
  }
  async function bookContains(context: AttachmentContext<Native>, target: FinanceTarget, book: InvoiceBook, asset: StoredFileAsset) {
    if (book.tenantId !== context.tenantId || book.enterpriseId !== target.enterpriseId) return false;
    if (target.scene === "invoice_request" && book.requestId !== target.id || target.scene === "invoice_book" && book.id !== target.id) return false;
    if (target.scene === "invoice_business") {
      let linked = false;
      for (const chargeId of book.affectedChargeIds) {
        const charge = await context.store.settlements.charge(target.enterpriseId, chargeId);
        if (charge?.tenantId === context.tenantId && charge.enterpriseId === target.enterpriseId && charge.business.id === target.id) linked = true;
      }
      if (!linked) return false;
    }
    const { document } = await invoiceBookDocumentSource(context.store.invoices, book), proof = frozenAttachmentProof(asset);
    const contains = (refs: typeof document.attachments) => refs.some(ref => ref.attachmentId === asset.id && ref.sha256 === proof.sha256 && ref.fileName === proof.fileName);
    if (contains(document.attachments)) return true;
    if (context.principal.audience !== "operator") return false;
    // 财务历史证据沿本企业原更正链保留；客户仍只获当前原票释放的版本。
    const raw = await context.store.invoices.document(book.documentId);
    if (!raw || raw.tenantId !== context.tenantId || raw.id !== book.documentId) return false;
    const original = originalInvoiceBookDocument(book, raw);
    let id = book.activeTranscriptionId;
    let successor: InvoiceTranscription | undefined;
    const visited = new Set<string>();
    while (id) {
      if (visited.has(id)) return attachmentDenied("原票更正链存在循环"); visited.add(id);
      const version = await context.store.invoices.transcription(target.enterpriseId, id);
      if (!version || version.id !== id) return attachmentDenied("原票历史证据链缺失");
      assertInvoiceTranscriptionScope(version, book, raw);
      if (successor && (version.version + 1 !== successor.version || version.document.fingerprint !== successor.previousFingerprint
        || Date.parse(version.createdAt) > Date.parse(successor.createdAt))) return attachmentDenied("原票历史更正链不连续");
      if (contains(version.document.attachments)) return true;
      successor = version; id = version.previousId;
    }
    if (successor && (!original || successor.previousFingerprint !== original.fingerprint)) return attachmentDenied("原更正链未关联本企业首次原票");
    return contains(book.attachments) || contains(original?.attachments ?? []);
  }
  async function candidateBooks(context: AttachmentContext<Native>, target: FinanceTarget, owner?: AttachmentOwner) {
    const selected = owner?.invoiceBookId ?? context.selection?.invoiceBookId;
    if (target.scene === "invoice_book" || selected) {
      const book = await context.store.invoices.book(target.enterpriseId, selected ?? target.id); return book ? [book] : [];
    }
    if (target.scene === "invoice_request") {
      const book = await context.store.invoices.bookByRequest(target.enterpriseId, target.id); return book ? [book] : [];
    }
    if (target.scene !== "invoice_business") return [];
    const order = await context.store.orders.get("order", target.id);
    if (!order || order.tenantId !== context.tenantId || order.enterpriseId !== target.enterpriseId || order.id !== target.id) return [];
    const books = new Map<string, InvoiceBook>();
    for (const charge of await context.store.settlements.businessCharges(target.enterpriseId, { id: order.id, kind: order.kind })) {
      if (charge.tenantId !== context.tenantId || charge.enterpriseId !== target.enterpriseId || charge.business.id !== order.id || charge.business.kind !== order.kind) return attachmentDenied();
      for (const book of await context.store.invoices.chargeBooks(target.enterpriseId, charge.id)) books.set(book.id, book);
    }
    return [...books.values()];
  }
  async function assertAssetIn(context: AttachmentContext<Native>, asset: StoredFileAsset, operation: "receipt" | "complete" | "download", owner?: AttachmentOwner) {
    currentAttachmentActor(context); const target = attachmentTarget(asset);
    if (asset.tenantId !== context.tenantId || !("enterpriseId" in target)) return attachmentDenied();
    if (context.principal.audience === "client") {
      if (operation !== "download" && asset.status !== "active" || operation === "complete" || target.scene === "closeout_business") return attachmentDenied();
      for (const candidate of await candidateBooks(context, target, owner)) {
        if (candidate.direction !== "outgoing" || !candidate.activeMatchId || !["matched", "voided"].includes(candidate.state)
          || !await bookContains(context, target, candidate, asset)) continue;
        const member = (await context.store.directory.customerMembers(target.enterpriseId, candidate.counterpartyId)).some(m => m.active && m.userId === context.access.userId);
        if (!member) continue;
        const book = await customerBook(context, target, candidate.id);
        if (await bookContains(context, target, book, asset)) return;
      }
      return attachmentDenied("该文件未释放给当前客户的原匹配票据");
    }
    await authorizeTargetIn(context, target, operation === "complete");
    if (operation === "complete" || asset.status !== "active") {
      if (asset.uploadedBy !== context.access.userId) return attachmentDenied("仅原上传人可恢复或完成上传");
      return;
    }
    if (asset.uploadedBy === context.access.userId) return;
    if (target.scene === "closeout_business") {
      const ref = await original(context, target);
      if (ref && (await context.store.settlements.closeouts(target.enterpriseId, ref)).some(value => value.tenantId === context.tenantId
        && value.enterpriseId === target.enterpriseId && value.business.id === target.id && value.details?.attachments.some(f => f.attachmentId === asset.id && f.fileName === asset.fileName))) return;
    } else {
      for (const book of await candidateBooks(context, target, owner)) if (await bookContains(context, target, book, asset)) return;
    }
    return attachmentDenied("文件未释放给当前原业务对象");
  }
  function inContext(store: InvoiceStore | SettlementStore, access: InvoiceAccess | SettlementAccess, write: boolean) {
    const context = input.contextIn(store, access, write);
    if (context.store !== store || context.access !== access || context.write !== write) return attachmentDenied("附件必须使用原领域事务、读写用途和当前范围");
    return context;
  }
  async function inspect(context: AttachmentContext<Native>, enterpriseId: string, id: string, scene: "invoice" | "closeout", targets?: readonly AttachmentTarget[]) {
    if (context.write && (context.access.supervisionRead || context.access.operationsRead)) return attachmentDenied("监管或独立运营读权不能绑定经营文件");
    return inspectAttachmentIn(files, context, id, async asset => {
      const target = attachmentTarget(asset);
      if (!("enterpriseId" in target) || target.enterpriseId !== enterpriseId || (scene === "closeout") !== (target.scene === "closeout_business")) return attachmentDenied();
      const uses = targets ?? (context.use ? [context.use] : undefined);
      if (uses && !uses.some(use => use.scene === target.scene && use.id === target.id && "enterpriseId" in use && use.enterpriseId === enterpriseId)) return attachmentDenied("文件绑定不是本次原业务对象");
      if (context.write && !uses?.length) return attachmentUnavailable("原财务调用的准确附件使用对象");
      await assertAssetIn(context, asset, "receipt");
    }, context.write);
  }
  const invoiceAttachment: InvoiceSources["attachment"] = async (store, access, enterpriseId, id, use) => {
    const { proof } = await inspect(inContext(store, access, use?.write === true), enterpriseId, id, "invoice", use?.targets.map(target => ({ ...target, enterpriseId })));
    return { attachmentId: proof.fileId, fileName: proof.fileName, sha256: proof.sha256 };
  };
  const settlementAttachment: SettlementSources["attachment"] = async (store, access, enterpriseId, id, use) => {
    const { proof } = await inspect(inContext(store, access, use?.write === true), enterpriseId, id, "closeout", use ? [{ scene: "closeout_business", enterpriseId, id: use.business.id }] : undefined);
    return { tenantId: access.tenantId, enterpriseId, attachmentId: proof.fileId, fileName: proof.fileName };
  };
  return { authorizeTargetIn, assertAssetIn, invoiceAttachment, settlementAttachment };
}
