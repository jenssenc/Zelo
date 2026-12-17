/** 交出方冻结待交接量，接收方确认才转节点；分批、短少和反向更正都沿同一数量账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal, exact, multiply } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, quantity, sumQuantity } from "../transport-plans/rules";
import { ConfirmHandover, HandoverAction, HandoverSchema, HandoversReceiptSchema, RejectHandover, ReverseHandover, SaveDirectHandoverSource, SaveHandover,
  type DirectHandoverTarget, type Handover, type HandoverRecord } from "./contracts";
import { handoverDenied, type HandoversWorkflow } from "./context";
import { HandoverCargoTransactions } from "./ledger";
import type { HandoversContext } from "./ports";
import type { HandoverStations } from "./stations";
import type { HandoverWeighings } from "./weighing/service";
import type { Trip, Waybill } from "../waybills/contracts";
import type { DirectMeasuredBox } from "../waybills/box-capacity";
import { ProjectTransferHandoverSchema } from "../transport-plans/project-handover-contracts";
import type { ConfirmProjectDirectTransfer } from "./direct-transfer-contracts";
import { assertHandoverBoxSourceIn, assertManifestLine, prepareWholeBoxLinesIn, receiveWholeBoxesIn, sharedBoxArrivalIn, wholeBoxSourceIn } from "./whole-box-transfer";
import { sameSharedBoxArrival, wholeBoxManifestMeasurement, type WholeBoxTransfer } from "./whole-box-contracts";
import { legacyDirectBoxFlowIn } from "./direct-box-transfer";

type SaveHandoverDraft = ReturnType<typeof SaveHandover.parse> | SaveDirectHandoverSource;
type ConfirmStationReceipt = ReturnType<typeof ConfirmHandover.parse>;

export class HandoversLifecycle {
  constructor(readonly workflow: HandoversWorkflow, readonly cargo: HandoverCargoTransactions, readonly stations: HandoverStations, readonly weighing?: HandoverWeighings) {}
  private sender(value: Handover, enterpriseId: string) { if (value.operatorEnterpriseId !== enterpriseId) handoverDenied("只有原交出企业可提交或撤回交接"); }
  private async receiver(context: HandoversContext, value: Handover, enterpriseId: string, signature: Handover["externalSignature"], mode: "confirm" | "reject" | "reverse" = "confirm") {
    if (enterpriseId !== value.receiverEnterpriseId) handoverDenied("只有原接收方或其真实外部代录企业可确认交接");
    const receiver = await this.workflow.receiver(context, value.orderId, value.node, value.receiverEnterpriseId, value.receiverCommissionId, mode === "confirm", value.reverseTransfer?.receiver ?? value.projectTransfer?.receiver, "load");
    if (receiver.receiverPartyId !== value.receiverPartyId) planConflict("原接收主体关系已变化");
    if (value.receiverPartyId) {
      if (!signature || Date.parse(signature.signedAt) > this.workflow.clock().getTime() || Date.parse(signature.signedAt) < Date.parse(mode === "reverse" ? value.receivedAt! : value.occurredAt)) planConflict("未入驻接收方须有本次真实签署凭证及时间");
    } else if (signature || context.access.userId === (mode === "reverse" ? value.reversalRequestedBy : value.submittedBy)) handoverDenied("平台内双方须由不同实际办理人确认，不接受外部代录代替双签");
  }
  /** 下一委托按原货物行累计已收和待收，不能借不同交接号突破接受范围。 */
  private async receiverCargo(context: HandoversContext, value: Handover, accepted?: Handover["accepted"]) {
    if (value.projectTransfer || value.reverseTransfer) return; // 对应参加者按真实上下段flow累计已收/待收，不能用正向旧委托重复核算。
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
  private async directTarget(context: HandoversContext, source: Waybill, target: DirectHandoverTarget, enterpriseId: string) {
    const outgoing = await this.workflow.waybill(context, target.waybillId), project = outgoing.project;
    expectPlanRevision(outgoing.waybill, target.revision);
    if (!source.projectExecution && !source.reverseExecution && !project && !outgoing.reverse) {
      if (outgoing.waybill.state !== "draft" || outgoing.waybill.tripId || outgoing.waybill.operatorEnterpriseId !== enterpriseId
        || outgoing.commission?.state !== "accepted" || !await legacyDirectBoxFlowIn(context, source, outgoing.waybill))
        return planConflict("普通合同整箱须沿本合同同计划的原前序与已接受下段草稿运单");
      return { waybill: outgoing.waybill, reference: undefined };
    }
    if (!source.projectExecution || source.reverseExecution || source.id === outgoing.waybill.id || !project || outgoing.reverse
      || outgoing.waybill.state !== "draft" || outgoing.waybill.tripId || outgoing.waybill.operatorEnterpriseId !== enterpriseId
      || project.reference.projectId !== source.projectExecution.projectId
      || outgoing.segment.from.id !== source.receiver.node?.id || outgoing.segment.from.version !== source.receiver.node?.version
      || !project.flow.sources.some(value => value.flowId === source.flowId))
      return planConflict("直接过驳须沿本项目真实前序和接收企业的同节点下段草稿运单");
    if (outgoing.waybill.railwayService === "bulk_request") return planConflict("铁路大宗须沿原请车货物预留、转配和实装依据办理");
    return { waybill: outgoing.waybill, reference: project.reference };
  }
  private async assertDirectBoxAmount(context: HandoversContext, value: Handover, source: Waybill, target: Waybill) {
    const link = await legacyDirectBoxFlowIn(context, source, target), boxes = value.wholeBoxTransfer?.boxes;
    if (!link || !boxes?.length || value.receiverPartyId || value.stationStayId || value.receiverCommissionId !== target.commissionId
      || value.wholeBoxTransfer?.sharedArrival) return planConflict("整箱直转须沿本票完整原箱及原下段接受委托");
    const { positions } = await this.workflow.cargoFacts(context, value.orderId);
    for (const line of value.lines) {
      const box = boxes.find(box => box.positionIds.includes(line.positionId)), position = positions.find(row => row.id === line.positionId);
      if (!box || !position || !target.cargo.some(row => row.lineId === position.lineId && row.unit === position.unit
        && row.containerType === box.containerType && row.containerIds.includes(box.container.id)))
        return planConflict("原箱及清单逐行须对应下段原运单，不能只移动部分箱货");
    }
    const others = (await context.store.handovers.records(value.orderId, "handover")).filter(row => row.id !== value.id && row.directTarget
      && (row.state === "submitted" || row.state === "confirmed") && row.wholeBoxTransfer);
    const amounts: Array<{ sourceFlowId: string; lineId: string; unit: string; quantity: string }> = [];
    for (const row of [...others, value]) {
      const after = row.id === value.id ? target : await context.store.waybills.version("waybill", row.directTarget!.waybillId, row.directTarget!.revision);
      if (!after || after.orderId !== target.orderId) return planConflict("已有整箱交出缺少准确下段原版本");
      if (after.planId !== target.planId || after.flowId !== target.flowId) continue;
      if (after.id === target.id && row.id !== value.id && row.state === "submitted" && (after.revision !== target.revision || row.waybillId === value.waybillId))
        planConflict("下段已有同上段或旧版本的原待收箱货，须先处理原交出");
      const up = row.id === value.id ? source : await context.store.waybills.version("waybill", row.waybillId, row.waybillRevision);
      const original = up && await legacyDirectBoxFlowIn(context, up, after);
      if (!up || !original) return planConflict("待收原箱缺少本计划原前序");
      for (const line of row.lines) {
        const position = positions.find(item => item.id === line.positionId);
        if (!position || !original.incoming.cargo.some(item => item.lineId === position.lineId && item.unit === position.unit))
          return planConflict("原箱货不属于本下段流的前序货物分配");
        amounts.push({ sourceFlowId: up.flowId, lineId: position.lineId, unit: position.unit, quantity: line.quantity });
      }
    }
    for (const upstream of link.flow.sources) for (const line of upstream.cargo)
      if (compare(sumQuantity(amounts.filter(row => row.sourceFlowId === upstream.flowId && row.lineId === line.lineId && row.unit === line.unit), row => row.quantity), decimal(line.quantity)) > 0)
        planConflict("整箱交出累计超过原前序流分配量");
  }
  private async assertDirectAmount(context: HandoversContext, value: Handover, target: Waybill) {
    const project = value.projectTransfer;
    if (!project || value.stationStayId !== null || !value.directTarget || value.reverseTransfer || value.receiverPartyId)
      return planConflict("本次直接过驳缺少原项目双边依据");
    const containers = context.store.containers;
    if (!containers) return planConflict("原箱货参加者尚未接入，不能核实散货交出");
    const originalProject = await this.workflow.projects().workflow.project(context, project.source.projectId);
    for (const orderId of originalProject.contractIds) if ((await containers.bindings({ orderId })).some(row => row.state === "packed"))
      planConflict("原项目存在未结束的装箱区间，须先核原箱货保管关系");
    const pending = (await context.store.handovers.projectRecords(originalProject.id, "handover")).filter(row =>
      row.id !== value.id && row.state === "submitted" && row.directTarget?.waybillId === target.id);
    if (pending.some(row => row.directTarget?.revision !== target.revision || row.waybillId === value.waybillId))
      planConflict("同一下段存在旧版本或同上段运单的待确认交出，须先处理原交接");
    const { positions } = await this.workflow.cargoFacts(context, value.orderId), totals = new Map<string, ReturnType<typeof decimal>>();
    for (const row of [...pending, value]) for (const line of row.lines) {
      const position = positions.find(item => item.id === line.positionId);
      if (!position || position.location.kind !== "waybill" || position.location.waybillId !== row.waybillId || position.location.phase !== "arrived")
        return planConflict("拟过驳货物必须仍在该上段运单的实到保管中");
      const cargo = target.cargo.find(item => item.lineId === position.lineId && item.unit === position.unit);
      if (!cargo || cargo.containerIds.length || cargo.containerType !== null || cargo.unit === "container")
        return planConflict("拟过驳货物须对应下段运单的散货计量");
      const key = `${position.lineId}:${position.unit}`;
      const total = add(totals.get(key) ?? exact(0n), decimal(line.quantity));
      if (compare(total, decimal(cargo.quantity)) > 0) planConflict("同一下段运单的待确认过驳量超过原运单货量");
      totals.set(key, total);
    }
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    return this.saveDraft(principal, enterpriseId, SaveHandover.parse(input));
  }
  saveDirectSource(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    return this.saveDraft(principal, enterpriseId, SaveDirectHandoverSource.parse(input));
  }
  private saveDraft(principal: CorePrincipal, enterpriseId: string, command: SaveHandoverDraft) {
    const { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "save_handover", command.id ?? command.waybillId, command, async context => {
      const { order, waybill, segment } = await workflow.waybill(context, command.waybillId); expectPlanRevision(waybill, command.expectedWaybillRevision);
      if (waybill.operatorEnterpriseId !== enterpriseId || waybill.state !== "arrived" || !waybill.arrivedAt) handoverDenied("须由原承运企业据实交出已到达货物");
      if (Date.parse(command.occurredAt) < Date.parse(waybill.arrivedAt!) || Date.parse(command.occurredAt) > workflow.clock().getTime()) planConflict("交接时间须在原实际到达之后且不能在未来");
      const direct = "directTarget" in command ? await this.directTarget(context, waybill, command.directTarget, command.receiverEnterpriseId) : undefined;
      const target = "directTarget" in command ? command.directTarget : undefined, stationStayId = "stationStayId" in command ? command.stationStayId : null;
      const execution = direct?.reference ?? ("receiverExecution" in command ? command.receiverExecution : undefined);
      const receiver = await workflow.receiver(context, order.id, segment.to, command.receiverEnterpriseId, command.receiverCommissionId, true, execution),
        projectTransfer = await workflow.transfer(context, waybill, command.receiverEnterpriseId, command.receiverCommissionId, execution),
        reverseTransfer = await workflow.reverseTransfer(context, waybill, command.receiverEnterpriseId, command.receiverCommissionId, execution),
        previous = command.id ? await workflow.get(context, "handover", command.id) : undefined;
      expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.waybillId !== waybill.id || previous.stationStayId !== stationStayId
        || JSON.stringify(previous.directTarget) !== JSON.stringify(target) || previous.operatorEnterpriseId !== enterpriseId))
        planConflict("只能编辑本企业尚未提交且沿原运单及原接收关系的交接草稿");
      const observations = "sealedBoxes" in command ? command.sealedBoxes : undefined;
      if (!command.lines.length && !observations?.length) planConflict("须选择货物行或填写实际整箱交出的依据");
      const provisionalLines = command.lines.length ? command.lines.map(({ originWeighing: _origin, ...line }) => line)
        : await prepareWholeBoxLinesIn(context, waybill, observations!, command.occurredAt);
      let value = HandoverSchema.parse({ ...workflow.stamp(context, previous), enterpriseId: order.enterpriseId, operatorEnterpriseId: enterpriseId, orderId: order.id,
        state: "draft", waybillId: waybill.id, waybillRevision: waybill.revision, node: segment.to, stationStayId, ...receiver, ...(target ? { directTarget: target } : {}),
        ...(projectTransfer ? { projectTransfer } : {}), ...(reverseTransfer ? { reverseTransfer } : {}), lines: provisionalLines,
        occurredAt: command.occurredAt, evidence: command.evidence, photos: command.photos, submittedBy: null, submittedAt: null, decidedBy: null, decidedAt: null,
        receivedAt: null, decisionEvidence: null, externalSignature: null, accepted: [], holdIds: [], movementId: null, destinationPositionIds: [],
        reversedMovementId: null, reversalEvidence: null, reversalRequestedBy: null, reversalRequestedAt: null, reversalDecision: null, reversalSignature: null, resultWaybillRevision: null, externalConnection: "not_connected" });
      const facts = await workflow.cargoFacts(context, order.id);
      if (direct?.reference) await this.assertDirectAmount(context, value, direct.waybill);
      if (!direct) {
        if (!value.stationStayId) return planConflict("交接须关联原存储预留");
        const stay = await this.stations.stay(context, value.stationStayId, value.receiverEnterpriseId);
        if (stay.state !== "reserved" || stay.waybillId !== waybill.id || stay.receiverCommissionId !== value.receiverCommissionId
          || JSON.stringify(stay.projectTransfer) !== JSON.stringify(projectTransfer)
          || JSON.stringify(stay.reverseTransfer) !== JSON.stringify(reverseTransfer)) planConflict("交接须关联接收方同运单与准确执行依据的原存储预留");
      }
      for (const line of value.lines) {
        const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
        if (!position || position.location.kind !== "waybill" || position.location.waybillId !== waybill.id || position.location.phase !== "arrived") planConflict("交接行须来自本运单到达保管量");
        if (line.containerMarks.length) planConflict("原箱关联由装箱事实生成；请登记现场箱号和所见封志");
      }
      const wholeBox = await wholeBoxSourceIn(context, waybill, value, facts.positions, observations, workflow.clock());
      if (wholeBox) {
        if (command.lines.some(line => line.originWeighing)) planConflict("未开箱交接不能把逐行发磅材料当作本次实测");
        value = HandoverSchema.parse({ ...value, wholeBoxTransfer: wholeBox, lines: value.lines.map(line => {
          assertManifestLine(line.measurement, value.occurredAt, workflow.clock());
          const box = wholeBox.boxes.find(row => row.positionIds.includes(line.positionId))!;
          return { ...line, condition: box.sent.exterior, containerMarks: [{ containerId: box.container.id, seal: box.sent.seal }],
            measurement: wholeBoxManifestMeasurement(value.occurredAt, line.evidence) };
        }) });
      } else {
        for (const line of value.lines) this.cargo.measure(facts.positions.find(row => row.id === line.positionId)!, line.quantity, line.measurement, value.occurredAt);
      }
      if (direct && !direct.reference) await this.assertDirectBoxAmount(context, value, waybill, direct.waybill);
      if (command.lines.some(line => line.originWeighing)) {
        if (!this.weighing) planConflict("原交接双磅参加者尚未接入");
        value = HandoverSchema.parse({ ...value, lines: await this.weighing.originsIn(context, value, command.lines) });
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
      if (!previous.directTarget) {
        if (!previous.stationStayId) return planConflict("交接须关联原存储预留");
        const stay = await this.stations.stay(context, previous.stationStayId, previous.receiverEnterpriseId);
        if (stay.state !== "reserved" || (await context.store.handovers.records(order.id, "handover")).some(value => value.id !== previous.id && value.stationStayId === stay.id && value.state === "submitted")) planConflict("原存储预留已变化或已用于另一待确认交接");
      }
      await workflow.receiver(context, order.id, previous.node, previous.receiverEnterpriseId, previous.receiverCommissionId, true, previous.reverseTransfer?.receiver ?? previous.projectTransfer?.receiver);
      if (previous.directTarget) {
        const target = await this.directTarget(context, waybill, previous.directTarget, previous.receiverEnterpriseId);
        if (JSON.stringify(target.reference) !== JSON.stringify(previous.projectTransfer?.receiver)) planConflict("直接过驳的原下段执行依据已变化");
        if (target.reference) await this.assertDirectAmount(context, previous, target.waybill);
        else {
          await assertHandoverBoxSourceIn(context, waybill, previous, (await workflow.cargoFacts(context, order.id)).positions, workflow.clock());
          await this.assertDirectBoxAmount(context, previous, waybill, target.waybill);
        }
      } else await assertHandoverBoxSourceIn(context, waybill, previous, (await workflow.cargoFacts(context, order.id)).positions, workflow.clock());
      await this.receiverCargo(context, previous);
      if (previous.lines.some(line => line.originWeighing)) {
        if (!this.weighing) planConflict("原交接双磅参加者尚未接入");
        await this.weighing.assertOriginsIn(context, previous);
      }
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
      if (previous.wholeBoxTransfer?.sharedArrival) return this.confirmSharedBoxIn(context, enterpriseId, previous, command);
      if (command.sharedBoxCompanions) planConflict("当前交接不属于同箱共同实收");
      const prepared = await this.prepareStationReceiptIn(context, enterpriseId, previous, command);
      const { value, stay } = await this.recordStationReceiptIn(context, prepared, command);
      const receipt = workflow.result(context, enterpriseId, command.operationId, "confirm_handover", { kind: "handover", value }, [{ kind: "stay", value: stay }]);
      await workflow.event(context, receipt, "handover_confirmed", { kind: "handover", value }, command.evidence);
      return receipt;
    });
  }
  private async prepareStationReceiptIn(context: HandoversContext, enterpriseId: string, previous: Handover, command: ConfirmStationReceipt) {
    const { workflow } = this;
    if (previous.state !== "submitted") planConflict("只有原已提交交接可由对方确认");
    if (previous.directTarget) planConflict("直接过驳须沿原下段运单一并确认实装");
    await this.receiver(context, previous, enterpriseId, command.externalSignature);
    await this.receiverCargo(context, previous, command.lines);
    if (Date.parse(command.receivedAt) < Date.parse(previous.occurredAt) || Date.parse(command.receivedAt) > workflow.clock().getTime()) planConflict("实收时间须在交出后且不能在未来");
    if (command.externalSignature && Date.parse(command.externalSignature.signedAt) < Date.parse(command.receivedAt)) planConflict("外部实收签署不得早于实际接收");
    const { order, waybill } = await workflow.waybill(context, previous.waybillId);
    if (waybill.state !== "arrived") planConflict("原运单不在到达待交接状态");
    const source = await assertHandoverBoxSourceIn(context, waybill, previous, (await workflow.cargoFacts(context, order.id)).positions, workflow.clock()),
      boxTransfer = await receiveWholeBoxesIn(context, previous, source, command.lines, command.sealedBoxes, command.receivedAt, workflow.clock()),
      receiving = boxTransfer ? { ...previous, wholeBoxTransfer: { ...boxTransfer, ...(boxTransfer.sharedArrival ? { confirmationOperationId: command.operationId } : {}) } } : previous,
      accepted = boxTransfer ? command.lines.map(line => ({ ...line, measurement: wholeBoxManifestMeasurement(command.receivedAt, line.evidence) })) : command.lines;
    if (!this.weighing && (previous.lines.some(line => line.originWeighing) || command.lines.some(line => line.receiptFileId))) planConflict("原交接双磅参加者尚未接入");
    const weighingComparisons = this.weighing ? await this.weighing.comparisonsIn(context, previous, accepted, command.receivedAt) : [];
    return { order, waybill, previous, receiving, accepted, weighingComparisons };
  }
  private async recordStationReceiptIn(context: HandoversContext, prepared: Awaited<ReturnType<HandoversLifecycle["prepareStationReceiptIn"]>>,
    command: ConfirmStationReceipt, sharedOccupancy?: "primary" | "member") {
    const { workflow } = this, { order, waybill, previous, receiving, accepted, weighingComparisons } = prepared;
    const transfer = await this.cargo.confirmIn(context, order, receiving, accepted, command.operationId, command.receivedAt, command.evidence);
    const stay = await this.stations.receiveIn(context, receiving, accepted, command.receivedAt, transfer.destinationPositionIds, sharedOccupancy);
    const facts = await workflow.cargoFacts(context, order.id), remaining = facts.positions.some(value => value.location.kind === "waybill" && value.location.waybillId === waybill.id && compare(decimal(value.quantity), exact(0n)) > 0);
    const nextWaybill = { ...waybill, ...workflow.stamp(context, waybill), state: remaining ? "arrived" as const : "completed" as const };
    await context.store.waybills.save({ kind: "waybill", value: nextWaybill }, waybill.revision);
    const value: Handover = { ...receiving, ...workflow.stamp(context, previous), ...transfer, state: "confirmed", accepted,
      ...(weighingComparisons.length ? { weighingComparisons } : {}), receivedAt: command.receivedAt,
      decidedBy: context.access.userId, decidedAt: workflow.clock().toISOString(), decisionEvidence: command.evidence, externalSignature: command.externalSignature, resultWaybillRevision: nextWaybill.revision };
    await context.store.handovers.save({ kind: "handover", value }, previous.revision);
    return { value, stay };
  }
  /** 仅接收企业可列齐已签交出；各票都复核本人关系和准确到达版本，再给出本次共同实收可见范围。 */
  async sharedBoxMembersIn(context: HandoversContext, enterpriseId: string, anchor: Handover) {
    const { workflow } = this, shared = anchor.wholeBoxTransfer?.sharedArrival;
    if (!shared || !anchor.stationStayId || anchor.state !== "submitted" || anchor.receiverPartyId) return planConflict("原交接不是待确认的共同整箱交出");
    await workflow.assertReadIn(context, { kind: "handover", value: anchor }, enterpriseId);
    await this.receiver(context, anchor, enterpriseId, null);
    const { waybill } = await workflow.arrivedHandoverSourceIn(context, anchor), stay = await this.stations.stay(context, anchor.stationStayId, enterpriseId),
      proof = await sharedBoxArrivalIn(context, waybill, shared.container.id);
    if (stay.state !== "reserved" || !sameSharedBoxArrival(proof.arrival, shared) || !sameSharedBoxArrival(stay.sharedBox, shared))
      return planConflict("共同整箱的实到来源或场站预留已变化");
    await this.stations.station(context, stay.stationId, enterpriseId);
    const byWaybill = new Map<string, Handover>();
    for (const candidate of await context.store.handovers.stationRecords(stay.stationId, "stay")) {
      const expected = proof.positions.get(candidate.waybillId);
      if (!expected || candidate.state !== "reserved" || !sameSharedBoxArrival(candidate.sharedBox, shared)) continue;
      if (candidate.operatorEnterpriseId !== enterpriseId || candidate.tenantId !== anchor.tenantId || candidate.stationId !== stay.stationId
        || candidate.stationRevision !== stay.stationRevision || candidate.locationCode !== stay.locationCode || candidate.from !== stay.from || candidate.until !== stay.until
        || byWaybill.has(candidate.waybillId)) return planConflict("各票须沿同一接收方和共同原储位，各自只能有一份待收");
      const submitted = (await context.store.handovers.records(candidate.orderId, "handover")).filter(row => row.stationStayId === candidate.id && row.state === "submitted");
      const value = submitted[0], box = value?.wholeBoxTransfer?.boxes[0];
      if (!value || submitted.length !== 1 || !box || !sameSharedBoxArrival(value.wholeBoxTransfer?.sharedArrival, shared)
        || value.waybillId !== candidate.waybillId || value.receiverCommissionId !== candidate.receiverCommissionId
        || value.orderId !== candidate.orderId || value.tenantId !== anchor.tenantId || value.node.id !== anchor.node.id || value.node.version !== anchor.node.version
        || value.receiverPartyId || !value.submittedBy || !value.submittedAt || value.wholeBoxTransfer?.boxes.length !== 1 || value.lines.length !== expected.size
        || new Set(value.lines.map(line => line.positionId)).size !== expected.size || value.lines.some(line => !expected.has(line.positionId)))
        return planConflict("须等同一物理箱全部在箱票完成原交出，不能部分实收");
      await workflow.assertReadIn(context, { kind: "handover", value }, enterpriseId);
      await this.receiver(context, value, enterpriseId, null);
      const source = await workflow.arrivedHandoverSourceIn(context, value);
      if (source.waybill.operatorEnterpriseId !== value.operatorEnterpriseId || !source.commission || source.commission.state !== "accepted")
        return planConflict("原交出方与本票实际承运关系已变化");
      byWaybill.set(value.waybillId, value);
    }
    if (byWaybill.size !== proof.positions.size || byWaybill.get(anchor.waybillId)?.id !== anchor.id || byWaybill.get(anchor.waybillId)?.revision !== anchor.revision)
      return planConflict("须等同一物理箱全部在箱票完成原交出，不能部分实收");
    const companions = [...byWaybill.values()].filter(value => value.id !== anchor.id).sort((a, b) => a.id.localeCompare(b.id));
    return [anchor, ...companions];
  }
  private async confirmSharedBoxIn(context: HandoversContext, enterpriseId: string, anchor: Handover, command: ConfirmStationReceipt) {
    const { workflow } = this, seen = command.sealedBoxes?.[0];
    if (!command.sharedBoxCompanions || command.externalSignature || !seen || command.sealedBoxes?.length !== 1)
      return planConflict("共同整箱须由接收方一次核对所有准确交出版本及本箱封志和外观");
    const rows = await this.sharedBoxMembersIn(context, enterpriseId, anchor), companions = new Map(command.sharedBoxCompanions.map(value => [value.id, value.revision]));
    if (companions.size !== rows.length - 1 || companions.size !== command.sharedBoxCompanions.length
      || rows.slice(1).some(value => companions.get(value.id) !== value.revision)) return planConflict("共同实收须逐票采用全部当前已签交出版本");
    const difference = command.lines[0].difference;
    if (command.lines.some(line => line.difference !== difference) || difference === "none"
      && (seen.exterior !== "intact" || rows.some(row => row.wholeBoxTransfer?.boxes[0]?.sent.exterior !== "intact")))
      return planConflict("同一物理箱须共用外观差异处置；任一方有异常时，整箱实收均须保留待核隔离");
    // 共同先锁全部原位置、逐票核权限和观察，任何后发失败都回滚原运输、站位、消息和收据。
    await context.store.transportPlans.lockPositions(rows.flatMap(value => value.lines.map(line => line.positionId)).sort());
    const prepared: Awaited<ReturnType<HandoversLifecycle["prepareStationReceiptIn"]>>[] = [];
    for (const value of rows) prepared.push(await this.prepareStationReceiptIn(context, enterpriseId, value, value.id === anchor.id ? command : { ...command,
      lines: value.lines.map(line => ({ positionId: line.positionId, acceptedQuantity: line.quantity, difference,
        measurement: wholeBoxManifestMeasurement(command.receivedAt, command.evidence), evidence: command.evidence })) }));
    const records: HandoverRecord[] = [];
    for (const source of prepared) {
      const { value, stay } = await this.recordStationReceiptIn(context, source, command, source.previous.id === anchor.id ? "primary" : "member");
      records.push({ kind: "handover", value }, { kind: "stay", value: stay });
    }
    const receipt = HandoversReceiptSchema.parse({ ...workflow.result(context, enterpriseId, command.operationId, "confirm_handover", records[0], records.slice(1)),
      sharedBox: anchor.wholeBoxTransfer!.sharedArrival });
    for (const record of records) if (record.kind === "handover") await workflow.event(context, receipt, "handover_confirmed", record, command.evidence);
    return receipt;
  }
  /** 从已提交交出准备整箱实装。同一 Native 先核全部签署和实物，再由运单域占用实际承载资源并落账。 */
  async prepareDirectBoxesIn(context: HandoversContext, enterpriseId: string, target: Waybill, trip: Trip, command: ConfirmProjectDirectTransfer) {
    const { workflow } = this, at = command.occurrence.occurredAt, observed = command.sealedBoxes, containers = context.store.containers;
    await workflow.enterprise(context, enterpriseId, "handovers:confirm", true);
    if (!observed?.length || !containers?.get || target.operatorEnterpriseId !== enterpriseId || target.state !== "draft"
      || context.access.tenantId !== target.tenantId || trip.enterpriseId !== enterpriseId || trip.tenantId !== target.tenantId)
      return planConflict("整箱直转须由真实下段接收方核封、外观和整箱计量");
    const keyOf = (row: { registry: string; identifier: string }) => `${row.registry}:${row.identifier}`;
    const observations = new Map(observed.map(row => [keyOf(row), row])), seen = new Set<string>();
    if (observations.size !== observed.length || observed.some(row => row.exterior !== "intact"))
      return planConflict("同一实箱只能有一份独立实收；外观有异议须先记录实际货况及保管处置");
    const input = new Map(command.sources.map(row => [row.handoverId, row]));
    const pending = (await context.store.handovers.records(target.orderId, "handover")).filter(row => row.state === "submitted" && row.directTarget?.waybillId === target.id);
    if (!pending.length || pending.length !== input.size || input.size !== command.sources.length || pending.some(row => !input.has(row.id))
      || pending.reduce((sum, row) => sum + row.lines.length, 0) > 100) return planConflict("须确认下段运单全部原在箱交出，不能遗漏或重复");
    await context.store.transportPlans.lockPositions(pending.flatMap(row => row.lines.map(line => line.positionId)).sort());
    type Position = Awaited<ReturnType<HandoversWorkflow["cargoFacts"]>>["positions"][number];
    const prepared: Array<{ order: Awaited<ReturnType<HandoversWorkflow["order"]>>; previous: Handover; waybill: Waybill;
      accepted: Handover["accepted"]; wholeBoxTransfer: WholeBoxTransfer; positions: Map<string, Position> }> = [];
    const measured: DirectMeasuredBox[] = [];
    for (const previous of pending) {
      const request = input.get(previous.id)!;
      expectPlanRevision(previous, request.expectedRevision);
      if (!previous.wholeBoxTransfer || previous.directTarget?.revision !== target.revision || previous.projectTransfer || previous.reverseTransfer
        || previous.receiverCommissionId !== target.commissionId || !previous.submittedBy || !previous.submittedAt)
        return planConflict("本次实收须沿准确下段版本及各票原交出");
      await this.receiver(context, previous, enterpriseId, null);
      const { order, waybill, commission } = await workflow.arrivedHandoverSourceIn(context, previous);
      if (commission?.state !== "accepted" || waybill.operatorEnterpriseId !== previous.operatorEnterpriseId || Date.parse(at) < Date.parse(previous.occurredAt)
        || Date.parse(at) > workflow.clock().getTime()) return planConflict("须沿已接受原承运、实到与实际交出后的本次换装");
      await this.assertDirectBoxAmount(context, previous, waybill, target);
      await this.receiverCargo(context, previous, request.lines);
      const facts = await workflow.cargoFacts(context, order.id), source = await assertHandoverBoxSourceIn(context, waybill, previous, facts.positions, workflow.clock());
      if (!source || source.boxes.some(box => box.sent.exterior !== "intact") || request.lines.some(line => line.difference !== "none"))
        return planConflict("外观异常或清单有异议的整箱不能确认可发运装载");
      const current = source.boxes.flatMap(box => { const value = observations.get(keyOf(box.sent)); return value ? [value] : []; });
      const wholeBoxTransfer = await receiveWholeBoxesIn(context, previous, source, request.lines, current, at, workflow.clock());
      if (!wholeBoxTransfer) return planConflict("缺少本次双边整箱实际接受");
      for (const box of wholeBoxTransfer.boxes) {
        const measurement = box.received?.measurement, actual = await containers.get("container", box.container.id);
        if (!actual || actual.revision !== box.container.version || actual.tenantId !== target.tenantId || seen.has(box.container.id)
          || !measurement || measurement.gross === null || Date.parse(actual.availableFrom) > Date.parse(at) || Date.parse(actual.availableUntil) < Date.parse(trip.releaseUntil))
          return planConflict("接收方须核每只原箱唯一的实际含箱总重及下段可用时间");
        seen.add(box.container.id);
        measured.push({ container: box.container, quantity: box.teu,
          grossKg: quantity(multiply(positive(measurement.gross, "实际含箱总重"), exact(measurement.weightUnit === "tonne" ? 1000n : 1n))),
          volumeM3: measurement.volumeM3 === null ? null : quantity(positive(measurement.volumeM3, "实际整箱外部体积")) });
      }
      const accepted = request.lines.map(line => ({ ...line, measurement: wholeBoxManifestMeasurement(at, line.evidence) }));
      const positions = new Map(facts.positions.map(row => [row.id, row]));
      prepared.push({ order, previous, waybill, accepted, wholeBoxTransfer, positions });
    }
    const declared = new Set(target.cargo.flatMap(line => line.containerIds)), covered = prepared.flatMap(row => row.accepted.map(line => ({
      position: row.positions.get(line.positionId), quantity: line.acceptedQuantity,
      box: row.wholeBoxTransfer.boxes.find(box => box.positionIds.includes(line.positionId))?.container.id })));
    if (seen.size !== observed.length || seen.size !== declared.size || [...seen].some(id => !declared.has(id))
      || covered.some(row => !row.position || !row.box) || covered.length !== new Set(covered.map(row => row.position?.id)).size
      || target.cargo.some(line => {
        const selected = covered.filter(row => row.position?.lineId === line.lineId && row.position.unit === line.unit), ids = new Set(selected.map(row => row.box));
        return ids.size !== line.containerIds.length || line.containerIds.some(id => !ids.has(id))
          || compare(sumQuantity(selected, row => row.quantity), decimal(line.quantity)) !== 0;
      })) return planConflict("全部实收清单与下段运单的原逐行箱号和货量须对平");
    return { measured, apply: async () => {
      const confirmed: Handover[] = [];
      for (const row of prepared) {
        const { order, previous, waybill, accepted, wholeBoxTransfer } = row;
        const received = { ...previous, wholeBoxTransfer }, transfer = await this.cargo.confirmIn(context, order, received, accepted, command.operationId, at, command.evidence);
        const { positions } = await workflow.cargoFacts(context, order.id), remaining = positions.some(value => value.location.kind === "waybill"
          && value.location.waybillId === waybill.id && compare(decimal(value.quantity), exact(0n)) > 0);
        const upstream: Waybill = { ...waybill, ...workflow.stamp(context, waybill), state: remaining ? "arrived" : "completed" };
        await context.store.waybills.save({ kind: "waybill", value: upstream }, waybill.revision);
        const value = HandoverSchema.parse({ ...received, ...workflow.stamp(context, previous), ...transfer, accepted, state: "confirmed", receivedAt: at,
          decidedBy: context.access.userId, decidedAt: workflow.clock().toISOString(), decisionEvidence: command.evidence, resultWaybillRevision: upstream.revision,
          directResult: { operationId: command.operationId, waybillRevision: target.revision + 1 } });
        await context.store.handovers.save({ kind: "handover", value }, previous.revision); confirmed.push(value);
      }
      return { handovers: confirmed.map(({ id, revision }) => ({ id, revision })), positionIds: confirmed.flatMap(row => row.destinationPositionIds), publish: async () => {
        for (const value of confirmed) await workflow.event(context, { tenantId: value.tenantId, enterpriseId, operationId: command.operationId },
          "handover_confirmed", { kind: "handover", value }, command.evidence);
      } };
    } };
  }
  /** 接收方一次确认同一下段的全部交出。仅作为原运单装载事务的参加者。 */
  async confirmDirectSourcesIn(context: HandoversContext, enterpriseId: string, target: Waybill, command: ConfirmProjectDirectTransfer) {
    const { workflow } = this, project = target.projectExecution, receivedAt = command.occurrence.occurredAt;
    await workflow.enterprise(context, enterpriseId, "handovers:confirm", true);
    if (!project || target.state !== "draft" || target.operatorEnterpriseId !== enterpriseId) return planConflict("须选择本企业原项目下段草稿运单");
    const pending = (await context.store.handovers.projectRecords(project.projectId, "handover")).filter(row => row.state === "submitted" && row.directTarget?.waybillId === target.id);
    const selected = new Map(command.sources.map(source => [source.handoverId, source]));
    if (pending.length !== selected.size || command.sources.length !== selected.size || pending.some(row => !selected.has(row.id))
      || pending.reduce((count, row) => count + row.lines.length, 0) > 100) planConflict("须逐项确认本下段运单全部原待收来源，且不可重复");
    const confirmed: Handover[] = [];
    for (const previous of pending) {
      const source = selected.get(previous.id)!;
      expectPlanRevision(previous, source.expectedRevision);
      if (previous.directTarget?.revision !== target.revision || JSON.stringify(previous.projectTransfer?.receiver) !== JSON.stringify(project))
        planConflict("待确认交出不是同一下段的准确原运单版本");
      await this.receiver(context, previous, enterpriseId, null);
      if (Date.parse(receivedAt) < Date.parse(previous.occurredAt) || Date.parse(receivedAt) > workflow.clock().getTime()) planConflict("实装时间须在双方实际交出后且不能在未来");
      const { order, waybill } = await workflow.arrivedHandoverSourceIn(context, previous);
      await this.assertDirectAmount(context, previous, target);
      if (!this.weighing && (previous.lines.some(line => line.originWeighing) || source.lines.some(line => line.receiptFileId))) planConflict("原交接双磅参加者尚未接入");
      const weighingComparisons = this.weighing ? await this.weighing.comparisonsIn(context, previous, source.lines, receivedAt) : [];
      const transfer = await workflow.projects().handovers.confirmIn(context, enterpriseId, ProjectTransferHandoverSchema.parse(previous),
        source.lines, command.operationId, receivedAt, command.evidence, target.id);
      const { positions } = await workflow.cargoFacts(context, order.id), remaining = positions.some(value => value.location.kind === "waybill"
        && value.location.waybillId === waybill.id && compare(decimal(value.quantity), exact(0n)) > 0);
      const upstream: Waybill = { ...waybill, ...workflow.stamp(context, waybill), state: remaining ? "arrived" : "completed" };
      await context.store.waybills.save({ kind: "waybill", value: upstream }, waybill.revision);
      const value = HandoverSchema.parse({ ...previous, ...workflow.stamp(context, previous), ...transfer, state: "confirmed", accepted: source.lines,
        ...(weighingComparisons.length ? { weighingComparisons } : {}), directResult: { operationId: command.operationId, waybillRevision: target.revision + 1 },
        receivedAt, decidedBy: context.access.userId, decidedAt: workflow.clock().toISOString(), decisionEvidence: command.evidence, resultWaybillRevision: upstream.revision });
      await context.store.handovers.save({ kind: "handover", value }, previous.revision);
      confirmed.push(value);
    }
    return { handovers: confirmed.map(({ id, revision }) => ({ id, revision })), positionIds: confirmed.flatMap(value => value.destinationPositionIds),
      publish: async () => {
        for (const value of confirmed) await workflow.event(context, { tenantId: value.tenantId, enterpriseId, operationId: command.operationId },
          "handover_confirmed", { kind: "handover", value }, command.evidence);
      } };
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
      if (previous.directTarget) planConflict("直接过驳更正须沿原装载结果处理");
      if (previous.wholeBoxTransfer) planConflict("已接收整箱的更正须先核实整箱实际保管和封志，不能用普通货物行回退");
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
      if (previous.wholeBoxTransfer) planConflict("已接收整箱不能按普通货物行回退");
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
