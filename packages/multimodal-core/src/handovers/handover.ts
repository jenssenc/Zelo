/** 交出方冻结待交接量，接收方确认才转节点；分批、短少和反向更正都沿同一数量账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal, exact } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { ConfirmHandover, HandoverAction, HandoverSchema, RejectHandover, ReverseHandover, SaveHandover, type Handover } from "./contracts";
import { handoverDenied, type HandoversWorkflow } from "./context";
import { HandoverCargoTransactions } from "./ledger";
import type { HandoversContext } from "./ports";
import type { HandoverStations } from "./stations";

export class HandoversLifecycle {
  constructor(readonly workflow: HandoversWorkflow, readonly cargo: HandoverCargoTransactions, readonly stations: HandoverStations) {}
  private sender(value: Handover, enterpriseId: string) { if (value.operatorEnterpriseId !== enterpriseId) handoverDenied("只有原交出企业可提交或撤回交接"); }
  private async receiver(context: HandoversContext, value: Handover, enterpriseId: string, signature: Handover["externalSignature"], mode: "confirm" | "reject" | "reverse" = "confirm") {
    if (enterpriseId !== value.receiverEnterpriseId) handoverDenied("只有原接收方或其真实外部代录企业可确认交接");
    const receiver = await this.workflow.receiver(context, value.orderId, value.node, value.receiverEnterpriseId, value.receiverCommissionId, mode === "confirm", value.projectTransfer?.receiver, "load");
    if (receiver.receiverPartyId !== value.receiverPartyId) planConflict("原接收主体关系已变化");
    if (value.receiverPartyId) {
      if (!signature || Date.parse(signature.signedAt) > this.workflow.clock().getTime() || Date.parse(signature.signedAt) < Date.parse(mode === "reverse" ? value.receivedAt! : value.occurredAt)) planConflict("未入驻接收方须有本次真实签署凭证及时间");
    } else if (signature || context.access.userId === (mode === "reverse" ? value.reversalRequestedBy : value.submittedBy)) handoverDenied("平台内双方须由不同实际办理人确认，不接受外部代录代替双签");
  }
  /** 下一委托按原货物行累计已收和待收，不能借不同交接号突破接受范围。 */
  private async receiverCargo(context: HandoversContext, value: Handover, accepted?: Handover["accepted"]) {
    if (value.projectTransfer) return; // 项目参加者按真实上下段flow、合同及原委托累计已收/待收，不能用上段旧合同账重复核算。
    if (!value.receiverCommissionId) return;
    const commission = await context.store.transportPlans.get("commission", value.receiverCommissionId);
    if (!commission || commission.orderId !== value.orderId || commission.tenantId !== value.tenantId) handoverDenied("原接收委托不符");
    const positions = await context.store.transportPlans.records(value.orderId, "position"), totals = new Map<string, ReturnType<typeof decimal>>();
    const count = (lines: { positionId: string; quantity: string }[]) => {
      for (const line of lines) {
        const position = positions.find(row => row.id === line.positionId);
        if (!position || position.tenantId !== value.tenantId || position.enterpriseId !== value.enterpriseId) handoverDenied("接收货物来源不符");
        const key = `${position!.lineId}:${position!.unit}`;
        totals.set(key, add(totals.get(key) ?? exact(0n), decimal(line.quantity)));
      }
    };
    for (const other of await context.store.handovers.records(value.orderId, "handover")) {
      if (other.id === value.id || other.receiverCommissionId !== value.receiverCommissionId) continue;
      if (other.state === "submitted") count(other.lines);
      else if (["confirmed", "correction_requested"].includes(other.state)) count(other.accepted.map(line => ({ positionId: line.positionId, quantity: line.acceptedQuantity })));
    }
    count(accepted ? accepted.map(line => ({ positionId: line.positionId, quantity: line.acceptedQuantity })) : value.lines);
    for (const [key, total] of totals) {
      const line = commission!.cargo.find(row => `${row.lineId}:${row.unit}` === key);
      if (!line || compare(total, decimal(line.quantity)) > 0) planConflict("交接货物行或累计接收量超出原已接受委托");
    }
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveHandover.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "save_handover", command.id ?? command.waybillId, command, async context => {
      const { order, waybill, segment } = await workflow.waybill(context, command.waybillId); expectPlanRevision(waybill, command.expectedWaybillRevision);
      if (waybill.operatorEnterpriseId !== enterpriseId || waybill.state !== "arrived" || !waybill.arrivedAt) handoverDenied("须由原承运企业据实交出已到达货物");
      if (Date.parse(command.occurredAt) < Date.parse(waybill.arrivedAt!) || Date.parse(command.occurredAt) > workflow.clock().getTime()) planConflict("交接时间须在原实际到达之后且不能在未来");
      const receiver = await workflow.receiver(context, order.id, segment.to, command.receiverEnterpriseId, command.receiverCommissionId, true, command.receiverExecution),
        projectTransfer = await workflow.transfer(context, waybill, command.receiverEnterpriseId, command.receiverCommissionId, command.receiverExecution),
        previous = command.id ? await workflow.get(context, "handover", command.id) : undefined;
      expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.waybillId !== waybill.id || previous.stationStayId !== command.stationStayId || previous.operatorEnterpriseId !== enterpriseId)) planConflict("只能编辑本企业同运单及存储预留尚未提交的交接草稿");
      const value = HandoverSchema.parse({ ...workflow.stamp(context, previous), enterpriseId: order.enterpriseId, operatorEnterpriseId: enterpriseId, orderId: order.id,
        state: "draft", waybillId: waybill.id, waybillRevision: waybill.revision, node: segment.to, stationStayId: command.stationStayId, ...receiver, ...(projectTransfer ? { projectTransfer } : {}), lines: command.lines,
        occurredAt: command.occurredAt, evidence: command.evidence, photos: command.photos, submittedBy: null, submittedAt: null, decidedBy: null, decidedAt: null,
        receivedAt: null, decisionEvidence: null, externalSignature: null, accepted: [], holdIds: [], movementId: null, destinationPositionIds: [],
        reversedMovementId: null, reversalEvidence: null, reversalRequestedBy: null, reversalRequestedAt: null, reversalDecision: null, reversalSignature: null, resultWaybillRevision: null, externalConnection: "not_connected" });
      const facts = await workflow.cargoFacts(context, order.id);
      const stay = await this.stations.stay(context, value.stationStayId, value.receiverEnterpriseId);
      if (stay.state !== "reserved" || stay.waybillId !== waybill.id || stay.receiverCommissionId !== value.receiverCommissionId
        || JSON.stringify(stay.projectTransfer) !== JSON.stringify(projectTransfer)) planConflict("交接须关联接收方同运单与准确执行依据的原存储预留");
      for (const line of value.lines) {
        const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
        if (!position || position.location.kind !== "waybill" || position.location.waybillId !== waybill.id || position.location.phase !== "arrived") planConflict("交接行须来自本运单到达保管量");
        this.cargo.measure(position, line.quantity, line.measurement, value.occurredAt);
        if (line.containerMarks.length) planConflict("箱封交接须先接入原箱货区间参加者，不能把手填箱号当作实际装箱事实");
      }
      await context.store.handovers.save({ kind: "handover", value }, command.expectedRevision); return workflow.result(context, enterpriseId, command.operationId, "save_handover", { kind: "handover", value });
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = HandoverAction.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "submit_handover", id, command, async context => {
      const previous = await workflow.get(context, "handover", id); this.sender(previous, enterpriseId); expectPlanRevision(previous, command.expectedRevision);
      const { order, waybill } = await workflow.waybill(context, previous.waybillId);
      if (previous.state !== "draft" || waybill.state !== "arrived" || waybill.revision !== previous.waybillRevision) planConflict("交接草稿或原运单版本已变化");
      const stay = await this.stations.stay(context, previous.stationStayId, previous.receiverEnterpriseId);
      if (stay.state !== "reserved" || (await context.store.handovers.records(order.id, "handover")).some(value => value.id !== previous.id && value.stationStayId === stay.id && value.state === "submitted")) planConflict("原存储预留已变化或已用于另一待确认交接");
      await workflow.receiver(context, order.id, previous.node, previous.receiverEnterpriseId, previous.receiverCommissionId, true, previous.projectTransfer?.receiver);
      await this.receiverCargo(context, previous);
      const holdIds = await this.cargo.submitIn(context, order, previous), value: Handover = { ...previous, ...workflow.stamp(context, previous), state: "submitted", holdIds,
        submittedBy: context.access.userId, submittedAt: workflow.clock().toISOString(), evidence: command.evidence };
      await context.store.handovers.save({ kind: "handover", value }, previous.revision);
      const receipt = workflow.result(context, enterpriseId, command.operationId, "submit_handover", { kind: "handover", value });
      await workflow.event(context, receipt, "handover_submitted", { kind: "handover", value }, command.evidence); return receipt;
    });
  }
  confirm(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ConfirmHandover.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:confirm", "confirm_handover", id, command, async context => {
      const previous = await workflow.get(context, "handover", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "submitted") planConflict("只有原已提交交接可由对方确认");
      await this.receiver(context, previous, enterpriseId, command.externalSignature);
      await this.receiverCargo(context, previous, command.lines);
      if (Date.parse(command.receivedAt) < Date.parse(previous.occurredAt) || Date.parse(command.receivedAt) > workflow.clock().getTime()) planConflict("实收时间须在交出后且不能在未来");
      if (command.externalSignature && Date.parse(command.externalSignature.signedAt) < Date.parse(command.receivedAt)) planConflict("外部实收签署不得早于实际接收");
      const { order, waybill } = await workflow.waybill(context, previous.waybillId);
      if (waybill.state !== "arrived") planConflict("原运单不在到达待交接状态");
      const transfer = await this.cargo.confirmIn(context, order, previous, command.lines, command.operationId, command.receivedAt, command.evidence);
      const stay = await this.stations.receiveIn(context, previous, command.lines, command.receivedAt, transfer.destinationPositionIds);
      const facts = await workflow.cargoFacts(context, order.id), remaining = facts.positions.some(value => value.location.kind === "waybill" && value.location.waybillId === waybill.id && compare(decimal(value.quantity), exact(0n)) > 0);
      const nextWaybill = { ...waybill, ...workflow.stamp(context, waybill), state: remaining ? "arrived" as const : "completed" as const };
      await context.store.waybills.save({ kind: "waybill", value: nextWaybill }, waybill.revision);
      const value: Handover = { ...previous, ...workflow.stamp(context, previous), ...transfer, state: "confirmed", accepted: command.lines, receivedAt: command.receivedAt,
        decidedBy: context.access.userId, decidedAt: workflow.clock().toISOString(), decisionEvidence: command.evidence, externalSignature: command.externalSignature, resultWaybillRevision: nextWaybill.revision };
      await context.store.handovers.save({ kind: "handover", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, "confirm_handover", { kind: "handover", value }, [{ kind: "stay", value: stay }]);
      await workflow.event(context, receipt, "handover_confirmed", { kind: "handover", value }, command.evidence); return receipt;
    });
  }
  end(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, reject: boolean) {
    const rejected = reject ? RejectHandover.parse(input) : null, command = rejected ?? HandoverAction.parse(input), signature = rejected?.externalSignature ?? null,
      { workflow } = this, action = reject ? "reject_handover" : "withdraw_handover";
    return workflow.change(principal, enterpriseId, reject ? "handovers:confirm" : "handovers:manage", action, id, command, async context => {
      const previous = await workflow.get(context, "handover", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "submitted") planConflict("已确认交接须按原更正办理");
      if (reject) {
        await this.receiver(context, previous, enterpriseId, signature, "reject");
      } else this.sender(previous, enterpriseId);
      const order = await workflow.order(context, previous.orderId); await this.cargo.releaseSubmittedIn(context, order, previous, command.evidence);
      const value: Handover = { ...previous, ...workflow.stamp(context, previous), state: reject ? "rejected" : "withdrawn", decidedBy: context.access.userId,
        decidedAt: workflow.clock().toISOString(), decisionEvidence: command.evidence, externalSignature: signature };
      await context.store.handovers.save({ kind: "handover", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, action, { kind: "handover", value });
      await workflow.event(context, receipt, reject ? "handover_rejected" : "handover_withdrawn", { kind: "handover", value }, command.evidence); return receipt;
    });
  }
  requestReversal(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = HandoverAction.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "request_handover_reversal", id, command, async context => {
      const previous = await workflow.get(context, "handover", id); this.sender(previous, enterpriseId); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "confirmed") planConflict("仅可对原已确认交接申请反向更正");
      const value: Handover = { ...previous, ...workflow.stamp(context, previous), state: "correction_requested", reversalEvidence: command.evidence,
        reversalRequestedBy: context.access.userId, reversalRequestedAt: workflow.clock().toISOString(), reversalDecision: "requested", reversalSignature: null };
      await context.store.handovers.save({ kind: "handover", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, "request_handover_reversal", { kind: "handover", value });
      await workflow.event(context, receipt, "handover_correction_requested", { kind: "handover", value }, command.evidence); return receipt;
    });
  }
  endReversal(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, reject: boolean) {
    const rejected = reject ? ReverseHandover.parse(input) : null, command = rejected ?? HandoverAction.parse(input), { workflow } = this,
      action = reject ? "reject_handover_reversal" : "withdraw_handover_reversal";
    return workflow.change(principal, enterpriseId, reject ? "handovers:confirm" : "handovers:manage", action, id, command, async context => {
      const previous = await workflow.get(context, "handover", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "correction_requested") planConflict("原交接没有待确认的反向更正");
      if (reject) await this.receiver(context, previous, enterpriseId, rejected!.externalSignature, "reverse"); else this.sender(previous, enterpriseId);
      const value: Handover = { ...previous, ...workflow.stamp(context, previous), state: "confirmed", reversalDecision: reject ? "rejected" : "withdrawn",
        reversalEvidence: command.evidence, reversalSignature: rejected?.externalSignature ?? null };
      await context.store.handovers.save({ kind: "handover", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, action, { kind: "handover", value });
      await workflow.event(context, receipt, reject ? "handover_correction_rejected" : "handover_correction_withdrawn", { kind: "handover", value }, command.evidence); return receipt;
    });
  }
  reverse(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ReverseHandover.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:confirm", "reverse_handover", id, command, async context => {
      const previous = await workflow.get(context, "handover", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "correction_requested") planConflict("须先由交出方提出原交接更正申请");
      await this.receiver(context, previous, enterpriseId, command.externalSignature, "reverse");
      const { order, waybill } = await workflow.waybill(context, previous.waybillId);
      const reversedMovementId = await this.cargo.reverseIn(context, order, previous, command.operationId, command.evidence);
      const stay = await this.stations.reverseIn(context, previous);
      const nextWaybill = { ...waybill, ...workflow.stamp(context, waybill), state: "arrived" as const }; await context.store.waybills.save({ kind: "waybill", value: nextWaybill }, waybill.revision);
      const value: Handover = { ...previous, ...workflow.stamp(context, previous), state: "reversed", reversalDecision: "reversed", reversedMovementId, reversalSignature: command.externalSignature,
        reversalEvidence: command.evidence, resultWaybillRevision: nextWaybill.revision };
      await context.store.handovers.save({ kind: "handover", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, "reverse_handover", { kind: "handover", value }, [{ kind: "stay", value: stay }]);
      await workflow.event(context, receipt, "handover_reversed", { kind: "handover", value }, command.evidence); return receipt;
    });
  }
}
