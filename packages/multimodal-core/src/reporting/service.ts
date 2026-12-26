/** 企业报表沿原事务读取；期间资料有真实确认与版本，监管跨企业只读并可追加监管意见。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { Id, MultimodalError } from "../contracts";
import { ConfirmPeriodData, PeriodDataSchema, PeriodCategory, PeriodListQuery, ReportExportSchema, ReportListQuery, ReportOutputSchema, ReportQuery, type ReportReference, ReportSourceRequest, ReportSnapshotSchema, sameReportReference,
  ReturnPeriodData, SavePeriodData, SaveReport, SaveSupervisionNote, SupervisionNoteSchema, type PeriodData, type ReportMetric, type ReportSnapshot, type ReportingPermission,
  type ReportingQuery, type ReportingResult, type SupervisionCase } from "./contracts";
import { ReportingDataset } from "./sources";
import type { ReportingAccess, ReportingContext as Context, ReportingEnterpriseReader, ReportingExecution, ReportingSources, ReportingStore,
  ReportingStoredReceipt, SupervisionStepIndex } from "./ports";
import { collectFinancial } from "./finance";
import { currentPeriodLedger, reviewPeriodLedger } from "./period-review";
import { receivableBreakdown } from "./receivables";
import { samePeriodLastYear } from "./time-window";
import { signedMoney } from "../settlements/ledger";
import type { Charge, ChargeAdjustment } from "../settlements/contracts";
import { financialPagesIn } from "./financial-pages";
import { activePeriods, businessKey, confirmedPeriodAmounts, coverageMissing, knownBy, operationalMetrics, percent, periodProfit, reportReference, reportRow, reportingConflict, resourceReports, signedCents, validateQuery, validateWindow } from "./rules";
import { assertReportSnapshotScope, decodeReportingResult, reportSnapshotReferences, ReportingReceiptSchema } from "./receipts";
import { ReportingPerformanceService, ReportingSupervisionService, supervisionProgress, supervisionSelection, type ReportingWorkflow } from "./governance";
import { orderComposition, reportAggregates, tripReports } from "./aggregates";
import { assertOperationsEnterprises } from "./operations/access";
import { SupervisionInbox, SupervisionInboxQuery } from "../enterprise-workspace/contracts";
import { visibleReportingPage } from "./list-scope";
import { canReadPeriod, readReportingReferenceIn, requirePeriodAccess } from "./references";
import { projectReceivableRows, supervisionOutput } from "./statistics-scope";
import { requireInternalPerformance } from "./trip-performance";
import { assertReplyHandler, checkReplyMaterial } from "./reply-work";
import { supervisionMetricSource, type SupervisionMetricSelection } from "./supervision-submissions/contracts";

// 企业内审往返只随本企业期间资料读取，外部财务明细权不包含内部退补意见。
function periodForReader({ access }: Context, value: PeriodData) {
  if (!access.supervisionRead && !access.operationsRead) return value;
  const { supplement: _internal, ...financials } = value;
  return financials;
}

export class MultimodalReportingService {
  readonly supervisionCases: ReportingSupervisionService;
  readonly performance: ReportingPerformanceService;
  constructor(private readonly execution: ReportingExecution, private readonly visible: ReportingEnterpriseReader,
    private readonly sources: Partial<ReportingSources> = {}, private readonly clock: () => Date = () => new Date()) {
    const workflow: ReportingWorkflow = { read: (principal, enterpriseId, work) => this.read(principal, enterpriseId, work),
      change: (principal, enterpriseId, permission, action, input, work) => this.change(principal, enterpriseId, permission, action, input, work),
      stamp: (context, previous) => this.stamp(context, previous),
      reference: (context, reference, purpose) => readReportingReferenceIn(context, sources, reference, purpose), sources };
    this.supervisionCases = new ReportingSupervisionService(workflow, clock); this.performance = new ReportingPerformanceService(workflow);
  }
  private async context(store: ReportingStore, access: ReportingAccess, enterpriseId: string, permission: ReportingPermission = "reporting:read"): Promise<Context> {
    if (permission === "reporting:supervision-note") {
      if (!access.supervisionRead || access.dataScope !== "all" || !access.reportingPermissions?.includes(permission)
        || !access.reportingPermissions.includes("reporting:read")) throw new MultimodalError("denied", "监管意见须有当前政府全局读取与意见权限");
      // 同一用户可兼任运营；政府动作只收窄本次上下文，原来源与收据复权不被运营企业集合替代。
      access = this.readAccess(access);
    }
    Id.parse(enterpriseId); if (access.operationsRead) assertOperationsEnterprises(access, [enterpriseId]);
    const enterprise = access.operationsRead ? await store.find(enterpriseId) : await this.visible(store, enterpriseId, access);
    if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("not_found", "企业报表范围不可见");
    return { store, access, enterprise };
  }
  private readAccess(access: ReportingAccess): ReportingAccess {
    if (!access.supervisionRead) return access;
    if (access.dataScope !== "all" || !access.reportingPermissions?.includes("reporting:read"))
      throw new MultimodalError("denied", "政府报表须有当前全局读取范围与报表权限");
    // 原报表读取可以使用当前政府权；专用运营统计不走此选择，仍只核运营企业集合。
    return { ...access, operationsRead: false, operationsPermissions: [], operationsEnterpriseIds: [] };
  }
  private async authorize(context: Context, permission: ReportingPermission, write = false) {
    if (permission === "reporting:supervision-note") {
      if (!context.access.supervisionRead || context.access.dataScope !== "all" || !context.access.reportingPermissions?.includes(permission)
        || !context.access.reportingPermissions.includes("reporting:read")) throw new MultimodalError("denied", "监管意见须有当前政府全局读取与意见权限");
      return;
    }
    if (context.access.operationsRead) {
      if (write || permission !== "reporting:read") throw new MultimodalError("denied", "独立运营读权不能代企业确认资料或登记政府监管意见");
      assertOperationsEnterprises(context.access, [context.enterprise.id]); return;
    }
    if (!context.access.reportingPermissions?.includes(permission) || !context.access.reportingPermissions.includes("reporting:read")) throw new MultimodalError("denied", "缺少当前报表权限");
    if (!write && context.access.supervisionRead) return;
    if (write && context.access.supervisionRead) throw new MultimodalError("denied", "政府监管范围不能代企业回复、配置或确认绩效财务资料");
    const member = (await context.store.members(context.enterprise.id)).find(value => value.userId === context.access.userId && value.active);
    if (!member || write && !["reporting:supervision-reply", "reporting:performance-configure", "reporting:performance-confirm"].includes(permission)
      && !["administrator", "finance"].includes(member.role)) throw new MultimodalError("denied", "当前企业报表或财务确认岗位未授权");
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: Context) => Promise<Result>) {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "企业与政府报表须经原后台权限入口");
    return this.execution.run({ principal, permission: "reporting:read", purpose: "business" }, async (store, access) => {
      const context = await this.context(store, this.readAccess(access), enterpriseId); await this.authorize(context, "reporting:read");
      const result = await work(context);
      await access.revalidate?.();
      await this.authorize(await this.context(store, this.readAccess(access), enterpriseId), "reporting:read"); return result;
    });
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: ReportingPermission, action: string, input: Input,
    work: (context: Context) => Promise<ReportingResult>) {
    if (principal.audience !== "operator") throw new MultimodalError("denied", "期间确认与监管意见须经人工后台入口");
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, enterpriseId, permission, action, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId, permission); await this.authorize(context, permission);
      const previous = await store.receipt(input.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint || !previous.reporting) throw new MultimodalError("operation_conflict", "操作号已用于其他请求");
        await this.assertReceipt(store, access, previous);
        await this.authorize(await this.context(store, access, enterpriseId, permission), permission);
        return ReportingReceiptSchema.parse({ operationId: previous.operationId, enterprise: previous.enterprise, reporting: decodeReportingResult(previous.reporting, access.tenantId, enterpriseId) });
      }
      // 原期间、报告与事项按当前读取权回读，不因岗位变化重新确认；新动作仍核原写入权限。
      await this.authorize(context, permission, true);
      const receipt = ReportingReceiptSchema.parse({ operationId: input.operationId, enterprise: context.enterprise, reporting: await work(context) });
      await store.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  private stamp(context: Context, previous?: { id: string; revision: number; createdBy: string; createdAt: string }) {
    if (previous && previous.revision >= Number.MAX_SAFE_INTEGER) reportingConflict("报表修订已达上限");
    const now = this.clock().toISOString(); return { id: previous?.id ?? randomUUID(), revision: (previous?.revision ?? 0) + 1,
      tenantId: context.access.tenantId, enterpriseId: context.enterprise.id, createdBy: previous?.createdBy ?? context.access.userId,
      createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now };
  }
  private async dataset(context: Context, enterpriseIds: readonly string[], query: ReportQuery) {
    const value = this.sources.dataset ? ReportingDataset.parse(await this.sources.dataset(context.store, context.access, enterpriseIds, query)) : ReportingDataset.parse({
      tenantId: context.access.tenantId, enterpriseIds, cutoff: query.cutoff, sourceVersion: "unavailable", coverage: { businesses: "unavailable", freight: "unavailable", segments: "unavailable", capacities: "unavailable", transfers: "unavailable", performance: "unavailable" },
      businesses: [], freight: [], segments: [], capacities: [], transfers: [], performance: [], weights: null, missing: ["原运输、资源、客户评价范围尚未接入"] });
    if (value.tenantId !== context.access.tenantId || value.cutoff !== query.cutoff || [...value.enterpriseIds].sort().join() !== [...enterpriseIds].sort().join()) reportingConflict("报表事实源与当前租户、企业集合或截止时间不符");
    const assertUnique = (keys: string[]) => { if (new Set(keys).size !== keys.length) reportingConflict("报表来源含重复事实，不得重复计数"); };
    assertUnique(value.businesses.map(item => businessKey(item.enterpriseId, item.business)));
    const actualDates = (dates: (string | null)[]) => { if (dates.some(at => at !== null && !knownBy(at, query.cutoff))) reportingConflict("报表实际事件晚于数据截止，不能混入历史范围"); };
    for (const item of value.businesses) {
      if (!enterpriseIds.includes(item.enterpriseId)) reportingConflict("报表订单事实越出当前企业");
      actualDates([item.createdAt, item.effectiveAt, item.departedAt, item.completedAt]);
      if (item.project) {
        if (item.project.contractOrderId !== item.business.id) reportingConflict("项目来源不属于该原合同");
        actualDates([item.project.sourceUpdatedAt]);
      }
      if (item.contractOrigin && (item.contractOrigin === "online") !== item.onlineAccepted) reportingConflict("原合同线上/线下成交来源冲突");
    }
    for (const records of [value.freight, value.segments, value.capacities, value.transfers, value.performance, value.trips]) {
      assertUnique(records.map(item => `${item.reference.enterpriseId}:${item.reference.kind}:${item.reference.id}`));
      if (records.some(item => !enterpriseIds.includes(item.reference.enterpriseId))) reportingConflict("报表来源引用越出当前授权企业");
    }
    for (const item of value.freight) actualDates([item.at, item.firstReceiptSource?.sourceUpdatedAt ?? null]);
    for (const item of value.segments) actualDates([item.departedAt, item.arrivedAt]);
    for (const item of value.transfers) actualDates([item.enteredAt, item.exitedAt, item.processingStartedAt, item.processingEndedAt]);
    const activities = value.stationActivities ?? [];
    assertUnique(activities.map(item => item.row.key));
    assertUnique(activities.map(({ row }) => JSON.stringify([row.references[0].enterpriseId, row.references[0].id])));
    for (const { row } of activities) {
      actualDates([row.at]);
      if (row.references.some(ref => ref.kind !== "transfer" || !enterpriseIds.includes(ref.enterpriseId)
        || ref.enterpriseId !== row.references[0].enterpriseId)) reportingConflict("场站作业引用越出当前经营企业");
    }
    for (const item of value.performance) actualDates([item.at]);
    for (const item of value.trips) actualDates([item.completedAt]);
    for (const item of value.capacities) validateWindow(item.window);
    assertUnique(value.performance.map(item => `${item.reference.enterpriseId}:${item.subjectKind}:${item.subjectId}:${item.taskId}`));
    return value;
  }
  private costTaxBasis(context: Context, query: ReportQuery) {
    // 监管汇总可保留含税暂估，抵扣确认须能回读采购委托及其原财务收据。
    if (context.access.supervisionRead && !context.access.operationsRead
      && (!context.access.settlementPermissions?.includes("settlements:read") || !context.access.planPermissions?.includes("plans:read"))) return;
    const read = this.sources.costTaxBasis;
    return read ? (charge: Charge, adjustments: readonly ChargeAdjustment[]) => read(context.store, context.access, charge, adjustments, query.cutoff) : undefined;
  }
  private costPeriods(context: Context, query: ReportQuery) {
    const read = this.sources.costPeriods;
    return read ? (charge: Charge, adjustments: readonly ChargeAdjustment[]) => read(context.store, context.access, charge, adjustments, query) : undefined;
  }
  private async output(context: Context, enterpriseIds: readonly string[], query: ReportQuery) {
    const supervision = Boolean(context.access.supervisionRead && !context.access.operationsRead);
    if (supervision && query.filter.customerId && !context.access.orderPermissions?.includes("orders:read"))
      throw new MultimodalError("denied", "按客户查询须有原订单读取权");
    validateQuery(query, this.clock());
    const data = await this.dataset(context, enterpriseIds, query), store = financialPagesIn(context, enterpriseIds);
    const financial = await collectFinancial(store, enterpriseIds, query, data,
      this.costTaxBasis(context, query), this.costPeriods(context, query));
    const receivables = context.access.operationsRead ? undefined : await receivableBreakdown(store, data, query,
      financial.receivableRows, financial.draftRows, financial.draftComplete, financial.summary.receivableGross);
    const policies = new Map<string, Awaited<ReturnType<ReportingStore["reporting"]["performancePolicies"]>>[number]>();
    // 个人考核仅在原企业内部汇总，外部统计也不读取绩效权重及历史确认依据。
    const internalPerformance = !supervision && !context.access.operationsRead && !context.access.globalRead;
    if (!internalPerformance) data.performance = [];
    for (const enterpriseId of new Set(data.performance.map(value => value.reference.enterpriseId))) {
      const eligible = (await context.store.reporting.performancePolicies(enterpriseId)).filter(value => knownBy(value.createdAt, query.cutoff) && knownBy(value.effectiveAt, query.cutoff));
      const replaced = new Set(eligible.map(value => value.replacesId)), current = eligible.filter(value => !replaced.has(value.id));
      if (current.length > 1) reportingConflict("企业绩效权重存在冲突版本，不能选择任意配置计算");
      if (current[0]) policies.set(enterpriseId, current[0]);
    }
    const metrics = operationalMetrics(data, query);
    const matchingPeriods = enterpriseIds.length === 1 && (supervision || canReadPeriod(context))
      ? activePeriods(await context.store.reporting.confirmedPeriods(enterpriseIds[0]), query.cutoff).filter(value => value.from === query.from && value.until === query.until && value.timeZone === query.timeZone) : [];
    if (matchingPeriods.length > 1) reportingConflict("同一核算期存在多份有效确认，请核对更正关系");
    const period = matchingPeriods[0], filtered = Object.keys(query.filter).length > 0;
    // 期间凭据与实缴税费仅属于整期。筛选统计在原截止点复核整期版本，只取本次合同的账内成本。
    const periods = filtered ? [] : matchingPeriods;
    const applyReview = period?.businessReview && (!filtered || financial.review.businesses.length && financial.review.cost !== null);
    const { summary, costPeriod } = applyReview ? await currentPeriodLedger(
      filtered ? await this.periodLedger(context, period, query.cutoff) : { context, query, dataset: data, financial, period },
      filtered ? financial : undefined
    ) : { summary: financial.summary, costPeriod: undefined };
    const profit = periodProfit(periods[0], summary, query);
    const metric = (id: ReportMetric["id"], label: string, unit: string, value: string | null, timeBasis: string, rows: ReportMetric["rows"], missing: string[] = []): ReportMetric =>
      ({ id, label, unit, value, timeBasis, rows, missing, status: missing.length || value === null ? "incomplete" : "ready" });
    const revenueNet = summary.revenueNet === null ? null : signedCents(summary.revenueNet);
    const gross = revenueNet === null || summary.cost === null ? null : revenueNet - signedCents(summary.cost);
    const grossMargin = gross !== null && revenueNet !== null ? percent(gross, revenueNet) : null;
    const noDenominator = revenueNet !== null && revenueNet <= 0n ? ["本期未税收入为零或负值，保留原金额，不计算百分比"] : [];
    const revenueMissing = revenueNet === null ? summary.missing : [];
    const regionalMissing = financial.regionalRows.some(row => row.region === null) ? ["部分收入未确认归属地区，已单列未归属金额"] : [];
    const shareBy = query.revenueShareBy ?? "customer";
    const shareRows = shareBy === "region" ? financial.regionalRows : financial.revenueRows;
    const dimension = { customer: "客户", route: "线路", region: "归属地区" }[shareBy];
    const comparisonMissing: string[] = [];
    let yearOverYear: string | null = null, comparisonRevenue: string | null = null;
    const comparable = query.comparison !== null && samePeriodLastYear(query, query.comparison);
    const comparisonRows = financial.revenueRows.map(row => ({ ...row, label: "本期 · " + row.label }));
    if (query.comparison) {
      const comparisonQuery = { ...query, ...query.comparison, comparison: null }, comparisonData = await this.dataset(context, enterpriseIds, comparisonQuery);
      const prior = await collectFinancial(financialPagesIn(context, enterpriseIds), enterpriseIds, comparisonQuery, comparisonData,
        this.costTaxBasis(context, comparisonQuery), this.costPeriods(context, comparisonQuery));
      comparisonRevenue = prior.summary.revenueNet;
      for (const row of prior.revenueRows) comparisonRows.push({ ...row, key: "prior:" + row.key, label: "基期 · " + row.label });
      if (!comparable) comparisonMissing.push("对比期间与上年同期的业务起止时间不一致，保留两期金额");
      if (comparisonRevenue === null || revenueNet === null) comparisonMissing.push("本期或基期确认收入不完整，无可比数据");
      else if (signedCents(comparisonRevenue) <= 0n) comparisonMissing.push("基期收入为零或负值，不计算增长率");
      else if (comparable) yearOverYear = percent(revenueNet - signedCents(comparisonRevenue), signedCents(comparisonRevenue));
    } else comparisonMissing.push("未指定同口径历史期间，无可比数据");
    const categoryLabels = { external_revenue: "外部收入", external_cost: "外部成本", period_expense: "期间费用", tax_paid: "实际已缴税费", other_gain: "其他收益", other_loss: "其他损失" };
    const periodRows = periods.flatMap(value => value.items.map(item => ({ ...reportRow(`${value.id}:${item.sourceReference}`, categoryLabels[item.category], item.amount, "CNY",
      reportReference(value.enterpriseId, "period", value.id, value.revision), value.confirmedAt,
      null, [{ label: "原确认来源", value: item.sourceReference }, { label: "排除Core重复", value: item.coreExclusionConfirmed ? "已核实" : "待核实" }]), category: item.category })));
    metrics.push(metric("revenue", "已确认未税收入", "CNY", summary.revenueNet, "原收入确认及反向流水发生期间", financial.revenueRows, revenueMissing),
      metric("receivables", "截止时待收余额", "CNY", summary.receivableGross, "截止时净应收减原正反核销；负值保留", financial.receivableRows, summary.receivableGross === null ? summary.missing : []),
      metric("gross_margin", "业务毛利率", "%", grossMargin, "同期间业务毛利除以已确认未税收入", [...financial.revenueRows, ...financial.costRows],
        [...(gross === null ? summary.missing : []), ...noDenominator]),
      metric("net_profit", "企业完整期间净利润", "CNY", profit.value, "企业完整期间确认及Core原账核对", [...financial.revenueRows, ...financial.costRows, ...periodRows.map(({ category: _category, ...row }) => row)], profit.missing),
      metric("revenue_share", "收入占比", "%", revenueNet !== null && revenueNet > 0n ? "100.00" : null, "按" + dimension + "分组，分母为同范围已确认未税收入",
        shareRows.map(row => ({ ...row, unit: "%", value: row.value !== null && revenueNet !== null ? percent(signedCents(row.value), revenueNet) : null,
          facts: [...row.facts, { label: "未税净额（元）", value: row.value }] })), [...revenueMissing, ...noDenominator, ...(shareBy === "region" ? regionalMissing : [])]),
      metric("year_over_year", "收入同比", "%", yearOverYear, "本期与上年同期按相同筛选和币种核对确认收入", comparisonRows, comparisonMissing),
      metric("taxes", "票据税额与实际税费", "CNY", profit.taxes, "原票开具时间；实际税费单独来自已确认期间资料", [...financial.invoiceRows, ...periodRows.filter(row => row.category === "tax_paid").map(({ category: _category, ...row }) => row)],
        [...(profit.taxes === null ? [filtered ? "实缴税费按企业整期确认，筛选范围只列原票税额" : "同口径实际已缴税费尚未核实完整，票面税额不等于已缴税费"] : []),
          ...(summary.invoiceTax === null ? ["票据税额来源尚未完整核实"] : [])]),
      metric("revenue_trend", "收入趋势", "CNY", summary.revenueNet, "收入确认时间按业务时区分" + (query.revenueInterval === "month" ? "月" : "日"), financial.revenueRows, revenueMissing),
      metric("regional_revenue", "区域收入", "CNY", summary.revenueNet, "按确认时间和财务登记的归属净额汇总，冲减扣回原地区", financial.regionalRows,
        [...revenueMissing, ...regionalMissing]));
    const output = ReportOutputSchema.parse({ query, generatedAt: this.clock().toISOString(), definitionVersion: "multimodal-v0.2",
      scope: { tenantId: context.access.tenantId, enterpriseIds, audience: "operator", supervision }, metrics, financial: summary,
      receivables,
      financialBasis: { grossProfit: gross === null ? null : signedMoney(gross), comparisonRevenue, samePeriodLastYear: comparable, ...(costPeriod && { costPeriod }) },
      ...resourceReports(data, query, policies), aggregates: reportAggregates(metrics, query), orderComposition: orderComposition(data, query), trips: tripReports(data, query),
      missing: [...new Set([...data.missing, ...summary.missing, ...Object.keys(data.coverage).flatMap(key => coverageMissing(data, key as keyof typeof data.coverage))])] });
    if (!supervision) {
      if (!receivables) return output;
      return projectReceivableRows(output, context.access, reference => this.referenceIn(context, reference));
    }
    const contexts = new Map([[context.enterprise.id, context]]);
    return supervisionOutput(output, context.access, async reference => {
      let owner = contexts.get(reference.enterpriseId);
      if (!owner) {
        owner = await this.context(context.store, context.access, reference.enterpriseId);
        await this.authorize(owner, "reporting:read");
        contexts.set(reference.enterpriseId, owner);
      }
      await this.referenceIn(owner, reference);
    });
  }
  preview(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = ReportQuery.parse(input); return this.read(principal, enterpriseId, context => this.output(context, [enterpriseId], query));
  }
  /** T41在已核运营事务复用原期间算法；企业集合来自原权威，不借政府范围、不保存另一份报告。 */
  async previewOperationsIn(store: ReportingStore, access: ReportingAccess, principal: CorePrincipal, enterpriseIds: readonly string[], input: unknown) {
    const query = ReportQuery.parse(input);
    if (principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId)
      throw new MultimodalError("denied", "当前运营主体与原报表事务不符");
    if (!enterpriseIds.length || enterpriseIds.length > 1000 || new Set(enterpriseIds).size !== enterpriseIds.length) reportingConflict("原运营统计企业集合为空、重复或过大");
    assertOperationsEnterprises(access, enterpriseIds);
    let context: Context | undefined;
    for (const enterpriseId of enterpriseIds) {
      const current = await this.context(store, access, enterpriseId); await this.authorize(current, "reporting:read"); context ??= current;
    }
    const result = await this.output(context!, enterpriseIds, query);
    assertOperationsEnterprises(access, enterpriseIds);
    for (const enterpriseId of enterpriseIds) await this.authorize(await this.context(store, access, enterpriseId), "reporting:read");
    return result;
  }
  /** 市级监管以原授权范围为起点。逐条验证业务明细后再计数，首页不返回附件或核验材料。 */
  supervisionInbox(principal: CorePrincipal, input: unknown) {
    const query = SupervisionInboxQuery.parse(input);
    return this.execution.run({ principal, permission: "reporting:read", purpose: "business" }, async (store, access) => {
      if (principal.audience !== "operator" || access.userId !== principal.subjectId || access.tenantId !== principal.tenantId
        || !access.supervisionRead || !access.enterpriseRead || access.dataScope !== "all" || !access.reportingPermissions?.includes("reporting:read"))
        throw new MultimodalError("denied", "政府监管工作台须有当前监管、企业和统计读取权");
      const scope = this.sources.supervisionEnterprises;
      if (!scope) throw new MultimodalError("state_conflict", "缺少原监管企业范围");
      const government = { ...access, operationsRead: false, operationsPermissions: [], operationsEnterpriseIds: [] };
      const ids = (await scope(store, government)).map(id => Id.parse(id)), allowed = new Set(ids);
      if (allowed.size !== ids.length) reportingConflict("监管企业范围重复");
      const counts = { awaiting_reply: 0, awaiting_review: 0, closed: 0 }, rows: SupervisionInbox["rows"] = [];
      const page = new Map<string, { record: SupervisionCase; row: SupervisionInbox["rows"][number]; steps: SupervisionStepIndex[] }>();
      const seen = new Set<string>(), contexts = new Map<string, Context>();
      const selection = supervisionSelection(store, query, this.clock());
      let total = 0;
      for (let offset = 0; ids.length; offset += 100) {
        const batch = await store.reporting.supervisionBatch(ids, offset, { from: query.from, until: query.until });
        if (batch.length > 100) reportingConflict("监管事项分批返回异常");
        for (const { record: value, schedule, issuance, metric } of await selection.batch(batch)) {
          const { enterpriseId, id, revision, state, question, updatedAt } = value;
          const key = JSON.stringify([enterpriseId, id]);
          if (!allowed.has(enterpriseId) || seen.has(key)) reportingConflict("监管事项重复或超出原范围");
          seen.add(key);
          decodeReportingResult({ kind: "supervision_case", value }, access.tenantId, enterpriseId);
          let context = contexts.get(enterpriseId);
          if (!context) {
            context = await this.context(store, government, enterpriseId);
            if (context.enterprise.id !== enterpriseId) reportingConflict("原监管企业不一致");
            await this.authorize(context, "reporting:read");
            contexts.set(enterpriseId, context);
          }
          if (!selection.matches(value, schedule, context.enterprise.legalName, issuance?.metric?.metricId)) continue;
          try { await readReportingReferenceIn(context, this.sources, value.reference, "supervision_case"); }
          catch (error) {
            if (error instanceof MultimodalError && (error.code === "denied" || error.code === "not_found")) continue;
            throw error;
          }
          counts[state]++;
          if (query.state && query.state !== state) continue;
          if (total++ >= query.offset && rows.length < query.limit) {
            const row = { enterpriseId, legalName: context.enterprise.legalName, id, revision, state, question, updatedAt,
              ...(schedule && { schedule }), ...(metric && { metric }) };
            rows.push(row);
            if (query.include === "progress") page.set(key, { record: value, row, steps: [] });
          }
        }
        if (batch.length < 100) break;
      }
      if (page.size) {
        for (const step of await store.reporting.supervisionSteps(rows)) {
          const entry = page.get(JSON.stringify([step.enterpriseId, step.caseId]));
          if (!entry) return reportingConflict("监管往返记录越出本页授权范围");
          entry.steps.push(step);
        }
        for (const { row, record, steps } of page.values()) row.progress = supervisionProgress(record, steps);
      }
      await access.revalidate?.();
      const current = await scope(store, government);
      if (current.length !== ids.length || new Set(current).size !== allowed.size || current.some(id => !allowed.has(id)))
        reportingConflict("监管范围已经变化，请重新读取");
      return SupervisionInbox.parse({ tenantId: access.tenantId, userId: access.userId, total, counts, rows });
    });
  }
  supervision(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = ReportQuery.parse(input);
    return this.read(principal, enterpriseId, context => this.supervisionIn(context, query));
  }
  private async supervisionIn(context: Context, query: ReportQuery) {
    if (!context.access.supervisionRead || context.access.dataScope !== "all") throw new MultimodalError("denied", "缺少当前政府全局读取权限");
    const scope = this.sources.supervisionEnterprises;
    if (!scope) throw new MultimodalError("state_conflict", "原政府企业数据范围尚未接入");
    const enterpriseIds = await scope(context.store, context.access);
    if (!enterpriseIds.length) reportingConflict("当前没有可读企业范围");
    if (new Set(enterpriseIds).size !== enterpriseIds.length) reportingConflict("监管统计企业范围重复");
    if (!enterpriseIds.includes(context.enterprise.id)) throw new MultimodalError("denied", "所选企业不在当前监管统计范围");
    for (const id of enterpriseIds) await this.context(context.store, context.access, id);
    const result = await this.output(context, enterpriseIds, query);
    // 发起企业的结束复权不能代替汇总中每个企业及完整监管范围的当前权威。
    const current = await scope(context.store, context.access);
    const currentEnterpriseIds = new Set(current);
    if (current.length !== enterpriseIds.length || enterpriseIds.some(id => !currentEnterpriseIds.has(id)))
      throw new MultimodalError("denied", "政府报表企业读取范围已变化，请重新查询");
    for (const id of enterpriseIds) await this.authorize(await this.context(context.store, context.access, id), "reporting:read");
    return result;
  }
  /** 预览和确认共用签发事务。历史报告只回读原版，实时统计按原截止、范围及当前明细权重新取数。 */
  async supervisionMetricIn(context: Context, principal: CorePrincipal, reference: ReportReference, selection: SupervisionMetricSelection) {
    const { store, access, enterprise } = context;
    await this.authorize(context, "reporting:supervision-note");
    if (principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || reference.enterpriseId !== enterprise.id || access.operationsRead) throw new MultimodalError("denied", "监管指标与当前签发范围不符");
    let output;
    if (selection.origin === "report") {
      const report = await this.readReportIn(store, access, principal, enterprise.id, selection.reportId);
      if (report.id !== selection.reportId || report.revision !== selection.revision)
        throw new MultimodalError("revision_conflict", "原报告版本已变化，请重新选择");
      output = report.output;
    } else {
      output = selection.origin === "supervision" ? await this.supervisionIn(context, selection.query)
        : await this.output(context, [enterprise.id], selection.query);
    }
    const source = supervisionMetricSource(output, selection, reference);
    if (!source) throw new MultimodalError("denied", "原记录不在当前获权的指标组成中");
    // 仅绑定本指标和授权集合。实时生成时间每次不同，签发后也无需向责任企业披露其他企业的组成。
    return { basis: source.basis, fingerprint: requestFingerprint({ metric: source.metric, query: output.query,
      definitionVersion: output.definitionVersion, enterprises: [...output.scope.enterpriseIds].sort() }) };
  }
  periods(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const { includeAmounts, ...query } = PeriodListQuery.parse(input);
    if (query.periodFrom && query.periodUntil && Date.parse(query.periodFrom) >= Date.parse(query.periodUntil))
      reportingConflict("核算期结束时间须晚于开始时间");
    return this.read(principal, enterpriseId, async context => {
      requirePeriodAccess(context);
      if (query.supplementStatus && (context.access.supervisionRead || context.access.operationsRead))
        throw new MultimodalError("denied", "企业内部退补仅限本企业期间资料经办范围查询");
      const page = await context.store.reporting.periods(enterpriseId, query);
      const rows = page.rows.map(row => periodForReader(context, row));
      if (!includeAmounts) return { total: page.total, rows };
      return { total: page.total, rows: rows.map(row => ({ ...row, confirmedAmounts: confirmedPeriodAmounts(row) })) };
    });
  }
  private async periodIn(context: Context, id: string) {
    requirePeriodAccess(context);
    const value = await context.store.reporting.period(context.enterprise.id, id);
    if (!value || value.id !== id || value.enterpriseId !== context.enterprise.id || value.tenantId !== context.access.tenantId)
      throw new MultimodalError("not_found", "期间资料不存在或不可见");
    return value;
  }
  period(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id);
    return this.read(principal, enterpriseId, async context => periodForReader(context, await this.periodIn(context, id)));
  }
  private async checkReplacement(context: Context, draft: Pick<PeriodData, "replacesId" | "from" | "until" | "timeZone">) {
    if (!draft.replacesId) return;
    const original = await this.periodIn(context, draft.replacesId);
    if (original.state !== "confirmed" || !original.confirmedAt || original.from !== draft.from || original.until !== draft.until || original.timeZone !== draft.timeZone)
      reportingConflict("更正须对应同一核算期与业务时区的已确认资料");
    const successors = await context.store.reporting.periods(context.enterprise.id, { replacesId: original.id, state: "confirmed", offset: 0, limit: 1 });
    if (successors.total) reportingConflict("原期间已被替代，请打开后续版本办理");
  }
  returnPeriod(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id);
    const parsed = ReturnPeriodData.parse(input);
    return this.change(principal, enterpriseId, "reporting:period", `period-return:${id}`, parsed, async context => {
      const previous = await this.periodIn(context, id);
      if (previous.revision !== parsed.expectedRevision) throw new MultimodalError("revision_conflict", "期间资料修订已变化");
      if (previous.state !== "draft") reportingConflict("已确认期间只能另建更正版本");
      if (previous.supplement?.reply === null) reportingConflict("本轮尚待补正，请先按原退补意见处理");
      await this.checkReplacement(context, previous);
      const stamp = this.stamp(context, previous);
      const request = { revision: stamp.revision, by: stamp.updatedBy, at: stamp.updatedAt, text: parsed.reason };
      const value = PeriodDataSchema.parse({ ...previous, ...stamp, supplement: { request, reply: null } });
      await context.store.reporting.savePeriod(value, previous.revision);
      return { kind: "period", value };
    });
  }
  savePeriod(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SavePeriodData.parse(input); validateWindow(parsed);
    return this.change(principal, enterpriseId, "reporting:period", "period-save", parsed, async context => {
      const previous = parsed.id ? await context.store.reporting.period(enterpriseId, parsed.id) : undefined;
      if ((previous?.revision ?? 0) !== parsed.expectedRevision || parsed.id && !previous) throw new MultimodalError("revision_conflict", "期间资料修订已变化");
      if (previous?.state === "confirmed") reportingConflict("已确认期间资料不可覆盖，请建立替代版本");
      if (previous && previous.replacesId !== parsed.replacesId) reportingConflict("已保存的草稿不能更换或解除被替代的期间");
      await this.checkReplacement(context, parsed);
      if (new Set(parsed.items.map(value => value.sourceReference)).size !== parsed.items.length) reportingConflict("同一期间来源金额不得重复补入");
      const { operationId: _operation, expectedRevision: _revision, id: _id, supplementReply, ...fields } = parsed;
      const stamp = this.stamp(context, previous);
      // 兼容原保存入口。暂存与实际答复分开，普通保存不能消除待补正状态。
      let supplement = previous?.supplement;
      if (supplementReply !== undefined) {
        if (!supplement || supplement.reply) throw new MultimodalError("state_conflict", "当前草稿没有待回复的退补意见");
        supplement = { request: supplement.request, reply: { revision: stamp.revision, by: stamp.updatedBy, at: stamp.updatedAt, text: supplementReply } };
      }
      const value = PeriodDataSchema.parse({ ...fields, ...stamp, ...(supplement ? { supplement } : {}),
        state: "draft", confirmedBy: null, confirmedAt: null, reconciliation: null });
      await context.store.reporting.savePeriod(value, parsed.expectedRevision); return { kind: "period", value };
    });
  }
  private async periodLedger(context: Context, period: PeriodData, cutoff = this.clock().toISOString()) {
    const enterpriseIds = [period.enterpriseId];
    const query = ReportQuery.parse({ from: period.from, until: period.until, timeZone: period.timeZone,
      cutoff, filter: {}, comparison: null });
    validateQuery(query, this.clock());
    const dataset = await this.dataset(context, enterpriseIds, query);
    const financial = await collectFinancial(financialPagesIn(context, enterpriseIds), enterpriseIds, query, dataset,
      this.costTaxBasis(context, query), this.costPeriods(context, query));
    return { context, query, dataset, financial, period };
  }
  reviewPeriod(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id);
    return this.read(principal, enterpriseId, async context => {
      await this.authorize(context, "reporting:period", true);
      const period = await this.periodIn(context, id);
      if (period.state !== "draft" || period.supplement?.reply === null) reportingConflict("请先保存待确认的期间草稿并完成退补");
      await this.checkReplacement(context, period);
      const { review } = await reviewPeriodLedger(await this.periodLedger(context, period), this.sources.periodObligations);
      await context.access.revalidate?.();
      await this.authorize(await this.context(context.store, context.access, enterpriseId), "reporting:period", true);
      return review;
    });
  }
  confirmPeriod(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ConfirmPeriodData.parse(input);
    return this.change(principal, enterpriseId, "reporting:period", `period-confirm:${id}`, parsed, async context => {
      const previous = await this.periodIn(context, id);
      if (previous.revision !== parsed.expectedRevision) throw new MultimodalError("revision_conflict", "期间资料修订已变化");
      if (previous.state !== "draft") reportingConflict("原期间资料已经确认");
      if (previous.supplement?.reply === null) reportingConflict("请先按退补意见补正资料并提交说明，再核对原账确认");
      const active = activePeriods(await context.store.reporting.confirmedPeriods(enterpriseId)), overlaps = active.filter(value => Date.parse(value.from) < Date.parse(previous.until) && Date.parse(value.until) > Date.parse(previous.from));
      if (overlaps.length && (overlaps.length !== 1 || previous.replacesId !== overlaps[0].id || previous.from !== overlaps[0].from || previous.until !== overlaps[0].until || previous.timeZone !== overlaps[0].timeZone)
        || previous.replacesId && !overlaps.some(value => value.id === previous.replacesId)) reportingConflict("重叠期间须明确替代同一原期间版本，不能重复计入");
      const oldReferences = new Set(active.filter(value => value.id !== previous.replacesId).flatMap(value => value.items.map(item => item.sourceReference)));
      if (previous.items.some(item => oldReferences.has(item.sourceReference) || item.amount !== null && !item.coreExclusionConfirmed)) reportingConflict("补充金额来源重复或尚未核实排除Core已计金额");
      for (const category of PeriodCategory.options) if (!previous.items.some(item => item.category === category)) reportingConflict("六类期间来源须分别填写金额或明确未知，零额也须有确认依据");
      const input = await this.periodLedger(context, previous);
      let reconciliation = input.financial.summary;
      let businessReview: PeriodData["businessReview"];
      // 旧请求和带缺项的期间仍可按原方式确认资料，但不能据此补齐成本。
      if (parsed.reviewFingerprint) {
        const { review, ledger } = await reviewPeriodLedger(input, this.sources.periodObligations);
        if (review.fingerprint !== parsed.reviewFingerprint)
          throw new MultimodalError("revision_conflict", "预检后原合同、费用或成本已变化，请重新核对原账");
        if (!review.missing.length) {
          reconciliation = ledger;
          businessReview = { fingerprint: review.fingerprint, businessCount: review.businessCount };
        }
      }
      await context.access.revalidate?.();
      await this.authorize(await this.context(context.store, context.access, enterpriseId), "reporting:period", true);
      const value = PeriodDataSchema.parse({ ...previous, ...this.stamp(context, previous), state: "confirmed", confirmedBy: context.access.userId,
        confirmedAt: this.clock().toISOString(), reconciliation, ...(businessReview ? { businessReview } : {}), evidence: parsed.evidence });
      await context.store.reporting.savePeriod(value, previous.revision); return { kind: "period", value };
    });
  }
  private async assertReportReferences(context: Context, value: ReportSnapshot) {
    assertReportSnapshotScope(value, context.access.tenantId, context.enterprise.id);
    if (value.output.performance.length) requireInternalPerformance(context.access);
    for (const reference of reportSnapshotReferences(value)) await this.referenceIn(context, reference);
  }
  reports(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const { periodId, ...query } = ReportListQuery.parse(input);
    return this.read(principal, enterpriseId, async context => {
      if (!periodId) return this.reportPage(context, query);
      // 同一核算期可能已更正多次。仅匹配原报告实际引用的确认版本，仍逐条复核整份报告的读取权。
      const period = await this.periodIn(context, periodId);
      if (period.state !== "confirmed" || !period.confirmedAt) reportingConflict("须选择已确认的期间资料查询关联报告");
      const source = reportReference(enterpriseId, "period", period.id, period.revision);
      return this.reportPage(context, query, report => reportSnapshotReferences(report).some(ref => sameReportReference(ref, source)));
    });
  }
  private reportPage(context: Context, query: ReportingQuery, matches?: (value: ReportSnapshot) => boolean) {
    return visibleReportingPage(query,
      page => context.store.reporting.reports(context.enterprise.id, page),
      value => assertReportSnapshotScope(value, context.access.tenantId, context.enterprise.id),
      value => this.assertReportReferences(context, value), matches);
  }
  /** 治理原事项只缩小报告候选，仍按报告所有构成来源复权，并在同一事务内返回可见总数。 */
  async relatedReportsIn(store: ReportingStore, access: ReportingAccess, principal: CorePrincipal, enterpriseId: string,
    query: ReportingQuery, matches: (value: ReportSnapshot) => boolean) {
    const context = await this.authorizeReportIn(store, access, principal, enterpriseId);
    const result = await this.reportPage(context, query, matches);
    await access.revalidate?.();
    await this.authorizeReportIn(store, access, principal, enterpriseId);
    return result;
  }
  saveReport(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveReport.parse(input);
    return this.change(principal, enterpriseId, "reporting:reports", "report-save", parsed, async context => {
      return { kind: "report", value: await this.appendReportIn(context, parsed) };
    });
  }
  private async appendReportIn(context: Context, parsed: ReturnType<typeof SaveReport.parse>, id?: string) {
    const query = ReportQuery.parse({ ...parsed.query, filter: { ...parsed.query.filter, ...(parsed.kind === "overview" ? {} : { mode: parsed.kind }) } });
    const value = ReportSnapshotSchema.parse({ ...this.stamp(context), ...(id ? { id } : {}), kind: parsed.kind, title: parsed.title, query,
      output: await this.output(context, [context.enterprise.id], query), evidence: parsed.evidence });
    await this.assertReportReferences(context, value); await context.store.reporting.appendReport(value); return value;
  }
  /** 原MM20作业的事务参加者；这里只核当前报表权，不另外执行事务或写操作收据。 */
  async authorizeReportIn(store: ReportingStore, access: ReportingAccess, principal: CorePrincipal, enterpriseId: string, write = false) {
    if (principal.audience !== "operator" || principal.subjectId !== access.userId || principal.tenantId !== access.tenantId)
      throw new MultimodalError("denied", "原报告订阅者与当前后台范围不符");
    const context = await this.context(store, access, enterpriseId); await this.authorize(context, write ? "reporting:reports" : "reporting:read", write); return context;
  }
  async saveReportIn(store: ReportingStore, access: ReportingAccess, principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveReport.parse(input), context = await this.authorizeReportIn(store, access, principal, enterpriseId);
    // 订阅原operationId同时定位本次报告，重放只读已保存快照；原操作冲突仍由调用方唯一操作账检查。
    const previous = await store.reporting.report(enterpriseId, parsed.operationId);
    if (previous) {
      const query = ReportQuery.parse({ ...parsed.query, filter: { ...parsed.query.filter, ...(parsed.kind === "overview" ? {} : { mode: parsed.kind }) } });
      if (previous.createdBy !== access.userId || previous.kind !== parsed.kind || previous.title !== parsed.title || previous.evidence !== parsed.evidence
        || JSON.stringify(previous.query) !== JSON.stringify(query)) throw new MultimodalError("operation_conflict", "该原操作已有不同报告快照");
      await this.assertReportReferences(context, previous);
      await this.authorizeReportIn(store, access, principal, enterpriseId); return previous;
    }
    // 原号只回读获权快照；首次生成才要求当前报告保存权及财务岗位。
    await this.authorize(context, "reporting:reports", true);
    return this.appendReportIn(context, parsed, parsed.operationId);
  }
  async readReportIn(store: ReportingStore, access: ReportingAccess, principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id); const context = await this.authorizeReportIn(store, access, principal, enterpriseId), value = await store.reporting.report(enterpriseId, id);
    if (!value) throw new MultimodalError("not_found", "原周期报告尚未持久保存或不可见");
    await this.assertReportReferences(context, value);
    await this.authorizeReportIn(store, access, principal, enterpriseId); return value;
  }
  report(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id); return this.read(principal, enterpriseId, async context => {
      const value = await context.store.reporting.report(enterpriseId, id); if (!value) throw new MultimodalError("not_found", "周期报告不存在");
      await this.assertReportReferences(context, value); return value;
    });
  }
  async export(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id);
    return this.read(principal, enterpriseId, async context => {
      if (context.access.supervisionRead || context.access.operationsRead)
        throw new MultimodalError("denied", "统计查看权不包含企业原报告导出");
      const value = await context.store.reporting.report(enterpriseId, id);
      if (!value) throw new MultimodalError("not_found", "周期报告不存在");
      await this.assertReportReferences(context, value);
      return ReportExportSchema.parse({ fileName: `multimodal-report-${value.id}.json`, mediaType: "application/json", content: JSON.stringify(value, null, 2) });
    });
  }
  /** 同事务原待办在 authorizeReportIn 核权后复用与页面相同的版本和财务来源。 */
  referenceIn(context: Context, reference: ReportReference) {
    return readReportingReferenceIn(context, this.sources, reference);
  }
  reference(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const { caseId, ...reference } = ReportSourceRequest.parse(input);
    return this.read(principal, enterpriseId, context => caseId
      ? this.supervisionCases.sourceIn(context, caseId, reference)
      : this.referenceIn(context, reference));
  }
  saveSupervisionNote(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveSupervisionNote.parse(input);
    return this.change(principal, enterpriseId, "reporting:supervision-note", "supervision-note", parsed, async context => {
      const fact = await this.referenceIn(context, parsed.reference);
      if (parsed.previousId && !fact.notes.some(value => value.id === parsed.previousId)) reportingConflict("更正意见须关联同一原业务监管记录");
      const value = SupervisionNoteSchema.parse({ ...this.stamp(context), reference: parsed.reference, sourceVersion: fact.sourceVersion, text: parsed.text,
        evidence: parsed.evidence, previousId: parsed.previousId }); await context.store.reporting.appendNote(value); return { kind: "supervision_note", value };
    });
  }
  async assertReceipt(store: ReportingStore, access: ReportingAccess, receipt: ReportingStoredReceipt) {
    const result = decodeReportingResult(receipt.reporting, access.tenantId, receipt.enterprise.id);
    if (result) {
      // 根原收据与普通报表读取选择同一当前身份，历史结果不借写入岗位恢复。
      const context = await this.context(store, this.readAccess(access), receipt.enterprise.id); await this.authorize(context, "reporting:read");
      if (result.kind === "period") {
        requirePeriodAccess(context);
        if (result.value.supplement && (access.operationsRead || access.supervisionRead))
          throw new MultimodalError("denied", "含内部退补意见的收据须由原办理人在本企业范围核对");
      }
      if (result.kind === "performance_policy" || result.kind === "performance_review") requireInternalPerformance(context.access);
      if (result.kind === "report") await this.assertReportReferences(context, result.value);
      if (result.kind === "supervision_case") await readReportingReferenceIn(context, this.sources, result.value.reference, "supervision_case");
      if (result.kind === "supervision_reminder") {
        const record = await store.reporting.supervisionCase(context.enterprise.id, result.value.caseId);
        if (!record || record.revision < result.value.caseRevision || result.value.updatedBy !== receipt.actorId)
          throw new MultimodalError("state_conflict", "催办收据的原要求或签发人不可用");
        await readReportingReferenceIn(context, this.sources, record.reference, "supervision_case");
      }
      if (result.kind === "supervision_reply_work") {
        // 内部原件只回给仍具本企业答复资格的原经办人。取得监管、运营或普通报表读权均不能恢复草稿。
        await assertReplyHandler(context);
        const work = result.value;
        if (receipt.actorId !== access.userId || work.updatedBy !== access.userId) throw new MultimodalError("denied", "原经办收据不属于当前账号");
        const record = await store.reporting.supervisionCase(context.enterprise.id, work.caseId);
        if (!record || record.revision < work.caseRevision) throw new MultimodalError("state_conflict", "原说明事项或轮次不可用");
        await readReportingReferenceIn(context, this.sources, record.reference, "supervision_case");
        if (work.draft) await checkReplyMaterial({ sources: this.sources, reference: (scope, reference) => this.referenceIn(scope, reference) }, context, work.draft);
      }
      if (result.kind === "supervision_note") await this.referenceIn(context, result.value.reference);
      if (result.kind === "performance_review") for (const reference of result.value.snapshot.references) await this.referenceIn(context, reference);
      await this.authorize(await this.context(store, this.readAccess(access), receipt.enterprise.id), "reporting:read");
    }
  }
}
