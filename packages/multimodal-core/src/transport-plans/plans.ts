/** 已确认计划的后继保留原段身份与执行依据；新版本只接续未来组织，不覆盖原委托或已执行历史。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ConfirmTransportPlan, SaveTransportDocumentDraft, SaveTransportPlan, type PlanRecord, type TransportDocumentDraft, type TransportPlan } from "./contracts";
import { expectPlanRevision, PlansWorkflow } from "./context";
import type { PlansContext } from "./ports";
import { planConflict, validatePlan } from "./rules";
import type { PlansCargo } from "./cargo";

export class PlansVersions {
  constructor(readonly workflow: PlansWorkflow, readonly cargo: PlansCargo) {}
  private async preserve(context: PlansContext, previous: TransportPlan, next: TransportPlan) {
    const { workflow } = this;
    if (!workflow.dependencies.executionFacts) planConflict("原运单执行观察尚未接入，不能确认替换已有计划");
    const facts = await workflow.dependencies.executionFacts!.planIn(context, previous);
    if (facts.status !== "known" || facts.tenantId !== previous.tenantId || facts.orderId !== previous.orderId || facts.planId !== previous.id) planConflict("原计划执行事实待核，不能推定尚未执行");
    const records = context.store.transportPlans;
    const commissions = (await records.records(previous.orderId, "commission")).filter(value => previous.segments.some(segment => segment.id === value.segmentId) && ["pending", "accepted", "cancel_pending"].includes(value.state));
    const reservations = (await records.records(previous.orderId, "reservation")).filter(value => previous.segments.some(segment => segment.id === value.segmentId) && value.state !== "released");
    const protectedIds = [...new Set([...facts.executedSegmentIds, ...commissions.map(value => value.segmentId), ...reservations.map(value => value.segmentId)])];
    for (const segmentId of protectedIds) {
      const original = previous.segments.find(value => value.id === segmentId), replacement = next.segments.find(value => value.id === segmentId);
      if (!original || !replacement || JSON.stringify(original) !== JSON.stringify(replacement)) planConflict("已执行、已发委托或存在预留的段不能覆盖；先按原变更处置解除未执行部分");
      const preserveFlow = (id: string) => {
        const originalFlow = previous.flows.find(value => value.id === id), replacementFlow = next.flows.find(value => value.id === id);
        if (!originalFlow || JSON.stringify(originalFlow) !== JSON.stringify(replacementFlow)) planConflict("已有执行或承诺的批次及来源不能改写");
        for (const source of originalFlow!.sources) preserveFlow(source.flowId);
      };
      for (const flow of previous.flows.filter(value => value.segmentId === segmentId)) preserveFlow(flow.id);
    }
    return facts.executedSegmentIds;
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveTransportPlan.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:manage", "save_plan", command.id ?? command.orderId, command, true, async context => {
      const order = await workflow.order(context, enterpriseId, command.orderId), records = context.store.transportPlans;
      const previous = command.id ? await workflow.get(context, "plan", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.enterpriseId !== enterpriseId || previous.orderId !== order.id || previous.state !== "draft" || previous.basePlanId !== command.basePlanId)) planConflict("只可编辑本企业同一原合同的计划草稿");
      const all = await records.records(order.id, "plan"), current = all.find(value => value.state === "confirmed");
      if (command.basePlanId !== (current?.id ?? null) || all.some(value => value.state === "draft" && value.id !== previous?.id)) planConflict("须从当前已确认计划形成唯一后继草稿");
      const plan: TransportPlan = { ...workflow.stamp(context, enterpriseId, order.id, previous), state: "draft", version: previous?.version ?? (current?.version ?? 0) + 1,
        basePlanId: command.basePlanId, orderRevision: order.revision, quoteId: order.quoteId!, quoteVersion: order.quoteVersion!, segments: command.segments, flows: command.flows,
        evidence: command.evidence, confirmedAt: null, confirmedBy: null, confirmationEvidence: null };
      validatePlan(plan, order);
      const unchanged = current?.segments.filter(segment => JSON.stringify(plan.segments.find(value => value.id === segment.id)) === JSON.stringify(segment)).map(value => value.id) ?? [];
      await workflow.nodes(context, plan, unchanged);
      await records.save({ kind: "plan", value: plan }, command.expectedRevision); return workflow.result(context, command.operationId, "save_plan", enterpriseId, [{ kind: "plan", value: plan }]);
    });
  }
  confirm(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ConfirmTransportPlan.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:confirm", "confirm_plan", id, command, true, async context => {
      const previous = await workflow.get(context, "plan", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.state !== "draft") planConflict("仅能确认本企业运输计划草稿");
      const order = await workflow.effective(context, enterpriseId, previous.orderId); expectPlanRevision(order, previous.orderRevision); validatePlan(previous, order);
      const all = await context.store.transportPlans.records(order.id, "plan"), current = all.find(value => value.state === "confirmed");
      if (previous.basePlanId !== (current?.id ?? null)) planConflict("当前已确认计划已变化，须重新准备后继版本");
      const preserved = current ? await this.preserve(context, current, previous) : [];
      await workflow.nodes(context, previous, preserved); await workflow.qualifications(context, enterpriseId, previous.segments.map(value => value.mode));
      const plan: TransportPlan = { ...previous, ...workflow.stamp(context, enterpriseId, order.id, previous), state: "confirmed", confirmedAt: workflow.clock().toISOString(), confirmedBy: context.access.userId, confirmationEvidence: command.evidence };
      const changed: PlanRecord[] = [{ kind: "plan", value: plan }];
      if (current) {
        const archived: TransportPlan = { ...current, ...workflow.stamp(context, enterpriseId, order.id, current), state: "superseded" };
        await context.store.transportPlans.save({ kind: "plan", value: archived }, current.revision); changed.push({ kind: "plan", value: archived });
      }
      await context.store.transportPlans.save(changed[0], previous.revision);
      const receipt = workflow.result(context, command.operationId, "confirm_plan", enterpriseId, changed); await workflow.event(context, receipt, "plan_confirmed", command.evidence); return receipt;
    });
  }
  document(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveTransportDocumentDraft.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:manage", "save_document", command.id ?? command.orderId, command, false, async context => {
      const order = await workflow.order(context, enterpriseId, command.orderId), enterprise = await context.store.find(enterpriseId), plan = await workflow.get(context, "plan", command.planId);
      const previous = command.id ? await workflow.get(context, "document", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (plan.enterpriseId !== enterpriseId || plan.orderId !== order.id || plan.state !== "confirmed" || previous && (previous.enterpriseId !== enterpriseId || previous.orderId !== order.id)) planConflict("单证草稿须引用本合同已确认计划");
      const ledger = await this.cargo.ledgerIn(context, enterpriseId, order.id), movements = await context.store.transportPlans.records(order.id, "movement");
      const value: TransportDocumentDraft = { ...workflow.stamp(context, enterpriseId, order.id, previous), state: "draft", planId: plan.id, planRevision: plan.revision,
        issuerLegalName: enterprise!.legalName, proposedNumber: command.proposedNumber,
        receivedCargo: ledger.balances.filter(value => value.received !== "0").map(value => ({ lineId: value.lineId, unit: value.unit, quantity: value.received })),
        receiptMovementIds: movements.filter(value => value.movementType === "receive" || value.movementType === "receive_reversal").map(value => value.id), evidence: command.evidence, signatureConnection: "not_connected" };
      await context.store.transportPlans.save({ kind: "document", value }, command.expectedRevision); return workflow.result(context, command.operationId, "save_document", enterpriseId, [{ kind: "document", value }]);
    });
  }
}
