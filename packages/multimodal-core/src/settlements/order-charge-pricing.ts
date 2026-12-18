/** 新费用仅消费原成交条款及同事务首接。已保存费用和原收据不走此路径。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { calculateBillingLine } from "../billing/calculation";
import { ContractChargePricing, ContractLinePricing, RevisedFixedTotal, contractFeeReductions, isZeroFixedTotal } from "../billing/contract-line-pricing";
import { BillingDecimal } from "../billing/contracts";
import { add, compare, decimal, divide, exact, fixed, type Exact } from "../billing/decimal";
import { effectiveOrderAllocations } from "../orders/contract-obligations";
import type { Order } from "../orders/contracts";
import type { CargoMovement } from "../transport-plans/contracts";
import type { PlansContext } from "../transport-plans/ports";
import type { ProjectMovement } from "../transport-plans/project-contracts";
import { readMeasuredBenefitAllocationIn } from "../benefits/measured-allocation";
import type { ExceptionsRepository } from "../exceptions/ports";
import { validateInvoiceAmounts } from "../invoices/ledger";
import { assertAppliedChargeQuantityChangeIn } from "./charge-quantity-changes";
import { moneyCents, settlementConflict } from "./ledger";
import type { SettlementFeeFact } from "./ports";

type Movement = CargoMovement | ProjectMovement;
type OriginalContext = Pick<PlansContext, "store" | "principal"> & { access?: PlansContext["access"] };
const zero = exact(0n);

function tonnes(quantity: string, unit: string): Exact {
  if (unit === "tonne") return decimal(quantity);
  if (unit === "kg") return divide(decimal(quantity), exact(1000n));
  return settlementConflict("原合同费用行不是按重量约定，不能用首接净重结算");
}

function originalDecimal(value: Exact) {
  const text = fixed(value, 6, "down").replace(/0+$/, "").replace(/\.$/, "");
  if (!BillingDecimal.safeParse(text).success || compare(value, decimal(text)) !== 0)
    return settlementConflict("原净重换算超出本计费口径的精度或范围，不能提前舍入");
  return text;
}

async function readFirstReceiptsIn(context: OriginalContext, order: Order, cargoIds: ReadonlySet<string>) {
  const repository = context.store.transportPlans, projectId = order.projectScope?.projectId ?? null;
  const project = projectId ? repository.projects : null;
  if (projectId && !project) return settlementConflict("未取得原项目唯一首接来源");
  const movements: Movement[] = projectId && project
    ? (await project.records(projectId, "movement")).filter(value => value.contractId === order.id)
    : await repository.records(order.id, "movement");
  const rows = [], received = new Map<string, Exact>(), ids = new Set<string>(), batches = new Set<string>(), operations = new Set<string>();
  const matches = (line: { lineId: string }) => cargoIds.has(line.lineId);
  for (const value of movements) {
    if (value.movementType !== "receive" || !value.to.some(matches)) continue;
    const [line] = value.to;
    if (rows.length === 1000) return settlementConflict("原首接批次超过单笔费用依据上限，须按真实合同范围拆分核实");
    if (value.tenantId !== order.tenantId || ("projectId" in value
      ? value.projectId !== projectId || value.contractId !== order.id || value.actorEnterpriseId !== order.enterpriseId
      : projectId !== null || value.orderId !== order.id || value.enterpriseId !== order.enterpriseId)
      || value.state !== "recorded" || value.source.kind !== "receipt" || value.source.id !== value.id || value.source.revision !== value.revision
      || value.from.length !== 0 || value.to.length !== 1 || value.reversedMovementId !== null
      || ids.has(value.id) || batches.has(line.batchId) || operations.has(value.operationId))
      return settlementConflict("原首接批次、货物行或办理来源不唯一");
    const saved = projectId && project ? await project.version("movement", value.id, value.revision)
      : await repository.version("movement", value.id, value.revision);
    if (!saved || requestFingerprint(saved) !== requestFingerprint(value)) return settlementConflict("原首接不可变版本缺失或不一致");
    const measurement = value.measurement;
    if (!measurement || measurement.net === null || !order.acceptedAt || Date.parse(value.occurredAt) < Date.parse(order.acceptedAt)
      || Date.parse(measurement.measuredAt) > Date.parse(value.occurredAt)) return settlementConflict("原首接净重、计量时间或原凭据待核");
    const quantity = tonnes(measurement.net, measurement.weightUnit);
    if (compare(quantity, zero) <= 0 || compare(quantity, tonnes(line.quantity, line.unit)) !== 0)
      return settlementConflict("原首接净重与货物实收量不符");
    ids.add(value.id); batches.add(line.batchId); operations.add(value.operationId);
    received.set(line.lineId, add(received.get(line.lineId) ?? zero, quantity));
    rows.push({ movementId: value.id, revision: value.revision, cargoLineId: line.lineId, net: measurement.net,
      unit: measurement.weightUnit, measuredAt: measurement.measuredAt, reference: measurement.externalReference, occurredAt: value.occurredAt });
  }
  if (movements.some(value => value.movementType === "receive_reversal" && (value.from.some(matches)
    || value.to.some(matches) || value.reversedMovementId !== null && ids.has(value.reversedMovementId))))
    return settlementConflict("原首接有撤回记录，须先核准更正后的有效计量依据");
  return { projectId, received, rows: rows.sort((a, b) => a.movementId < b.movementId ? -1 : a.movementId > b.movementId ? 1 : 0) };
}

/** 调用方已按当前权限读原生效订单；价格性质和期限取原成交行，新总价须重新核原减量和双方凭据。 */
export async function applyAcceptedOrderChargePricingIn(context: OriginalContext, order: Order,
  original: Omit<SettlementFeeFact, "dueAt">, revisedFixedTotal?: RevisedFixedTotal): Promise<SettlementFeeFact & { contractPricing: ContractChargePricing }> {
  const quote = order.acceptedQuote;
  const { principal } = context, { billing, source } = original;
  if (principal.audience !== "operator" || principal.tenantId !== order.tenantId || order.tenantId !== original.tenantId
    || !original.contractEffective || order.state !== "customer_confirmed" || !order.acceptedAt || !order.acceptanceEvidence
    || order.enterpriseId !== original.enterpriseId || order.customerId !== original.counterpartyId || original.direction !== "receivable"
    || original.amountAuthority !== "core_calculation" || original.business.id !== order.id || original.business.kind !== order.kind
    || source.id !== order.id || source.kind !== (order.kind === "transport" ? "order" : "service")
    || !quote || quote.state !== "accepted" || quote.id !== order.quoteId || quote.version !== order.quoteVersion
    || quote.tenantId !== order.tenantId || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId
    || quote.customerUserId !== order.customerUserId || quote.acceptedAt !== order.acceptedAt)
    return settlementConflict("计费条款与原成交合同、修订或交易主体不一致");
  if (requestFingerprint(original.benefits ?? null) !== requestFingerprint(order.benefitReservation?.snapshot ?? null))
    return settlementConflict("原费用接点遗漏或更换了成交优惠快照");
  const persisted = await context.store.orders.version("quote", quote.id, quote.revision);
  if (!persisted || requestFingerprint(persisted) !== requestFingerprint(quote)) return settlementConflict("原成交报价的不可变修订缺失或不一致");
  const lines = persisted.lines.filter(line => line.lineId === source.lineId), calculated = persisted.calculation?.lines.filter(line => line.lineId === source.lineId);
  if (lines.length !== 1 || calculated?.length !== 1 || billing.status !== "ready" || billing.lineId !== source.lineId
    || lines[0].billingInput.lineId !== source.lineId || billing.ruleId !== lines[0].billingInput.ruleId
    || requestFingerprint(lines[0].billingInput.measurements) !== requestFingerprint(billing.measurements)
    || billing.snapshot.enterpriseId !== original.enterpriseId
    || billing.snapshot.tenantId !== original.tenantId || billing.snapshot.rule.direction !== "sales"
    || requestFingerprint(calculated[0]) !== requestFingerprint(billing)) return settlementConflict("原成交费用行或原已发布计费快照不一致");
  const raw = ContractLinePricing.safeParse("contractPricing" in lines[0] ? lines[0].contractPricing : undefined);
  if (!raw.success) return settlementConflict("原成交费用行尚未核明价格性质或结算期限，请查看已接受合同条款");
  const terms = raw.data;
  if (terms.kind === "reference_estimate") return settlementConflict("本行仍是参考估价，待原责任方提供正式报价并经客户接受后方可入账");
  const cargoIds = new Set(lines[0].demandLineIds);
  if (cargoIds.size !== lines[0].demandLineIds.length || !cargoIds.size) return settlementConflict("原成交费用关联的货物或服务行不唯一");
  const originalLines = order.allocations.filter(line => cargoIds.has(line.lineId));
  if (originalLines.length !== cargoIds.size || new Set(originalLines.map(line => line.lineId)).size !== cargoIds.size)
    return settlementConflict("费用行没有完整对应原合同货物或服务范围");
  const effectiveLines = effectiveOrderAllocations(order).filter(line => cargoIds.has(line.lineId));
  const basis = { quoteId: quote.id, quoteVersion: quote.version, quoteRevision: quote.revision, lineId: source.lineId,
    termsEvidence: terms.evidence, originalAmounts: original.amounts };
  const relatedAdjustments = contractFeeReductions(order.contractAdjustments ?? [], cargoIds);
  if (terms.kind === "fixed_total") {
    const latest = relatedAdjustments.at(-1);
    if (latest && terms.quantityReduction === "review_price") {
      if (!revisedFixedTotal) return settlementConflict("原包干范围已经减量，须先登记双方确认的实际总价及原凭据");
      const approval = RevisedFixedTotal.parse(revisedFixedTotal), { access, store } = context;
      if (order.kind !== "transport" || !access || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId
        || !("exceptions" in store)) return settlementConflict("包干核价须沿本企业原运输事务读取减量实施收据");
      await assertAppliedChargeQuantityChangeIn({ access, store: store as typeof store & { exceptions: Pick<ExceptionsRepository, "operation"> } },
        order, latest, approval.quantityChange);
      if (Date.parse(approval.confirmedAt) < Date.parse(order.acceptedAt)) return settlementConflict("新总价的双方确认早于原合同接受");
      const discount = original.benefits?.lines.find(line => line.lineId === source.lineId);
      if (original.benefits && (!discount || requestFingerprint(discount.discounted) !== requestFingerprint(original.amounts)))
        return settlementConflict("原成交优惠行不完整，须核对双方确认的最终折后总价");
      const priceBasis = discount && moneyCents(discount.discountGross) > 0n ? "inclusive" : billing.snapshot.rule.priceBasis;
      // 双方核准的三项零额只用于财务核定无应收，不进入正金额开票校验。
      if (!isZeroFixedTotal(approval)) validateInvoiceAmounts(approval.amounts, { category: billing.snapshot.tax.taxCategory, treatment: billing.snapshot.tax.treatment,
        rate: billing.snapshot.tax.rate, rounding: billing.snapshot.tax.rounding }, false, priceBasis);
      const occurredAt = Date.parse(approval.confirmedAt) >= Date.parse(latest.appliedAt) ? approval.confirmedAt : latest.appliedAt;
      return { ...original, amounts: approval.amounts, amountAuthority: "verified_external", amountEvidence: approval.evidence, occurredAt,
        dueAt: terms.dueAt, contractPricing: ContractChargePricing.parse({ ...basis, kind: terms.kind, revisedTotal: approval }) };
    }
    if (revisedFixedTotal) return settlementConflict("该原收费行未发生须重议总价的对应减量");
    return { ...original, dueAt: terms.dueAt, contractPricing: ContractChargePricing.parse({ ...basis, kind: terms.kind }) };
  }
  if (revisedFixedTotal) return settlementConflict("按实计量须沿原实际数量和原条款，不能改用包干核价");
  if (order.kind !== "transport" || billing.unit !== "tonne") return settlementConflict("本行不能使用合同首接净重计费，请核对原计量节点及单位");
  const sumTonnes = (values: typeof originalLines) => values.reduce((sum, line) => add(sum, tonnes(line.quantity, line.unit)), zero);
  const declared = sumTonnes(originalLines), effective = sumTonnes(effectiveLines);
  if (billing.measurements.weightTonnes === null || compare(decimal(billing.measurements.weightTonnes), declared) !== 0)
    return settlementConflict("成交报价的申报重量与原合同货物范围不一致");
  const actual = await readFirstReceiptsIn(context, order, cargoIds);
  if (!actual.rows.length || effectiveLines.some(line => compare(actual.received.get(line.lineId) ?? zero, tonnes(line.quantity, line.unit)) !== 0))
    return settlementConflict("原首接实测与合同当前有效量未齐，请核对未接余量及双方已生效的减量依据");
  const weightTonnes = originalDecimal([...actual.received.values()].reduce(add, zero));
  const evidence = `原合同首接净重，${actual.rows.length}笔原计量；逐笔依据见费用保存的首接引用`;
  const line = calculateBillingLine(billing.snapshot, { lineId: billing.lineId, ruleId: billing.ruleId,
    measurements: { quantity: null, weightTonnes, actualWeightKg: null, volumeCubicMetres: null, distanceKm: null,
      storageStart: null, storageEnd: null, evidence } });
  if (line.status !== "ready") return settlementConflict(`原计量计费待核：${line.reasons.join("；")}`);
  const hasBenefits = original.benefits && (original.benefits.discountGross !== "0.00" || original.benefits.allocations.length || original.benefits.couponSnapshots.length);
  if (hasBenefits && requestFingerprint(original.benefits!.lines.find(value => value.lineId === line.lineId)?.discounted) !== requestFingerprint(original.amounts))
    return settlementConflict("原报价折后金额与成交优惠行不一致");
  const benefits = hasBenefits ? await readMeasuredBenefitAllocationIn(context.store, order, line, original.benefits!) : undefined;
  const occurredAt = actual.rows.reduce((latest, row) => Date.parse(row.occurredAt) > Date.parse(latest) ? row.occurredAt : latest, order.acceptedAt);
  return { ...original, billing: line, benefits: benefits ? original.benefits : null, amounts: benefits?.discounted ?? line.amounts, amountEvidence: evidence, occurredAt, dueAt: terms.dueAt,
    contractPricing: ContractChargePricing.parse({ ...basis, kind: terms.kind, basis: terms.basis, projectId: actual.projectId,
      declaredTonnes: originalDecimal(declared), effectiveTonnes: originalDecimal(effective), actualTonnes: weightTonnes,
      receipts: actual.rows.map(({ occurredAt: _at, ...receipt }) => receipt),
      adjustments: relatedAdjustments.map(value => ({ adjustmentId: value.id, orderRevision: value.resultOrderRevision })), ...(benefits ? { benefits } : {}) }) };
}
