/** 财务只消费原双边委托及其冻结采购依据；同一事务复权，不创建运输合同、重算采购价或授予客户销售资料读权。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "./contracts";
import type { Party } from "./directory-contracts";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import type { PlansContext } from "./transport-plans/ports";
import type { Commission } from "./transport-plans/contracts";
import type { MultimodalTransportPlansService } from "./transport-plans/service";
import type { BusinessReference, FeeSourceReference } from "./settlements/contracts";
import type { SettlementBusinessRelation, SettlementFeeFact } from "./settlements/ports";
import { assertOperationsObject } from "./operations-sources";
import { financialProjectSnapshot } from "./finance-payment-sources";
import { procurementCommissionsIn, supplierFinanceScopeIn } from "./finance-procurement-scope";

type Context = PlansContext & { store: MultimodalRepository; access: MultimodalAccess };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };

async function assertCommission(context: Context, plans: MultimodalTransportPlansService, enterpriseId: string,
  commission: Commission, side: "owner" | "supplier") {
  if (context.principal.audience !== "operator" || context.principal.subjectId !== context.access.userId
    || context.principal.tenantId !== context.access.tenantId || commission.tenantId !== context.access.tenantId
    || commission.arrangement !== "delegated" || !commission.supplier || !commission.issuedAt
    || (side === "owner" ? commission.enterpriseId !== enterpriseId : commission.supplierEnterpriseId !== enterpriseId))
    throw new MultimodalError("denied", "采购来源不属于当前真实双边委托");
  if (context.access.operationsRead) {
    assertOperationsObject(context.access, enterpriseId, { tenantId: commission.tenantId, enterpriseId });
    const order = await context.store.orders.get("order", commission.orderId);
    if (!order || order.tenantId !== commission.tenantId || order.enterpriseId !== commission.enterpriseId || order.kind !== "transport")
      throw new MultimodalError("denied", "采购委托与原合同不符");
  } else await plans.assertReadIn(context, { kind: "commission", value: commission }, enterpriseId, side);
}

function ownParty(context: Context, enterpriseId: string, party: Party | undefined, kind: Party["kind"]): party is Party {
  return !!party && party.tenantId === context.access.tenantId && party.enterpriseId === enterpriseId && party.kind === kind && party.state !== "deleted";
}
function buyerMatches(commission: Commission, party: Party) {
  const buyer = commission.procurementParties?.buyer;
  return !!buyer && buyer.enterpriseId === commission.enterpriseId && party.entityKind === "organization"
    && !!party.registrationCode && party.registrationCode === buyer.registrationCode
    && (party.linkedEnterpriseId === null || party.linkedEnterpriseId === buyer.enterpriseId);
}

/** 拒绝取消会再次写 accepted；财务仍引用首次接受版本的时间和原证据。 */
async function originalAcceptance(context: PlansContext, current: Commission) {
  let accepted = current;
  const identity = (value: Commission) => JSON.stringify([value.id, value.tenantId, value.enterpriseId, value.orderId, value.planId,
    value.segmentId, value.segment, value.cargo, value.arrangement, value.version, value.supplier, value.supplierEnterpriseId, value.pricingLines, value.calculation,
    value.settlementTerms, value.procurementParties, value.projectScope, value.reverseExecution]);
  for (let revision = current.revision - 1; revision > 0; revision--) {
    const previous = await context.store.transportPlans.version("commission", current.id, revision);
    if (!previous || previous.revision !== revision || identity(previous) !== identity(current))
      return conflict("原采购接受历史缺失或双方约定发生变化");
    if (previous.state === "pending") return accepted;
    if (previous.state === "accepted") accepted = previous;
    else if (previous.state !== "cancel_pending") return conflict("采购接受历史未关联原发出委托");
  }
  return conflict("原采购接受历史缺少发出版本");
}

/** 明确往来方时核原采购关系；省略关系的旧销售调用不使用本入口。 */
export async function procurementBusinessIn(context: Context, plans: MultimodalTransportPlansService, enterpriseId: string,
  business: BusinessReference, relationship: SettlementBusinessRelation) {
  if (business.kind !== "transport") return undefined;
  const side = relationship.direction === "payable" ? "owner" : "supplier";
  if (context.access.operationsRead) assertOperationsObject(context.access, enterpriseId, { tenantId: context.access.tenantId, enterpriseId });
  else await plans.workflow.enterprise(context, enterpriseId, "plans:read");
  const party = await context.store.directory.party(enterpriseId, relationship.counterpartyId);
  if (!ownParty(context, enterpriseId, party, side === "owner" ? "carrier" : "customer")) return undefined;
  for (const commission of await procurementCommissionsIn(context, enterpriseId, side, business.id)) {
    if (commission.arrangement !== "delegated" || !commission.issuedAt || !commission.supplier
      || (side === "owner" ? commission.supplier.id !== party.id : !buyerMatches(commission, party))) continue;
    await assertCommission(context, plans, enterpriseId, commission, side);
    return { tenantId: context.access.tenantId, enterpriseId, business, ...relationship };
  }
  return undefined;
}

/** 只增加受托方本企业账簿的原合同标识，绝不返回采购方客户、报价或其他采购明细。 */
export async function procurementReadScopeIn(context: Context, plans: MultimodalTransportPlansService, enterpriseId: string) {
  if (!context.access.operationsRead && !context.access.planPermissions?.includes("plans:read")) return { businesses: [], versions: [] };
  if (context.access.operationsRead) assertOperationsObject(context.access, enterpriseId, { tenantId: context.access.tenantId, enterpriseId });
  else await plans.workflow.enterprise(context, enterpriseId, "plans:read");
  return supplierFinanceScopeIn(context, enterpriseId, async commission => {
    if (commission.arrangement !== "delegated") return undefined;
    await assertCommission(context, plans, enterpriseId, commission, "supplier");
    const buyer = commission.procurementParties?.buyer;
    const parties = buyer ? await context.store.directory.partiesByCode(enterpriseId, "customer", buyer.registrationCode) : [];
    const matches = parties.filter(party => ownParty(context, enterpriseId, party, "customer") && buyerMatches(commission, party));
    return matches.length === 1 ? { counterpartyId: matches[0].id, revision: matches[0].revision } : undefined;
  });
}

export async function procurementFeeIn(context: Context, plans: MultimodalTransportPlansService, enterpriseId: string,
  source: FeeSourceReference): Promise<SettlementFeeFact | undefined> {
  if (source.kind !== "commission") return undefined;
  const current = await context.store.transportPlans.get("commission", source.id);
  if (!current || current.tenantId !== context.access.tenantId || current.arrangement !== "delegated") return undefined;
  const side = current.enterpriseId === enterpriseId ? "owner" : "supplier";
  await assertCommission(context, plans, enterpriseId, current, side);
  if (side === "supplier") return conflict("供应商应收须先核实本企业收费项及科目映射，不能沿用采购方内部计价配置");
  if (current.state !== "accepted") return undefined;
  const value = await originalAcceptance(context, current);
  const fee = await acceptedProcurementLineIn(context, enterpriseId, value, source);
  await assertCommission(context, plans, enterpriseId, current, side);
  return fee && { ...fee, contractEffective: true };
}

/** 仅还原已核权的首次接受条款。取消后的历史对账也要核原价，不向费用办理提供合同生效结论。 */
export async function acceptedProcurementLineIn(context: PlansContext, enterpriseId: string, value: Commission,
  source: FeeSourceReference): Promise<Omit<SettlementFeeFact, "contractEffective"> | undefined> {
  if (source.kind !== "commission" || value.id !== source.id || value.enterpriseId !== enterpriseId
    || value.tenantId !== context.access.tenantId || value.arrangement !== "delegated" || !value.supplier) return undefined;
  if (value.state !== "accepted" || !value.respondedAt || !value.respondedBy || !value.responseEvidence
    || !["platform", "external_evidence"].includes(value.responseMethod ?? "")) return undefined;
  const parties = value.procurementParties, terms = value.settlementTerms;
  if (!parties || !terms) return conflict("原接受委托缺少采购双方或逐行结算期限，请回原委托核实");
  const { buyer, supplier } = parties;
  if (buyer.enterpriseId !== enterpriseId || supplier.directoryPartyId !== value.supplier!.id
    || supplier.enterpriseId !== value.supplierEnterpriseId || supplier.revision !== value.supplier!.revision
    || supplier.legalName !== value.supplier!.legalName || supplier.registrationCode !== value.supplier!.registrationCode)
    return conflict("采购双方快照与原接受委托不一致");
  const calculation = value.calculation, line = calculation?.lines.find(item => item.lineId === source.lineId);
  const original = value.pricingLines.filter(item => item.lineId === source.lineId), due = terms.filter(item => item.lineId === source.lineId);
  if (calculation?.status !== "ready" || calculation.direction !== "purchase" || calculation.tenantId !== value.tenantId
    || calculation.enterpriseId !== enterpriseId || line?.status !== "ready" || original.length !== 1 || due.length !== 1
    || line.ruleId !== original[0].ruleId || JSON.stringify(line.measurements) !== JSON.stringify(original[0].measurements)
    || line.snapshot.enterpriseId !== enterpriseId || line.snapshot.tenantId !== value.tenantId || line.snapshot.rule.direction !== "purchase"
    || line.snapshot.seller.kind !== "carrier" || line.snapshot.seller.id !== supplier.directoryPartyId
    || line.snapshot.seller.registrationCode !== supplier.registrationCode) return undefined;
  const order = await context.store.orders.get("order", value.orderId);
  if (!order || order.tenantId !== value.tenantId || order.enterpriseId !== enterpriseId || order.kind !== "transport") return undefined;
  if (value.responseMethod === "external_evidence" && (!value.externalResponse || value.supplierEnterpriseId !== null)) return undefined;
  const hex = createHash("sha256").update(JSON.stringify(["multimodal-trade-v1", value.tenantId, source])).digest("hex");
  return { tenantId: value.tenantId, enterpriseId, source, business: { kind: "transport", id: value.orderId }, direction: "payable",
    counterpartyId: supplier.directoryPartyId, tradeId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`,
    buyer: { kind: "organization", enterpriseId: buyer.enterpriseId, directoryPartyId: null, legalName: buyer.legalName, registrationCode: buyer.registrationCode, revision: buyer.revision },
    seller: { kind: supplier.entityKind, enterpriseId: supplier.enterpriseId, directoryPartyId: supplier.directoryPartyId,
      legalName: supplier.legalName, registrationCode: supplier.registrationCode, revision: supplier.revision },
    segmentId: value.segmentId, waybillId: null, jobId: null, billing: line, benefits: null, amounts: line.amounts, amountAuthority: "core_calculation",
    amountEvidence: value.responseEvidence, occurredAt: value.externalResponse?.signedAt ?? value.respondedAt,
    dueAt: due[0].dueAt, evidence: value.responseEvidence, project: financialProjectSnapshot(order) };
}

/** 供应商核准依据复用同一委托授权和首次接受历史，避免另建不同的采购权威。 */
export { assertCommission as assertProcurementCommissionIn, originalAcceptance as originalProcurementAcceptanceIn };
