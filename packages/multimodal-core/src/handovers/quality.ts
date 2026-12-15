/** 货物检验按原MM18标准和样本计算；复检只释放同一来源隔离，不推定机械剔除或赔付。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { compare, decimal } from "../billing/decimal";
import { evaluateInspection } from "../resource-safety/rules";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive } from "../transport-plans/rules";
import type { HandoversContext } from "./ports";
import { HandoverAction, QualitySchema, SaveQuality, type Quality } from "./contracts";
import { handoverDenied, type HandoversWorkflow } from "./context";
import type { HandoverCargoTransactions } from "./ledger";

export class HandoverQuality {
  constructor(readonly workflow: HandoversWorkflow, readonly cargo: HandoverCargoTransactions) {}
  private async source(context: HandoversContext, enterpriseId: string, orderId: string, positionId: string) {
    const order = await this.workflow.order(context, orderId), position = await context.store.transportPlans.get("position", positionId);
    if (!position || position.tenantId !== context.access.tenantId || position.orderId !== order.id || position.enterpriseId !== order.enterpriseId || position.location.kind !== "node") handoverDenied("检验只能读取原合同节点实存货物");
    if (enterpriseId !== order.enterpriseId) {
      const handovers = await context.store.handovers.records(order.id, "handover");
      const received = handovers.find(value => ["confirmed", "correction_requested"].includes(value.state) && value.receiverEnterpriseId === enterpriseId && value.destinationPositionIds.includes(positionId));
      if (!received) handoverDenied("非整单企业仅能检验经原交接获收的货物");
      await this.workflow.receiver(context, order.id, received!.node, enterpriseId, received!.receiverCommissionId);
    }
    return { order, position: position! };
  }
  private async standard(context: HandoversContext, quality: Quality) {
    const { order, position } = await this.source(context, quality.operatorEnterpriseId, quality.orderId, quality.positionId);
    const standard = await context.store.resourceSafety.version(quality.standard), current = await context.store.resourceSafety.get(quality.standard.id);
    const line = order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === position.lineId && value.unit === position.unit) : undefined;
    if (!standard || !current || standard.tenantId !== context.access.tenantId || current.tenantId !== context.access.tenantId
      || standard.enterpriseId !== null && standard.enterpriseId !== quality.operatorEnterpriseId || current.activeVersion !== quality.standard.version
      || standard.state !== "active" || standard.data.kind !== "standard" || standard.data.purpose !== "cargo_quality"
      || standard.data.modes.length > 0 && !standard.data.modes.includes(quality.mode)
      || !line || !standard.data.cargoCategories.includes(line.category) || Date.parse(standard.data.validFrom) > Date.parse(quality.performedAt)
      || standard.data.validUntil && Date.parse(standard.data.validUntil) < Date.parse(quality.performedAt)) planConflict("须使用适用本货类、实际检验时间及受权主体的有效原检验标准");
    const movements = await context.store.transportPlans.records(order.id, "movement"), incoming = movements.filter(value => value.to.some(row => row.positionId === position.id));
    const receivedAt = incoming.reduce((latest, value) => Math.max(latest, Date.parse(value.occurredAt)), -Infinity);
    if (!incoming.length || Date.parse(quality.performedAt) > this.workflow.clock().getTime() || Date.parse(quality.performedAt) < receivedAt) planConflict("检验时间须沿原实际接收事实，不用系统补录时间冒充采样时间");
    const received = (await context.store.handovers.records(order.id, "handover")).find(value => ["confirmed", "correction_requested"].includes(value.state) && value.destinationPositionIds.includes(position.id));
    if (received) {
      const task = await this.workflow.waybill(context, received.waybillId); if (task.waybill.mode !== quality.mode) planConflict("检验方式不符原实际入站运单");
    } else {
      const plans = await context.store.transportPlans.records(order.id, "plan");
      if (position.location.kind !== "node" || !plans.some(plan => plan.state === "confirmed" && plan.flows.some(flow => flow.cargo.some(row => row.lineId === position.lineId)
        && plan.segments.some(segment => segment.id === flow.segmentId && segment.mode === quality.mode && position.location.kind === "node"
          && segment.from.id === position.location.node.id && segment.from.version === position.location.node.version)))) planConflict("原计划未提供本位置适用的运输方式");
    }
    return { order, position, standard: standard! };
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveQuality.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:inspect", "save_quality", command.id ?? command.positionId, command, async context => {
      const { order, position } = await this.source(context, enterpriseId, command.orderId, command.positionId); expectPlanRevision(position, command.expectedPositionRevision);
      const previous = command.id ? await workflow.get(context, "quality", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.operatorEnterpriseId !== enterpriseId || previous.positionId !== position.id || previous.orderId !== order.id)) planConflict("只能编辑本企业同份货物的检验草稿");
      positive(command.quantity, position.unit);
      const predecessor = command.previousQualityId ? await workflow.get(context, "quality", command.previousQualityId) : null, stamp = workflow.stamp(context, previous);
      let sourceHoldId = command.sourceHoldId, isolationSourceId = stamp.id, rootQualityId = stamp.id;
      if (predecessor) {
        if (predecessor.state !== "recorded" || predecessor.operatorEnterpriseId !== enterpriseId || predecessor.positionId !== position.id || predecessor.evaluation?.outcome === "passed"
          || !predecessor.holdId || compare(decimal(predecessor.quantity), decimal(command.quantity)) !== 0 || Date.parse(command.performedAt) <= Date.parse(predecessor.performedAt)) planConflict("复检须沿未通过的原检验同份隔离量，并保留后续真实采样时间");
        if (sourceHoldId && sourceHoldId !== predecessor.holdId) planConflict("复检不能更换原隔离");
        sourceHoldId = predecessor.holdId; isolationSourceId = predecessor.isolationSourceId; rootQualityId = predecessor.rootQualityId;
      } else if (sourceHoldId) {
        const hold = await context.store.transportPlans.get("hold", sourceHoldId);
        if (!hold || hold.tenantId !== context.access.tenantId || hold.orderId !== order.id || hold.positionId !== position.id || !hold.sourceId) planConflict("只能接续该份货物的原交接隔离");
        const handover = await workflow.get(context, "handover", hold!.sourceId!);
        if (!["confirmed", "correction_requested"].includes(handover.state) || handover.receiverEnterpriseId !== enterpriseId || !handover.destinationPositionIds.includes(position.id) || !handover.holdIds.includes(sourceHoldId)) handoverDenied("货物隔离不是本接收方的原交接结果");
        isolationSourceId = hold!.sourceId!;
      }
      const value = QualitySchema.parse({ ...stamp, enterpriseId: order.enterpriseId, operatorEnterpriseId: enterpriseId, orderId: order.id, state: "draft",
        positionId: position.id, positionRevision: position.revision, quantity: command.quantity, mode: command.mode, standard: command.standard, observations: command.observations,
        performedAt: command.performedAt, performedBy: command.performedBy, evidence: command.evidence, previousQualityId: command.previousQualityId,
        rootQualityId, sourceHoldId, isolationSourceId, evaluation: null, holdId: null, recordedAt: null, isolation: "not_evaluated", externalConnection: "not_connected" });
      await this.standard(context, value); await context.store.handovers.save({ kind: "quality", value }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_quality", { kind: "quality", value });
    });
  }
  record(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = HandoverAction.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:inspect", "record_quality", id, command, async context => {
      const previous = await workflow.get(context, "quality", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "draft" || previous.operatorEnterpriseId !== enterpriseId) handoverDenied("只能确认本企业的原检验草稿");
      const { order, standard } = await this.standard(context, previous), siblings = await context.store.handovers.records(order.id, "quality");
      if (previous.previousQualityId && siblings.some(value => value.state === "recorded" && value.previousQualityId === previous.previousQualityId)) planConflict("原检验已有后继复检，不能并行释放同份隔离");
      if (!previous.previousQualityId && previous.sourceHoldId && siblings.some(value => value.state === "recorded" && value.sourceHoldId === previous.sourceHoldId)) planConflict("该份原隔离已有检验记录，后续须沿原检验复检链办理");
      const evaluation = evaluateInspection(standard.data, previous.observations);
      if (previous.sourceHoldId && evaluation.outcome === "passed") await workflow.enterprise(context, enterpriseId, "handovers:confirm", true);
      const holdId = await this.cargo.inspectIn(context, order, previous, evaluation.outcome === "passed");
      const value: Quality = { ...previous, ...workflow.stamp(context, previous), state: "recorded", evaluation, holdId, recordedAt: workflow.clock().toISOString(),
        evidence: command.evidence, isolation: evaluation.outcome !== "passed" ? "logical_hold" : previous.sourceHoldId ? "released_after_recheck" : "not_required" };
      await context.store.handovers.save({ kind: "quality", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, "record_quality", { kind: "quality", value });
      await workflow.event(context, receipt, "cargo_quality_recorded", { kind: "quality", value }, command.evidence); return receipt;
    });
  }
}
