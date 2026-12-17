/** 需求份额和合同门槛的确定性规则；不计算运价，不核销资金，不以客户点击替代当前授权或份额成交锁。 */
import { MultimodalError } from "../contracts";
import { add, compare, decimal, divide, exact, fromMoney, totalAmounts } from "../billing/decimal";
import { BenefitReservationSchema } from "../benefits/contracts";
import { DemandPayload, SplitDemandShare, QuoteSchema, type ContractGateProjection, type DeliveryPaymentCheck, type Demand, type DemandAllocation, type DemandShare, type InquiryTarget, type Order, type Quote, type ServiceDelivery } from "./contracts";
import type { BenefitQuoteFacts } from "../benefits/ports";
import type { BillingTotals } from "../billing/contracts";
import type { OriginalTrunkFormationFacts } from "./trunk-formation-contracts";
import type { TransportRecord, TransportReference } from "../transport-resources/contracts";
import { validateContractMeasurementTolerances } from "./measurement-tolerances";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const at = (value: string) => Date.parse(value);
const sourceLines = (payload: DemandPayload) => payload.kind === "transport" ? payload.cargo : payload.services;
const sameEndpoint = (left: TransportReference, right: TransportReference) => left.id === right.id && left.version === right.version;

/** 门点来自已接受合同和原公共节点历史；有项目时，本合同终点与全项目终点分别核对。 */
export function doorDeliveryEndpointIssue(order: Order, endpoint: TransportReference, version: TransportRecord | undefined, projectEnd?: TransportReference) {
  const quote = order.acceptedQuote;
  if (quote?.terms.deliveryMethod !== "door_delivery") return;
  if (order.kind !== "transport" || order.payload.kind !== "transport" || quote.state !== "accepted"
    || quote.id !== order.quoteId || quote.version !== order.quoteVersion || quote.tenantId !== order.tenantId
    || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId)
    return "缺少本合同准确的原成交送达依据";
  const scope = order.projectScope;
  if (scope && (!projectEnd || !sameEndpoint(scope.service.to, endpoint))) return "本段终点与原合同承接的送达范围不符";
  if (!version || version.id !== endpoint.id || version.revision !== endpoint.version || version.tenantId !== order.tenantId
    || version.enterpriseId !== null || version.kind !== "node" || version.data.kind !== "node" || version.state !== "published")
    return "缺少合同送达地点对应的原公共节点版本";
  if (["rail_station", "port", "airport", "transfer"].includes(version.data.nodeType))
    return "中转站点不是门到门交付地点；请沿原计划办妥交接并完成末端配送";
  if (!scope || projectEnd && sameEndpoint(projectEnd, endpoint)) {
    const destination = order.payload.destination;
    if (destination.node ? !sameEndpoint(destination.node, endpoint)
      : destination.region.trim() !== version.data.region.trim() || destination.address.trim() !== version.data.address.trim())
      return "最终送达地点与原合同的区域和地址不符，须补齐末端配送或沿原合同变更办理";
  }
}
export function validateDemandPayload(input: unknown): DemandPayload {
  const payload = DemandPayload.parse(input), lines = sourceLines(payload);
  if (new Set(lines.map(line => line.lineId)).size !== lines.length) conflict("需求货物或服务行编号不能重复");
  for (const line of lines) if (compare(decimal(line.quantity), exact(0n)) <= 0) conflict("需求数量须大于零");
  if (payload.kind === "transport") {
    if (at(payload.readyFrom) >= at(payload.readyUntil) || at(payload.readyFrom) >= at(payload.requestedArrivalAt)) conflict("备货和到达窗口不合法");
    if (new Set(payload.preferredModes).size !== payload.preferredModes.length) conflict("偏好运输方式不能重复");
    for (const cargo of payload.cargo) {
      if ([cargo.dangerousGoods, cargo.coldChain, cargo.oversize].some(value => value === "yes") && !cargo.specialRequirements.trim()) conflict("特殊货物须说明具体要求");
      if (["piece", "container", "vehicle"].includes(cargo.unit) && decimal(cargo.quantity).numerator % decimal(cargo.quantity).denominator !== 0n) conflict("件、箱、车数量须为整数");
    }
  } else if (at(payload.serviceFrom) >= at(payload.serviceUntil)) conflict("独立服务时段不合法");
  return payload;
}
export function validateShareAllocations(payload: DemandPayload, allocations: DemandAllocation[]) {
  const lines = sourceLines(validateDemandPayload(payload));
  if (!allocations.length || new Set(allocations.map(value => value.lineId)).size !== allocations.length) conflict("需求份额为空或包含重复行");
  for (const allocation of allocations) {
    const line = lines.find(value => value.lineId === allocation.lineId);
    if (!line || line.unit !== allocation.unit) conflict("份额必须沿原需求货物／服务行及单位");
    if (compare(decimal(allocation.quantity), exact(0n)) <= 0 || compare(decimal(allocation.quantity), decimal(line!.quantity)) > 0) conflict("份额数量无效或超过原需求");
    if (["piece", "container", "vehicle"].includes(allocation.unit) && decimal(allocation.quantity).numerator % decimal(allocation.quantity).denominator !== 0n) conflict("离散单位的需求份额不能出现小数");
  }
}
export function validateDemandSplit(demand: Demand, parent: DemandShare, input: unknown) {
  const command = SplitDemandShare.parse(input);
  if (parent.tenantId !== demand.tenantId || parent.demandId !== demand.id || parent.state !== "open" || parent.acceptedQuoteId || parent.orderId
    || ["draft", "withdrawn", "accepted"].includes(demand.state)) conflict("只能拆分当前未成交需求份额");
  if (command.expectedRevision !== parent.revision) throw new MultimodalError("revision_conflict", "需求份额已变化");
  validateShareAllocations(demand.payload, parent.allocations);
  for (const share of command.shares) {
    validateShareAllocations(demand.payload, share.allocations);
    if (share.allocations.some(value => !parent.allocations.some(line => line.lineId === value.lineId))) conflict("子份额不能引用父份额之外的货物或服务");
  }
  for (const original of parent.allocations) {
    const sum = command.shares.flatMap(share => share.allocations).filter(value => value.lineId === original.lineId)
      .reduce((total, value) => add(total, decimal(value.quantity)), exact(0n));
    if (compare(sum, decimal(original.quantity)) !== 0) conflict("子需求份额必须完整且不重叠地分配父份额数量，不能丢失余量");
  }
  return command.shares;
}
export function quoteAcceptedTotals(quote: Quote): BillingTotals {
  const calculation = quote.calculation;
  if (!calculation || calculation.status !== "ready" || !calculation.totals || calculation.direction !== "sales" || calculation.currency !== "CNY"
    || calculation.tenantId !== quote.tenantId || calculation.enterpriseId !== quote.enterpriseId || !calculation.lines.length || calculation.lines.some(line => line.status !== "ready"))
    conflict("须使用原计费模块已核明的本企业销售结果，缺件金额不能视为零");
  const reservation = quote.benefitReservation;
  if (!reservation) return calculation!.totals!;
  BenefitReservationSchema.parse(reservation);
  if (reservation.tenantId !== quote.tenantId || reservation.enterpriseId !== quote.enterpriseId || reservation.quoteId !== quote.id
    || reservation.customerId !== quote.customerId || reservation.state === "released"
    || JSON.stringify(reservation.snapshot.calculation) !== JSON.stringify(calculation)) conflict("原权益占用与报价计价快照不一致");
  return reservation.snapshot.discounted;
}
export function assertQuotePricingForReview(lines: Quote["lines"]) {
  if (lines.some(line => !line.contractPricing)) conflict("正式报价须逐行明确固定包干、按实计量或参考估价");
}
export function validateQuoteForReview(input: unknown, demand: Demand, share: DemandShare, inquiry: InquiryTarget, now: Date): Quote {
  const quote = QuoteSchema.parse(input);
  if (quote.tenantId !== demand.tenantId || share.tenantId !== demand.tenantId || inquiry.tenantId !== demand.tenantId
    || quote.demandId !== demand.id || quote.shareId !== share.id || share.demandId !== demand.id || inquiry.id !== quote.inquiryId
    || inquiry.shareId !== share.id || inquiry.demandId !== demand.id || inquiry.enterpriseId !== quote.enterpriseId || inquiry.state !== "invited"
    || inquiry.customerPartyId !== quote.customerId || share.state !== "open" || ["draft", "withdrawn", "accepted"].includes(demand.state)
    || quote.customerUserId !== demand.requesterUserId) conflict("报价不属于当前获邀企业、客户和未成交需求份额");
  if (at(quote.validUntil) <= now.getTime()) conflict("报价已过期");
  if (demand.payload.kind === "transport" && (!quote.promisedArrivalAt || at(quote.promisedArrivalAt) < at(demand.payload.readyFrom))) conflict("运输报价须明确可复核的预计时限");
  if (share.projectScope && (!quote.projectScope || quote.projectScope.projectId !== share.projectScope.projectId
    || quote.projectScope.configurationRevision !== share.projectScope.configurationRevision || quote.projectScope.scopeId !== share.projectScope.scopeId
    || quote.projectScope.scopeRevision !== share.projectScope.scopeRevision || JSON.stringify(quote.projectScope.cargo) !== JSON.stringify(share.allocations))) conflict("报价须沿客户确认的同一项目、服务范围和货物份额");
  if (quote.projectScope && (!quote.promisedArrivalAt || at(quote.promisedArrivalAt) < at(quote.projectScope.service.fromAt)
    || at(quote.promisedArrivalAt) > at(quote.projectScope.service.untilAt))) conflict("本合同承诺须在原服务范围内，不能代其他段承诺全程交付");
  if (demand.payload.kind === "service" && quote.promisedArrivalAt !== null) conflict("独立服务不能伪造运输到达时间");
  if (quote.terms.deliveryMethod && demand.payload.kind !== "transport") conflict("独立服务不能约定运输交付方式");
  if (quote.terms.deliveryMethod === "customer_pickup" && demand.payload.kind === "transport"
    && !(quote.projectScope?.service.to ?? demand.payload.destination.node)) conflict("客户自提须明确原合同交付节点");
  if (quote.seller.tenantId !== quote.tenantId || quote.seller.id !== quote.enterpriseId || quote.seller.state !== "active"
    || quote.customer.tenantId !== quote.tenantId || quote.customer.enterpriseId !== quote.enterpriseId || quote.customer.id !== quote.customerId || quote.customer.kind !== "customer" || quote.customer.state !== "active") conflict("签约主体与客户原快照不符");
  if (quote.collectionAccount.tenantId !== quote.tenantId || quote.collectionAccount.enterpriseId !== quote.enterpriseId || quote.collectionAccount.partyId !== null
    || quote.collectionAccount.state !== "verified" || quote.collectionAccount.accountName !== quote.seller.legalName || quote.collectionAccount.currency !== "CNY") conflict("报价须引用已核实的签约企业收款账户，代理收款需另有正式安排");
  validateShareAllocations(demand.payload, share.allocations);
  validateContractMeasurementTolerances(quote.terms, payloadForShare(demand.payload, share.allocations));
  if (new Set(quote.lines.map(line => line.lineId)).size !== quote.lines.length || quote.lines.some(line => line.billingInput.lineId !== line.lineId)) conflict("报价费用行编号必须唯一并与原计费输入一致");
  for (const line of quote.lines) {
    if (new Set(line.demandLineIds).size !== line.demandLineIds.length || line.demandLineIds.some(id => !share.allocations.some(value => value.lineId === id))) conflict("费用必须关联本需求份额的真实货物或服务行");
    if (demand.payload.kind === "service" && line.routeReferences.length) conflict("无运输的服务费用不能伪造运输线路");
  }
  if (share.allocations.some(value => !quote.lines.some(line => line.demandLineIds.includes(value.lineId)))) conflict("报价缺少部分需求行的服务费用或明确安排");
  const totals = quoteAcceptedTotals(quote), calculation = quote.calculation!;
  if (calculation.lines.some(line => line.status === "ready" && (line.snapshot.seller.kind !== "enterprise" || line.snapshot.seller.id !== quote.enterpriseId
    || line.snapshot.seller.legalName !== quote.seller.legalName || line.snapshot.seller.registrationCode !== quote.seller.creditCode))) conflict("销售报价税务主体须为本合同签约企业，不能套用供应商税务规则");
  if (calculation.lines.length !== quote.lines.length || quote.lines.some(line => !calculation.lines.some(value => value.lineId === line.lineId
    && value.ruleId === line.billingInput.ruleId && JSON.stringify(value.measurements) === JSON.stringify(line.billingInput.measurements)))) conflict("报价明细与原计费结果不一致");
  for (const line of quote.lines) {
    if (line.contractPricing?.kind !== "measured") continue;
    const priced = calculation.lines.find(value => value.lineId === line.lineId);
    const quantities = share.allocations.filter(value => line.demandLineIds.includes(value.lineId));
    if (demand.payload.kind !== "transport" || !priced || priced.status !== "ready" || priced.unit !== "tonne"
      || priced.snapshot.rule.pricing.kind === "fixed" || quantities.some(value => value.unit !== "tonne" && value.unit !== "kg"))
      return conflict("首接净重计价须关联原重量货物及按吨计价规则");
    const declared = quantities.reduce((sum, value) => add(sum, value.unit === "kg"
      ? divide(decimal(value.quantity), exact(1000n)) : decimal(value.quantity)), exact(0n));
    if (priced.measurements.weightTonnes === null || compare(declared, decimal(priced.measurements.weightTonnes)) !== 0)
      conflict("按实报价的预估重量须与本合同货物的申报重量一致");
  }
  const summed = totalAmounts(calculation.lines.flatMap(line => line.status === "ready" ? [line.amounts] : []));
  if (!summed || JSON.stringify(summed) !== JSON.stringify(calculation.totals)) conflict("原计费总额与明细不一致");
  const milestones = quote.terms.paymentMilestones;
  if (demand.payload.kind === "service" && milestones.some(value => value.gate === "dispatch")) conflict("独立服务没有发运付款门槛，预付条件须明确为合同生效条件");
  if (new Set(milestones.map(value => value.code)).size !== milestones.length) conflict("付款节点编号不能重复");
  const total = milestones.reduce((sum, value) => add(sum, fromMoney(value.amount)), exact(0n));
  if (compare(total, fromMoney(totals.gross)) !== 0) conflict("付款节点金额之和须等于本次确认的含税净服务收费");
  if (quote.terms.paymentMode === "monthly" && milestones.some(value => value.gate !== "due")) conflict("月结合同不能隐含先款生效或发运门槛");
  if (quote.terms.paymentMode === "prepaid" && milestones.some(value => value.gate === "due" && compare(fromMoney(value.amount), exact(0n)) > 0)) conflict("先款后运合同的全部费用须在生效或发运前支付");
  if (quote.terms.paymentMode === "deposit_balance" && (!milestones.some(value => value.gate !== "due" && compare(fromMoney(value.amount), exact(0n)) > 0)
    || !milestones.some(value => value.gate === "due" && compare(fromMoney(value.amount), exact(0n)) > 0))) conflict("预付加尾款须分别明确正额预付与尾款节点");
  deliveryPaymentMilestones(quote.terms, demand.payload.kind);
  return quote;
}
export function assertQuoteAcceptable(quote: Quote, share: DemandShare, now: Date) {
  if (quote.tenantId !== share.tenantId || quote.shareId !== share.id || share.state !== "open" || share.acceptedQuoteId || share.orderId) conflict("该需求份额已成交、被拆分或已撤回");
  if (quote.state !== "approved" || !quote.reviewedAt || !quote.reviewedBy || !quote.reviewEvidence || !quote.releasedAt || at(quote.validUntil) <= now.getTime()) conflict("只能接受当前已审核发布且未过期的明确报价版本");
  if (quote.lines.some(line => line.contractPricing?.kind === "reference_estimate")) conflict("报价仍有待核估价，请等待原责任方发布正式报价");
  if (quote.benefitReservation && (quote.benefitReservation.state !== "reserved" || at(quote.benefitReservation.validUntil) <= now.getTime())) conflict("原报价权益占用已失效");
  return quoteAcceptedTotals(quote);
}
export function toBenefitQuoteFacts(quote: Quote): BenefitQuoteFacts {
  if (!quote.calculation) conflict("尚无原计费结果，不能准备权益");
  return { tenantId: quote.tenantId, enterpriseId: quote.enterpriseId, quoteId: quote.id, revision: quote.revision,
    customerId: quote.customerId, customerUserId: quote.customerUserId, state: quote.state, validUntil: quote.validUntil, calculation: quote.calculation!,
    lineRoutes: quote.lines.map(line => ({ lineId: line.lineId, routeIds: [...new Set(line.routeReferences.map(reference => reference.id))] })) };
}
export interface OriginalPaymentGateFacts {
  tenantId: string; enterpriseId: string; orderId: string; currency: "CNY";
  status: "known" | "unknown"; confirmedNetReceived: string | null; evidence: string[];
}
function deliveryPaymentMilestones(terms: Quote["terms"], kind: Order["kind"]) {
  const required = terms.paymentMilestones.filter(value => value.preDeliveryRequired === true);
  if (required.length && (kind !== "transport" || terms.paymentMode !== "deposit_balance"
    || required.some(value => value.gate !== "due" || compare(fromMoney(value.amount), exact(0n)) <= 0)))
    conflict("交付前付款仅适用于运输合同的正额尾款节点，不适用于月结或已经约定的起运前款项");
  return required;
}
export function hasDeliveryPaymentCondition(order: Order) {
  return Boolean(order.acceptedQuote?.terms.paymentMilestones.some(value => value.preDeliveryRequired === true));
}
/** 只核原报价明订的交付前付款条件；普通到期尾款不加入门槛。原实收净额由财务观察提供。 */
export function evaluateDeliveryPayment(order: Order, payment: OriginalPaymentGateFacts | null): DeliveryPaymentCheck | undefined {
  if (!hasDeliveryPaymentCondition(order)) return undefined;
  const quote = order.acceptedQuote!;
  if (order.state !== "customer_confirmed" || !order.acceptedAt || quote.state !== "accepted" || quote.id !== order.quoteId || quote.version !== order.quoteVersion
    || quote.tenantId !== order.tenantId || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId)
    conflict("交付前付款条件缺少原已接受合同版本");
  const required = deliveryPaymentMilestones(quote.terms, order.kind);
  const threshold = [...quote.terms.paymentMilestones.filter(value => value.gate !== "due"), ...required]
    .reduce((sum, value) => add(sum, fromMoney(value.amount)), exact(0n));
  if (payment && (payment.tenantId !== order.tenantId || payment.enterpriseId !== order.enterpriseId || payment.orderId !== order.id || payment.currency !== order.currency))
    conflict("交付前的原收款事实不属于本合同及币种");
  if (payment?.status !== "known" || payment.confirmedNetReceived === null || !payment.evidence.length) return "needs_reconciliation";
  return compare(fromMoney(payment.confirmedNetReceived), threshold) < 0 ? "pending_payment" : "cleared";
}
export function evaluateContractGates(order: Order, payment: OriginalPaymentGateFacts | null, now: Date, formation: OriginalTrunkFormationFacts | null = null): ContractGateProjection {
  const evaluatedAt = now.toISOString(), dispatch = order.kind === "service" ? "not_applicable" as const : "contract_unavailable" as const;
  if (order.state === "cancelled") return { contract: "cancelled", dispatch, reasons: ["合同已取消，原费用、收款及争议责任仍按原事实核对"], evaluatedAt };
  if (order.state !== "customer_confirmed" || !order.acceptedQuote || !order.acceptedAt || !order.acceptedBy || !order.acceptanceEvidence)
    return { contract: "pending_acceptance", dispatch, reasons: ["尚未取得当前客户接受的明确报价和合同事实"], evaluatedAt };
  const quote = order.acceptedQuote;
  if (quote.id !== order.quoteId || quote.version !== order.quoteVersion || quote.tenantId !== order.tenantId || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId) conflict("订单引用的原接受报价不符");
  const required = [quote.terms.customerSignatureRequired ? "customer" : null, quote.terms.enterpriseSignatureRequired ? "enterprise" : null].filter(Boolean);
  if (new Set(order.signatures.map(value => value.party)).size !== order.signatures.length) conflict("同一签署方不能重复登记合同签署");
  if (order.signatures.some(value => at(value.signedAt) > now.getTime())) conflict("不能使用未来签署事实使合同生效");
  if (required.some(party => !order.signatures.some(value => value.party === party))) return { contract: "pending_signature", dispatch, reasons: ["仍缺合同约定方的真实纸签或外部签署证据"], evaluatedAt };
  if (quote.terms.trunkFormation) {
    if (formation && (formation.tenantId !== order.tenantId || formation.enterpriseId !== order.enterpriseId || formation.orderId !== order.id
      || formation.orderRevision !== order.revision)) conflict("干线成团观察不属于本合同当前修订");
    if (!formation || formation.status !== "formed" || !order.trunkFormation || formation.operationId !== order.trunkFormation.operationId)
      return { contract: formation?.status === "needs_reconciliation" ? "needs_reconciliation" : "pending_trunk_formation", dispatch,
        reasons: formation?.reasons.length ? formation.reasons : ["待干线成团生效：须核原关联干线合同及成团确认收据；付款或协调授权不能替代"], evaluatedAt };
  }
  const contractThreshold = quote.terms.paymentMilestones.filter(value => value.gate === "contract").reduce((sum, value) => add(sum, fromMoney(value.amount)), exact(0n));
  const dispatchThreshold = quote.terms.paymentMilestones.filter(value => value.gate !== "due").reduce((sum, value) => add(sum, fromMoney(value.amount)), exact(0n));
  if (payment && (payment.tenantId !== order.tenantId || payment.enterpriseId !== order.enterpriseId || payment.orderId !== order.id || payment.currency !== order.currency)) conflict("原收款事实不属于本合同及币种");
  const known = payment?.status === "known" && payment.confirmedNetReceived !== null && payment.evidence.length > 0;
  if (!known && compare(contractThreshold, exact(0n)) > 0) return { contract: "needs_reconciliation", dispatch, reasons: ["合同付款条件尚无可信原收款观察，不能视为已付或未付"], evaluatedAt };
  const received = known ? fromMoney(payment!.confirmedNetReceived!) : exact(0n);
  if (compare(received, contractThreshold) < 0) return { contract: "pending_payment", dispatch, reasons: ["原已核实收款尚未达到约定的合同生效门槛"], evaluatedAt };
  if (order.kind === "service") return { contract: "effective", dispatch: "not_applicable", reasons: [], evaluatedAt };
  if (!known && compare(dispatchThreshold, exact(0n)) > 0) return { contract: "effective", dispatch: "needs_reconciliation", reasons: ["发运前付款门槛须核原收款结果"], evaluatedAt };
  if (compare(received, dispatchThreshold) < 0) return { contract: "effective", dispatch: "pending_payment", reasons: ["合同已生效，原收款尚未达到发运门槛"], evaluatedAt };
  return { contract: "effective", dispatch: "ready_for_transport_checks", reasons: ["仍须核委托接受、容量、资格与安全，不表示已发运"], evaluatedAt };
}
export function payloadForShare(payload: DemandPayload, allocations: DemandAllocation[]): DemandPayload {
  validateShareAllocations(payload, allocations);
  if (payload.kind === "service") return { ...structuredClone(payload), services: payload.services.filter(line => allocations.some(value => value.lineId === line.lineId))
    .map(line => ({ ...structuredClone(line), quantity: allocations.find(value => value.lineId === line.lineId)!.quantity })) };
  return { ...structuredClone(payload), cargo: payload.cargo.filter(line => allocations.some(value => value.lineId === line.lineId)).map(line => {
    const allocated = allocations.find(value => value.lineId === line.lineId)!;
    if (compare(decimal(allocated.quantity), decimal(line.quantity)) === 0) return structuredClone(line);
    return { ...structuredClone(line), quantity: allocated.quantity, weightTonnes: line.unit === "tonne" ? allocated.quantity : null,
      volumeM3: line.unit === "m3" ? allocated.quantity : null, cargoSaleValue: null, declaredValue: null };
  }) };
}
export function repeatDemandDraft(original: Demand, createLineId: () => string) {
  const payload = validateDemandPayload(structuredClone(original.payload));
  const payloadDraft = payload.kind === "transport" ? { ...payload, cargo: payload.cargo.map(line => ({ ...line, lineId: createLineId() })), readyFrom: null, readyUntil: null, requestedArrivalAt: null }
    : { ...payload, services: payload.services.map(line => ({ ...line, lineId: createLineId() })), serviceFrom: null, serviceUntil: null };
  return { payloadDraft, sourceDemandId: original.id, evidence: "根据原需求复制货物、地址及服务偏好；须重新填写时间并核当前报价、资格、合同与运力" };
}
/** 批次只确定数量和时间，货类、计量单位、地址与服务偏好由当前模板提供。 */
export function recurringBatchPayload(template: DemandPayload, batch: DemandPayload): DemandPayload {
  const rows = sourceLines(template), chosen = sourceLines(batch), byId = new Map(chosen.map(line => [line.lineId, line]));
  if (template.kind !== batch.kind || chosen.length !== rows.length || byId.size !== rows.length
    || rows.some(line => byId.get(line.lineId)?.unit !== line.unit))
    return conflict("周期批次须沿模板货物或服务行；数量和时间由本批明确确认");
  if (template.kind === "transport" && batch.kind === "transport") {
    const cargo = template.cargo.map(line => {
      const quantity = byId.get(line.lineId)!.quantity;
      if (compare(decimal(quantity), decimal(line.quantity)) === 0) return { ...line, quantity };
      return { ...line, quantity, weightTonnes: line.unit === "tonne" ? quantity : null, volumeM3: line.unit === "m3" ? quantity : null,
        cargoSaleValue: null, declaredValue: null };
    });
    return validateDemandPayload({ ...template, cargo, readyFrom: batch.readyFrom, readyUntil: batch.readyUntil, requestedArrivalAt: batch.requestedArrivalAt });
  }
  if (template.kind === "service" && batch.kind === "service")
    return validateDemandPayload({ ...template, services: template.services.map(line => ({ ...line, quantity: byId.get(line.lineId)!.quantity })),
      serviceFrom: batch.serviceFrom, serviceUntil: batch.serviceUntil });
  return conflict("周期批次不能更换需求类型");
}
export function validateServiceDelivery(order: Order, previous: ServiceDelivery[], lines: DemandAllocation[], gate: ContractGateProjection) {
  if (order.kind !== "service" || order.payload.kind !== "service" || order.state !== "customer_confirmed") conflict("独立服务回执须引用已确认的独立服务合同");
  if (gate.contract !== "effective") conflict("须先核本次合同生效条件，不能以已报价代替服务履行依据");
  if (previous.some(value => value.orderId !== order.id || value.tenantId !== order.tenantId || value.enterpriseId !== order.enterpriseId || value.customerId !== order.customerId)) conflict("服务完成记录归属不符");
  validateShareAllocations(order.payload, lines);
  for (const line of lines) {
    const contracted = order.allocations.find(value => value.lineId === line.lineId && value.unit === line.unit);
    if (!contracted) conflict("服务回执不能增加合同外服务");
    const used = previous.flatMap(value => value.lines).filter(value => value.lineId === line.lineId)
      .reduce((sum, value) => add(sum, decimal(value.quantity)), decimal(line.quantity));
    if (compare(used, decimal(contracted!.quantity)) > 0) conflict("服务提交或确认累计量超过合同范围，须先核清原回执");
  }
}
