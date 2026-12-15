/** 财务报表读取原费用、收入与核销流水，快照保存后不重算历史；同期间补充资料须与原账指纹一致。 */
import { createHash } from "node:crypto";
import { invoiceBookDocument } from "../invoices/documents";
import { activeDirectCosts, chargeAmounts, moneyCents, netAllocated, signedMoney } from "../settlements/ledger";
import type { CostAllocation } from "../settlements/contracts";
import { CoreFinancialSummary, type CoreFinancialSummary as FinancialSummary, type ReportQuery, type ReportRow } from "./contracts";
import type { ReportingBusinessFact, ReportingDataset } from "./sources";
import type { ReportingStore } from "./ports";
import { businessKey, coverageMissing, inside, knownBy, matchesBusiness, reportReference, reportRow } from "./rules";
export interface FinancialData { summary: FinancialSummary; revenueRows: ReportRow[]; receivableRows: ReportRow[]; costRows: ReportRow[]; invoiceRows: ReportRow[] }
export async function collectFinancial(store: ReportingStore, enterpriseIds: readonly string[], query: ReportQuery, dataset: ReportingDataset): Promise<FinancialData> {
  const businesses = new Map(dataset.businesses.map(value => [businessKey(value.enterpriseId, value.business), value])), revenueRows: ReportRow[] = [], receivableRows: ReportRow[] = [],
    costRows: ReportRow[] = [], invoiceRows: ReportRow[] = [], missing = coverageMissing(dataset, "businesses"), fingerprints: unknown[] = [];
  let revenue = 0n, cost = 0n, outstanding = 0n, tax = 0n, estimated = 0n;
  let revenueComplete = dataset.coverage.businesses === "complete", receivableComplete = revenueComplete,
    costComplete = revenueComplete, taxComplete = revenueComplete, costHistoryComplete = revenueComplete;
  const costCompleteness = (business: ReportingBusinessFact | undefined) => {
    if (!business || business.costComplete !== true) { costComplete = false; missing.push("业务成本尚未确认齐全"); }
    if (!business || business.incomeCostBasisCompatible !== true) { costComplete = false; missing.push("收入与成本期间归属口径尚未核对"); }
  };
  const businessKnown = (business: ReportingBusinessFact | undefined) => {
    if (business) return true;
    revenueComplete = receivableComplete = costComplete = taxComplete = costHistoryComplete = false;
    missing.push("原财务记录关联的业务事实缺失，无法确认全范围及筛选金额");
    return false;
  };
  for (const business of dataset.businesses) {
    if (matchesBusiness(business, query) && Date.parse(business.createdAt) < Date.parse(query.until)
      && (!business.completedAt || Date.parse(business.completedAt) >= Date.parse(query.from)) && !["cancelled", "terminated"].includes(business.state)) costCompleteness(business);
  }
  for (const enterpriseId of enterpriseIds) {
    const repository = store.settlements;
    for (let offset = 0; ; offset += 100) {
      const page = await repository.charges(enterpriseId, { offset, limit: 100 });
      for (const charge of page.rows) {
        if (charge.state !== "confirmed" || !charge.confirmedAt || !knownBy(charge.createdAt, query.cutoff) || !knownBy(charge.confirmedAt, query.cutoff)) continue;
        const business = businesses.get(businessKey(enterpriseId, charge.business));
        if (!businessKnown(business)) continue;
        if (!matchesBusiness(business, query)) continue;
        if (!knownBy(charge.updatedAt, query.cutoff)) {
          if (charge.direction === "receivable") revenueComplete = receivableComplete = false;
          else if (inside(charge.occurredAt, query)) costComplete = costHistoryComplete = false;
          missing.push("费用当前修订晚于截止时间，须使用当时已保存的历史报表"); continue;
        }
        const adjustments = (await repository.adjustments(enterpriseId, charge.id)).filter(value => knownBy(value.createdAt, query.cutoff) && knownBy(value.occurredAt, query.cutoff));
        const amounts = chargeAmounts(charge, adjustments), reference = reportReference(enterpriseId, "charge", charge.id, charge.revision);
        if (charge.direction === "receivable" || inside(charge.occurredAt, query)) fingerprints.push(["charge", enterpriseId, charge, adjustments]);
        if (charge.direction === "receivable") {
          const revenues = (await repository.revenues(enterpriseId, charge.id)).filter(value => knownBy(value.createdAt, query.cutoff) && inside(value.recognizedAt, query));
          for (const entry of revenues) {
            const amount = moneyCents(entry.amountNet) * (entry.kind === "reverse" ? -1n : 1n); revenue += amount;
            fingerprints.push(["revenue", enterpriseId, entry]);
            revenueRows.push(reportRow(entry.id, charge.chargeName, signedMoney(amount), "CNY", reportReference(enterpriseId, "revenue", entry.id, entry.revision), entry.recognizedAt, business?.originRegion ?? null,
              [{ label: "客户", value: charge.counterpartyId }, { label: "线路", value: business?.routeId ?? null }, { label: "原费用", value: charge.id }]));
            costCompleteness(business);
          }
          const allocations = (await repository.allocations(enterpriseId, { chargeId: charge.id })).filter(value => knownBy(value.createdAt, query.cutoff));
          fingerprints.push(["allocations", enterpriseId, charge.id, allocations]);
          const amount = moneyCents(amounts.gross) - netAllocated(allocations); outstanding += amount;
          receivableRows.push(reportRow(charge.id, charge.chargeName, signedMoney(amount), "CNY", reference, charge.dueAt, business?.originRegion ?? null));
        } else if (inside(charge.occurredAt, query)) {
          fingerprints.push(["procurement", enterpriseId, charge.id, charge.revision, adjustments]);
          costCompleteness(business);
          const amount = moneyCents(amounts.gross) - moneyCents(charge.deductibleTax ?? "0.00");
          if (amount < 0n) throw new Error("费用调整后可抵税额超过实际采购金额，须先核实原账");
          cost += amount;
          if (charge.deductibleTax === null) { costComplete = false; estimated += amount; missing.push("部分采购税务依据待核，暂按含税成本列估计，不当作已确认净成本"); }
          costRows.push(reportRow(charge.id, charge.chargeName, signedMoney(amount), "CNY", reference, charge.occurredAt, business?.originRegion ?? null,
            [{ label: "税务成本口径", value: charge.deductibleTax === null ? "暂估含税" : "已核可抵税额" }]));
        }
      }
      if (offset + page.rows.length >= page.total || !page.rows.length) break;
    }
    const costVersions: CostAllocation[] = [];
    for (let offset = 0; ; offset += 100) {
      const page = await repository.costs(enterpriseId, { offset, limit: 100 });
      costVersions.push(...page.rows.filter(value => knownBy(value.createdAt, query.cutoff)));
      if (offset + page.rows.length >= page.total || !page.rows.length) break;
    }
    for (const entry of activeDirectCosts(costVersions)) {
        if (!inside(entry.occurredAt, query) || !knownBy(entry.createdAt, query.cutoff)) continue;
        for (const allocation of entry.allocations) {
          const business = businesses.get(businessKey(enterpriseId, allocation.business));
          if (!businessKnown(business)) continue;
          if (!matchesBusiness(business, query)) continue;
          fingerprints.push(["direct-cost", enterpriseId, entry, allocation]);
          costCompleteness(business); cost += moneyCents(allocation.amount);
          if (entry.taxStatus === "estimated") { costComplete = false; estimated += moneyCents(allocation.amount); missing.push("部分自营成本仍为暂估"); }
          costRows.push(reportRow(`${entry.id}:${allocation.business.id}`, entry.category, allocation.amount, "CNY", reportReference(enterpriseId, "cost", entry.id, entry.revision), entry.occurredAt, business?.originRegion ?? null));
        }
    }
    for (let offset = 0; ; offset += 100) {
      const page = await store.invoices.books(enterpriseId, { offset, limit: 100 });
      for (const book of page.rows) {
        if (!knownBy(book.createdAt, query.cutoff)) continue;
        const document = await invoiceBookDocument(store.invoices, book, query.cutoff);
        if (!document || !inside(document.issuedAt, query) || !knownBy(document.registeredAt, query.cutoff) || await store.invoices.documentVoided(document.id, query.cutoff)) continue;
        const match = (await store.invoices.matches(enterpriseId, book.id)).filter(value => knownBy(value.createdAt, query.cutoff)).sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
        if (!match) { taxComplete = false; missing.push("期间真实票据仍有未匹配事实，税额汇总不完整"); continue; }
        for (const allocation of match.allocations) {
          const business = businesses.get(businessKey(enterpriseId, allocation.basis.business));
          if (!businessKnown(business)) continue;
          if (!matchesBusiness(business, query)) continue;
          fingerprints.push(["invoice", enterpriseId, book.id, match.id, document.fingerprint, allocation.id]);
          const amount = moneyCents(allocation.amounts.tax) * (document.colour === "red" ? -1n : 1n);
          if (book.direction === "outgoing") tax += amount;
          invoiceRows.push(reportRow(allocation.id, `${book.direction === "outgoing" ? "销项" : "进项"}真实${document.colour === "red" ? "红" : "蓝"}票税额`, signedMoney(amount), "CNY",
            reportReference(enterpriseId, "invoice", book.id, book.revision), document.issuedAt, business?.originRegion ?? null));
        }
      }
      if (offset + page.rows.length >= page.total || !page.rows.length) break;
    }
  }
  if (Object.keys(query.filter).length && dataset.coverage.businesses !== "complete") missing.push("筛选范围所需订单维度未齐，已知行不代表全范围金额");
  fingerprints.push(["businesses", dataset.coverage.businesses, dataset.businesses.filter(value => matchesBusiness(value, query))
    .sort((left, right) => businessKey(left.enterpriseId, left.business).localeCompare(businessKey(right.enterpriseId, right.business)))]);
  const uniqueMissing = [...new Set(missing)].sort(), fingerprint = createHash("sha256").update(JSON.stringify([query.from, query.until, query.timeZone, query.filter, [...enterpriseIds].sort(),
    [...fingerprints].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))), uniqueMissing])).digest("hex");
  // 不完整的已知明细仍供下钻；总额必须有完整范围，空明细不能替代未知金额。
  return { summary: CoreFinancialSummary.parse({ revenueNet: revenueComplete ? signedMoney(revenue) : null, cost: costComplete ? signedMoney(cost) : null,
    receivableGross: receivableComplete ? signedMoney(outstanding) : null, invoiceTax: taxComplete ? signedMoney(tax) : null,
    estimatedCost: costHistoryComplete ? signedMoney(estimated) : null, missing: uniqueMissing, fingerprint }), revenueRows, receivableRows, costRows, invoiceRows };
}
