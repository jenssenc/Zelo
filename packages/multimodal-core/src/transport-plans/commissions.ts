/** 一份双边委托保留双方相同版本；采购沿原计费，外部凭证代录不冒充平台内接受。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { add, compare, decimal } from "../billing/decimal";
import { CancelCommission, CommissionProcurementParties, IssueCommission, ObserveCommission, PlansReceiptLookup, RespondCommission, SaveCommission, type Commission } from "./contracts";
import type { Party } from "../directory-contracts";
import { expectPlanRevision, plansOperationFingerprint, PlansWorkflow } from "./context";
import type { PlansContext } from "./ports";
import { assertCargoLines, planConflict, segmentCargo, sumQuantity } from "./rules";
import { ProjectPlansWorkflow } from "./project-context";
import { projectCommissionCapacityIn, projectCommissionPlanIn } from "./project-commission";
import { reverseCommissionBasisIn, reverseCommissionCapacityIn } from "./reverse-commissions";
import { confirmedReversePlanIn } from "./reverse-plan-basis";
import { ReverseTransportPlans } from "./reverse-plans";
import { MultimodalError } from "../contracts";
import { prepareReverseCommissionCustodyIn, assertReverseCommissionCustodyIn } from "./reverse-commission-custody";

export class PlansCommissions {
  constructor(readonly workflow: PlansWorkflow) {}
  private settlementTerms(value: Pick<Commission, "arrangement" | "pricingLines" | "settlementTerms">) {
    if (value.arrangement === "self") {
      if (value.settlementTerms?.length) planConflict("自营段不设置对自己的采购结算期限");
      return;
    }
    const terms = value.settlementTerms, ids = value.pricingLines.map(line => line.lineId);
    if (!terms || !ids.length || new Set(ids).size !== ids.length || terms.length !== ids.length
      || new Set(terms.map(term => term.lineId)).size !== terms.length || terms.some(term => !ids.includes(term.lineId)))
      planConflict("每项原采购费用须明确填写结算到期时间和依据，历史缺项不能按销售合同补齐");
  }
  private async procurementParties(context: PlansContext, enterpriseId: string, party: Party) {
    const buyer = await context.store.find(enterpriseId), supplier = party.linkedEnterpriseId ? await context.store.find(party.linkedEnterpriseId) : null;
    if (!buyer || buyer.tenantId !== context.access.tenantId || buyer.state !== "active" || party.tenantId !== buyer.tenantId
      || party.enterpriseId !== enterpriseId || party.kind !== "carrier" || party.state !== "active") planConflict("采购双方须来自当前真实企业和本企业合作承运方目录");
    if (party.linkedEnterpriseId && (!supplier || supplier.tenantId !== buyer!.tenantId || supplier.state !== "active" || supplier.id === enterpriseId
      || party.entityKind !== "organization" || supplier.legalName !== party.legalName || supplier.creditCode !== party.registrationCode))
      planConflict("采购供应商目录与原关联法人不一致");
    return CommissionProcurementParties.parse({ buyer: { kind: "enterprise", enterpriseId, revision: buyer!.revision, legalName: buyer!.legalName, registrationCode: buyer!.creditCode },
      supplier: { kind: "carrier", entityKind: party.entityKind, enterpriseId: party.linkedEnterpriseId, directoryPartyId: party.id,
        revision: party.revision, enterpriseRevision: supplier?.revision ?? null, legalName: party.legalName, registrationCode: party.registrationCode } });
  }
  private async contract(context: PlansContext, enterpriseId: string, orderId: string, effective = false, lock = true) {
    const order = await this.workflow.contract(context, enterpriseId, orderId);
    if (order.projectScope) {
      if (lock) await context.store.orders.lockProject(order.projectScope.projectId);
      if (effective) await new ProjectPlansWorkflow(this.workflow).effective(context, order, enterpriseId);
    } else if (effective) await this.workflow.effective(context, enterpriseId, orderId);
    return order;
  }
  private async original(context: PlansContext, value: Commission, current = false, lock = true) {
    if (!value.reverseExecution) {
      if (value.reverseCustodyContinuation || value.reverseCustodyHandover) planConflict("正向委托不能夹带逆向保管承接");
      return this.contract(context, value.enterpriseId, value.orderId, current, lock);
    }
    const basis = await reverseCommissionBasisIn(context, value, current);
    await assertReverseCommissionCustodyIn(this.workflow, context, value, current);
    if (current) await new ReverseTransportPlans(this.workflow).assertRouteIn(context, basis.plan.source);
    return basis.order;
  }
  private async capacity(context: PlansContext, value: Commission, lock = true) {
    if (value.reverseExecution) { await reverseCommissionCapacityIn(context, value, lock); return; }
    const order = await this.contract(context, value.enterpriseId, value.orderId, false, lock);
    if (order.projectScope) return projectCommissionCapacityIn(new ProjectPlansWorkflow(this.workflow), context, order, value);
    if (value.projectScope) planConflict("历史合同委托不能伪带项目归属");
    const plan = await this.workflow.get(context, "plan", value.planId);
    if (plan.orderId !== value.orderId || plan.enterpriseId !== value.enterpriseId || plan.state !== "confirmed" || JSON.stringify(plan.segments.find(segment => segment.id === value.segmentId)) !== JSON.stringify(value.segment)) planConflict("委托须引用当前已确认计划和明确运输段");
    assertCargoLines(order, value.cargo); const limit = segmentCargo(plan, value.segmentId);
    const others = (await context.store.transportPlans.records(value.orderId, "commission")).filter(candidate => candidate.id !== value.id && !candidate.reverseExecution && candidate.segmentId === value.segmentId && ["pending", "accepted", "cancel_pending"].includes(candidate.state));
    for (const line of value.cargo) {
      const allowed = limit.find(candidate => candidate.lineId === line.lineId && candidate.unit === line.unit);
      const occupied = sumQuantity(others.flatMap(candidate => candidate.cargo).filter(candidate => candidate.lineId === line.lineId), candidate => candidate.quantity);
      if (!allowed || compare(add(occupied, decimal(line.quantity)), decimal(allowed.quantity)) > 0) planConflict("该段待接受或已接受委托量超过原计划可委托量");
    }
  }
  private async parties(context: PlansContext, value: Commission) {
    this.settlementTerms(value);
    await this.workflow.qualifications(context, value.enterpriseId, [value.segment.mode]);
    if (value.arrangement === "self") {
      if (value.supplier || value.supplierEnterpriseId || value.calculation || value.pricingLines.length || value.procurementParties) planConflict("自营段不能虚构对自己的采购或应付");
      return;
    }
    const original = value.supplier, party = original ? await context.store.directory.party(value.enterpriseId, original.id) : undefined;
    if (!original || !party || party.tenantId !== value.tenantId || party.kind !== "carrier" || party.state !== "active" || party.revision !== original.revision
      || party.linkedEnterpriseId !== value.supplierEnterpriseId || party.legalName !== original.legalName || party.registrationCode !== original.registrationCode || !party.serviceScopes.includes(value.segment.mode)) planConflict("原合作承运方或企业关联已变化，须重新准备委托版本");
    if (!value.procurementParties || JSON.stringify(value.procurementParties) !== JSON.stringify(await this.procurementParties(context, value.enterpriseId, party!)))
      planConflict("原采购双方身份或修订已变化或缺失，须重新准备委托版本，不能补写已发条款");
    if (value.supplierEnterpriseId) {
      const supplier = await context.store.find(value.supplierEnterpriseId);
      if (!supplier || supplier.tenantId !== value.tenantId || supplier.state !== "active" || supplier.id === value.enterpriseId || supplier.creditCode !== party!.registrationCode || supplier.legalName !== party!.legalName) planConflict("委托双方须为同租户真实且不同的企业主体");
      await this.workflow.qualifications(context, supplier!.id, [value.segment.mode]);
    } else await this.workflow.qualifications(context, value.enterpriseId, [value.segment.mode], party!.id);
    const calculation = value.calculation;
    if (!calculation || calculation.status !== "ready" || calculation.direction !== "purchase" || calculation.enterpriseId !== value.enterpriseId
      || calculation.tenantId !== value.tenantId || calculation.currency !== "CNY" || !calculation.totals || calculation.lines.some(line => line.status !== "ready"
        || line.snapshot.seller.legalName !== party!.legalName || line.snapshot.seller.registrationCode !== party!.registrationCode)) planConflict("委托价格须为原计费核明的本企业采购及真实销售方快照");
  }
  private async noExecution(context: PlansContext, value: Commission) {
    if (!this.workflow.dependencies.executionFacts) planConflict("原运单执行观察尚未接入，不能推定委托未执行或释放占用");
    // 与受托接收、场站预留及装载使用同一项目锁，避免观察空闲后另一方同时接收货物。
    if (value.reverseExecution?.projectId) await context.store.orders.lockProject(value.reverseExecution.projectId);
    const facts = await this.workflow.dependencies.executionFacts!.commissionIn(context, value);
    if (facts.status !== "known" || facts.tenantId !== value.tenantId || facts.commissionId !== value.id || facts.hasExecution || facts.hasReservations) planConflict("委托执行或预留待核，须先办理原运单取消或异常处置");
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveCommission.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:manage", "save_commission", command.id ?? command.planId, command, true, async context => {
      const reverse = command.reverseExecution ? await confirmedReversePlanIn(context, command.reverseExecution, true) : null;
      if (reverse && (reverse.plan.enterpriseId !== enterpriseId || reverse.plan.orderId !== command.orderId || reverse.plan.id !== command.planId
        || reverse.segment.id !== command.segmentId)) planConflict("逆向委托草稿必须引用本企业原合同及准确已确认批次");
      const order = reverse ? await new ReverseTransportPlans(workflow).originalContractIn(context, reverse.plan.source)
        : await this.contract(context, enterpriseId, command.orderId), project = !reverse && order.projectScope
        ? await projectCommissionPlanIn(new ProjectPlansWorkflow(workflow), context, order, command.planId, command.segmentId) : null;
      const plan = reverse?.plan ?? project?.plan ?? await workflow.get(context, "plan", command.planId), segment = plan.segments.find(value => value.id === command.segmentId);
      if (!segment || !project && (!("orderId" in plan) || plan.orderId !== command.orderId || plan.enterpriseId !== enterpriseId) || plan.state !== "confirmed") planConflict("委托草稿须引用当前确认的本合同运输段");
      const previous = command.id ? await workflow.get(context, "commission", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.enterpriseId !== enterpriseId || previous.orderId !== command.orderId || previous.state !== "draft" || previous.baseCommissionId !== command.baseCommissionId
        || JSON.stringify(previous.reverseExecution) !== JSON.stringify(command.reverseExecution))) planConflict("只能修改同一原合同的委托草稿");
      const base = command.baseCommissionId ? await workflow.get(context, "commission", command.baseCommissionId) : undefined;
      if (base && (base.enterpriseId !== enterpriseId || base.orderId !== command.orderId || !["rejected", "change_requested", "cancelled"].includes(base.state)
        || Boolean(base.reverseExecution) !== Boolean(command.reverseExecution)
        || base.reverseExecution && (base.reverseExecution.pickupId !== command.reverseExecution?.pickupId || base.reverseExecution.flowId !== command.reverseExecution.flowId))) planConflict("已接受或执行委托须先完成双方变更处置，不能直接覆盖价格");
      if (base && (await context.store.transportPlans.records(command.orderId, "commission")).some(value => value.baseCommissionId === base.id && value.id !== previous?.id)) planConflict("原委托已有后继版本");
      const supplier = command.supplierPartyId ? await context.store.directory.party(enterpriseId, command.supplierPartyId) : null;
      if (command.arrangement === "self" ? Boolean(supplier || command.supplierPartyId || command.pricingLines.length) : !supplier || !command.pricingLines.length) planConflict("自营段不设采购；外委须选择原合作承运方和采购价格明细");
      this.settlementTerms(command);
      const procurementParties = command.arrangement === "delegated" ? await this.procurementParties(context, enterpriseId, supplier!) : undefined;
      const calculation = command.arrangement === "delegated" ? await workflow.dependencies.billing.calculateIn(context.store, context.access, enterpriseId, { direction: "purchase", lines: command.pricingLines }) : null;
      const value: Commission = { ...workflow.stamp(context, enterpriseId, command.orderId, previous), ...(project ? { projectScope: project.projectScope } : {}),
        ...(reverse ? { reverseExecution: command.reverseExecution } : {}), state: "draft", planId: plan.id, segmentId: segment!.id,
        arrangement: command.arrangement, supplier: supplier ? { id: supplier.id, revision: supplier.revision, legalName: supplier.legalName, registrationCode: supplier.registrationCode, linkedEnterpriseId: supplier.linkedEnterpriseId } : null,
        supplierEnterpriseId: supplier?.linkedEnterpriseId ?? null, version: previous?.version ?? (base?.version ?? 0) + 1, baseCommissionId: command.baseCommissionId,
        cargo: command.cargo, segment: segment!, pricingLines: command.pricingLines, calculation,
        ...(command.settlementTerms ? { settlementTerms: command.settlementTerms } : {}), ...(procurementParties ? { procurementParties } : {}),
        evidenceRequirements: command.evidenceRequirements, responsibility: command.responsibility, evidence: command.evidence,
        issuedAt: null, respondedBy: null, respondedAt: null, responseEvidence: null, responseMethod: null, externalResponse: null, externalConnection: "not_connected" };
      const custody = await prepareReverseCommissionCustodyIn(workflow, context, value, true);
      if (custody?.effect === "carry_original_custody_under_new_commission") value.reverseCustodyContinuation = custody;
      else if (custody) value.reverseCustodyHandover = custody;
      await this.capacity(context, value); await this.parties(context, value); await context.store.transportPlans.save({ kind: "commission", value }, command.expectedRevision);
      return workflow.result(context, command.operationId, "save_commission", enterpriseId, [{ kind: "commission", value }]);
    });
  }
  /** 原签发的只读准备复用同一校验；不持业务写锁，不发委托、占量或保存收据。 */
  async prepareIssueIn(context: PlansContext, enterpriseId: string, id: string, input: unknown) {
    const command = IssueCommission.parse(input), { workflow } = this;
    await workflow.enterprise(context, enterpriseId, "plans:confirm", true, true); await workflow.enterprise(context, enterpriseId, "plans:read");
    const commission = await workflow.get(context, "commission", id); expectPlanRevision(commission, command.expectedRevision);
    if (commission.enterpriseId !== enterpriseId || commission.state !== "draft") planConflict("只可发出本企业的委托草稿");
    const order = await this.original(context, commission, true, false); await this.capacity(context, commission, false); await this.parties(context, commission);
    const plan = commission.reverseExecution ? (await reverseCommissionBasisIn(context, commission, true)).plan
      : order.projectScope ? await new ProjectPlansWorkflow(workflow).get(context, "plan", commission.planId) : await workflow.get(context, "plan", commission.planId);
    const orderBasis = { id: order.id, revision: order.revision, projectId: order.projectScope?.projectId ?? commission.reverseExecution?.projectId ?? null },
      planBasis = { id: plan.id, revision: plan.revision, version: plan.version, state: plan.state };
    await workflow.enterprise(context, enterpriseId, "plans:confirm", true, true);
    return { commission, orderBasis, planBasis, sourceHash: requestFingerprint({ commission, orderBasis, planBasis }) };
  }
  prepareIssue(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: "plans:confirm", purpose: "business" }, (store, access) =>
      this.prepareIssueIn(this.workflow.context(principal, { store, access }), enterpriseId, id, input));
  }
  issue(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = IssueCommission.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:confirm", "issue_commission", id, command, true, async context => {
      const previous = await workflow.get(context, "commission", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.state !== "draft") planConflict("只可发出本企业的委托草稿");
      await this.original(context, previous, true); await this.capacity(context, previous); await this.parties(context, previous);
      const self = previous.arrangement === "self", now = workflow.clock().toISOString();
      const value: Commission = { ...previous, ...workflow.stamp(context, enterpriseId, previous.orderId, previous), state: self ? "accepted" : "pending", issuedAt: now,
        respondedBy: self ? context.access.userId : null, respondedAt: self ? now : null, responseEvidence: self ? command.evidence : null, responseMethod: self ? "self_arrangement" : null, evidence: command.evidence };
      await context.store.transportPlans.save({ kind: "commission", value }, previous.revision);
      const receipt = workflow.result(context, command.operationId, "issue_commission", enterpriseId, [{ kind: "commission", value }]);
      await workflow.event(context, receipt, "commission_issued", command.evidence, value.supplierEnterpriseId); return receipt;
    });
  }
  respond(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, external = false) {
    const command = RespondCommission.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, external ? "plans:confirm" : "commissions:respond", "respond_commission", id, command, command.decision === "accept", async context => {
      const previous = await workflow.get(context, "commission", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.arrangement !== "delegated" || !previous.issuedAt || (external ? previous.enterpriseId !== enterpriseId || previous.supplierEnterpriseId !== null : previous.supplierEnterpriseId !== enterpriseId)) planConflict("只有原受托企业可以接受平台内委托，外部代录须标记真实来源");
      if (external && (!command.signedBy || !command.signedAt || Date.parse(command.signedAt) > workflow.clock().getTime())) planConflict("外部代录须有真实签署人、实际签署时间和原凭证");
      if (!external && (command.signedBy || command.signedAt)) planConflict("平台内双方办理以原认证身份和服务端时间记录，不接受代录签署字段");
      const cancel = ["confirm_cancel", "reject_cancel"].includes(command.decision);
      if (previous.state !== (cancel ? "cancel_pending" : "pending")) planConflict("委托已变化，不处于本次应答状态");
      await this.original(context, previous);
      if (previous.reverseExecution && external) planConflict("本逆向委托须由入驻受托企业沿原身份应答，不能代录接受");
      if (command.decision === "accept") { await this.original(context, previous, true); await this.capacity(context, previous); await this.parties(context, previous); }
      if (command.decision === "confirm_cancel") await this.noExecution(context, previous);
      const states = { accept: "accepted", reject: "rejected", request_change: "change_requested", confirm_cancel: "cancelled", reject_cancel: "accepted" } as const;
      const stamp = workflow.stamp(context, previous.enterpriseId, previous.orderId, previous);
      const value: Commission = { ...previous, ...stamp,
        ...(previous.reverseExecution && command.decision === "accept" ? { reverseAcceptance: { operationId: command.operationId, revision: previous.revision + 1 } } : {}),
        state: states[command.decision], respondedBy: context.access.userId,
        respondedAt: stamp.updatedAt, responseEvidence: command.evidence, responseMethod: external ? "external_evidence" : "platform",
        externalResponse: external ? { signedBy: command.signedBy!, signedAt: command.signedAt!, evidence: command.evidence } : null };
      await context.store.transportPlans.save({ kind: "commission", value }, previous.revision);
      const receipt = workflow.result(context, command.operationId, "respond_commission", enterpriseId, [{ kind: "commission", value }]);
      await workflow.event(context, receipt, "commission_responded", command.evidence, value.supplierEnterpriseId); return receipt;
    });
  }
  /** 恢复只读原操作和准确历史，不重新占量、发消息或请求对方接受。 */
  observe(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const request = ObserveCommission.parse(input), { workflow } = this, { action, command } = request;
    const permission = action === "save_commission" ? "plans:manage" : action === "respond_commission" && !request.external ? "commissions:respond" : "plans:confirm",
      target = request.action === "save_commission" ? request.command.id ?? request.command.planId : request.id,
      fingerprint = plansOperationFingerprint(principal, enterpriseId, permission, action, target, command);
    return workflow.execution.run({ principal, permission: "plans:read", purpose: "original_receipt", write: false }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, enterpriseId, "plans:read");
      const original = await store.transportPlans.operation(command.operationId);
      if (original.status === "absent") return PlansReceiptLookup.parse({ status: "unavailable" });
      if (original.status !== "recorded" || original.receipt.fingerprint !== fingerprint || original.receipt.actorId !== access.userId
        || original.receipt.enterpriseId !== enterpriseId || original.receipt.tenantId !== access.tenantId || original.receipt.action !== action)
        throw new MultimodalError("operation_conflict", "原委托操作与完整命令或当前办理人不符");
      await workflow.assertReceipt(context, original.receipt);
      const first = original.receipt.records[0], saved = first?.kind === "commission" ? await store.transportPlans.version("commission", first.id, first.revision) : undefined;
      if (original.receipt.records.length !== 1 || !saved || saved.revision !== command.expectedRevision + 1 || saved.revision !== first.revision
        || saved.tenantId !== access.tenantId || saved.orderId !== original.receipt.orderId || saved.updatedBy !== access.userId || saved.state !== first.state
        || request.action !== "save_commission" && first.id !== request.id)
        planConflict("原委托操作缺少准确历史结果");
      if (request.action === "save_commission") {
        const value = request.command;
        if (saved.enterpriseId !== enterpriseId || saved.state !== "draft" || value.id && saved.id !== value.id
          || saved.orderId !== value.orderId || saved.planId !== value.planId || saved.segmentId !== value.segmentId
          || JSON.stringify(saved.reverseExecution) !== JSON.stringify(value.reverseExecution) || saved.baseCommissionId !== value.baseCommissionId
          || saved.arrangement !== value.arrangement || (saved.supplier?.id ?? null) !== value.supplierPartyId
          || JSON.stringify(saved.cargo) !== JSON.stringify(value.cargo) || JSON.stringify(saved.pricingLines) !== JSON.stringify(value.pricingLines)
          || JSON.stringify(saved.settlementTerms) !== JSON.stringify(value.settlementTerms)
          || saved.evidenceRequirements !== value.evidenceRequirements || saved.responsibility !== value.responsibility || saved.evidence !== value.evidence)
          planConflict("原委托草稿历史与准备命令不符");
      } else if (request.action === "respond_commission") {
        const states = { accept: "accepted", reject: "rejected", request_change: "change_requested", confirm_cancel: "cancelled", reject_cancel: "accepted" } as const;
        if (saved.state !== states[request.command.decision] || saved.responseEvidence !== request.command.evidence
          || saved.respondedBy !== access.userId || saved.responseMethod !== (request.external ? "external_evidence" : "platform")
          || (request.external ? saved.enterpriseId : saved.supplierEnterpriseId) !== enterpriseId)
          planConflict("原委托应答与准确接受、拒绝或取消历史不符");
      } else if (saved.enterpriseId !== enterpriseId || saved.evidence !== command.evidence
        || (request.action === "issue_commission" ? saved.state !== (saved.arrangement === "self" ? "accepted" : "pending") || !saved.issuedAt
          : !["cancel_pending", "cancelled"].includes(saved.state))) planConflict("原委托发出或取消历史与命令不符");
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = original.receipt;
      return PlansReceiptLookup.parse({ status: "recorded", receipt });
    });
  }
  cancel(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = CancelCommission.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:confirm", "cancel_commission", id, command, false, async context => {
      const previous = await workflow.get(context, "commission", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || !["draft", "pending", "accepted", "rejected", "change_requested"].includes(previous.state)) planConflict("原委托当前不能撤回或申请取消");
      await this.original(context, previous);
      if (previous.state === "accepted") await this.noExecution(context, previous);
      const value: Commission = { ...previous, ...workflow.stamp(context, enterpriseId, previous.orderId, previous),
        state: previous.state === "accepted" && previous.arrangement === "delegated" ? "cancel_pending" : "cancelled", evidence: command.evidence };
      await context.store.transportPlans.save({ kind: "commission", value }, previous.revision);
      const receipt = workflow.result(context, command.operationId, "cancel_commission", enterpriseId, [{ kind: "commission", value }]);
      if (previous.issuedAt) await workflow.event(context, receipt, "commission_cancel_requested", command.evidence, value.supplierEnterpriseId); return receipt;
    });
  }
}
