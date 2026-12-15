/** 一份双边委托保留双方相同版本；采购沿原计费，外部凭证代录不冒充平台内接受。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal } from "../billing/decimal";
import { CancelCommission, IssueCommission, RespondCommission, SaveCommission, type Commission } from "./contracts";
import { expectPlanRevision, PlansWorkflow } from "./context";
import type { PlansContext } from "./ports";
import { assertCargoLines, planConflict, segmentCargo, sumQuantity } from "./rules";
import { ProjectPlansWorkflow } from "./project-context";
import { projectCommissionCapacityIn, projectCommissionPlanIn } from "./project-commission";

export class PlansCommissions {
  constructor(readonly workflow: PlansWorkflow) {}
  private async contract(context: PlansContext, enterpriseId: string, orderId: string, effective = false) {
    const order = await this.workflow.contract(context, enterpriseId, orderId);
    if (order.projectScope) {
      await context.store.orders.lockProject(order.projectScope.projectId);
      if (effective) await new ProjectPlansWorkflow(this.workflow).effective(context, order, enterpriseId);
    } else if (effective) await this.workflow.effective(context, enterpriseId, orderId);
    return order;
  }
  private async capacity(context: PlansContext, value: Commission) {
    const order = await this.contract(context, value.enterpriseId, value.orderId);
    if (order.projectScope) return projectCommissionCapacityIn(new ProjectPlansWorkflow(this.workflow), context, order, value);
    if (value.projectScope) planConflict("历史合同委托不能伪带项目归属");
    const plan = await this.workflow.get(context, "plan", value.planId);
    if (plan.orderId !== value.orderId || plan.enterpriseId !== value.enterpriseId || plan.state !== "confirmed" || JSON.stringify(plan.segments.find(segment => segment.id === value.segmentId)) !== JSON.stringify(value.segment)) planConflict("委托须引用当前已确认计划和明确运输段");
    assertCargoLines(order, value.cargo); const limit = segmentCargo(plan, value.segmentId);
    const others = (await context.store.transportPlans.records(value.orderId, "commission")).filter(candidate => candidate.id !== value.id && candidate.segmentId === value.segmentId && ["pending", "accepted", "cancel_pending"].includes(candidate.state));
    for (const line of value.cargo) {
      const allowed = limit.find(candidate => candidate.lineId === line.lineId && candidate.unit === line.unit);
      const occupied = sumQuantity(others.flatMap(candidate => candidate.cargo).filter(candidate => candidate.lineId === line.lineId), candidate => candidate.quantity);
      if (!allowed || compare(add(occupied, decimal(line.quantity)), decimal(allowed.quantity)) > 0) planConflict("该段待接受或已接受委托量超过原计划可委托量");
    }
  }
  private async parties(context: PlansContext, value: Commission) {
    await this.workflow.qualifications(context, value.enterpriseId, [value.segment.mode]);
    if (value.arrangement === "self") {
      if (value.supplier || value.supplierEnterpriseId || value.calculation || value.pricingLines.length) planConflict("自营段不能虚构对自己的采购或应付");
      return;
    }
    const original = value.supplier, party = original ? await context.store.directory.party(value.enterpriseId, original.id) : undefined;
    if (!original || !party || party.tenantId !== value.tenantId || party.kind !== "carrier" || party.state !== "active" || party.revision !== original.revision
      || party.linkedEnterpriseId !== value.supplierEnterpriseId || party.legalName !== original.legalName || party.registrationCode !== original.registrationCode || !party.serviceScopes.includes(value.segment.mode)) planConflict("原合作承运方或企业关联已变化，须重新准备委托版本");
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
    const facts = await this.workflow.dependencies.executionFacts!.commissionIn(context, value);
    if (facts.status !== "known" || facts.tenantId !== value.tenantId || facts.commissionId !== value.id || facts.hasExecution || facts.hasReservations) planConflict("委托执行或预留待核，须先办理原运单取消或异常处置");
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveCommission.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:manage", "save_commission", command.id ?? command.planId, command, true, async context => {
      const order = await this.contract(context, enterpriseId, command.orderId), project = order.projectScope
        ? await projectCommissionPlanIn(new ProjectPlansWorkflow(workflow), context, order, command.planId, command.segmentId) : null;
      const plan = project?.plan ?? await workflow.get(context, "plan", command.planId), segment = plan.segments.find(value => value.id === command.segmentId);
      if (!segment || !project && (!("orderId" in plan) || plan.orderId !== command.orderId || plan.enterpriseId !== enterpriseId) || plan.state !== "confirmed") planConflict("委托草稿须引用当前确认的本合同运输段");
      const previous = command.id ? await workflow.get(context, "commission", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.enterpriseId !== enterpriseId || previous.orderId !== command.orderId || previous.state !== "draft" || previous.baseCommissionId !== command.baseCommissionId)) planConflict("只能修改同一原合同的委托草稿");
      const base = command.baseCommissionId ? await workflow.get(context, "commission", command.baseCommissionId) : undefined;
      if (base && (base.enterpriseId !== enterpriseId || base.orderId !== command.orderId || !["rejected", "change_requested", "cancelled"].includes(base.state))) planConflict("已接受或执行委托须先完成双方变更处置，不能直接覆盖价格");
      if (base && (await context.store.transportPlans.records(command.orderId, "commission")).some(value => value.baseCommissionId === base.id && value.id !== previous?.id)) planConflict("原委托已有后继版本");
      const supplier = command.supplierPartyId ? await context.store.directory.party(enterpriseId, command.supplierPartyId) : null;
      if (command.arrangement === "self" ? Boolean(supplier || command.supplierPartyId || command.pricingLines.length) : !supplier || !command.pricingLines.length) planConflict("自营段不设采购；外委须选择原合作承运方和采购价格明细");
      const calculation = command.arrangement === "delegated" ? await workflow.dependencies.billing.calculateIn(context.store, context.access, enterpriseId, { direction: "purchase", lines: command.pricingLines }) : null;
      const value: Commission = { ...workflow.stamp(context, enterpriseId, command.orderId, previous), ...(project ? { projectScope: project.projectScope } : {}), state: "draft", planId: plan.id, segmentId: segment!.id,
        arrangement: command.arrangement, supplier: supplier ? { id: supplier.id, revision: supplier.revision, legalName: supplier.legalName, registrationCode: supplier.registrationCode, linkedEnterpriseId: supplier.linkedEnterpriseId } : null,
        supplierEnterpriseId: supplier?.linkedEnterpriseId ?? null, version: previous?.version ?? (base?.version ?? 0) + 1, baseCommissionId: command.baseCommissionId,
        cargo: command.cargo, segment: segment!, pricingLines: command.pricingLines, calculation,
        evidenceRequirements: command.evidenceRequirements, responsibility: command.responsibility, evidence: command.evidence,
        issuedAt: null, respondedBy: null, respondedAt: null, responseEvidence: null, responseMethod: null, externalResponse: null, externalConnection: "not_connected" };
      await this.capacity(context, value); await this.parties(context, value); await context.store.transportPlans.save({ kind: "commission", value }, command.expectedRevision);
      return workflow.result(context, command.operationId, "save_commission", enterpriseId, [{ kind: "commission", value }]);
    });
  }
  issue(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = IssueCommission.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:confirm", "issue_commission", id, command, true, async context => {
      const previous = await workflow.get(context, "commission", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.state !== "draft") planConflict("只可发出本企业的委托草稿");
      await this.contract(context, enterpriseId, previous.orderId, true); await this.capacity(context, previous); await this.parties(context, previous);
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
      await this.contract(context, previous.enterpriseId, previous.orderId);
      if (command.decision === "accept") { await this.contract(context, previous.enterpriseId, previous.orderId, true); await this.capacity(context, previous); await this.parties(context, previous); }
      if (command.decision === "confirm_cancel") await this.noExecution(context, previous);
      const states = { accept: "accepted", reject: "rejected", request_change: "change_requested", confirm_cancel: "cancelled", reject_cancel: "accepted" } as const;
      const value: Commission = { ...previous, ...workflow.stamp(context, previous.enterpriseId, previous.orderId, previous), state: states[command.decision], respondedBy: context.access.userId,
        respondedAt: workflow.clock().toISOString(), responseEvidence: command.evidence, responseMethod: external ? "external_evidence" : "platform",
        externalResponse: external ? { signedBy: command.signedBy!, signedAt: command.signedAt!, evidence: command.evidence } : null };
      await context.store.transportPlans.save({ kind: "commission", value }, previous.revision);
      const receipt = workflow.result(context, command.operationId, "respond_commission", enterpriseId, [{ kind: "commission", value }]);
      await workflow.event(context, receipt, "commission_responded", command.evidence, value.supplierEnterpriseId); return receipt;
    });
  }
  cancel(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = CancelCommission.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:confirm", "cancel_commission", id, command, false, async context => {
      const previous = await workflow.get(context, "commission", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || !["draft", "pending", "accepted", "rejected", "change_requested"].includes(previous.state)) planConflict("原委托当前不能撤回或申请取消");
      await this.contract(context, enterpriseId, previous.orderId);
      if (previous.state === "accepted") await this.noExecution(context, previous);
      const value: Commission = { ...previous, ...workflow.stamp(context, enterpriseId, previous.orderId, previous),
        state: previous.state === "accepted" && previous.arrangement === "delegated" ? "cancel_pending" : "cancelled", evidence: command.evidence };
      await context.store.transportPlans.save({ kind: "commission", value }, previous.revision);
      const receipt = workflow.result(context, command.operationId, "cancel_commission", enterpriseId, [{ kind: "commission", value }]);
      if (previous.issuedAt) await workflow.event(context, receipt, "commission_cancel_requested", command.evidence, value.supplierEnterpriseId); return receipt;
    });
  }
}
