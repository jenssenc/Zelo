/** 复用原额度算法；费用调减使旧依据失效时，仍能用已确认费用证明最低超额，不补造新的可开依据。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { Charge } from "../../settlements/contracts";
import { chargeAmounts, moneyCents, positiveMoney } from "../../settlements/ledger";
import { InvoiceAllocationSchema, VerifiedInvoiceBasisSchema, type InvoiceBasis } from "../contracts";
import type { InvoiceContext, InvoiceContextRunner } from "../context";
import { assertVerifiedInvoiceBasis } from "../basis-scope";
import { InvoiceBookSourceMissingError, invoiceBookDocument } from "../documents";
import { amountFields, invoiceHeld, invoiceQuota, sumInvoiceAmounts, withinInvoiceAmounts } from "../ledger";
import { readInvoiceChargeIn } from "../read-authority";
import { RedTaskAssessment } from "./contracts";
const ordered = <T extends { id: string }>(values: T[]) => [...values].sort((left, right) => left.id.localeCompare(right.id));

/** 结单只消费本方已记账费用关联的来票更正状态，不向结单返回原票面或税务资料。 */
export async function readIncomingCloseoutCorrectionsIn(runner: InvoiceContextRunner, context: InvoiceContext, charges: Charge[]) {
  const { store, access, enterprise } = context, revisions = [];
  let pending = false;
  for (const charge of ordered(charges).filter(value => value.state === "confirmed" && value.direction === "payable")) {
    const books = ordered(await store.invoices.chargeBooks(enterprise.id, charge.id));
    if (new Set(books.map(book => book.id)).size !== books.length) throw new MultimodalError("state_conflict", "结单来票账簿重复");
    const corrections = [];
    for (const book of books) {
      if (book.tenantId !== access.tenantId || book.enterpriseId !== enterprise.id || book.direction !== "incoming"
        || book.counterpartyId !== charge.counterpartyId || !book.affectedChargeIds.includes(charge.id) || book.requestId !== null)
        throw new MultimodalError("denied", "结单来票须属于本企业准确采购费用及供应商");
      const voided = await store.invoices.documentVoided(book.documentId);
      if (book.state === "voided" && !voided) throw new MultimodalError("state_conflict", "原来票缺少已确认的依法作废事件");
      // 未进入过业务匹配的蓝票作废，没有移出本费用的有效分配。
      if (voided && !book.activeMatchId) continue;
      if (!voided) {
        // 新账簿已保存本方原文，票色不可变；旧账簿只沿原本方原文／更正读取，不借对方首录内容。
        const own = book.originalDocument ?? await invoiceBookDocument(store.invoices, book).catch(error => {
          if (error instanceof InvoiceBookSourceMissingError) return undefined;
          throw error;
        });
        if (!own) continue;
        if (own.id !== book.documentId || own.tenantId !== access.tenantId || own.registeredEnterpriseId !== enterprise.id)
          throw new MultimodalError("denied", "结单不能使用其他企业来票原文");
        if (own.colour !== "red") continue;
      }
      pending ||= !voided && book.state === "quarantined";
      corrections.push({ bookId: book.id, documentId: book.documentId, kind: voided ? "legal_void" : "red",
        state: book.state, matchId: book.activeMatchId, transcriptionId: book.activeTranscriptionId });
    }
    if (corrections.length) {
      if (requestFingerprint(await readInvoiceChargeIn(context, runner.sources, charge.id)) !== requestFingerprint(charge))
        throw new MultimodalError("revision_conflict", "结单来票原采购费用在读取中变化");
      revisions.push({ chargeId: charge.id, corrections });
    }
  }
  return { revisions, pending };
}

export async function assessRedTaskIn(runner: InvoiceContextRunner, context: InvoiceContext, chargeId: string): Promise<RedTaskAssessment> {
  const charge = await readInvoiceChargeIn(context, runner.sources, chargeId);
  if (charge.direction !== "receivable" || charge.state !== "confirmed") throw new MultimodalError("state_conflict", "红冲待办只核本企业已确认销售费用");
  const adjustments = ordered(await context.store.settlements.adjustments(context.enterprise.id, chargeId));
  const amounts = chargeAmounts(charge, adjustments), rawFacts = await runner.facts(context, chargeId);
  const facts = { allocations: ordered(rawFacts.allocations), requests: ordered(rawFacts.requests), books: ordered(rawFacts.books), observations: ordered(rawFacts.observations) };
  for (const values of [adjustments, facts.allocations, facts.requests, facts.books, facts.observations])
    if (new Set(values.map(value => value.id)).size !== values.length) throw new MultimodalError("state_conflict", "红冲待办原事实重复，不能重复计差额");
  for (const raw of facts.allocations) {
    const value = InvoiceAllocationSchema.parse(raw), book = facts.books.find(book => book.id === value.bookId);
    if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id || value.chargeId !== chargeId
      || value.basis.tradeId !== charge.tradeId || value.basis.counterpartyId !== charge.counterpartyId || value.basis.business.kind !== charge.business.kind
      || value.basis.business.id !== charge.business.id || !book || book.tenantId !== context.access.tenantId || book.enterpriseId !== context.enterprise.id
      || book.state !== "matched" || book.activeMatchId !== value.matchId || book.documentId !== value.documentId || book.direction !== "outgoing")
      throw new MultimodalError("state_conflict", "红冲待办的原有效票据分配与费用或账簿不一致");
  }
  if (facts.requests.some(value => value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
    || value.counterpartyId !== charge.counterpartyId || !value.lines.some(line => line.chargeId === chargeId))
    || facts.books.some(value => value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id || value.direction !== "outgoing"
      || value.counterpartyId !== charge.counterpartyId || !value.affectedChargeIds.includes(chargeId))
    || facts.observations.some(value => value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
      || !value.registration.affectedChargeIds.includes(chargeId))) throw new MultimodalError("state_conflict", "红冲待办来源越出原费用范围");
  const blueLines = facts.allocations.filter(value => value.colour === "blue"), redLines = facts.allocations.filter(value => value.colour === "red");
  if (blueLines.some(value => value.originalAllocationId !== null)) throw new MultimodalError("state_conflict", "原有效蓝票不能引用另一笔蓝票分配");
  for (const red of redLines) if (!blueLines.some(blue => blue.id === red.originalAllocationId))
    throw new MultimodalError("state_conflict", "红冲分配缺少原有效蓝票，不得恢复额度");
  for (const original of blueLines) {
    const reversed = sumInvoiceAmounts(redLines.filter(value => value.originalAllocationId === original.id).map(value => value.amounts));
    if (amountFields.some(field => moneyCents(reversed[field]) > moneyCents(original.amounts[field])))
      throw new MultimodalError("state_conflict", "成功红冲超过其引用的原蓝票行，不能借其他蓝票余额恢复额度");
  }
  const blue = sumInvoiceAmounts(blueLines.map(value => value.amounts)), red = sumInvoiceAmounts(redLines.map(value => value.amounts));
  if (amountFields.some(field => moneyCents(red[field]) > moneyCents(blue[field]))) throw new MultimodalError("state_conflict", "成功红冲超过原有效蓝票");
  const bases = ordered(await context.store.invoices.verifiedBases(context.enterprise.id, chargeId)).sort((left, right) => left.version - right.version);
  if (new Set(bases.map(value => value.id)).size !== bases.length) throw new MultimodalError("state_conflict", "原开票依据版本重复");
  for (const [index, raw] of bases.entries()) {
    const value = VerifiedInvoiceBasisSchema.parse(raw); assertVerifiedInvoiceBasis(value, context.access.tenantId, context.enterprise.id, chargeId);
    if (value.version !== index + 1 || value.replacesId !== (bases[index - 1]?.id ?? null)) throw new MultimodalError("state_conflict", "原开票依据历史不完整");
  }
  const missing: string[] = []; let basis: InvoiceBasis | null = null;
  // 修订不匹配是明确的待重新确认状态；不能用旧eligible或当前计价配置替代它。
  if (bases.at(-1)?.basis.chargeRevision === charge.revision && runner.sources.basis) {
    try {
      const current = await runner.basis(context, chargeId), latest = bases.at(-1)!.basis;
      // 原争议来源可缩小可开部分；其他票面与计税字段仍须来自已确认版本。
      if (current.sourceVersion !== latest.sourceVersion || !withinInvoiceAmounts(current.eligible, latest.eligible)
        || requestFingerprint({ ...current, eligible: latest.eligible }) !== requestFingerprint(latest))
        throw new MultimodalError("state_conflict", "当前开票来源与原确认版本不一致");
      basis = current;
    }
    catch (error) {
      if (!(error instanceof MultimodalError) || !["state_conflict", "revision_conflict"].includes(error.code)) throw error;
      missing.push("当前开票依据存在冲突，须按原费用重新确认");
    }
  }
  if (!basis && !missing.length) missing.push("当前费用的开票依据尚未确认或已被原修订更新");
  const quota = basis ? invoiceQuota(basis, facts.allocations, facts.requests, facts.books, facts.observations) : null;
  const limit = basis?.eligible ?? amounts;
  const minimumReduction = Object.fromEntries(amountFields.map(field => {
    const difference = moneyCents(blue[field]) - moneyCents(red[field]) - moneyCents(limit[field]);
    return [field, positiveMoney(difference > 0n ? difference : 0n)];
  }));
  const requiresRedCorrection = Object.values(minimumReduction).some(value => moneyCents(value) > 0n);
  const held = facts.requests.filter(value => value.colour === "blue" && invoiceHeld(value));
  const frozen = facts.books.some(value => value.state === "quarantined") || facts.observations.some(value => value.state === "pending");
  // 没有净蓝票、在途蓝票及隔离差异时，非负业务额度不会形成超开；不据此认定全部票据义务完成。
  const zeroExposure = amountFields.every(field => moneyCents(blue[field]) === moneyCents(red[field])) && !held.length && !frozen;
  const complete = basis !== null || zeroExposure, negativeQuota = Boolean(quota && amountFields.some(field => quota.available[field].startsWith("-")));
  if (requiresRedCorrection) missing.push("已开票超过调整后业务金额，待红冲处理");
  if (negativeQuota && !requiresRedCorrection) missing.push("在途蓝票占用超过当前业务额度，须核原请求；不据此自动增加红票");
  if (frozen) missing.push("原票或同号异文差异尚未核明");
  const blueReferences = blueLines.map(value => ({ allocationId: value.id, bookId: value.bookId, matchId: value.matchId,
    documentId: value.documentId, documentLineId: value.documentLineId, amounts: value.amounts }));
  const redReferences = redLines.map(value => ({ allocationId: value.id, bookId: value.bookId, matchId: value.matchId,
    documentId: value.documentId, documentLineId: value.documentLineId, amounts: value.amounts, originalAllocationId: value.originalAllocationId }));
  const result = RedTaskAssessment.parse({ tenantId: context.access.tenantId, enterpriseId: context.enterprise.id, chargeId, chargeRevision: charge.revision,
    business: charge.business, counterpartyId: charge.counterpartyId, tradeId: charge.tradeId, confirmedChargeAmounts: amounts,
    quota, complete, requiresRedCorrection, blocked: !complete || requiresRedCorrection || negativeQuota || frozen, minimumReduction,
    blueReferences, redReferences, requestIds: held.map(value => value.id), missing: [...new Set(missing)], sourceFingerprint: requestFingerprint({ charge, adjustments, facts, bases, basis }) });
  return result;
}
