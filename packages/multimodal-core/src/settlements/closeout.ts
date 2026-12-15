/** 自营成本守恒分摊及财务结单版本；原账、付款分配及回退变化使旧结清失效，履约仍来自运输事实。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { ProjectCloseoutScope, ProjectCloseoutRow, ProjectCloseoutView, SettlementId } from "./contracts";
import { AllocateDirectCost, BusinessReference, CloseoutAdditionalFee, CloseoutContractFees, CloseoutDetails, closeoutReferenceRows, CloseoutSchema, CloseoutViewSchema, CostAllocationSchema, CreateCloseout, ExportCloseout, SettlementExportSchema, SettlementQuery,
  type Closeout, type CloseoutFinancialBlocker, type CostAllocation } from "./contracts";
import type { SettlementContext, SettlementContextRunner } from "./context";
import { activeRefund, chargeBalance, isNoReceivableCharge, moneyCents, movementBalance, settlementConflict, splitDirectCost } from "./ledger";
import { paymentCloseoutFacts } from "./payment-orders/closeout";
import { readCloseoutCostsIn } from "./closeout-costs";
import { assertClaimMovementAuthority } from "./claim-finance/authority";
import { assertCostReadIn, readCostHistoryIn } from "./cost-reversals/history";
import { netAllocated, signedMoney } from "./ledger";
import type { Charge, CloseoutLineSummary } from "./contracts";
import { readSettlementScopeIn } from "./list-scope/service";
// 一行超收/超付不能抵销另一行欠款。只从当前获权凭据提取票据状态。
function lineSummary(charges: readonly Charge[], balances: Closeout["balances"], details: CloseoutDetails | null) {
  const amounts = new Map(balances.map(row => [row.chargeId, row]));
  const invoices = new Map<string, CloseoutDetails["invoiceObligations"][number]>();
  const active = new Map(charges.filter(row => row.state !== "void").map(row => [row.id, row]));
  for (const row of details?.invoiceObligations ?? []) {
    const charge = active.get(row.chargeId);
    if (!charge || invoices.has(row.chargeId) || (charge.direction === "receivable" ? "outgoing" : "incoming") !== row.direction)
      settlementConflict("结单票据义务与原费用方向不一致或重复");
    invoices.set(row.chargeId, row);
  }
  const groups = new Map<CloseoutLineSummary["kind"], Charge[]>();
  for (const charge of active.values()) {
    const inbound = charge.direction === "receivable";
    const kind = charge.source.kind === "claim" ? (inbound ? "recovery" : "compensation") : (inbound ? "sales" : "procurement");
    const group = groups.get(kind) ?? [];
    group.push(charge); groups.set(kind, group);
  }
  return [...groups].map(([kind, rows]): CloseoutLineSummary => {
    const count = { balanced: 0, outstanding: 0, pending: 0, redRequired: 0, unknown: 0 };
    let confirmed = 0, gross = 0n, settled = 0n, outstanding = 0n, excess = 0n;
    for (const row of rows) {
      if (row.state !== "confirmed") continue;
      const balance = amounts.get(row.id);
      if (!balance) throw new MultimodalError("state_conflict", "已确认费用缺少原余额");
      confirmed++; gross += moneyCents(balance.amounts.gross); settled += moneyCents(balance.settledGross);
      const left = BigInt(balance.outstandingGross.replace(".", ""));
      if (left > 0n) outstanding += left;
      else excess -= left;
      const invoice = invoices.get(row.id);
      if (!invoice || invoice.remainingGross === null) count.unknown++;
      else if (invoice.state === "red_required") count.redRequired++;
      else if (invoice.state === "outstanding") count.outstanding++;
      else if (invoice.state === "balanced" && invoice.remainingGross === "0.00") count.balanced++;
      else if (["request_pending", "difference_pending", "dispute_pending"].includes(invoice.state)) count.pending++;
      else count.unknown++;
    }
    const amount = (value: bigint) => confirmed ? signedMoney(value) : null;
    return { kind, confirmed, draft: rows.filter(r => r.state === "draft").length, gross: amount(gross), settled: amount(settled),
      outstanding: amount(outstanding), excess: amount(excess), invoices: count };
  });
}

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
    const repository = context.store.settlements, enterpriseId = context.enterprise.id, reasons: string[] = [];
    const financialBlockers = new Map<string, CloseoutFinancialBlocker>();
    const block = (reason: string, source: CloseoutFinancialBlocker["source"] = null,
      area: CloseoutFinancialBlocker["area"] = source?.kind === "movements" ? "payment" : "scope") =>
      financialBlockers.set(JSON.stringify([area, reason, source]), { reason, source, area });
    const original = this.runner.sources.closeout ? await this.runner.sources.closeout(context.store, context.access, enterpriseId, business) : undefined;
    if (!original || original.tenantId !== context.access.tenantId || original.enterpriseId !== enterpriseId || original.business.kind !== business.kind || original.business.id !== business.id) settlementConflict("尚未取得原订单或独立服务的结单范围与完整性依据");
    const source = this.runner.sources.invoiceCloseout ? await this.runner.sources.invoiceCloseout(context.store, context.access, enterpriseId, business, original!) : original!;
    if (source.tenantId !== original!.tenantId || source.enterpriseId !== original!.enterpriseId || source.business.kind !== business.kind || source.business.id !== business.id
      || !original!.financialSourceComplete && source.financialSourceComplete || source.fulfillmentComplete !== original!.fulfillmentComplete
      || source.documentsComplete !== original!.documentsComplete || source.invoicesComplete !== original!.invoicesComplete
      || JSON.stringify(source.contractFees) !== JSON.stringify(original!.contractFees)
      || JSON.stringify(source.additionalFees) !== JSON.stringify(original!.additionalFees))
      settlementConflict("票据结单参加者不能改写原业务范围或补造完整性");
    reasons.push(...source!.reasons);
    const details = source!.details ? CloseoutDetails.parse(source!.details) : null;
    const contractFees = source!.contractFees ? CloseoutContractFees.parse(source!.contractFees) : undefined;
    const additionalFees = source!.additionalFees ? CloseoutAdditionalFee.array().nonempty().parse(source!.additionalFees) : undefined;
    if (contractFees && (contractFees.tenantId !== context.access.tenantId || contractFees.enterpriseId !== enterpriseId
      || contractFees.business.kind !== business.kind || contractFees.business.id !== business.id)) settlementConflict("合同收费行与原结单业务不一致");
    if (!details) reasons.push("原数量、单证、异常、票据义务及附件明细尚未接入，结单资料不完整");
    if (details && details.sourceVersion !== source!.sourceVersion) settlementConflict("结单明细与原来源版本不一致");
    if (!original!.financialSourceComplete) block("原合同全部费用、变更及迟来费用的适用范围尚待核实");
    for (const pending of original!.pendingReview ?? []) block(pending.reason, pending.source, pending.area);
    if (contractFees) {
      if (!contractFees.salesRead) block("未能核实原客户接受的报价版本", null, "sales");
      if (contractFees.procurementRead === "unavailable") block("尚未取得本合同的全部委托、接受及取消记录", null, "procurement");
      for (const fee of contractFees.rows) {
        if (["confirmed", "reference_only", "no_receivable", "commission_cancelled", "draft"].includes(fee.state)) continue;
        block(`${fee.name}：${fee.note}`, fee.charge ? { kind: "charges", id: fee.charge.id } : null,
          fee.direction === "payable" ? "procurement" : "sales");
      }
    }
    if (!source!.financialSourceComplete) {
      const invoiceReasons = source.reasons.filter(reason => !original!.reasons.includes(reason));
      for (const reason of invoiceReasons) block(reason, null, "invoice");
      if (original!.financialSourceComplete && !invoiceReasons.length) block("票据结清依据尚待核实", null, "invoice");
    }
    if (source!.fulfillmentComplete !== true) reasons.push(source!.fulfillmentComplete === null ? "履约状态待核" : "履约尚未完成");
    const pendingDocuments = details?.documents.filter(row => row.kind === "delivery"
      ? ["offered", "proxy_pending_verify", "proxy_disputed"].includes(row.state)
      : row.kind === "service_delivery" && ["submitted", "disputed"].includes(row.state)) ?? [];
    const documentsComplete = pendingDocuments.length ? false : source!.documentsComplete;
    if (documentsComplete !== true) reasons.push(pendingDocuments.length ? `有 ${pendingDocuments.length} 份回单待签收、验收或补证`
      : documentsComplete === null ? "必需单证范围待核" : "履约单证待齐");
    // 明确未完成的票据不能被外层的汇总覆盖；票额依据不全时也不能由空余额反推完成。
    const unpaidInvoice = details?.invoiceObligations.some(row => ["outstanding", "red_required", "request_pending", "dispute_pending", "difference_pending"].includes(row.state));
    const invoicesComplete = unpaidInvoice ? false : details?.invoiceObligations.some(row => row.state !== "balanced") ? null : source!.invoicesComplete;
    if (invoicesComplete !== true) reasons.push(invoicesComplete === null ? "全部票据义务范围待核" : "尚有待开、待收或应红冲的票据");
    for (const item of details?.invoiceObligations ?? []) if (item.state === "red_required")
      block(item.direction === "outgoing" ? "原销项已超出有效金额，须核对红冲" : "供应商来票超出有效金额，须核对红冲", { kind: "charges", id: item.chargeId }, "invoice");
    for (const fee of additionalFees ?? []) if (fee.charge?.state !== "confirmed")
      block(`附加费 ${fee.name} 已核准，原费用尚未确认入账`, fee.charge ? { kind: "charges", id: fee.charge.id } : null, "additional");
    const charges = await repository.businessCharges(enterpriseId, business), movements = await repository.businessMovements(enterpriseId, business), costs = await readCloseoutCostsIn(context, this.runner, business);
    if (new Set(charges.map(charge => charge.id)).size !== charges.length || new Set(movements.map(movement => movement.id)).size !== movements.length)
      settlementConflict("结单的原费用或收付款记录存在重复");
    const balances = [], movementBalances = [], movementUses = [], financialFacts: unknown[] = [costs.values];
    if (costs.estimated) reasons.push("自营成本仍含税务暂估，利润尚非最终值");
    for (const charge of charges) {
      if (charge.tenantId !== context.access.tenantId || charge.enterpriseId !== enterpriseId
        || charge.business.kind !== business.kind || charge.business.id !== business.id) settlementConflict("结单费用不属于当前企业及原业务");
      const target = { kind: "charges" as const, id: charge.id };
      const adjustments = await repository.adjustments(enterpriseId, charge.id), revenues = await repository.revenues(enterpriseId, charge.id), allocations = await repository.allocations(enterpriseId, { chargeId: charge.id });
      const refunds = (await Promise.all([...new Set(allocations.map(value => value.movementId))]
        .map(movementId => repository.movementRefunds(enterpriseId, movementId)))).flat();
      const balance = chargeBalance(charge, adjustments, revenues, allocations, refunds), statements = await repository.statementsForCharge(enterpriseId, charge.id);
      balances.push(balance); financialFacts.push(charge, adjustments, revenues, allocations, statements);
      const allocationIds = new Set(allocations.map(value => value.id)), refundReservations = refunds.filter(value =>
        activeRefund(value) && value.allocations.some(line => allocationIds.has(line.allocationId)));
      // 仅受在途退款影响的当前报告增加该依据；无占额时保持原指纹，历史保存版不重算。
      if (refundReservations.length) financialFacts.push({ chargeId: charge.id, refundReservations });
      if (charge.state === "draft") block(`费用${charge.id}尚未确认`, target, charge.source.kind === "claim" ? "claim" : charge.direction === "payable" ? "procurement" : "sales");
      if (charge.noReceivable && (!isNoReceivableCharge(charge) || adjustments.length || revenues.length || allocations.length || statements.length
        || !contractFees?.rows.some(row => row.state === "no_receivable" && row.charge?.id === charge.id && row.charge.revision === charge.revision)))
        block(`费用${charge.id}的无应收核定缺少当前合同及原操作复核，或仍有账务记录待处理`, target);
      if (charge.state === "confirmed") {
        if (balance.outstandingGross !== "0.00") block(`费用${charge.id}待收付或应退余额${balance.outstandingGross}`, target, "payment");
        const valid = statements.filter(value => value.state === "confirmed").flatMap(value => value.lines).filter(value => value.chargeId === charge.id)
          .reduce((sum, value) => sum + moneyCents(value.amount), 0n);
        if (valid !== moneyCents(balance.amounts.gross) || statements.some(value => value.state === "pending" || value.state === "disputed")) block(`费用${charge.id}双边对账尚未一致`, target, "statement");
        if (charge.direction === "payable" && charge.deductibleTax === null) reasons.push(`费用${charge.id}成本税务依据待齐`);
      }
    }
    const chargesById = new Map(charges.map(charge => [charge.id, charge]));
    for (const movement of movements) {
      const target = { kind: "movements" as const, id: movement.id };
      const allocations = await repository.allocations(enterpriseId, { movementId: movement.id }), refunds = await repository.movementRefunds(enterpriseId, movement.id);
      const sourceBound = movement.business?.kind === business.kind && movement.business.id === business.id;
      const relevantAllocations = allocations.filter(value => chargesById.has(value.chargeId));
      if (movement.tenantId !== context.access.tenantId || movement.enterpriseId !== enterpriseId || !sourceBound && !relevantAllocations.length
        || relevantAllocations.some(value => {
          const charge = chargesById.get(value.chargeId)!;
          return charge.counterpartyId !== movement.counterpartyId || charge.direction !== (movement.kind === "receipt" ? "receivable" : "payable");
        })) settlementConflict("结单款项缺少本企业、本合同的原收付及核销关系");
      const balance = movementBalance(movement, allocations, refunds); movementBalances.push(balance);
      if (movement.state === "pending" || movement.state === "unknown") block(`收付款${movement.id}结果待核`, target);
      // 理赔追偿与赔付只沿原债务核实，不能以客户预收身份读取。未处置余额仍按原款项阻断。
      if (movement.claim) {
        await assertClaimMovementAuthority(context, this.runner.sources, movement);
        if (!sourceBound) settlementConflict("原理赔款项不得跨合同核销");
      }
      if (relevantAllocations.some(value => {
        const source = chargesById.get(value.chargeId)!.source;
        return source.kind === "claim" ? source.id !== movement.claim?.id : !!movement.claim;
      })) settlementConflict("理赔款项与原债务费用不一致");
      const purpose = movement.business && !movement.claim ? await this.runner.sources.prepaid?.closeoutMovement(context, movement.id, business) : null;
      if (purpose && (purpose.movementId !== movement.id || purpose.business.kind !== business.kind || purpose.business.id !== business.id
        || purpose.bankAvailableAmount !== balance.availableAmount)) settlementConflict("结单资金用途与原银行余额或本合同不符");
      const disposition = purpose?.contractDispositionFingerprint;
      const crossContract = !movement.business ? [] : sourceBound ? allocations.filter(value => !chargesById.has(value.chargeId)) : relevantAllocations;
      const coveredUses = new Set(purpose?.carryoverAllocationIds);
      if (crossContract.some(value => !disposition || !coveredUses.has(value.originalId ?? value.id)))
        block(`收付款${movement.id}的跨合同核销缺少原结转依据`, target);
      // 整笔银行余额仍供核对。只有本合同原收付或已核实的用途可以给本合同留下余款。
      const undisposed = purpose?.undisposedAmount ?? (sourceBound ? balance.availableAmount : "0.00");
      // 合付只能归集本合同的正反核销；其他合同或无指定用途的余额不转入本合同。
      const allocated = netAllocated(relevantAllocations);
      if (allocated > moneyCents(balance.allocatedAmount)) settlementConflict("本合同净核销超过原凭证已核销金额");
      movementUses.push({ movementId: movement.id, state: movement.state, sourceBound,
        kind: movement.claim ? movement.kind === "receipt" ? "recovery" : "compensation" : movement.kind,
        allocated: movement.state === "confirmed" ? signedMoney(allocated) : null,
        undisposed: movement.state === "confirmed" && sourceBound ? undisposed : null });
      if (undisposed !== "0.00") block(`${movement.claim ? "理赔款" : "收付款"}${movement.id}仍有未处置余额${undisposed}`, target, movement.claim ? "claim" : "payment");
      const relevantIds = new Set(relevantAllocations.map(value => value.id));
      const relevantRefunds = refunds.filter(refund => sourceBound && moneyCents(refund.unallocatedAmount) > 0n
        || refund.allocations.some(line => relevantIds.has(line.allocationId)));
      if (relevantRefunds.some(value => activeRefund(value) || value.state === "draft")) block(`收付款${movement.id}存在本合同未处理退款`, target, "refund");
      if (!sourceBound || disposition) financialFacts.push({ movement, allocations: relevantAllocations, refunds: relevantRefunds, undisposed, disposition });
      else {
        // 没有跨合同用途的原款项保持原指纹与历史核对口径。
        financialFacts.push(movement, allocations, refunds);
        if (purpose) financialFacts.push(purpose);
      }
    }
    const payment = await paymentCloseoutFacts(context, business, charges, movements);
    for (const reason of payment.financialBlockers) block(reason, null, "payment");
    if (payment.facts.length) financialFacts.push(payment.facts);
    // 同一附加费核准和入账版本已进入原 sourceVersion；增加可读明细不应重新打开未变化的旧报告。
    const { additionalFees: _additionalFees, pendingReview: _pendingReview, ...fingerprintSource } = source;
    if (fingerprintSource.details) fingerprintSource.details = { ...fingerprintSource.details, ...closeoutReferenceRows(fingerprintSource.details) };
    const fingerprint = createHash("sha256").update(JSON.stringify({ source: fingerprintSource, financialFacts })).digest("hex");

    const blockers = [...financialBlockers.values()];
    return { business, fulfillmentComplete: source!.fulfillmentComplete, documentsComplete, invoicesComplete,
      lineSummary: lineSummary(charges, balances, details), movementUses,
      details, ...(contractFees ? { contractFees } : {}), ...(additionalFees ? { additionalFees } : {}),
      reasons: [...new Set([...reasons, ...blockers.map(item => item.reason)])], balances, movements: movementBalances, sourceFingerprint: fingerprint, financialBlockers: blockers };
  }
  get(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const business = BusinessReference.parse(input);
    return this.runner.read(principal, enterpriseId, async context => {
      const view = await this.viewIn(context, business);
      await this.finish(context);
      return view;
    });
  }
  /** 逐合同沿原报告重算，不复制财务状态；项目协调授权不能代替本企业结单读权。 */
  project(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const projectId = SettlementId.parse(input);
    return this.runner.read(principal, enterpriseId, async context => {
      const scopeIn = this.runner.sources.projectCloseoutScopeIn;
      if (!scopeIn) return settlementConflict("尚未接入项目合同来源");
      const scope = ProjectCloseoutScope.parse(await scopeIn(context, projectId));
      if (scope.tenantId !== context.access.tenantId || scope.enterpriseId !== enterpriseId || scope.projectId !== projectId
        || new Set(scope.contracts.map(item => item.orderId)).size !== scope.contracts.length)
        throw new MultimodalError("denied", "项目结单范围与本企业合同不符");
      const contracts = [];
      for (const item of scope.contracts) {
        const view = await this.viewIn(context, { kind: "transport", id: item.orderId }, true);
        const { fulfillmentComplete, documentsComplete, invoicesComplete, financialState, contractFees } = view.current;
        const latest = view.history[0];
        if (contractFees && contractFees.orderRevision !== item.orderRevision)
          throw new MultimodalError("revision_conflict", "项目合同修订已变化，请重新核对");
        contracts.push(ProjectCloseoutRow.parse({ ...item, report: { fulfillmentComplete, documentsComplete, invoicesComplete, financialState },
          latest: latest ? { id: latest.id, version: latest.version } : null, originalReportChanged: view.originalReportChanged,
          financialReview: view.financialReview, lineSummary: view.lineSummary }));
      }
      await context.access.revalidate?.();
      await this.finish(context);
      const current = ProjectCloseoutScope.parse(await scopeIn(context, projectId));
      if (JSON.stringify(scope) !== JSON.stringify(current)) throw new MultimodalError("revision_conflict", "项目合同范围已变化，请重新核对");
      return ProjectCloseoutView.parse({ ...scope, contracts });
    });
  }
  private async viewIn(context: SettlementContext, business: BusinessReference, summaryOnly = false) {
      const enterpriseId = context.enterprise.id;
      const current = await this.current(context, business), history = await context.store.settlements.closeouts(enterpriseId, business), latest = history[0];
      const originalReportChanged = Boolean(latest && latest.sourceFingerprint !== current.sourceFingerprint);
      // 保存阶段报告不能撤销正式结清，也不能替代发生变化后的重新确认。
      const confirmed = history.find(value => value.financialState === "settled");
      const financialState = confirmed?.sourceFingerprint === current.sourceFingerprint && !current.financialBlockers.length ? "settled" : "open";
      const reopened = Boolean(confirmed && financialState === "open");
      const { financialBlockers: _blockers, lineSummary: summary, movementUses, ...facts } = current;
      const report = CloseoutSchema.parse({ ...this.runner.stamp(context), ...facts, id: latest?.id ?? business.id, revision: latest?.revision ?? 1,
        version: latest?.version ?? 1, financialState,
        evidence: reopened ? "原财务结清依据已变化，须重新核对；原报告仍保留" : originalReportChanged ? "原报告依据已变化，须核对当前业务账"
          : "按当前原业务账读取，保存报告须另行确认" });
      const visible = summaryOnly ? history.filter(value => value === latest || value === confirmed) : history;
      for (const value of [report, ...visible]) {
        if (value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId || value.business.id !== business.id || value.business.kind !== business.kind)
          throw new MultimodalError("denied", "结单历史与本企业原合同不一致");
        await this.runner.assertCloseout(context, value);
      }
      return CloseoutViewSchema.parse({ current: report, history: visible, originalReportChanged, lineSummary: summary, movementUses, financialReview: {
        state: reopened ? "reopened" : confirmed ? "settled" : "unconfirmed",
        lastConfirmed: confirmed ? { reportId: confirmed.id, version: confirmed.version } : null, blockers: current.financialBlockers
      } });
  }
  create(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = CreateCloseout.parse(input);
    return this.runner.change(principal, enterpriseId, "settlements:close", "closeout-create", parsed, async context => {
      const current = await this.current(context, parsed.business), latest = (await context.store.settlements.closeouts(enterpriseId, parsed.business))[0];
      if (parsed.confirmFinancialSettlement && !parsed.sourceFingerprint)
        throw new MultimodalError("revision_conflict", "确认财务结清须先读取并核对当前报告依据");
      if (parsed.sourceFingerprint !== undefined && parsed.sourceFingerprint !== current.sourceFingerprint)
        throw new MultimodalError("revision_conflict", "结单原账或履约票据依据已变化，请保留输入并重新核对当前报告");
      if (parsed.confirmFinancialSettlement && current.financialBlockers.length) settlementConflict([...new Set(current.financialBlockers.map(item => item.reason))].join("；"));
      if ((latest?.version ?? 0) >= Number.MAX_SAFE_INTEGER) settlementConflict("结单版本序号已达上限");
      const { financialBlockers: _blockers, lineSummary: _summary, movementUses: _movementUses, ...facts } = current;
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
      content: JSON.stringify({ documentType: "业务结单报告", generatedBy: enterpriseId, savedSnapshot: Boolean(parsed.reportId), originalReportChanged: view?.originalReportChanged ?? null,
        ...(view?.financialReview ? { financialReview: view.financialReview } : {}), report: value }, null, 2) });
  }
}
