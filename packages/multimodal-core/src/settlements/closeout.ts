/** 自营成本守恒分摊及财务结单版本；原账、付款分配及回退变化使旧结清失效，履约仍来自运输事实。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { AllocateDirectCost, BusinessReference, CloseoutContractFees, CloseoutDetails, CloseoutSchema, CloseoutViewSchema, CostAllocationSchema, CreateCloseout, ExportCloseout, SettlementExportSchema, SettlementQuery,
  type Closeout, type CostAllocation } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import { activeRefund, chargeBalance, moneyCents, movementBalance, settlementConflict, splitDirectCost } from "./ledger";
import { paymentCloseoutFacts } from "./payment-orders/closeout";
import { readCloseoutCostsIn } from "./closeout-costs";
import { assertCostReadIn, readCostHistoryIn } from "./cost-reversals/history";
import { readSettlementScopeIn } from "./list-scope/service";
export class SettlementCloseoutService {
  constructor(private readonly runner: SettlementContextRunner) {}
  private async finish(context: SettlementContext, write = false) {
    const current = await this.runner.context(context.store, context.access, context.enterprise.id);
    await this.runner.authorize(current, write ? "settlements:close" : "settlements:read", write);
  }
  costs(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = SettlementQuery.parse(input); return this.runner.read(principal, enterpriseId, async context => {
      const scope = await readSettlementScopeIn(context, this.runner.sources), page = await context.store.settlements.costs(enterpriseId, query, scope);
      for (const value of page.rows) await assertCostReadIn(context, this.runner, value);
      const currentScope = await readSettlementScopeIn(context, this.runner.sources);
      if (JSON.stringify(currentScope) !== JSON.stringify(scope))
        throw new MultimodalError("revision_conflict", "成本列表的原业务范围已变化，请重新读取");
      await this.finish(context); return page;
    });
  }
  allocateCost(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = AllocateDirectCost.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:cost", "direct-cost-allocate", parsed, async context => {
      const existing = await context.store.settlements.costBySource(enterpriseId, parsed.sourceId);
      if (existing) {
        await assertCostReadIn(context, this.runner, existing);
        if (existing.sourceId !== parsed.sourceId) settlementConflict("已有成本的原来源索引与记录不一致");
        if (existing.amount !== parsed.amount || existing.category !== parsed.category || existing.taxStatus !== parsed.taxStatus || existing.basis !== parsed.basis
          || existing.replacesId !== parsed.replacesId || JSON.stringify(existing.items) !== JSON.stringify(parsed.items) || existing.remainderBusinessId !== parsed.remainderBusinessId || existing.occurredAt !== parsed.occurredAt) settlementConflict("同一自营成本已经按不同依据分摊，不能重复计成本");
        return { kind: "cost", value: existing };
      }
      if (!this.runner.sources.directCost) settlementConflict("尚未接入真实自营成本及原分摊计量依据");
      const source = await this.runner.sources.directCost!(context.store, context.access, enterpriseId, parsed.sourceId);
      if (!source || source.tenantId !== context.access.tenantId || source.enterpriseId !== enterpriseId || source.sourceId !== parsed.sourceId || source.amount !== parsed.amount
        || source.category !== parsed.category || source.occurredAt !== parsed.occurredAt || source.basis !== parsed.basis || source.taxStatus !== parsed.taxStatus
        || JSON.stringify(source.items) !== JSON.stringify(parsed.items) || source.remainderBusinessId !== parsed.remainderBusinessId)
        settlementConflict("自营成本金额、税务、原计量依据或尾差归属尚未核实");
      const previous = parsed.replacesId ? await context.store.settlements.cost(enterpriseId, parsed.replacesId) : undefined;
      if (parsed.replacesId && (!previous || previous.id === parsed.sourceId || await context.store.settlements.costReplacement(enterpriseId, previous.id))) settlementConflict("原成本不存在或已被其他核实版本替代");
      if ((source!.replacesSourceId ?? null) !== (previous?.sourceId ?? null)) settlementConflict("原成本来源未确认本次更正关系，不能按当前输入任意替代成本");
      const previousHistory = previous ? await readCostHistoryIn(context, this.runner, previous.id) : [];
      for (const item of parsed.items) {
        const business = this.runner.sources.business ? await this.runner.sources.business(context.store, context.access, enterpriseId, item.business) : undefined;
        if (!business || business.tenantId !== context.access.tenantId || business.enterpriseId !== enterpriseId || business.business.kind !== item.business.kind || business.business.id !== item.business.id)
          settlementConflict("成本分摊目标须为本企业当前获权原业务");
      }
      const { operationId: _operationId, ...fields } = parsed;
      const value = CostAllocationSchema.parse({ ...fields, ...this.runner.stamp(context), state: "confirmed", allocations: splitDirectCost(parsed) });
      await context.store.settlements.appendCost(value);
      // 更正也影响已移出当前分摊的原业务，须保留完整前版范围做末次复权。
      for (const original of previousHistory) await assertCostReadIn(context, this.runner, original);
      await assertCostReadIn(context, this.runner, value);
      const current = await this.runner.context(context.store, context.access, enterpriseId);
      await this.runner.authorize(current, "settlements:cost", true);
      if (!["active", "suspended"].includes(current.enterprise.state)) settlementConflict("企业尚未开通，不能确认实际账务");
      return { kind: "cost", value };
    });
  }
  private async current(context: SettlementContext, business: BusinessReference) {
    const repository = context.store.settlements, enterpriseId = context.enterprise.id, reasons: string[] = [], financialBlockers: string[] = [];
    const original = this.runner.sources.closeout ? await this.runner.sources.closeout(context.store, context.access, enterpriseId, business) : undefined;
    if (!original || original.tenantId !== context.access.tenantId || original.enterpriseId !== enterpriseId || original.business.kind !== business.kind || original.business.id !== business.id) settlementConflict("尚未取得原订单或独立服务的结单范围与完整性依据");
    const source = this.runner.sources.invoiceCloseout ? await this.runner.sources.invoiceCloseout(context.store, context.access, enterpriseId, business, original!) : original!;
    if (source.tenantId !== original!.tenantId || source.enterpriseId !== original!.enterpriseId || source.business.kind !== business.kind || source.business.id !== business.id
      || !original!.financialSourceComplete && source.financialSourceComplete || source.fulfillmentComplete !== original!.fulfillmentComplete
      || source.documentsComplete !== original!.documentsComplete || source.invoicesComplete !== original!.invoicesComplete
      || JSON.stringify(source.contractFees) !== JSON.stringify(original!.contractFees))
      settlementConflict("票据结单参加者不能改写原业务范围或补造完整性");
    reasons.push(...source!.reasons);
    const details = source!.details ? CloseoutDetails.parse(source!.details) : null;
    const contractFees = source!.contractFees ? CloseoutContractFees.parse(source!.contractFees) : undefined;
    if (contractFees && (contractFees.tenantId !== context.access.tenantId || contractFees.enterpriseId !== enterpriseId
      || contractFees.business.kind !== business.kind || contractFees.business.id !== business.id)) settlementConflict("合同收费行与原结单业务不一致");
    if (!details) reasons.push("原数量、单证、异常、票据义务及附件明细尚未接入，结单资料不完整");
    if (details && details.sourceVersion !== source!.sourceVersion) settlementConflict("结单明细与原来源版本不一致");
    if (!source!.financialSourceComplete) {
      financialBlockers.push("原业务实际应收应付及迟来费用尚未确认齐备");
      financialBlockers.push(...source.reasons.filter(reason => !original!.reasons.includes(reason)));
    }
    if (source!.fulfillmentComplete !== true) reasons.push(source!.fulfillmentComplete === null ? "履约状态待核" : "履约尚未完成");
    if (source!.documentsComplete !== true) reasons.push("履约单证待齐");
    if (source!.invoicesComplete !== true) reasons.push(source!.invoicesComplete === null ? "票据状态待核，未消除原开票义务" : "尚有未开销项或未收供应商票，保留后续义务");
    const charges = await repository.businessCharges(enterpriseId, business), movements = await repository.businessMovements(enterpriseId, business), costs = await readCloseoutCostsIn(context, this.runner, business);
    const balances = [], movementBalances = [], financialFacts: unknown[] = [costs.values];
    if (costs.estimated) reasons.push("自营成本仍含税务暂估，利润尚非最终值");
    for (const charge of charges) {
      const adjustments = await repository.adjustments(enterpriseId, charge.id), revenues = await repository.revenues(enterpriseId, charge.id), allocations = await repository.allocations(enterpriseId, { chargeId: charge.id });
      const refunds = (await Promise.all([...new Set(allocations.map(value => value.movementId))]
        .map(movementId => repository.movementRefunds(enterpriseId, movementId)))).flat();
      const balance = chargeBalance(charge, adjustments, revenues, allocations, refunds), statements = await repository.statementsForCharge(enterpriseId, charge.id);
      balances.push(balance); financialFacts.push(charge, adjustments, revenues, allocations, statements);
      const allocationIds = new Set(allocations.map(value => value.id)), refundReservations = refunds.filter(value =>
        activeRefund(value) && value.allocations.some(line => allocationIds.has(line.allocationId)));
      // 仅受在途退款影响的当前报告增加该依据；无占额时保持原指纹，历史保存版不重算。
      if (refundReservations.length) financialFacts.push({ chargeId: charge.id, refundReservations });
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
      const purpose = await this.runner.sources.prepaid?.closeoutMovement(context, movement.id, business);
      if (purpose && (purpose.movementId !== movement.id || purpose.business.kind !== business.kind || purpose.business.id !== business.id
        || purpose.bankAvailableAmount !== balance.availableAmount)) settlementConflict("结单资金用途与原银行余额或本合同不符");
      if (purpose) financialFacts.push(purpose);
      // 银行余额继续展示；已执行结转的用途不再算本合同未处置余款，其他财务门槛仍逐项核验。
      const undisposed = purpose?.undisposedAmount ?? balance.availableAmount;
      if (undisposed !== "0.00") financialBlockers.push(`收付款${movement.id}仍有预收预付未处置余额${undisposed}`);
      const chargeIds = new Set(charges.map(charge => charge.id)), sourceBound = movement.business?.kind === business.kind && movement.business.id === business.id;
      const relevantRefunds = refunds.filter(refund => sourceBound && moneyCents(refund.unallocatedAmount) > 0n
        || refund.allocations.some(line => allocations.some(allocation => allocation.id === line.allocationId && chargeIds.has(allocation.chargeId))));
      if (relevantRefunds.some(value => activeRefund(value) || value.state === "draft")) financialBlockers.push(`收付款${movement.id}存在本合同未处理退款`);
    }
    const payment = await paymentCloseoutFacts(context, business, charges, movements);
    financialBlockers.push(...payment.financialBlockers); if (payment.facts.length) financialFacts.push(payment.facts);
    const fingerprint = createHash("sha256").update(JSON.stringify({ source, financialFacts })).digest("hex");
    return { business, fulfillmentComplete: source!.fulfillmentComplete, documentsComplete: source!.documentsComplete, invoicesComplete: source!.invoicesComplete,
      details, ...(contractFees ? { contractFees } : {}), reasons: [...new Set([...reasons, ...financialBlockers])], balances, movements: movementBalances, sourceFingerprint: fingerprint, financialBlockers };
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
      await this.finish(context);
      return CloseoutViewSchema.parse({ current: report, history, originalReportChanged });
    });
  }
  create(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = CreateCloseout.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:close", "closeout-create", parsed, async context => {
      const current = await this.current(context, parsed.business), latest = (await context.store.settlements.closeouts(enterpriseId, parsed.business))[0];
      if (parsed.sourceFingerprint !== undefined && parsed.sourceFingerprint !== current.sourceFingerprint)
        throw new MultimodalError("revision_conflict", "结单原账或履约票据依据已变化，请保留输入并重新核对当前报告");
      if (parsed.confirmFinancialSettlement && current.financialBlockers.length) settlementConflict(current.financialBlockers.join("；"));
      if ((latest?.version ?? 0) >= Number.MAX_SAFE_INTEGER) settlementConflict("结单版本序号已达上限");
      const { financialBlockers: _blockers, ...facts } = current;
      // 人工证据只补入本次报告；不补造缺失的原明细，也不改变原业务事实指纹或历史版本。
      if (parsed.attachments?.length) {
        if (!facts.details) settlementConflict("原结单明细尚未接入，不能单凭附件生成结单资料");
        const attachments = new Map(facts.details!.attachments.map(item => [item.attachmentId, item]));
        for (const attachment of parsed.attachments) {
          const previous = attachments.get(attachment.attachmentId);
          if (previous && previous.fileName !== attachment.fileName) settlementConflict("同一结单原文件的名称不一致，请重新核对");
          attachments.set(attachment.attachmentId, attachment);
        }
        facts.details = CloseoutDetails.parse({ ...facts.details, attachments: [...attachments.values()] });
      }
      const value = CloseoutSchema.parse({ ...this.runner.stamp(context), ...facts, version: (latest?.version ?? 0) + 1,
        financialState: parsed.confirmFinancialSettlement ? "settled" : "open", evidence: parsed.evidence });
      await this.runner.assertCloseout(context, value, true);
      await this.finish(context, true);
      await context.store.settlements.appendCloseout(value);
      await this.finish(context, true); return { kind: "closeout", value };
    });
  }
  async export(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = ExportCloseout.parse(input), business = { kind: parsed.kind, id: parsed.id };
    const view = parsed.reportId ? undefined : await this.get(principal, enterpriseId, business);
    const value = parsed.reportId ? await this.runner.read(principal, enterpriseId, async context => {
      const original = (await context.store.settlements.closeouts(enterpriseId, business)).find(item => item.id === parsed.reportId);
      if (original) await this.runner.assertCloseout(context, original);
      await this.finish(context); return original;
    }) : view!.current;
    if (!value) settlementConflict("原保存结单版本不存在或不可见");
    return SettlementExportSchema.parse({ fileName: `multimodal-closeout-${value!.id}.json`, mediaType: "application/json",
      content: JSON.stringify({ documentType: "业务结单报告", generatedBy: enterpriseId, savedSnapshot: Boolean(parsed.reportId), originalReportChanged: view?.originalReportChanged ?? null, report: value }, null, 2) });
  }
}
