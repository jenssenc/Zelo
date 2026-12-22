/** 同一原财务事务内核对凭据引用和本费用有效来票税额。票据事实不核准费用的抵扣金额。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { moneyCents, signedMoney } from "../settlements/ledger";
import type { SettlementContext } from "../settlements/context";
import type { SettlementDeductibleInvoiceSource } from "../settlements/ports";
import { InvoiceAllocationSchema, InvoiceBookSchema, InvoiceEventSchema, type InvoiceAllocation } from "./contracts";
import type { InvoiceContextRunner } from "./context";
import { invoiceBookDocument, invoiceBookMatchAt } from "./documents";
import { invoiceConflict } from "./ledger";
import type { InvoiceAccess, InvoiceStore } from "./ports";
import { readInvoiceChargeIn } from "./read-authority";

export function createInvoiceCostDeductionSource(runner: InvoiceContextRunner,
  contextIn: (context: SettlementContext) => { store: InvoiceStore; access: InvoiceAccess }): SettlementDeductibleInvoiceSource {
  return async (context, charge, references) => {
    const joined = contextIn(context), principal = context.access.principal, { enterpriseId, counterpartyId, tenantId, id: chargeId } = charge;
    if (!Object.is(joined.store, context.store) || !Object.is(joined.access, context.access)
      || principal?.audience !== "operator" || principal.subjectId !== context.access.userId || principal.tenantId !== tenantId
      || context.access.tenantId !== tenantId || context.enterprise.id !== enterpriseId)
      throw new MultimodalError("denied", "票据抵扣依据须参加当前企业的原财务事务");
    const original = await runner.context(joined.store, joined.access, enterpriseId);
    await runner.authorize(original, "invoices:read");
    const current = await readInvoiceChargeIn(original, runner.sources, chargeId);
    if (current.direction !== "payable" || current.state !== "confirmed" || requestFingerprint(current) !== requestFingerprint(charge))
      return invoiceConflict("票据抵扣依据须关联当前原应付费用");
    if (!references.length || new Set(references.map(reference => reference.bookId)).size !== references.length)
      return invoiceConflict("每张原来票只可选一条抵扣凭据");

    const repository = original.store.invoices, selected = new Map<string, InvoiceAllocation>();
    const checkAllocation = (row: InvoiceAllocation) => {
      if (row.tenantId !== tenantId || row.enterpriseId !== enterpriseId || row.chargeId !== chargeId || row.basis.chargeId !== chargeId
        || row.basis.direction !== "incoming" || row.basis.counterpartyId !== counterpartyId
        || row.basis.business.kind !== charge.business.kind || row.basis.business.id !== charge.business.id)
        return invoiceConflict("来票分配与原费用主体或合同不一致");
    };
    for (const reference of references) {
      const raw = await repository.book(enterpriseId, reference.bookId), book = raw && InvoiceBookSchema.parse(raw);
      if (!book || book.id !== reference.bookId || book.tenantId !== tenantId || book.enterpriseId !== enterpriseId || book.direction !== "incoming"
        || book.counterpartyId !== counterpartyId || book.state !== "matched" || book.activeMatchId !== reference.matchId || !book.affectedChargeIds.includes(chargeId)
        || await repository.documentVoided(book.documentId)) return invoiceConflict("来票匹配已变化或已失效，请重新选择抵扣凭据");
      const document = await invoiceBookDocument(repository, book), match = await invoiceBookMatchAt(repository, book);
      if (document.colour !== "blue" || !match || match.id !== reference.matchId) return invoiceConflict("仅可从当前已匹配的供应商蓝票选取抵扣凭据");
      await runner.assertResultAccess(original, { kind: "book", value: book, document, match });
      const events = (await repository.events(enterpriseId, book.id)).filter(row => row.id === reference.eventId).map(row => InvoiceEventSchema.parse(row));
      const [event] = events;
      if (events.length !== 1 || event.tenantId !== tenantId || event.enterpriseId !== enterpriseId || event.bookId !== book.id
        || event.documentId !== document.id || event.kind !== "deduction" || event.outcome !== "confirmed"
        || Date.parse(event.occurredAt) > runner.clock().getTime()) return invoiceConflict("未取得所选来票的已核实抵扣结果");
      const lines = match.allocations.filter(row => row.chargeId === chargeId);
      if (!lines.length) return invoiceConflict("原来票没有分配到本费用");
      for (const row of lines) {
        checkAllocation(row);
        if (row.bookId !== book.id || row.matchId !== match.id || row.documentId !== document.id || row.colour !== "blue" || row.originalAllocationId !== null
          || !document.lines.some(line => line.lineId === row.documentLineId) || selected.has(row.id)) return invoiceConflict("原蓝票分配不一致或重复");
        selected.set(row.id, row);
      }
    }

    // 活动分配索引仅含当前匹配及未依法作废原票；同一蓝票分配只扣其已匹配的原红票。
    const remaining = new Map([...selected].map(([id, row]) => [id, moneyCents(row.amounts.tax)]));
    const seen = new Set<string>();
    for (const row of InvoiceAllocationSchema.array().parse(await repository.chargeAllocations(enterpriseId, chargeId))) {
      checkAllocation(row);
      if (seen.has(row.id)) return invoiceConflict("原费用有效票据分配重复");
      seen.add(row.id);
      if (selected.has(row.id) && requestFingerprint(row) !== requestFingerprint(selected.get(row.id)))
        return invoiceConflict("来票有效分配与原匹配已不一致");
      if (row.colour === "red" && row.originalAllocationId && remaining.has(row.originalAllocationId))
        remaining.set(row.originalAllocationId, remaining.get(row.originalAllocationId)! - moneyCents(row.amounts.tax));
    }
    if ([...selected.keys()].some(id => !seen.has(id)) || [...remaining.values()].some(amount => amount < 0n))
      return invoiceConflict("原来票当前有效分配或红冲税额无法核对");
    await runner.authorize(await runner.context(joined.store, joined.access, enterpriseId), "invoices:read");
    return { tenantId, enterpriseId, chargeId, chargeRevision: charge.revision,
      matchedTaxLimit: signedMoney([...remaining.values()].reduce((total, amount) => total + amount, 0n)) };
  };
}
