/** 子域绑定原执行器、Native及已注册仓储；蓝票／结单消费者只追加原费用的争议约束。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { financeContext } from "../../finance-sources";
import { multimodalNative } from "../../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { InvoiceContext, InvoiceContextRunner } from "../../invoices/context";
import type { InvoiceChangeParticipant } from "../../invoices/ports";
import { invoiceHeld } from "../../invoices/ledger";
import { readInvoiceChargeIn } from "../../invoices/read-authority";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementExecution, SettlementSources } from "../ports";
import { moneyCents } from "../ledger";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import { createStatementDisputeService, type StatementDisputeService } from "./service";
import type { StatementDisputeContext, StatementDisputeOptions, StatementDisputeRepository } from "./ports";
import { createStatementDisputeInvoiceChanges, type StatementDisputeInvoiceReader } from "./invoice-changes";
import { readStatementDisputeExposureIn, statementDisputeInvoiceLimit } from "./exposure";

export interface StatementDisputeModuleContext {
  execution: MultimodalExecution; settlementRunner: SettlementContextRunner; invoiceRunner: InvoiceContextRunner;
  statementDisputeChangedIn?: StatementDisputeOptions["changedIn"];
}
export interface StatementDisputeModuleServices {
  statementDisputes: StatementDisputeService;
  statementDisputeParticipants: {
    invoiceExposureIn: StatementDisputeInvoiceReader;
    wrapInvoiceChanges(original?: InvoiceChangeParticipant): InvoiceChangeParticipant;
    wrapCloseoutSource(original: SettlementSources["closeout"]): SettlementSources["closeout"];
  };
}
export function createStatementDisputeServices(options: StatementDisputeModuleContext): StatementDisputeModuleServices {
  type Origin = { principal: ReturnType<typeof financeContext>["principal"]; permission: string; write: boolean;
    operationId?: string; action?: string };
  const writes = new WeakMap<object, Origin>();
  const execution: SettlementExecution = {
    run(request, work) {
      return options.execution.run(request, async (store, access) => {
        if (writes.has(store)) throw new MultimodalError("state_conflict", "原逐行对账办理窗口不能重入");
        writes.set(store, { principal: request.principal, permission: request.permission, write: request.write === true });
        try { return await work(store, access); } finally { writes.delete(store); }
      });
    }
  };
  const nativeIn = (context: SettlementContext) => multimodalNative(context.store as MultimodalRepository);
  function repository(context: SettlementContext) {
    nativeIn(context);
    const value = (context.store as typeof context.store & { statementDisputes?: StatementDisputeRepository }).statementDisputes;
    if (!value) throw new MultimodalError("state_conflict", "原Native逐行对账仓储尚未注册"); return value;
  }
  const statementDisputes = createStatementDisputeService({ execution, runner: options.settlementRunner,
    nativeIn, async repositoriesIn(context, native) {
      if (native !== nativeIn(context)) throw new MultimodalError("denied", "逐行对账仓储没有参加相同Native");
      return { native, tenantId: context.access.tenantId, store: context.store, disputes: repository(context) };
    }, async assertWriteIn(context: StatementDisputeContext, native, operation) {
      const origin = writes.get(context.store), principal = financeContext(context.store, context.access).principal;
      const required = operation.action === "apply" ? "settlements:confirm" : "settlements:reconcile";
      if (!origin?.write || native !== nativeIn(context) || origin.principal.subjectId !== principal.subjectId
        || origin.principal.audience !== principal.audience || origin.principal.tenantId !== principal.tenantId
        || origin.permission !== (principal.audience === "client" ? "settlements:self" : required)
        || principal.audience === "client" && operation.action !== "decide"
        || origin.operationId && (origin.operationId !== operation.operationId || origin.action !== operation.action))
        throw new MultimodalError("denied", "逐行对账缺少准确原操作、当前权限及同Native写锁");
      origin.operationId = operation.operationId; origin.action = operation.action;
    }, changedIn: options.statementDisputeChangedIn });

  const invoiceExposureIn: StatementDisputeInvoiceReader = async (context: InvoiceContext, chargeId, excludingRequestId, excludingBookId) => {
    const principal = financeContext(context.store, context.access).principal;
    const settlement: SettlementContext = { store: context.store as MultimodalRepository, access: context.access, enterprise: context.enterprise };
    let charge;
    if (principal.audience === "operator") {
      await options.invoiceRunner.authorize(context, "invoices:read"); charge = await readInvoiceChargeIn(context, options.invoiceRunner.sources, chargeId);
    } else if (principal.audience === "client") {
      charge = await context.store.settlements.charge(context.enterprise.id, chargeId);
      if (!charge || charge.id !== chargeId || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
        || charge.direction !== "receivable" || !context.access.invoicePermissions?.includes("invoices:self"))
        throw new MultimodalError("denied", "客户蓝票差额缺少准确本方费用");
      const member = (await context.store.directory.customerMembers(context.enterprise.id, charge.counterpartyId))
        .find(value => value.active && value.userId === context.access.userId);
      const fact = await options.invoiceRunner.sources.customerBusiness?.(context.store, context.access, context.enterprise.id, charge.counterpartyId, charge.business);
      if (!member || !fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== context.enterprise.id
        || fact.customerId !== charge.counterpartyId || fact.userId !== context.access.userId
        || fact.business.kind !== charge.business.kind || fact.business.id !== charge.business.id)
        throw new MultimodalError("denied", "当前客户无权读取原费用的争议额度");
    } else throw new MultimodalError("denied", "原票据额度读取缺少当前身份");
    const exposure = await readStatementDisputeExposureIn(settlement, repository(settlement), charge!);
    const basis = await options.invoiceRunner.basis(context, chargeId), facts = await options.invoiceRunner.facts(context, chargeId);
    const allocations = facts.allocations.filter(line => line.chargeId === chargeId && line.bookId !== excludingBookId);
    const blue = allocations.filter(line => line.colour === "blue").reduce((sum, line) => sum + moneyCents(line.amounts.gross), 0n);
    const red = allocations.filter(line => line.colour === "red").reduce((sum, line) => sum + moneyCents(line.amounts.gross), 0n);
    const reserved = facts.requests.filter(request => request.id !== excludingRequestId && request.colour === "blue" && invoiceHeld(request))
      .flatMap(request => request.lines).filter(line => line.chargeId === chargeId).reduce((sum, line) => sum + moneyCents(line.amounts.gross), 0n);
    return statementDisputeInvoiceLimit(exposure, basis.eligible.gross, blue - red + reserved);
  };
  const wrapCloseoutSource = (original: SettlementSources["closeout"]): SettlementSources["closeout"] => async (store, access, enterpriseId, business) => {
    const source = await original(store, access, enterpriseId, business); if (!source) return;
    const context = await options.settlementRunner.context(store, access, enterpriseId), disputes = repository(context);
    await options.settlementRunner.authorize(context, "settlements:read");
    const authority = await options.settlementRunner.sources.business?.(store, access, enterpriseId, business);
    if (!authority || authority.tenantId !== access.tenantId || authority.enterpriseId !== enterpriseId
      || authority.business.kind !== business.kind || authority.business.id !== business.id) throw new MultimodalError("denied", "原结单争议来源缺少当前准确业务权威");
    const charges = await store.settlements.businessCharges(enterpriseId, business), facts = [];
    for (const charge of charges) {
      if (charge.tenantId !== access.tenantId || charge.enterpriseId !== enterpriseId || charge.business.kind !== business.kind || charge.business.id !== business.id)
        throw new MultimodalError("denied", "原结单争议费用越出准确业务");
      await assertSettlementReceiptAuthority(context, options.settlementRunner.sources, { kind: "charge", value: charge, adjustment: null, evidence: charge.evidence });
      facts.push(await readStatementDisputeExposureIn(context, disputes, charge));
    }
    if (source.tenantId !== access.tenantId || source.enterpriseId !== enterpriseId || source.business.kind !== business.kind || source.business.id !== business.id
      || source.details && source.details.sourceVersion !== source.sourceVersion) throw new MultimodalError("state_conflict", "原结单来源或明细版本不一致");
    const pending = facts.filter(fact => fact.resolutionPending), sourceVersion = requestFingerprint({ original: source.sourceVersion,
      disputes: [...facts].sort((a, b) => a.chargeId.localeCompare(b.chargeId)) });
    return { ...source, sourceVersion, financialSourceComplete: source.financialSourceComplete && pending.length === 0,
      pendingReview: [...source.pendingReview ?? [], ...pending.map(fact => ({ area: "statement" as const,
        reason: "逐行对账异议尚未关联实际处理结果", source: { kind: "charges" as const, id: fact.chargeId } }))],
      reasons: [...new Set([...source.reasons, ...pending.map(fact => `费用${fact.chargeId}逐行对账尚未关联原账实际处理结果`)])],
      ...(source.details ? { details: { ...source.details, sourceVersion } } : {}) };
  };
  return { statementDisputes, statementDisputeParticipants: { invoiceExposureIn,
    wrapInvoiceChanges: original => createStatementDisputeInvoiceChanges(invoiceExposureIn, original), wrapCloseoutSource } };
}
