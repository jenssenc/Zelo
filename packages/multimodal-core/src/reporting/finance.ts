/** 财务报表读取原费用、收入与核销流水，快照保存后不重算历史；同期间补充资料须与原账指纹一致。 */
import { createHash } from "node:crypto";
import { InvoiceBookSourceMissingError, invoiceBookDocumentSource, invoiceBookMatchAt } from "../invoices/documents";
import { invoiceReportVersion } from "./financial-references";
import { readChargeDue } from "../settlements/charge-due";
import { allocationsAtCutoff, receivableAtCutoff } from "./receivables";
import { activeDirectCosts, assertRevenueRegions, chargeAmounts, moneyCents, netAllocated, settlementConflict, signedMoney } from "../settlements/ledger";
import type { Charge, ChargeAdjustment, CostAllocation, RevenueRecognition } from "../settlements/contracts";
import { CostTaxBasisSchema, type CostTaxBasis } from "../settlements/charge-history";
import { CostPeriodProjection } from "../settlements/cost-periods/contracts";
import { directCostBasisLabels, directCostCategoryLabels } from "../settlements/direct-cost-basis/contracts";
import { CoreFinancialSummary, type CoreFinancialSummary as FinancialSummary, type ReportQuery, type ReportReference, type ReportRow } from "./contracts";
import type { ReportingBusinessFact, ReportingDataset } from "./sources";
import type { ReportingStore } from "./ports";
import { businessKey, coverageMissing, inside, knownBy, matchesBusiness, reportReference, reportRow } from "./rules";
export interface FinancialData { summary: FinancialSummary; revenueRows: ReportRow[]; regionalRows: ReportRow[]; receivableRows: ReportRow[];
  review: { businesses: ReportingBusinessFact[]; cost: string | null; missing: string[] };
  draftRows: ReportRow[]; draftComplete: boolean; costRows: ReportRow[]; invoiceRows: ReportRow[] }

// 趋势和客户统计每次确认只记一笔。地区统计按已核净额拆行，冲减沿原地区减记。
function regionalRevenue(entry: RevenueRecognition, row: ReportRow): ReportRow[] {
  assertRevenueRegions(entry);
  if (!entry.regions) return [{ ...row, region: null }];
  return entry.regions.map((line, index) => ({ ...row, key: entry.id + ":" + index, region: line.region,
    value: entry.kind === "reverse" ? "-" + line.amountNet : line.amountNet }));
}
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
function chargeRecords<T extends { id: string; tenantId: string; enterpriseId: string; chargeId: string }>(
  charge: Pick<Charge, "id" | "tenantId" | "enterpriseId">, rows: T[]
): T[] {
  if (!Array.isArray(rows)) settlementConflict("财务原费用的明细来源不完整");
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id || seen.has(row.id)) settlementConflict("财务原费用的明细缺失或重复");
    if (row.tenantId !== charge.tenantId || row.enterpriseId !== charge.enterpriseId || row.chargeId !== charge.id)
      settlementConflict("财务调整、收入或核销正文与原费用归属不符");
    seen.add(row.id);
  }
  // 先核完整原读取，再按期间取数；不能把错误归属的记录过滤掉后给出完整总额。
  return rows;
}
function pendingProcurementAdjustments(charge: Charge, adjustments: readonly ChargeAdjustment[], reference: ReportReference, region: string | null) {
  return adjustments.map(adjustment => {
    const gross = moneyCents(adjustment.amounts.gross) * (adjustment.kind === "credit" ? -1n : 1n);
    return reportRow(adjustment.id, `${charge.chargeName} · 跨期调整待核`, null, "CNY", reference, adjustment.occurredAt, region,
      [{ label: "原调整", value: adjustment.id }, { label: "原含税变动（非确认期间成本）", value: signedMoney(gross) },
        { label: "期间归属", value: "待核准" }]);
  });
}
export async function collectFinancial(store: ReportingStore, enterpriseIds: readonly string[], query: ReportQuery, dataset: ReportingDataset,
  readCostTaxBasis?: (charge: Charge, adjustments: readonly ChargeAdjustment[]) => Promise<CostTaxBasis>,
  readCostPeriods?: (charge: Charge, adjustments: readonly ChargeAdjustment[]) => Promise<CostPeriodProjection | undefined>): Promise<FinancialData> {
  const businesses = new Map(dataset.businesses.map(value => [businessKey(value.enterpriseId, value.business), value])), revenueRows: ReportRow[] = [], receivableRows: ReportRow[] = [],
    regionalRows: ReportRow[] = [], costRows: ReportRow[] = [], invoiceRows: ReportRow[] = [], missing = coverageMissing(dataset, "businesses"), fingerprints: unknown[] = [];
  let revenue = 0n, cost = 0n, outstanding = 0n, tax = 0n, estimated = 0n;
  const draftRows: ReportRow[] = [];
  let draftComplete = dataset.coverage.businesses === "complete";
  let revenueComplete = dataset.coverage.businesses === "complete", receivableComplete = revenueComplete,
    costComplete = revenueComplete, taxComplete = revenueComplete, costHistoryComplete = revenueComplete;
  // 原合同不提供期间确认。区分尚待企业核对的范围与已经明确不齐、不能靠人工确认消除的缺项。
  const reviewBusinesses = new Map<string, ReportingBusinessFact>();
  const reviewMissing = new Set<string>();
  const scopeMissing = new Set<string>();
  const costCompleteness = (business: ReportingBusinessFact | undefined) => {
    if (!business) return;
    reviewBusinesses.set(businessKey(business.enterpriseId, business.business), business);
    if (business.costComplete === null) scopeMissing.add("业务成本尚未确认齐全");
    if (business.incomeCostBasisCompatible === null) scopeMissing.add("收入与成本期间归属口径尚未核对");
    if (business.costComplete === false) { costComplete = false; missing.push("业务成本尚未确认齐全"); }
    if (business.incomeCostBasisCompatible === false) { costComplete = false; missing.push("收入与成本期间归属口径尚未核对"); }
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
      for (const current of rows) {
        if (!knownBy(current.createdAt, query.cutoff)) continue;
        const charge = current.direction === "receivable" ? await receivableAtCutoff(repository, current, query.cutoff) : current;
        if (!charge) {
          draftComplete = false;
          if (current.confirmedAt && knownBy(current.confirmedAt, query.cutoff)) {
            revenueComplete = receivableComplete = false;
            missing.push("缺少截止时的原应收费用修订，须核对原报告");
          }
          continue;
        }
        const business = businesses.get(businessKey(enterpriseId, charge.business));
        if (inside(charge.occurredAt, query) && charge.state === "draft" && matchesBusiness(business, query))
          reviewMissing.add(charge.direction === "payable" ? "本期应付费用仍有草稿" : "本期应收费用仍有草稿");
        if (charge.direction === "receivable" && charge.state === "draft") {
          if (!business) { draftComplete = false; continue; }
          if (!matchesBusiness(business, query)) continue;
          const draft = reportRow("draft:" + charge.id, charge.chargeName, charge.amounts.gross, charge.currency,
            reportReference(enterpriseId, "charge", charge.id, charge.revision), charge.updatedAt, business.originRegion,
            [{ label: "原业务", value: charge.business.id }, { label: "口径", value: "草稿含税额，未入应收" }]);
          draft.receivable = { category: "draft", counterpartyId: charge.counterpartyId };
          draftRows.push(draft);
          continue;
        }
        if (charge.state !== "confirmed" || !charge.confirmedAt || !knownBy(charge.confirmedAt, query.cutoff)) continue;
        if (!businessKnown(business)) continue;
        if (!matchesBusiness(business, query)) continue;
        const adjustments = chargeRecords(charge, await repository.adjustments(enterpriseId, charge.id)).filter(value => knownBy(value.createdAt, query.cutoff) && knownBy(value.occurredAt, query.cutoff));
        const chargeInPeriod = inside(charge.occurredAt, query), periodAdjustments = adjustments.filter(value => inside(value.occurredAt, query));
        const reference = reportReference(enterpriseId, "charge", charge.id, charge.revision);
        const approved = charge.direction === "payable" ? await readCostPeriods?.(charge, adjustments) : undefined;
        if (approved) {
          const projection = CostPeriodProjection.parse(approved);
          if (projection.tenantId !== charge.tenantId || projection.enterpriseId !== enterpriseId || projection.chargeId !== charge.id)
            settlementConflict("期间成本归属返回了其他原费用");
          fingerprints.push(["procurement-period-approval", enterpriseId, charge.id, projection]);
          if (projection.status === "incomplete") {
            costComplete = costHistoryComplete = false;
            missing.push(...projection.missing);
            costRows.push(reportRow(charge.id, `${charge.chargeName} · 期间归属待核`, null, "CNY", reference, null, business?.originRegion ?? null,
              [{ label: "当前缺项", value: projection.missing.join("；") }]));
            if (!chargeInPeriod) costRows.push(...pendingProcurementAdjustments(charge, periodAdjustments, reference, business?.originRegion ?? null));
          } else if (projection.lines.length) {
            costCompleteness(business);
            for (const line of projection.lines) {
              cost += BigInt(line.cost.replace(".", ""));
              costRows.push(reportRow(`${line.sourceKind}:${line.sourceId}:${line.from}`, charge.chargeName, line.cost, "CNY", reference, line.from, business?.originRegion ?? null,
                [{ label: "成本期间截止", value: line.until }, { label: "业务时区", value: line.timeZone }, { label: "原金额来源", value: line.sourceId },
                  { label: "本期可抵扣税额", value: line.deductibleTax }, { label: "财务核准单号", value: projection.decisionReference },
                  { label: "原核准时间", value: projection.approvedAt }, { label: "成本归属口径", value: projection.accountingBasis }]));
            }
          }
          // 有原核准时整笔费用走核准归属，不能再按原发生日统计一次。
          continue;
        }
        if (!knownBy(charge.updatedAt, query.cutoff)) {
          if (charge.direction === "receivable") revenueComplete = receivableComplete = false;
          else if (chargeInPeriod || periodAdjustments.length) costComplete = costHistoryComplete = false;
          missing.push("费用当前修订晚于截止时间，须使用当时已保存的历史报表"); continue;
        }
        const amounts = chargeAmounts(charge, adjustments);
        // 原费用和差额各有发生时间；缺明确期间归属时，不能将跨期差额全部回填原期间或静默漏掉。
        const costPeriodUnresolved = charge.direction === "payable" && adjustments.some(value => inside(value.occurredAt, query) !== chargeInPeriod);
        if (costPeriodUnresolved) {
          costComplete = costHistoryComplete = false;
          missing.push("采购费用与调整发生时间跨期，缺少已核准的成本期间归属；不能按当前整笔费用回填历史或忽略本期调整");
          fingerprints.push(["procurement-period-unresolved", enterpriseId, charge, adjustments]);
          if (!chargeInPeriod) costRows.push(...pendingProcurementAdjustments(charge, periodAdjustments, reference, business?.originRegion ?? null));
        }
        if (charge.direction === "receivable" || chargeInPeriod) fingerprints.push(["charge", enterpriseId, charge, adjustments]);
        if (charge.direction === "receivable") {
          const revenues = chargeRecords(charge, await repository.revenues(enterpriseId, charge.id)).filter(value => knownBy(value.createdAt, query.cutoff) && inside(value.recognizedAt, query));
          for (const entry of revenues) {
            const amount = moneyCents(entry.amountNet) * (entry.kind === "reverse" ? -1n : 1n); revenue += amount;
            fingerprints.push(["revenue", enterpriseId, entry]);
            const row = reportRow(entry.id, charge.chargeName, signedMoney(amount), "CNY", reportReference(enterpriseId, "revenue", entry.id, entry.revision), entry.recognizedAt,
              entry.regions?.length === 1 ? entry.regions[0].region : null,
              [{ label: "客户", value: charge.counterpartyId }, { label: "线路", value: business?.routeId ?? null }, { label: "原费用", value: charge.id },
                { label: "收入方向", value: entry.kind === "reverse" ? "冲减" : "确认" },
                { label: "地区归属", value: entry.regions ? entry.regions.length + " 个已确认地区" : "未归属" }]);
            revenueRows.push(row);
            regionalRows.push(...regionalRevenue(entry, row));
            costCompleteness(business);
          }
          const entries = chargeRecords(charge, await repository.allocations(enterpriseId, { chargeId: charge.id }));
          const allocations = await allocationsAtCutoff(repository, entries, query.cutoff);
          fingerprints.push(["allocations", enterpriseId, charge.id, allocations]);
          const allocated = netAllocated(allocations), amount = moneyCents(amounts.gross) - allocated;
          outstanding += amount;
          const due = await readChargeDue(repository, charge, query.cutoff), dueAt = due?.dueAt ?? charge.dueAt;
          if (due) fingerprints.push(["charge-due", enterpriseId, charge.id, due]);
          const row = reportRow(charge.id, charge.chargeName, signedMoney(amount), "CNY", reference, dueAt, business?.originRegion ?? null,
            [{ label: "原业务", value: charge.business.id }, { label: "净应收（元）", value: amounts.gross }, { label: "净核销（元）", value: signedMoney(allocated) }]);
          row.receivable = { category: amount < 0n ? "excess" : amount > 0n ? "outstanding" : "settled", counterpartyId: charge.counterpartyId };
          if (dueAt === null) row.facts.push({ label: "结算期限", value: "到期日待核实" });
          for (const entry of allocations) row.references.push(reportReference(enterpriseId, "allocation", entry.id, entry.revision));
          receivableRows.push(row);
        } else if (chargeInPeriod) {
          fingerprints.push(["procurement", enterpriseId, charge.id, charge.revision, adjustments]);
          costCompleteness(business);
          let taxKnown = charge.deductibleTax !== null && moneyCents(charge.deductibleTax) <= moneyCents(amounts.tax);
          if (charge.deductibleTax !== null && readCostTaxBasis) {
            const basis = CostTaxBasisSchema.parse(await readCostTaxBasis(charge, adjustments));
            if (basis.tenantId !== charge.tenantId || basis.enterpriseId !== charge.enterpriseId || basis.chargeId !== charge.id || basis.chargeRevision !== charge.revision)
              settlementConflict("抵扣原确认返回了其他费用或修订");
            fingerprints.push(["cost-tax-basis", enterpriseId, charge.id, basis]);
            taxKnown = taxKnown && basis.status === "confirmed" && basis.deductibleTax === charge.deductibleTax;
            if (basis.status === "incomplete") missing.push(...basis.missing);
          } else if (charge.deductibleTax !== null) {
            taxKnown = false; missing.push("当前统计范围无法核实采购抵扣的原确认收据");
            fingerprints.push(["cost-tax-basis-missing", enterpriseId, charge.id, charge.revision]);
          }
          const amount = moneyCents(amounts.gross) - (taxKnown && charge.deductibleTax !== null ? moneyCents(charge.deductibleTax) : 0n);
          if (amount < 0n) throw new Error("费用调整后可抵税额超过实际采购金额，须先核实原账");
          cost += amount;
          if (!taxKnown) { costComplete = false; estimated += amount; missing.push("部分采购税务依据待核，暂按含税成本列估计，不当作已确认净成本"); }
          costRows.push(reportRow(charge.id, charge.chargeName, costPeriodUnresolved ? null : signedMoney(amount), "CNY", reference, charge.occurredAt, business?.originRegion ?? null,
            [{ label: "税务成本口径", value: taxKnown ? "已核可抵税额" : "暂估含税" },
              ...(costPeriodUnresolved ? [{ label: "期间归属", value: "原费用与调整跨期，期间成本待核准" }] : [])]));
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
          costRows.push(reportRow(`${entry.id}:${allocation.business.id}`, directCostCategoryLabels[entry.category], allocation.amount, "CNY",
            reportReference(enterpriseId, "cost", entry.id, entry.revision), entry.occurredAt, business?.originRegion ?? null,
            [{ label: "分摊依据", value: directCostBasisLabels[entry.basis] },
              { label: "税务口径", value: entry.amount === "0.00" ? "已归零" : entry.taxStatus === "estimated" ? "含税暂估" : "已核可抵税额" }]));
        }
    }
    for await (const rows of financialPages(dataset.tenantId, enterpriseId, (offset, limit) => store.invoices.books(enterpriseId, { offset, limit }))) {
      for (const book of rows) {
        if (!knownBy(book.createdAt, query.cutoff)) continue;
        let original;
        try { original = await invoiceBookDocumentSource(store.invoices, book, query.cutoff); }
        catch (error) {
          if (!(error instanceof InvoiceBookSourceMissingError)) throw error;
          taxComplete = false; missing.push("期间票据缺少当时本企业票面来源，税额保持待核；不能套用其他企业原文或后继确认");
          fingerprints.push(["invoice-source-missing", enterpriseId, book.id, book.revision]); continue;
        }
        const { document, source } = original;
        if (!inside(document.issuedAt, query) || !knownBy(document.registeredAt, query.cutoff) || await store.invoices.documentVoided(document.id, query.cutoff)) continue;
        const match = await invoiceBookMatchAt(store.invoices, book, query.cutoff);
        if (!match) { taxComplete = false; missing.push("期间真实票据仍有未匹配事实，税额汇总不完整"); continue; }
        const version = invoiceReportVersion(match, source);
        for (const allocation of match.allocations) {
          const business = businesses.get(businessKey(enterpriseId, allocation.basis.business));
          if (!businessKnown(business)) continue;
          if (!matchesBusiness(business, query)) continue;
          fingerprints.push(["invoice", enterpriseId, book.id, match.id, document.fingerprint, allocation.id]);
          const amount = moneyCents(allocation.amounts.tax) * (document.colour === "red" ? -1n : 1n);
          if (book.direction === "outgoing") tax += amount;
          invoiceRows.push(reportRow(allocation.id, `${book.direction === "outgoing" ? "销项" : "进项"}真实${document.colour === "red" ? "红" : "蓝"}票税额`, signedMoney(amount), "CNY",
            reportReference(enterpriseId, "invoice", book.id, version), document.issuedAt, business?.originRegion ?? null,
            [{ label: "原匹配", value: match.id }, { label: "匹配记录版本", value: String(match.revision) }, { label: "匹配来源时间", value: match.createdAt }]));
        }
      }
    }
  }
  if (Object.keys(query.filter).length && dataset.coverage.businesses !== "complete") missing.push("筛选范围所需订单维度未齐，已知行不代表全范围金额");
  fingerprints.push(["businesses", dataset.coverage.businesses, dataset.businesses.filter(value => matchesBusiness(value, query))
    .sort((left, right) => businessKey(left.enterpriseId, left.business).localeCompare(businessKey(right.enterpriseId, right.business)))]);
  const uniqueMissing = [...new Set([...missing, ...scopeMissing])].sort(), fingerprint = createHash("sha256").update(JSON.stringify([query.from, query.until, query.timeZone, query.filter, [...enterpriseIds].sort(),
    [...fingerprints].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))), uniqueMissing])).digest("hex");
  // 不完整的已知明细仍供下钻；总额必须有完整范围，空明细不能替代未知金额。
  if (!draftComplete) reviewMissing.add("本期费用修订或原业务范围未齐");
  const review = { businesses: [...reviewBusinesses.values()], cost: costComplete ? signedMoney(cost) : null,
    missing: [...new Set([...missing, ...reviewMissing])].sort() };
  return { review, summary: CoreFinancialSummary.parse({ revenueNet: revenueComplete ? signedMoney(revenue) : null, cost: scopeMissing.size ? null : review.cost,
    receivableGross: receivableComplete ? signedMoney(outstanding) : null, invoiceTax: taxComplete ? signedMoney(tax) : null,
    estimatedCost: costHistoryComplete ? signedMoney(estimated) : null, missing: uniqueMissing, fingerprint }),
    revenueRows, regionalRows, receivableRows, draftRows, draftComplete, costRows, invoiceRows };
}
