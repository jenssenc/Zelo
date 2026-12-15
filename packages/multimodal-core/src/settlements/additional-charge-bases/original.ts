/** 同Native读取真实接受合同；供应商只取原共享主体和接受版本，不投影买方报价／科目。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { OrderSchema } from "../../orders/contracts";
import { CommissionSchema, type Commission } from "../../transport-plans/contracts";
import { assertProcurementCommissionIn, originalProcurementAcceptanceIn } from "../../finance-procurement-sources";
import { FinancialProjectSnapshot, type SettlementDirection } from "../contracts";
import { settlementConflict } from "../ledger";
import { assertAdditionalContract } from "./integrity";
import type { AdditionalChargeContract, AdditionalChargeOrigin, AdditionalCommissionCancellation } from "./contracts";
import type { AdditionalChargeContext, AdditionalChargeDependencies } from "./ports";

export async function confirmedCancellationIn(original: ReturnType<AdditionalChargeDependencies["contextIn"]>, current: Commission,
  accepted: Commission): Promise<AdditionalCommissionCancellation> {
  const repository = original.store.transportPlans;
  const recorded = await repository.version("commission", current.id, current.revision);
  const requested = current.revision > 2 ? await repository.version("commission", current.id, current.revision - 1) : undefined;
  const responseMatches = current.supplierEnterpriseId === null
    ? current.responseMethod === "external_evidence" && current.externalResponse && current.externalResponse.evidence === current.responseEvidence
      && Date.parse(current.externalResponse.signedAt) >= Date.parse(accepted.externalResponse?.signedAt ?? accepted.respondedAt!)
      && Date.parse(current.externalResponse.signedAt) <= Date.parse(current.updatedAt)
    : current.responseMethod === "platform" && current.externalResponse === null;
  if (current.state !== "cancelled" || !recorded || requestFingerprint(recorded) !== requestFingerprint(current)
    || !requested || requested.id !== current.id || requested.revision !== current.revision - 1 || requested.state !== "cancel_pending"
    || Date.parse(requested.updatedAt) > Date.parse(current.updatedAt) || current.updatedAt !== current.respondedAt
    || !current.respondedBy || current.updatedBy !== current.respondedBy || !current.responseEvidence || !responseMatches)
    return settlementConflict("原委托缺少双方确认取消的准确历史；撤回未接受委托不形成迟来费用依据");
  // 原接受历史逐版核同一条委托及冻结的采购条件；不把确认取消的回复当成原接受回复。
  const originalAcceptance = await originalProcurementAcceptanceIn(original, current);
  if (requestFingerprint(originalAcceptance) !== requestFingerprint(accepted)) return settlementConflict("取消确认未承接同一原接受委托");
  return { revision: current.revision, effectiveAt: current.externalResponse?.signedAt ?? current.updatedAt, recordedAt: current.updatedAt, fingerprint: requestFingerprint({
    id: current.id, revision: current.revision, requestedAt: requested.updatedAt, request: requested.evidence,
    respondedAt: current.respondedAt, response: current.responseEvidence, method: current.responseMethod, external: current.externalResponse }) };
}

export async function readAdditionalContractIn(context: AdditionalChargeContext, dependencies: AdditionalChargeDependencies,
  origin: AdditionalChargeOrigin, direction: typeof SettlementDirection._type, counterpartyId: string,
  expected?: Pick<AdditionalChargeContract, "contract" | "cancellation">, newFee = false): Promise<AdditionalChargeContract> {
  const original = dependencies.contextIn(context.store, context.access);
  if (original.store !== context.store || original.access !== context.access || original.principal !== context.principal)
    throw new MultimodalError("denied", "附加费合同读取须保留原当前身份和同一 Native");
  const party = await context.store.directory.party(context.enterprise.id, counterpartyId);
  if (!party || party.tenantId !== context.access.tenantId || party.enterpriseId !== context.enterprise.id || party.state === "deleted"
    || party.kind !== (direction === "receivable" ? "customer" : "carrier"))
    throw new MultimodalError("denied", "附加费原往来主体不属于本企业当前目录");
  let value: AdditionalChargeContract;
  if (origin.kind !== "commission") {
    const raw = await original.store.orders.get("order", origin.id);
    if (!raw) return settlementConflict("附加费缺少原已接受合同");
    const order = OrderSchema.parse(raw), quote = order.acceptedQuote;
    await dependencies.orders().assertReadIn(original, { kind: "order", value: order }, "enterprise", context.enterprise.id);
    if (direction !== "receivable" || order.tenantId !== context.access.tenantId || order.enterpriseId !== context.enterprise.id
      || order.customerId !== counterpartyId || order.kind !== (origin.kind === "order" ? "transport" : "service")
      || !quote || !order.acceptedAt || !order.acceptanceEvidence || quote.state !== "accepted" || quote.id !== order.quoteId
      || quote.version !== order.quoteVersion || quote.tenantId !== order.tenantId || quote.enterpriseId !== order.enterpriseId
      || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId)
      return settlementConflict("附加费须沿本企业真实销售合同及原客户接受版本");
    const history = await original.store.orders.version("quote", quote.id, quote.revision);
    if (!history || requestFingerprint(history) !== requestFingerprint(quote)) return settlementConflict("附加费原接受报价不可变版本缺失");
    if (newFee && order.trunkFailureRelease?.liability === "without_liability_under_original_condition")
      return settlementConflict("原成团失败为无责解除，不能在该销售合同下新增附加费用");
    if (newFee && (order.state !== "customer_confirmed" || (await dependencies.orders().fulfillment.gatesIn(original, order)).contract !== "effective"))
      return settlementConflict("原合同尚未具备新增费用的生效条件，请核实原合同而非补造收费义务");
    const seller = { kind: "organization" as const, enterpriseId: context.enterprise.id, directoryPartyId: null,
      legalName: quote.seller.legalName, registrationCode: quote.seller.creditCode, revision: quote.seller.revision };
    const buyer = { kind: quote.customer.entityKind, enterpriseId: party.linkedEnterpriseId, directoryPartyId: counterpartyId,
      legalName: quote.customer.legalName, registrationCode: quote.customer.registrationCode, revision: quote.customer.revision };
    if (context.enterprise.creditCode !== seller.registrationCode || party.registrationCode !== buyer.registrationCode)
      throw new MultimodalError("denied", "附加费销售合同与本企业及原客户法律主体不符");
    const contract = { kind: "quote" as const, id: quote.id, version: quote.version, revision: quote.revision };
    value = assertAdditionalContract({ tenantId: order.tenantId, enterpriseId: context.enterprise.id, origin,
      business: { kind: order.kind, id: order.id }, direction, counterpartyId, seller, buyer, contract,
      acceptedAt: order.acceptedAt, acceptanceEvidence: order.acceptanceEvidence,
      originalFingerprint: requestFingerprint({ contract, seller, buyer, terms: quote.terms, planSummary: quote.planSummary }),
      segmentId: null, project: order.projectScope ? FinancialProjectSnapshot.strip().parse(order.projectScope) : null });
  } else {
    const raw = await original.store.transportPlans.get("commission", origin.id);
    if (!raw) return settlementConflict("附加费缺少真实原委托");
    const current = CommissionSchema.parse(raw), side = direction === "payable" ? "owner" : "supplier";
    await assertProcurementCommissionIn(original, dependencies.plans(), context.enterprise.id, current, side);
    if (newFee && current.state !== "accepted" && current.state !== "cancelled") return settlementConflict("原委托尚未接受或取消仍待确认");
    const accepted = expected
      ? await original.store.transportPlans.version("commission", current.id, expected.contract.revision)
      : current.state === "accepted" || current.state === "cancelled" ? await originalProcurementAcceptanceIn(original, current) : undefined;
    if (!accepted || accepted.state !== "accepted" || accepted.id !== current.id || accepted.tenantId !== current.tenantId
      || accepted.enterpriseId !== current.enterpriseId || accepted.orderId !== current.orderId || accepted.supplierEnterpriseId !== current.supplierEnterpriseId
      || !accepted.respondedAt || !accepted.respondedBy || !accepted.responseEvidence || !accepted.procurementParties
      || !accepted.supplier || !["platform", "external_evidence"].includes(accepted.responseMethod ?? ""))
      return settlementConflict("附加费须关联原委托不可变接受版本与双方确认凭据");
    const cancellation = ((newFee || !expected) && current.state === "cancelled" || expected?.cancellation)
      ? await confirmedCancellationIn(original, current, accepted) : undefined;
    const { buyer: rawBuyer, supplier: rawSeller } = accepted.procurementParties;
    const own = side === "owner" ? rawBuyer : rawSeller, other = side === "owner" ? rawSeller : rawBuyer;
    if (own.enterpriseId !== context.enterprise.id || own.registrationCode !== context.enterprise.creditCode
      || party.registrationCode !== other.registrationCode || party.entityKind !== (side === "owner" ? rawSeller.entityKind : "organization")
      || side === "owner" && party.id !== rawSeller.directoryPartyId
      || party.linkedEnterpriseId !== null && party.linkedEnterpriseId !== other.enterpriseId)
      throw new MultimodalError("denied", "附加费采购双方与本企业原往来映射不一致");
    const seller = { kind: rawSeller.entityKind, enterpriseId: rawSeller.enterpriseId,
      directoryPartyId: side === "owner" ? party.id : null, legalName: rawSeller.legalName, registrationCode: rawSeller.registrationCode, revision: rawSeller.revision };
    const buyer = { kind: "organization" as const, enterpriseId: rawBuyer.enterpriseId,
      directoryPartyId: side === "supplier" ? party.id : null, legalName: rawBuyer.legalName, registrationCode: rawBuyer.registrationCode, revision: rawBuyer.revision };
    const contract = { kind: "commission" as const, id: accepted.id, version: accepted.version, revision: accepted.revision };
    value = assertAdditionalContract({ tenantId: accepted.tenantId, enterpriseId: context.enterprise.id, origin,
      business: { kind: "transport", id: accepted.orderId }, direction, counterpartyId, seller, buyer, contract,
      acceptedAt: accepted.externalResponse?.signedAt ?? accepted.respondedAt, acceptanceEvidence: accepted.responseEvidence,
      originalFingerprint: requestFingerprint({ contract, parties: accepted.procurementParties, segment: accepted.segment,
        cargo: accepted.cargo, settlementTerms: accepted.settlementTerms ?? null }), segmentId: accepted.segmentId,
      project: accepted.projectScope ? FinancialProjectSnapshot.strip().parse(accepted.projectScope) : null, ...(cancellation ? { cancellation } : {}) });
  }
  if (expected && (requestFingerprint(value.contract) !== requestFingerprint(expected.contract)
    || expected.cancellation && requestFingerprint(value.cancellation ?? null) !== requestFingerprint(expected.cancellation)))
    return settlementConflict("附加费依据未关联所保存的原合同接受版本");
  return value;
}
