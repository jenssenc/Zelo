/** 供应商只读共享的采购接受条款；本方计价、核准及实际费用仍沿原财务服务。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "./contracts";
import { assertProcurementCommissionIn, originalProcurementAcceptanceIn } from "./finance-procurement-sources";
import { multimodalNative } from "./postgres";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import { ProcurementReceivableSource } from "./settlements/procurement-receivables/contracts";
import type { ProcurementAcceptanceReader } from "./settlements/procurement-receivables/ports";
import type { MultimodalTransportPlansService } from "./transport-plans/service";

export function createProcurementAcceptanceReader(plans: MultimodalTransportPlansService): ProcurementAcceptanceReader {
  return async (context, reference) => {
    const { principal, enterprise } = context, store = context.store as MultimodalRepository, access = context.access as MultimodalAccess;
    const native = multimodalNative(store), { tenantId, userId } = access, enterpriseId = enterprise.id;
    const assertBound = () => {
      const origin = access.principal;
      if (context.store !== store || context.access !== access || context.principal !== principal || context.enterprise !== enterprise
        || enterprise.id !== enterpriseId || enterprise.tenantId !== tenantId || access.tenantId !== tenantId || access.userId !== userId
        || principal.audience !== "operator" || principal.tenantId !== tenantId || principal.subjectId !== userId
        || origin?.audience !== "operator" || origin.tenantId !== tenantId || origin.subjectId !== userId
        || "$transaction" in native || multimodalNative(store) !== native)
        throw new MultimodalError("denied", "采购应收须沿本企业当前主体及原事务读取");
    };
    const read = async <T>(work: () => Promise<T>): Promise<T> => { assertBound(); const result = await work(); assertBound(); return result; };
    const original = { store, access, principal };
    const source = ProcurementReceivableSource.shape.source.parse({ kind: "commission", id: reference.commissionId, lineId: reference.lineId });
    const expected = reference.acceptedRevision;
    const current = await read(() => store.transportPlans.get("commission", source.id));
    if (!current || current.id !== source.id) return undefined;
    await read(() => assertProcurementCommissionIn(original, plans, enterpriseId, current, "supplier"));

    // 新办要求当前仍接受；历史读取须核到请求的首次接受版，而不是拒绝取消后的 accepted 修订。
    if (expected !== undefined && (!Number.isSafeInteger(expected) || expected < 1 || expected > current.revision)) return undefined;
    const requested = expected === undefined ? current : await read(() => store.transportPlans.version("commission", source.id, expected));
    if (!requested || requested.state !== "accepted" || requested.id !== current.id || requested.orderId !== current.orderId
      || requested.enterpriseId !== current.enterpriseId || (expected !== undefined && requested.revision !== expected)) return undefined;
    if (requested !== current) await read(() => assertProcurementCommissionIn(original, plans, enterpriseId, requested, "supplier"));
    const value = await read(() => originalProcurementAcceptanceIn(original, requested));
    if (value.state !== "accepted" || (expected !== undefined && value.revision !== expected)
      || !value.respondedAt || !value.respondedBy || !value.responseEvidence) return undefined;
    if (value.responseMethod === "external_evidence") {
      // 原外签只供未关联平台的承运方，不把买方代录转成本企业接受。
      if (!value.externalResponse || value.supplierEnterpriseId !== null) return undefined;
    } else if (value.responseMethod !== "platform" || value.externalResponse !== null) return undefined;
    const acceptedAt = value.externalResponse?.signedAt ?? value.respondedAt;

    const parties = value.procurementParties, supplierParty = value.supplier, terms = value.settlementTerms;
    if (!parties || !supplierParty || !terms) return undefined;
    const { buyer, supplier } = parties;
    if (buyer.enterpriseId !== value.enterpriseId || buyer.enterpriseId === enterpriseId
      || supplier.enterpriseId !== enterpriseId || supplier.enterpriseId !== value.supplierEnterpriseId || supplier.entityKind !== "organization"
      || supplier.enterpriseRevision === null || !supplier.registrationCode || supplier.directoryPartyId !== supplierParty.id
      || supplier.revision !== supplierParty.revision || supplier.legalName !== supplierParty.legalName || supplier.registrationCode !== supplierParty.registrationCode)
      return undefined;

    const calculation = value.calculation, originalLines = value.pricingLines.filter(line => line.lineId === source.lineId),
      calculated = calculation?.lines.filter(line => line.lineId === source.lineId), due = terms.filter(term => term.lineId === source.lineId);
    const line = calculated?.[0];
    if (calculation?.status !== "ready" || calculation.direction !== "purchase" || calculation.tenantId !== tenantId
      || calculation.enterpriseId !== buyer.enterpriseId || calculated?.length !== 1 || line?.status !== "ready"
      || originalLines.length !== 1 || due.length !== 1 || line.ruleId !== originalLines[0].ruleId
      || JSON.stringify(line.measurements) !== JSON.stringify(originalLines[0].measurements)
      || line.snapshot.tenantId !== tenantId || line.snapshot.enterpriseId !== buyer.enterpriseId || line.snapshot.rule.direction !== "purchase"
      || line.snapshot.seller.kind !== "carrier" || line.snapshot.seller.id !== supplier.directoryPartyId
      || line.snapshot.seller.registrationCode !== supplier.registrationCode) return undefined;

    const matches = (await read(() => store.directory.partiesByCode(enterpriseId, "customer", buyer.registrationCode)))
      .filter(party => party.tenantId === tenantId && party.enterpriseId === enterpriseId && party.kind === "customer" && party.state !== "deleted"
        && party.entityKind === "organization" && party.registrationCode === buyer.registrationCode && party.linkedEnterpriseId === buyer.enterpriseId);
    if (matches.length !== 1) return undefined;
    const counterpartyId = matches[0].id;
    const fresh = await read(() => store.transportPlans.get("commission", source.id));
    if (!fresh || fresh.id !== current.id || fresh.revision !== current.revision || fresh.state !== current.state)
      throw new MultimodalError("revision_conflict", "原委托在供应商应收读取期间变化");
    await read(() => assertProcurementCommissionIn(original, plans, enterpriseId, fresh, "supplier"));

    const hex = createHash("sha256").update(JSON.stringify(["multimodal-trade-v1", tenantId, source])).digest("hex");
    return ProcurementReceivableSource.parse({ tenantId, enterpriseId, source, acceptedRevision: value.revision, commissionVersion: value.version,
      business: { kind: "transport", id: value.orderId }, counterpartyId,
      tradeId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`,
      seller: { kind: "organization", enterpriseId, directoryPartyId: null, legalName: supplier.legalName,
        registrationCode: supplier.registrationCode, revision: supplier.enterpriseRevision },
      buyer: { kind: "organization", enterpriseId: buyer.enterpriseId, directoryPartyId: counterpartyId, legalName: buyer.legalName,
        registrationCode: buyer.registrationCode, revision: buyer.revision },
      segmentId: value.segmentId, amounts: line.amounts, occurredAt: acceptedAt, dueAt: due[0].dueAt,
      acceptedAt, acceptedBy: value.respondedBy, acceptanceEvidence: value.responseEvidence });
  };
}
