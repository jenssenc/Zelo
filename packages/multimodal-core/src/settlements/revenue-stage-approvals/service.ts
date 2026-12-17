/** 普通财务核准阶段净额及同 Native 履约来源；收入、收款、开票仍分别由原服务办理。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { ChargeAdjustmentSchema, ChargeSchema, RevenueRecognitionSchema, SettlementId, type Charge } from "../contracts";
import type { SettlementContext } from "../context";
import { chargeAmounts, moneyCents, positiveMoney, revenueNet, settlementConflict } from "../ledger";
import type { SettlementAccess, SettlementSources, SettlementStore } from "../ports";
import { RevenuePerformanceBasis } from "../revenue-performance/contracts";
import { ConfirmRevenueStageApproval, RevenueStageApproval, RevenueStageApprovalReceipt, RevenueStageApprovalView, StoredRevenueStageApprovalReceipt, hasValidRevenueStageRevision } from "./contracts";
import { assertRevenueStageChargeIn, revenueStageNodesIn } from "./original";
import type { RevenueStageApprovalOptions, RevenueStageApprovalRecords } from "./ports";

const denied = (): never => { throw new MultimodalError("denied", "当前主体不可读取或核准该阶段收入依据"); };

export class RevenueStageApprovalService {
  constructor(private readonly options: RevenueStageApprovalOptions) {}
  private actor(principal: CorePrincipal, access: SettlementAccess) {
    if (principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId
      || access.operationsRead || access.supervisionRead) return denied();
  }
  private async join(context: SettlementContext) {
    const native = this.options.nativeIn(context), joined = await this.options.repositoriesIn(context, native);
    if (!Object.is(joined.native, native) || !Object.is(joined.store, context.store) || joined.tenantId !== context.access.tenantId) return denied();
    return joined;
  }
  private run<T>(principal: CorePrincipal, enterpriseId: string, write: boolean, work: (context: SettlementContext) => Promise<T>, original = false) {
    SettlementId.parse(enterpriseId);
    if (principal.audience !== "operator") return denied();
    const permission = write ? "settlements:revenue" : "settlements:read";
    return this.options.execution.run({ principal, permission, write, startsNewBusiness: false, purpose: original ? "original_receipt" : "business" }, async (store, access) => {
      this.actor(principal, access);
      const context = await this.options.runner.context(store, access, enterpriseId);
      await this.options.runner.authorize(context, permission, write);
      return work(context);
    });
  }
  private async charge(context: SettlementContext, id: string): Promise<Charge> {
    const raw = await context.store.settlements.charge(context.enterprise.id, SettlementId.parse(id));
    if (!raw) throw new MultimodalError("not_found", "原阶段收入费用不存在或不可见");
    const charge = ChargeSchema.parse(raw);
    if (charge.id !== id) return denied();
    await assertRevenueStageChargeIn(context, this.options, charge);
    return charge;
  }
  private async approvals(context: SettlementContext, records: RevenueStageApprovalRecords, charge: Charge) {
    const values = RevenueStageApproval.array().parse(await records.forCharge(context.enterprise.id, charge.id));
    if (new Set(values.map(value => value.id)).size !== values.length)
      return settlementConflict("原阶段收入核准重复");
    const byId = new Map(values.map(value => [value.id, value])), predecessors = new Set<string>(), roots = new Set<string>();
    for (const value of values) {
      if (value.tenantId !== charge.tenantId || value.enterpriseId !== charge.enterpriseId || value.chargeId !== charge.id
        || value.business.id !== charge.business.id || value.business.kind !== charge.business.kind || value.counterpartyId !== charge.counterpartyId
        || value.performanceId !== value.source.id || !hasValidRevenueStageRevision(value))
        return settlementConflict("原阶段核准与费用、合同或主体不一致");
      if (value.previousApprovalId) {
        const previous = byId.get(value.previousApprovalId);
        if (!previous || previous.performanceId !== value.performanceId || previous.revision + 1 !== value.revision
          || predecessors.has(previous.id) || previous.approvedAt > value.approvedAt)
          return settlementConflict("原阶段核准缺少连续前版或存在并行后继");
        predecessors.add(previous.id);
      } else {
        if (roots.has(value.performanceId)) return settlementConflict("同一原阶段存在重复首版核准");
        roots.add(value.performanceId);
      }
    }
    return values;
  }
  private async stateIn(context: SettlementContext, records: RevenueStageApprovalRecords, id: string) {
    const charge = await this.charge(context, id), nodes = await revenueStageNodesIn(context, this.options, charge), values = await this.approvals(context, records, charge);
    const revenues = RevenueRecognitionSchema.array().parse(await context.store.settlements.revenues(context.enterprise.id, id));
    const adjustments = ChargeAdjustmentSchema.array().parse(await context.store.settlements.adjustments(context.enterprise.id, id));
    if (new Set(revenues.map(value => value.id)).size !== revenues.length || new Set(adjustments.map(value => value.id)).size !== adjustments.length
      || [...revenues, ...adjustments].some(value => value.tenantId !== charge.tenantId || value.enterpriseId !== charge.enterpriseId || value.chargeId !== id))
      return settlementConflict("原收入、冲减或费用调整重复或越界");
    const replaced = new Set(values.flatMap(value => value.previousApprovalId ? [value.previousApprovalId] : []));
    const current = values.filter(value => !replaced.has(value.id));
    const amounts = chargeAmounts(charge, adjustments), net = moneyCents(amounts.net), approved = new Set(current.map(value => value.performanceId));
    const available = net - current.reduce((sum, value) => sum + moneyCents(value.maximumRecognizableNet), 0n)
      - revenueNet(revenues.filter(value => !approved.has(value.performanceId)));
    const unrecognized = net - revenueNet(revenues), reasons: string[] = [];
    if (!nodes.length) reasons.push("该原费用尚无实际已确认的阶段节点，或需其独立履约来源");
    if (available < 0n || unrecognized < 0n) reasons.push("当前费用净额低于原核准或收入，请先核原冲减及阶段金额依据");
    const choices = nodes.filter(node => !approved.has(node.source.id)).map(node => {
      const recognized = revenueNet(revenues.filter(value => value.performanceId === node.source.id)), maximum = available + recognized;
      // 新核准包含本节点已有收入，不把同一净额作为两份占额扣除。
      return { ...node, recognizedNet: positiveMoney(recognized), maximumRecognizableNet: maximum < 0n ? null : positiveMoney(maximum),
        sourceFingerprint: requestFingerprint({ charge, node, values, revenues, adjustments, maximum: maximum.toString() }) };
    });
    const approvals = values.map(value => {
      const node = nodes.find(node => node.source.id === value.performanceId), same = node && requestFingerprint(node.source) === requestFingerprint(value.source)
        && requestFingerprint(node.contract) === requestFingerprint(value.contract);
      const remaining = moneyCents(value.maximumRecognizableNet) - revenueNet(revenues.filter(row => row.performanceId === value.performanceId));
      const superseded = replaced.has(value.id), recognized = revenueNet(revenues.filter(row => row.performanceId === value.performanceId));
      const usable = !superseded && !value.withdrawn && Boolean(same) && charge.state === "confirmed" && remaining >= 0n && available >= 0n && unrecognized >= 0n;
      const maximum = available + moneyCents(value.maximumRecognizableNet);
      return { value, usable, availableNet: usable ? positiveMoney(remaining < unrecognized ? remaining : unrecognized) : null,
        ...(superseded ? { superseded: true } : { correction: {
          sourceFingerprint: requestFingerprint({ charge, value, node: node ?? null, values, revenues, adjustments }),
          recognizedNet: positiveMoney(recognized), maximumRecognizableNet: maximum < 0n ? null : positiveMoney(maximum),
          canReplace: Boolean(node) && charge.state === "confirmed" && maximum > 0n && maximum >= recognized,
          canWithdraw: !value.withdrawn && recognized === 0n && charge.state === "confirmed",
          ...(node ? { currentNode: { source: node.source, evidence: node.evidence } } : {})
        } }) };
    });
    await assertRevenueStageChargeIn(context, this.options, charge);
    await this.options.runner.authorize(context, "settlements:read");
    const view = RevenueStageApprovalView.parse({ tenantId: charge.tenantId, enterpriseId: charge.enterpriseId, chargeId: id,
      chargeRevision: charge.revision, chargeName: charge.chargeName, business: charge.business, counterpartyId: charge.counterpartyId,
      net: amounts.net, availableForApprovalNet: available < 0n ? null : positiveMoney(available), reasons, choices, approvals });
    return { view, nodes, revenues, available };
  }
  view(principal: CorePrincipal, enterpriseId: string, chargeId: string) {
    return this.run(principal, enterpriseId, false, async context => (await this.stateIn(context, (await this.join(context)).records, chargeId)).view);
  }
  confirm(principal: CorePrincipal, enterpriseId: string, chargeId: string, input: unknown): Promise<RevenueStageApprovalReceipt> {
    SettlementId.parse(chargeId); const command = ConfirmRevenueStageApproval.parse(input);
    return this.run(principal, enterpriseId, true, async context => {
      const joined = await this.join(context), fingerprint = requestFingerprint({ action: "approve-revenue-stage", actor: context.access.userId, enterpriseId, chargeId, command });
      const stored = await joined.operations.operation(command.operationId);
      if (stored.status === "recorded" && stored.receipt.operationId === command.operationId && stored.receipt.enterpriseId === enterpriseId
        && stored.receipt.fingerprint === fingerprint) return this.receiptIn(principal, context.store, context.access, stored.receipt, chargeId);
      if (stored.status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
      await this.options.assertWriteIn(context, joined.native, command.operationId);
      if (await joined.records.byReference(enterpriseId, command.decisionReference)) return settlementConflict("该财务核准单号及行号已有原记录");
      const { view: source, nodes } = await this.stateIn(context, joined.records, chargeId);
      const choice = source.choices.find(node => node.source.id === command.performanceId);
      const previous = command.previousApprovalId ? source.approvals.find(row => row.value.id === command.previousApprovalId) : undefined;
      const amount = moneyCents(command.maximumRecognizableNet);
      let basis: Pick<RevenueStageApproval, "source" | "contract" | "originalEvidence">;
      if (command.previousApprovalId) {
        const correction = previous?.correction;
        if (!previous || previous.superseded || !correction || previous.value.performanceId !== command.performanceId
          || correction.sourceFingerprint !== command.sourceFingerprint)
          return settlementConflict("原阶段核准已产生后继或金额来源已变化，请重新核对");
        if (command.withdrawn) {
          if (!correction.canWithdraw || amount !== 0n) return settlementConflict("撤回前须先沿原收入冲减至零，并明确保存撤回依据");
          basis = { source: previous.value.source, contract: previous.value.contract, originalEvidence: previous.value.originalEvidence };
        } else {
          if (!correction.canReplace || correction.maximumRecognizableNet === null || amount <= 0n
            || amount > moneyCents(correction.maximumRecognizableNet) || amount < moneyCents(correction.recognizedNet))
            return settlementConflict("更正净额须覆盖原已确认收入且不超过当前费用净额，请先核原收入冲减");
          const node = nodes.find(row => row.source.id === command.performanceId);
          if (!node) return settlementConflict("本阶段缺少当前真实服务节点，不能重新核准金额");
          basis = { source: node.source, contract: node.contract, originalEvidence: node.evidence };
        }
      } else {
        if (command.withdrawn || !choice || choice.sourceFingerprint !== command.sourceFingerprint || choice.maximumRecognizableNet === null || amount <= 0n
          || amount > moneyCents(choice.maximumRecognizableNet) || amount < moneyCents(choice.recognizedNet))
          return settlementConflict("原阶段节点或可核准净额已变化，请重新核对");
        basis = { source: choice.source, contract: choice.contract, originalEvidence: choice.evidence };
      }
      await this.options.runner.authorize(context, "settlements:revenue", true);
      const value = RevenueStageApproval.parse({ ...command, id: randomUUID(), revision: previous ? previous.value.revision + 1 : 1, tenantId: source.tenantId, enterpriseId, chargeId,
        chargeRevision: source.chargeRevision, business: source.business, counterpartyId: source.counterpartyId, ...basis,
        approvedBy: context.access.userId, approvedAt: this.options.runner.clock().toISOString() });
      const receipt = RevenueStageApprovalReceipt.parse({ operationId: command.operationId, tenantId: source.tenantId, enterpriseId, value });
      await joined.records.append(value);
      await joined.operations.saveReceipt(StoredRevenueStageApprovalReceipt.parse({ ...receipt, actorId: context.access.userId, fingerprint, enterprise: context.enterprise }));
      return receipt;
    });
  }
  /** 根原号入口已在事务内时直接参加；历史核准金额不按当前履约和余额重写。 */
  async receiptIn(principal: CorePrincipal, store: SettlementStore, access: SettlementAccess, input: StoredRevenueStageApprovalReceipt, chargeId = input.value.chargeId) {
    this.actor(principal, access);
    const stored = StoredRevenueStageApprovalReceipt.parse(input), value = stored.value;
    if (stored.tenantId !== access.tenantId || stored.actorId !== access.userId || value.approvedBy !== access.userId
      || stored.operationId !== value.operationId || value.chargeId !== chargeId || stored.enterprise.id !== stored.enterpriseId
      || stored.enterprise.tenantId !== stored.tenantId || value.tenantId !== stored.tenantId || value.enterpriseId !== stored.enterpriseId) return denied();
    const context = await this.options.runner.context(store, access, stored.enterpriseId), joined = await this.join(context);
    await this.options.runner.authorize(context, "settlements:read");
    const current = await joined.records.get(stored.enterpriseId, value.id), operation = await joined.operations.operation(stored.operationId);
    if (!current || requestFingerprint(current) !== requestFingerprint(value) || operation.status !== "recorded"
      || requestFingerprint(operation.receipt) !== requestFingerprint(stored)) return denied();
    const charge = await this.charge(context, chargeId);
    if (charge.business.id !== value.business.id || charge.business.kind !== value.business.kind || charge.counterpartyId !== value.counterpartyId) return denied();
    await this.options.runner.authorize(context, "settlements:read");
    return RevenueStageApprovalReceipt.parse({ operationId: stored.operationId, tenantId: stored.tenantId, enterpriseId: stored.enterpriseId, value });
  }
  originalReceipt(principal: CorePrincipal, enterpriseId: string, chargeId: string, operationId: string) {
    SettlementId.parse(chargeId); SettlementId.parse(operationId);
    return this.run(principal, enterpriseId, false, async context => {
      const result = await (await this.join(context)).operations.operation(operationId);
      if (result.status !== "recorded" || result.receipt.operationId !== operationId || result.receipt.enterpriseId !== enterpriseId
        || result.receipt.value.chargeId !== chargeId) return { status: "unavailable" } as const;
      return { status: "recorded", receipt: await this.receiptIn(principal, context.store, context.access, result.receipt, chargeId) } as const;
    }, true);
  }
  /** 原收入服务消费核准，只读原事务；没有核准时才交原完整履约来源，不能回调自己。 */
  performance: SettlementSources["performance"] = async (store, access, enterpriseId, chargeId, performanceId) => {
    const principal = access.principal; if (!principal) return denied(); this.actor(principal, access);
    const context = await this.options.runner.context(store, access, enterpriseId), joined = await this.join(context);
    const { view, revenues, available } = await this.stateIn(context, joined.records, chargeId);
    const row = view.approvals.find(row => !row.superseded && row.value.performanceId === performanceId);
    if (!row) {
      const original = this.options.basePerformance;
      if (original === this.performance) return settlementConflict("阶段收入来源不能回调自身");
      if (available <= 0n) return undefined;
      const fact = await original?.(store, access, enterpriseId, chargeId, performanceId);
      if (!fact) return undefined;
      const existing = revenueNet(revenues.filter(value => value.performanceId === performanceId));
      const cumulativeLimit = existing + available;
      if (moneyCents(fact.maximumRecognizableNet) <= cumulativeLimit) return fact;
      const maximumRecognizableNet = positiveMoney(cumulativeLimit);
      // 完整履约只消费尚未分配的净额，其他节点已核准的金额继续留在原节点。
      const basis = fact.basis && RevenuePerformanceBasis.parse({ ...fact.basis, maximumRecognizableNet,
        sourceFingerprint: requestFingerprint({ original: fact.basis.sourceFingerprint, approvals: view.approvals.filter(item => !item.superseded).map(item => item.value), maximumRecognizableNet }) });
      return { ...fact, maximumRecognizableNet, ...(basis ? { basis } : {}) };
    }
    if (!row.usable || row.availableNet === null) return undefined;
    const value = row.value;
    return { tenantId: value.tenantId, enterpriseId, chargeId, performanceId, maximumRecognizableNet: value.maximumRecognizableNet,
      completedAt: value.source.completedAt, evidence: value.evidence,
      basis: RevenuePerformanceBasis.parse({ format: "multimodal-revenue-performance-v1", chargeId, chargeRevision: view.chargeRevision,
        orderId: view.business.id, contract: value.contract, source: value.source, maximumRecognizableNet: value.maximumRecognizableNet,
        sourceFingerprint: requestFingerprint(value), approval: { id: value.id, revision: value.revision } }) };
  };
}
