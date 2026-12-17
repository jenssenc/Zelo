/** 人工确认实际费用的开票资料，追加不可变版本。消费原费用及MM02主体，不推定纳税身份或开票渠道。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { BillingDecimal } from "../billing/contracts";
import type { Charge, ChargeAdjustment } from "../settlements/contracts";
import { chargeAmounts, moneyCents } from "../settlements/ledger";
import { ConfirmInvoiceBasis, InvoiceBasisPreparationSchema, InvoiceBasisSchema, InvoiceId, VerifiedInvoiceBasisSchema,
  type InvoiceBasis } from "./contracts";
import type { InvoiceContextRunner } from "./context";
import type { InvoiceAccess, InvoiceStore } from "./ports";
import { invoiceConflict, validateInvoiceAmounts, withinInvoiceAmounts } from "./ledger";
import { assertVerifiedInvoiceBasis } from "./basis-scope";
import { readInvoiceChargeIn } from "./read-authority";
export { assertVerifiedInvoiceBasis } from "./basis-scope";

type TaxParty = Pick<InvoiceBasis["header"]["seller"], "kind" | "legalName" | "taxId">;
const fingerprint = (charge: Charge, adjustments: readonly ChargeAdjustment[], seller: TaxParty, buyer: TaxParty) => createHash("sha256")
  .update(JSON.stringify({ charge, adjustments: [...adjustments].sort((a, b) => a.id.localeCompare(b.id)), seller, buyer })).digest("hex");
const payableInvoiceFields = ({ revision, updatedAt, updatedBy, deductibleTax, taxEvidence, ...fields }: Charge) => JSON.stringify(fields);

async function source(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string, chargeId: string) {
  InvoiceId.parse(enterpriseId); InvoiceId.parse(chargeId);
  const enterprise = await store.find(enterpriseId), charge = await store.settlements.charge(enterpriseId, chargeId);
  if (!enterprise || enterprise.tenantId !== access.tenantId || !charge || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterpriseId || charge.state !== "confirmed")
    throw new MultimodalError("not_found", "须先取得当前企业已确认的实际费用");
  if (charge.source.kind === "claim") invoiceConflict("赔付或追偿不是运输销购价款，须取得该理赔独立税票权威，不能按债务方向生成运输开票依据");
  const party = await store.directory.party(enterpriseId, charge.counterpartyId);
  if (!party || party.state === "deleted") throw new MultimodalError("not_found", "原实际交易主体不可见");
  const adjustments = await store.settlements.adjustments(enterpriseId, chargeId), amounts = chargeAmounts(charge, adjustments);
  const own = { kind: "organization" as const, legalName: enterprise.legalName, taxId: enterprise.creditCode },
    other = { kind: party.entityKind, legalName: party.legalName, taxId: party.registrationCode },
    seller = charge.direction === "receivable" ? own : other, buyer = charge.direction === "receivable" ? other : own;
  // 核准外部价税保留本企业收费/税务快照；没有计价试算不等于没有原税务依据。
  const snapshot = charge.billing.status === "ready" || charge.amountAuthority === "verified_external" ? charge.billing.snapshot : null;
  const benefitLine = charge.benefits?.lines.find(value => value.lineId === charge.billing.lineId);
  const discountGross = charge.contractPricing?.kind === "measured" && charge.contractPricing.benefits
    ? charge.contractPricing.benefits.remainingDiscountGross : benefitLine?.discountGross;
  if (charge.benefits && !benefitLine) invoiceConflict("原费用缺少对应优惠行，不能推定折后税基");
  // 原优惠按含税折后金额反算；未抵扣行仍保留原计价口径，不因当前券配置改变。
  const contractPrice = charge.contractPricing?.kind === "fixed_total" && charge.contractPricing.revisedTotal;
  const priceBasis = (charge.amountAuthority === "core_calculation" || contractPrice) && snapshot
    ? discountGross && moneyCents(discountGross) > 0n ? "inclusive" as const : snapshot.rule.priceBasis : null;
  const tax = snapshot ? { category: snapshot.tax.taxCategory, treatment: snapshot.tax.treatment, rate: snapshot.tax.rate, rounding: snapshot.tax.rounding } : null;
  const sourceFingerprint = fingerprint(charge, adjustments, seller, buyer);
  return { charge, enterprise, seller, buyer, adjustments, amounts, tax, priceBasis, sellerTaxpayerIdentity: snapshot?.tax.taxpayerIdentity ?? null, sourceFingerprint };
}
async function latestBasis(store: InvoiceStore, tenantId: string, enterpriseId: string, chargeId: string) {
  const records = await store.invoices.verifiedBases(enterpriseId, chargeId);
  const sorted = [...records].sort((a, b) => a.version - b.version);
  for (const [index, record] of sorted.entries()) {
    assertVerifiedInvoiceBasis(record, tenantId, enterpriseId, chargeId);
    if (record.version !== index + 1 || record.replacesId !== (sorted[index - 1]?.id ?? null)) invoiceConflict("原开票依据版本链不完整");
  }
  return { records: sorted, latest: sorted.at(-1) };
}
/** 来票匹配与后续抵扣是独立事实；旧依据只在原金额、调整及主体完全相同的情况下继续有效。 */
export async function readVerifiedInvoiceBasis(store: InvoiceStore, access: InvoiceAccess, enterpriseId: string, chargeId: string): Promise<InvoiceBasis | undefined> {
  const current = await source(store, access, enterpriseId, chargeId), { latest } = await latestBasis(store, access.tenantId, enterpriseId, chargeId);
  if (!latest) return;
  if (latest.sourceFingerprint === current.sourceFingerprint && latest.basis.chargeRevision === current.charge.revision) return latest.basis;
  if (current.charge.direction === "payable" && current.charge.deductibleTax !== null && current.charge.taxEvidence !== null
    && latest.basis.direction === "incoming" && latest.basis.chargeRevision < current.charge.revision) {
    const original = await store.invoices.basisPayableRevision?.(enterpriseId, chargeId, latest.basis.chargeRevision);
    // 原指纹继续覆盖完整调整集合及双方资料；即使折让和补收刚好相抵，也不能视作仅登记抵扣。
    if (original?.revision === latest.basis.chargeRevision && payableInvoiceFields(original) === payableInvoiceFields(current.charge)
      && latest.sourceFingerprint === fingerprint(original, current.adjustments, current.seller, current.buyer)) return latest.basis;
  }
  return invoiceConflict("实际费用或主体已变化，或缺少原采购修订收据，须人工重新核实开票依据");
}
export class InvoiceBasisService {
  constructor(private readonly runner: InvoiceContextRunner) {}
  prepare(principal: CorePrincipal, enterpriseId: string, chargeId: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      await readInvoiceChargeIn(context, this.runner.sources, chargeId);
      const current = await source(context.store, context.access, enterpriseId, chargeId), { latest } = await latestBasis(context.store, context.access.tenantId, enterpriseId, chargeId);
      if (latest) await this.runner.assertResultAccess(context, { kind: "basis", value: latest });
      return InvoiceBasisPreparationSchema.parse({ chargeId, chargeRevision: current.charge.revision, sourceFingerprint: current.sourceFingerprint, latest: latest ?? null,
        amounts: current.amounts, seller: current.seller, buyer: current.buyer, serviceName: current.charge.chargeName, tax: current.tax, priceBasis: current.priceBasis,
        unit: current.charge.billing.status === "ready" ? current.charge.billing.unit : null,
        quantity: current.charge.billing.status === "ready" && BillingDecimal.safeParse(current.charge.billing.quantity).success ? current.charge.billing.quantity : null,
        sellerTaxpayerIdentity: current.sellerTaxpayerIdentity });
    });
  }
  history(principal: CorePrincipal, enterpriseId: string, chargeId: string) {
    return this.runner.read(principal, enterpriseId, async context => {
      await readInvoiceChargeIn(context, this.runner.sources, chargeId);
      const { records } = await latestBasis(context.store, context.access.tenantId, enterpriseId, chargeId);
      for (const value of records) await this.runner.assertResultAccess(context, { kind: "basis", value });
      return records;
    });
  }
  confirm(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = ConfirmInvoiceBasis.parse(input);
    return this.runner.change(principal, enterpriseId, "invoices:review", "invoice-basis-confirm", parsed, async context => {
      await readInvoiceChargeIn(context, this.runner.sources, parsed.chargeId);
      const current = await source(context.store, context.access, enterpriseId, parsed.chargeId), { latest } = await latestBasis(context.store, context.access.tenantId, enterpriseId, parsed.chargeId);
      if (current.charge.revision !== parsed.expectedChargeRevision || (latest?.version ?? 0) !== parsed.expectedVersion || current.sourceFingerprint !== parsed.sourceFingerprint)
        throw new MultimodalError("revision_conflict", "原费用、开票依据或主体已变化，请重新读取");
      if (parsed.expectedVersion >= Number.MAX_SAFE_INTEGER) invoiceConflict("原开票依据版本已达上限");
      const sameParty = (left: typeof parsed.header.seller, right: typeof current.seller) => left.kind === right.kind && left.legalName === right.legalName && left.taxId === right.taxId;
      if (!parsed.header.agencyEvidence && (!sameParty(parsed.header.seller, current.seller) || !sameParty(parsed.header.buyer, current.buyer))) invoiceConflict("销购双方须对应原交易主体，特殊代理须有明确核实依据");
      if (current.tax && JSON.stringify(parsed.tax) !== JSON.stringify(current.tax)) invoiceConflict("税目、税率和舍入须沿原费用计税快照；实际费用变更须先回原账处理");
      if (current.sellerTaxpayerIdentity && parsed.header.seller.taxpayerIdentity !== current.sellerTaxpayerIdentity) invoiceConflict("销售方纳税身份与原计税依据不符");
      if (current.charge.billing.status === "ready" && (parsed.unit !== current.charge.billing.unit || parsed.quantity !== current.charge.billing.quantity)) invoiceConflict("单位和计费量须沿原费用快照");
      if (!withinInvoiceAmounts(parsed.eligible, current.amounts)) invoiceConflict("确认可开价税不能超过当前实际费用");
      if (current.priceBasis && parsed.priceBasis && parsed.priceBasis !== current.priceBasis) invoiceConflict("计价税基须沿原费用或折后金额快照");
      const priceBasis = current.priceBasis ?? parsed.priceBasis;
      if (!priceBasis) invoiceConflict("外部核实金额须明确当次含税或未税计价依据");
      validateInvoiceAmounts(parsed.eligible, parsed.tax, false, priceBasis);
      const stamp = this.runner.stamp(context), basis = InvoiceBasisSchema.parse({ tenantId: context.access.tenantId, enterpriseId, chargeId: parsed.chargeId,
        chargeRevision: current.charge.revision, business: current.charge.business, project: current.charge.project ?? null, counterpartyId: current.charge.counterpartyId,
        direction: current.charge.direction === "receivable" ? "outgoing" : "incoming", tradeId: current.charge.tradeId, header: parsed.header,
        serviceName: parsed.serviceName, unit: parsed.unit, quantity: parsed.quantity, tax: parsed.tax, priceBasis, eligible: parsed.eligible, authority: "confirmed", sourceVersion: stamp.id, evidence: parsed.evidence });
      const value = VerifiedInvoiceBasisSchema.parse({ ...stamp, chargeId: parsed.chargeId, version: parsed.expectedVersion + 1, replacesId: latest?.id ?? null,
        state: "confirmed", sourceFingerprint: current.sourceFingerprint, basis });
      await context.store.invoices.appendVerifiedBasis(value); return { kind: "basis", value };
    });
  }
}
