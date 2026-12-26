/** 期间财务核对只补齐企业明确确认的同口径范围。预检和提交核原业务，报表按截止时版本核原确认。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { PeriodLedgerReview, type PeriodData, type ReportQuery } from "./contracts";
import type { FinancialData } from "./finance";
import type { ReportingContext, ReportingSources } from "./ports";
import type { ReportingDataset } from "./sources";
import { reportingConflict } from "./rules";

interface LedgerInput {
  context: ReportingContext;
  query: ReportQuery;
  dataset: ReportingDataset;
  financial: FinancialData;
  period: PeriodData;
}

async function periodScope({ context, query, dataset, financial, period }: LedgerInput) {
  const enterpriseId = period.enterpriseId;
  if (period.tenantId !== context.access.tenantId || dataset.enterpriseIds.length !== 1 || dataset.enterpriseIds[0] !== enterpriseId
    || period.from !== query.from || period.until !== query.until || period.timeZone !== query.timeZone || Object.keys(query.filter).length)
    throw new MultimodalError("denied", "期间核账须使用同一企业、完整期间及原业务时区");
  const source = await context.store.reporting.periodSources?.(enterpriseId, query, financial.review.businesses.map(row => row.business.id));
  if (!source) return reportingConflict("期间费用版本来源未接入");
  const available = new Map(dataset.businesses.map(row => [row.business.id, row]));
  const businesses = source.businessIds.map(id => {
    const row = available.get(id);
    if (!row || row.enterpriseId !== enterpriseId) return reportingConflict("期间费用缺少本企业截止时的原合同");
    return row.business;
  });
  const missing = new Set(financial.review.missing);
  if (financial.summary.revenueNet === null || financial.review.cost === null) missing.add("原收入或成本暂时无法核齐");
  if (!period.coverage.revenue || !period.coverage.cost) missing.add("本期收入与业务成本范围尚未完整核实");
  for (const category of ["external_revenue", "external_cost"] as const) {
    const items = period.items.filter(row => row.category === category);
    if (!items.length || items.some(row => row.amount === null || !row.coreExclusionConfirmed))
      missing.add("账外收入与成本须逐项核实金额并排除重复入账，零额也须明确确认");
  }
  const ledger = { ...financial.summary, cost: financial.review.cost, missing: [...missing],
    fingerprint: requestFingerprint({ source, original: financial.summary, cost: financial.review.cost, missing: [...missing] }) };
  return { ledger, businesses };
}

export async function reviewPeriodLedger(input: LedgerInput, read: ReportingSources["periodObligations"]) {
  const { context, period, query } = input;
  if (!context.access.settlementPermissions?.includes("settlements:read"))
    throw new MultimodalError("denied", "期间业务账核对须有本企业原结算读取权");
  if (!read) return reportingConflict("原合同费用确认来源未接入");
  const { ledger, businesses } = await periodScope(input);
  const obligations = [], missing = new Set(ledger.missing);
  for (const business of businesses) {
    const checked = await read(context, business);
    obligations.push([business, checked.fingerprint]);
    for (const reason of checked.missing) missing.add(reason);
  }
  const reasons = [...missing].sort();
  const fingerprint = requestFingerprint({ userId: context.access.userId, period, ledger, obligations, reasons });
  const review = PeriodLedgerReview.parse({ enterpriseId: period.enterpriseId, periodId: period.id, revision: period.revision,
    cutoff: query.cutoff, businessCount: businesses.length, revenueNet: ledger.revenueNet, cost: ledger.cost,
    estimatedCost: ledger.estimatedCost, missing: reasons, fingerprint });
  return { ledger, review };
}

export async function currentPeriodLedger(input: LedgerInput) {
  const { period, financial } = input;
  if (!period.businessReview) return financial.summary;
  const { ledger, businesses } = await periodScope(input);
  const saved = period.reconciliation;
  if (period.confirmedBy && !ledger.missing.length && period.businessReview.businessCount === businesses.length
    && saved?.fingerprint === ledger.fingerprint && saved.cost === ledger.cost && saved.revenueNet === ledger.revenueNet) return ledger;
  return { ...financial.summary, cost: null, missing: [...financial.summary.missing, "核账后原费用或合同范围已变化，请追加期间更正确认"] };
}
