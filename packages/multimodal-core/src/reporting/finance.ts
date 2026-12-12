/** 财务报表读取原费用、收入与核销流水，快照保存后不重算历史；同期间补充资料须与原账指纹一致。 */
import { createHash } from "node:crypto";
import { InvoiceBookSourceMissingError, invoiceBookDocument, invoiceBookMatchAt } from "../invoices/documents";
import { activeDirectCosts, chargeAmounts, moneyCents, netAllocated, settlementConflict, signedMoney } from "../settlements/ledger";
import type { CostAllocation } from "../settlements/contracts";
import { CoreFinancialSummary, type CoreFinancialSummary as FinancialSummary, type ReportQuery, type ReportRow } from "./contracts";
import type { ReportingBusinessFact, ReportingDataset } from "./sources";
import type { ReportingStore } from "./ports";
import { businessKey, coverageMissing, inside, knownBy, matchesBusiness, reportReference, reportRow } from "./rules";
export interface FinancialData { summary: FinancialSummary; revenueRows: ReportRow[]; receivableRows: ReportRow[]; costRows: ReportRow[]; invoiceRows: ReportRow[] }
async function* financialPages<T extends { id: string; tenantId: string; enterpriseId: string }>(tenantId: string, enterpriseId: string,
  read: (offset: number, limit: number) => Promise<{ rows: T[]; total: number }>) {
  const limit = 100, seen = new Set<string>();
  let total: number | undefined;
  for (let offset = 0; ; offset += limit) {
    const page = await read(offset, limit);
    // 少读一页不能成为完整零额；同Native内总数与原对象身份必须连续且稳定。
    if (!Number.isSafeInteger(page.total) || page.total < 0 || total !== undefined && page.total !== total
      || page.rows.length !== Math.min(limit, page.total - offset)) settlementConflict("财务来源分页缺失或总数已变化，请重新读取");
    total = page.total;
    for (const row of page.rows) {
      if (row.tenantId !== tenantId || row.enterpriseId !== enterpriseId || seen.has(row.id))
        settlementConflict("财务来源分页包含重复记录或不属于当前企业范围");
      seen.add(row.id);
    }
    yield page.rows;
    if (offset + page.rows.length === total) return;
  }
}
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
    for await (const rows of financialPages(dataset.tenantId, enterpriseId, (offset, limit) => repository.charges(enterpriseId, { offset, limit }))) {
      for (const charge of rows) {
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
    }
    const costVersions: CostAllocation[] = [];
    for await (const rows of financialPages(dataset.tenantId, enterpriseId, (offset, limit) => repository.costs(enterpriseId, { offset, limit }))) {
      costVersions.push(...rows.filter(value => knownBy(value.createdAt, query.cutoff)));
    }
    for (const entry of activeDirectCosts(costVersions)) {
        if (!inside(entry.occurredAt, query) || !knownBy(entry.createdAt, query.cutoff)) continue;
        for (const allocation of entry.allocations) {
          const business = businesses.get(businessKey(enterpriseId, allocation.business));
          if (!businessKnown(business)) continue;
          if (!matchesBusiness(business, query)) continue;
          fingerprints.push(["direct-cost", enterpriseId, entry, allocation]);
          costCompleteness(business); cost += moneyCents(allocation.amount);
          if (entry.taxStatus === "estimated" && moneyCents(allocation.amount) > 0n) { costComplete = false; estimated += moneyCents(allocation.amount); missing.push("部分自营成本仍为暂估"); }
          costRows.push(reportRow(`${entry.id}:${allocation.business.id}`, entry.category, allocation.amount, "CNY", reportReference(enterpriseId, "cost", entry.id, entry.revision), entry.occurredAt, business?.originRegion ?? null));
        }
    }
    for await (const rows of financialPages(dataset.tenantId, enterpriseId, (offset, limit) => store.invoices.books(enterpriseId, { offset, limit }))) {
      for (const book of rows) {
        if (!knownBy(book.createdAt, query.cutoff)) continue;
        let document;
        try { document = await invoiceBookDocument(store.invoices, book, query.cutoff); }
        catch (error) {
          if (!(error instanceof InvoiceBookSourceMissingError)) throw error;
          taxComplete = false; missing.push("期间票据缺少当时本企业票面来源，税额保持待核；不能套用其他企业原文或后继确认");
          fingerprints.push(["invoice-source-missing", enterpriseId, book.id, book.revision]); continue;
        }
        if (!document || !inside(document.issuedAt, query) || !knownBy(document.registeredAt, query.cutoff) || await store.invoices.documentVoided(document.id, query.cutoff)) continue;
        const match = await invoiceBookMatchAt(store.invoices, book, query.cutoff);
        if (!match) { taxComplete = false; missing.push("期间真实票据仍有未匹配事实，税额汇总不完整"); continue; }
        for (const allocation of match.allocations) {
          const business = businesses.get(businessKey(enterpriseId, allocation.basis.business));
          if (!businessKnown(business)) continue;
          if (!matchesBusiness(business, query)) continue;
          fingerprints.push(["invoice", enterpriseId, book.id, match.id, document.fingerprint, allocation.id]);
          const amount = moneyCents(allocation.amounts.tax) * (document.colour === "red" ? -1n : 1n);
          if (book.direction === "outgoing") tax += amount;
          invoiceRows.push(reportRow(allocation.id, `${book.direction === "outgoing" ? "销项" : "进项"}真实${document.colour === "red" ? "红" : "蓝"}票税额`, signedMoney(amount), "CNY",
            reportReference(enterpriseId, "invoice", book.id, book.revision), document.issuedAt, business?.originRegion ?? null,
            [{ label: "原匹配", value: match.id }, { label: "匹配记录版本", value: String(match.revision) }, { label: "匹配来源时间", value: match.createdAt }]));
        }
      }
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
