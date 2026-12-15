/** 自营成本守恒分摊及财务结单版本；当前原账变化使旧结清状态失效，履约状态仍来自运输事实。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AllocateDirectCost, BusinessReference, CloseoutDetails, CloseoutSchema, CloseoutViewSchema, CostAllocationSchema, CreateCloseout, ExportCloseout, SettlementExportSchema, SettlementQuery,
  type Closeout, type CostAllocation } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import { activeRefund, chargeBalance, moneyCents, movementBalance, settlementConflict, splitDirectCost } from "./ledger";
export class SettlementCloseoutService {
  constructor(private readonly runner: SettlementContextRunner) {}
  costs(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, ({ store }) => store.settlements.costs(enterpriseId, query));
  }
  allocateCost(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = AllocateDirectCost.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:cost", "direct-cost-allocate", parsed, async context => {
      const existing = await context.store.settlements.costBySource(enterpriseId, parsed.sourceId);
      if (existing) {
        if (existing.amount !== parsed.amount || existing.category !== parsed.category || existing.taxStatus !== parsed.taxStatus || existing.basis !== parsed.basis
          || existing.replacesId !== parsed.replacesId || JSON.stringify(existing.items) !== JSON.stringify(parsed.items) || existing.remainderBusinessId !== parsed.remainderBusinessId || existing.occurredAt !== parsed.occurredAt) settlementConflict("同一自营成本已经按不同依据分摊，不能重复计成本");
        return { kind: "cost", value: existing };
      }
      if (!this.runner.sources.directCost) settlementConflict("尚未接入真实自营成本及原分摊计量依据");
      const source = await this.runner.sources.directCost!(context.store, context.access, enterpriseId, parsed.sourceId);
      if (!source || source.tenantId !== context.access.tenantId || source.enterpriseId !== enterpriseId || source.sourceId !== parsed.sourceId || source.amount !== parsed.amount
        || source.category !== parsed.category || source.occurredAt !== parsed.occurredAt || source.basis !== parsed.basis || source.taxStatus !== parsed.taxStatus
        || JSON.stringify(source.items) !== JSON.stringify(parsed.items)) settlementConflict("自营成本金额、税务或原计量依据尚未核实");
      const previous = parsed.replacesId ? await context.store.settlements.cost(enterpriseId, parsed.replacesId) : undefined;
      if (parsed.replacesId && (!previous || previous.id === parsed.sourceId || await context.store.settlements.costReplacement(enterpriseId, previous.id))) settlementConflict("原成本不存在或已被其他核实版本替代");
      if ((source!.replacesSourceId ?? null) !== (previous?.sourceId ?? null)) settlementConflict("原成本来源未确认本次更正关系，不能按当前输入任意替代成本");
      for (const item of parsed.items) {
        const business = this.runner.sources.business ? await this.runner.sources.business(context.store, context.access, enterpriseId, item.business) : undefined;
        if (!business || business.tenantId !== context.access.tenantId || business.enterpriseId !== enterpriseId || business.business.kind !== item.business.kind || business.business.id !== item.business.id)
          settlementConflict("成本分摊目标须为本企业当前获权原业务");
      }
      const { operationId: _operationId, ...fields } = parsed;
      const value = CostAllocationSchema.parse({ ...fields, ...this.runner.stamp(context), state: "confirmed", allocations: splitDirectCost(parsed) });
      await context.store.settlements.appendCost(value); return { kind: "cost", value };
    });
  }
  private async current(context: SettlementContext, business: BusinessReference) {
    const repository = context.store.settlements, enterpriseId = context.enterprise.id, reasons: string[] = [], financialBlockers: string[] = [];
    const source = this.runner.sources.closeout ? await this.runner.sources.closeout(context.store, context.access, enterpriseId, business) : undefined;
    if (!source || source.tenantId !== context.access.tenantId || source.enterpriseId !== enterpriseId || source.business.kind !== business.kind || source.business.id !== business.id) settlementConflict("尚未取得原订单或独立服务的结单范围与完整性依据");
    reasons.push(...source!.reasons);
    const details = source!.details ? CloseoutDetails.parse(source!.details) : null;
    if (!details) reasons.push("原数量、单证、异常、票据义务及附件明细尚未接入，结单资料不完整");
    if (details && details.sourceVersion !== source!.sourceVersion) settlementConflict("结单明细与原来源版本不一致");
    if (!source!.financialSourceComplete) financialBlockers.push("原业务实际应收应付及迟来费用尚未确认齐备");
    if (source!.fulfillmentComplete !== true) reasons.push(source!.fulfillmentComplete === null ? "履约状态待核" : "履约尚未完成");
    if (source!.documentsComplete !== true) reasons.push("履约单证待齐");
    if (source!.invoicesComplete !== true) reasons.push(source!.invoicesComplete === null ? "票据状态待核，未消除原开票义务" : "尚有未开销项或未收供应商票，保留后续义务");
    const charges = await repository.businessCharges(enterpriseId, business), movements = await repository.businessMovements(enterpriseId, business), costs = await repository.businessCosts(enterpriseId, business);
    const balances = [], movementBalances = [], financialFacts: unknown[] = [costs];
    if (costs.some(value => value.taxStatus === "estimated")) reasons.push("自营成本仍含税务暂估，利润尚非最终值");
    for (const charge of charges) {
      const adjustments = await repository.adjustments(enterpriseId, charge.id), revenues = await repository.revenues(enterpriseId, charge.id), allocations = await repository.allocations(enterpriseId, { chargeId: charge.id });
      const balance = chargeBalance(charge, adjustments, revenues, allocations), statements = await repository.statementsForCharge(enterpriseId, charge.id);
      balances.push(balance); financialFacts.push(charge, adjustments, revenues, allocations, statements);
      if (charge.state === "draft") financialBlockers.push(`费用${charge.id}尚未确认`);
      if (charge.state === "confirmed") {
        if (balance.outstandingGross !== "0.00") financialBlockers.push(`费用${charge.id}待收付或应退余额${balance.outstandingGross}`);
        const valid = statements.filter(value => value.state === "confirmed").flatMap(value => value.lines).filter(value => value.chargeId === charge.id)
          .reduce((sum, value) => sum + moneyCents(value.amount), 0n);
        if (valid !== moneyCents(balance.amounts.gross) || statements.some(value => value.state === "pending" || value.state === "disputed")) financialBlockers.push(`费用${charge.id}双边对账尚未一致`);
        if (charge.direction === "payable" && charge.deductibleTax === null) reasons.push(`费用${charge.id}成本税务依据待齐`);
      }
    }
    for (const movement of movements) {
      const allocations = await repository.allocations(enterpriseId, { movementId: movement.id }), refunds = await repository.movementRefunds(enterpriseId, movement.id);
      const balance = movementBalance(movement, allocations, refunds); movementBalances.push(balance); financialFacts.push(movement, allocations, refunds);
      if (movement.state === "pending" || movement.state === "unknown") financialBlockers.push(`收付款${movement.id}结果待核`);
      if (balance.availableAmount !== "0.00") financialBlockers.push(`收付款${movement.id}仍有预收预付未分配余额${balance.availableAmount}`);
      if (refunds.some(value => activeRefund(value) || value.state === "draft")) financialBlockers.push(`收付款${movement.id}存在未处理退款`);
    }
    const fingerprint = createHash("sha256").update(JSON.stringify({ source, financialFacts })).digest("hex");
    return { business, fulfillmentComplete: source!.fulfillmentComplete, documentsComplete: source!.documentsComplete, invoicesComplete: source!.invoicesComplete,
      details, reasons: [...new Set([...reasons, ...financialBlockers])], balances, movements: movementBalances, sourceFingerprint: fingerprint, financialBlockers };
  }
  get(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const business = BusinessReference.parse(input);
    return this.runner.read(principal, enterpriseId, async context => {
      const current = await this.current(context, business), history = await context.store.settlements.closeouts(enterpriseId, business), latest = history[0];
      const originalReportChanged = Boolean(latest && latest.sourceFingerprint !== current.sourceFingerprint);
      const { financialBlockers: _blockers, ...facts } = current;
      const report = CloseoutSchema.parse({ ...this.runner.stamp(context), ...facts, id: latest?.id ?? business.id, revision: latest?.revision ?? 1,
        version: latest?.version ?? 1, financialState: latest?.financialState === "settled" && !originalReportChanged && !current.financialBlockers.length ? "settled" : "open",
        evidence: originalReportChanged ? "原账或履约票据依据已变化，财务结清重新待处理；原报告仍保留" : "按当前原业务账读取，保存报告须另行确认" });
      for (const value of [report, ...history]) await this.runner.assertCloseout(context, value);
      return CloseoutViewSchema.parse({ current: report, history, originalReportChanged });
    });
  }
  create(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = CreateCloseout.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:close", "closeout-create", parsed, async context => {
      const current = await this.current(context, parsed.business), latest = (await context.store.settlements.closeouts(enterpriseId, parsed.business))[0];
      if (parsed.confirmFinancialSettlement && current.financialBlockers.length) settlementConflict(current.financialBlockers.join("；"));
      if ((latest?.version ?? 0) >= Number.MAX_SAFE_INTEGER) settlementConflict("结单版本序号已达上限");
      const { financialBlockers: _blockers, ...facts } = current;
      const value = CloseoutSchema.parse({ ...this.runner.stamp(context), ...facts, version: (latest?.version ?? 0) + 1,
        financialState: parsed.confirmFinancialSettlement ? "settled" : "open", evidence: parsed.evidence });
      await context.store.settlements.appendCloseout(value); return { kind: "closeout", value };
    });
  }
  async export(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = ExportCloseout.parse(input), business = { kind: parsed.kind, id: parsed.id };
    const view = parsed.reportId ? undefined : await this.get(principal, enterpriseId, business);
    const value = parsed.reportId ? await this.runner.read(principal, enterpriseId, async context => {
      const original = (await context.store.settlements.closeouts(enterpriseId, business)).find(item => item.id === parsed.reportId);
      if (original) await this.runner.assertCloseout(context, original); return original;
    }) : view!.current;
    if (!value) settlementConflict("原保存结单版本不存在或不可见");
    return SettlementExportSchema.parse({ fileName: `multimodal-closeout-${value!.id}.json`, mediaType: "application/json",
      content: JSON.stringify({ documentType: "业务结单报告", generatedBy: enterpriseId, savedSnapshot: Boolean(parsed.reportId), originalReportChanged: view?.originalReportChanged ?? null, report: value }, null, 2) });
  }
}
