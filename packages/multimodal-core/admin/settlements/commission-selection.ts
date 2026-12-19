/** 只识别本企业原委托采购费用依据；不授予读权、补造期限或计算金额。 */
import type { BillingTotals } from "../../src/billing/contracts";
import type { FeeSourceReference } from "../../src/settlements/contracts";
import { PlanRecordSchema, PlansPage, type Commission } from "../../src/transport-plans/contracts";
import type { FinanceSelectionScope } from "./source-selection";

type CommissionFeeLine = { source: FeeSourceReference; title: string; amounts: BillingTotals; dueAt: string };
function isAccepted(commission: Commission) {
  return commission.arrangement === "delegated" && commission.state === "accepted";
}
function feeLines(commission: Commission) {
  const lines: CommissionFeeLine[] = [];
  const pending = (reason: string) => ({ lines, pending: reason });
  const { supplier, calculation, procurementParties: parties, settlementTerms: terms } = commission;
  if (!supplier || !commission.issuedAt || !commission.respondedAt || !commission.respondedBy || !commission.responseEvidence
    || !(commission.responseMethod === "platform" || commission.responseMethod === "external_evidence" && commission.externalResponse && commission.supplierEnterpriseId === null))
    return pending("原委托的签发及接受依据尚未核齐。");
  if (!calculation || calculation.status !== "ready" || calculation.direction !== "purchase")
    return pending("原采购价税尚未核明。");
  if (calculation.tenantId !== commission.tenantId || calculation.enterpriseId !== commission.enterpriseId)
    throw new Error("原采购计算不属于当前企业");
  if (!parties || !terms?.length) return pending("原委托缺采购双方或逐行结算期限，请回原委托核实。");
  if (parties.buyer.enterpriseId !== commission.enterpriseId || parties.supplier.directoryPartyId !== supplier.id
    || parties.supplier.enterpriseId !== commission.supplierEnterpriseId || parties.supplier.revision !== supplier.revision
    || parties.supplier.legalName !== supplier.legalName || parties.supplier.registrationCode !== supplier.registrationCode)
    return pending("采购双方快照与原委托不一致。");
  const calculatedById = new Map(calculation.lines.map(line => [line.lineId, line]));
  if (calculatedById.size !== calculation.lines.length || new Set(commission.pricingLines.map(line => line.lineId)).size !== commission.pricingLines.length)
    return pending("原委托费用行不唯一。");
  for (const line of commission.pricingLines) {
    const calculated = calculatedById.get(line.lineId), due = terms.filter(term => term.lineId === line.lineId);
    if (due.length !== 1 || calculated?.status !== "ready" || calculated.ruleId !== line.ruleId
      || JSON.stringify(calculated.measurements) !== JSON.stringify(line.measurements)) continue;
    const snapshot = calculated.snapshot;
    if (snapshot.tenantId !== commission.tenantId || snapshot.enterpriseId !== commission.enterpriseId || snapshot.rule.direction !== "purchase"
      || snapshot.seller.kind !== "carrier" || snapshot.seller.id !== supplier.id || snapshot.seller.legalName !== supplier.legalName
      || snapshot.seller.registrationCode !== supplier.registrationCode)
      throw new Error("原采购计算与本企业或委托供应商不一致");
    lines.push({ source: { kind: "commission", id: commission.id, lineId: line.lineId }, title: snapshot.charge.name,
      amounts: calculated.amounts, dueAt: due[0].dueAt });
  }
  return { lines, pending: !lines.length || lines.length !== commission.pricingLines.length ? "部分或全部原费用行及逐行结算期限尚未核齐。" : undefined };
}

export function commissionFeeSelection(input: unknown, scope: FinanceSelectionScope & { commissionId: string }) {
  const document = PlanRecordSchema.parse(input);
  if (document.kind !== "commission") throw new Error("费用来源不是原采购委托");
  const commission = document.value;
  if (commission.tenantId !== scope.tenantId || commission.enterpriseId !== scope.enterpriseId || commission.id !== scope.commissionId)
    throw new Error("原采购委托与当前企业或所选原号不一致");
  if (!isAccepted(commission)) throw new Error("原采购委托不是当前已接受的外委");
  return { commission, ...feeLines(commission) };
}

export function commissionFeeSelectionPage(input: unknown, scope: FinanceSelectionScope) {
  const page = PlansPage.parse(input);
  const options = page.rows.flatMap(row => {
    if (row.kind !== "commission" || row.value.tenantId !== scope.tenantId || row.value.enterpriseId !== scope.enterpriseId)
      throw new Error("采购委托列表不属于当前企业");
    const commission = row.value;
    if (!isAccepted(commission)) return [];
    const disabled = !feeLines(commission).lines.length;
    return [{ value: commission.id, revision: commission.revision, disabled,
      label: `${commission.supplier?.legalName ?? "原供应商"} · 委托第${commission.version}版 · ${commission.id}${disabled ? " · 待核" : ""}` }];
  });
  return { total: page.total, options };
}
