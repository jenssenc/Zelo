/** 卸货/分拣/打包/装车任务不移动货物账；实际数量按原操作号累加，完成卸货亦不冒充接收方确认。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal, exact } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, positionAvailability, quantity } from "../transport-plans/rules";
import type { HandoversContext } from "./ports";
import { handoverDenied, type HandoversWorkflow } from "./context";
import { SaveStationTask, StationAction, StationTaskAction, StationTaskProgress, StationTaskSchema, type StationTask } from "./station-contracts";
import { checkStationTasks } from "./station-rules";
import { assertStationNode, assertStationQualifications, assertStationStaff } from "./station-safety";
import type { HandoverStations } from "./stations";

export class HandoverStationTasks {
  constructor(readonly workflow: HandoversWorkflow, readonly stations: HandoverStations) {}
  private async source(context: HandoversContext, task: StationTask, revision: boolean, recording = false) {
    const stay = await this.stations.stay(context, task.stayId, task.operatorEnterpriseId);
    if (stay.orderId !== task.orderId || stay.stationId !== task.stationId || stay.enterpriseId !== task.enterpriseId || !["reserved", "received"].includes(stay.state)
      || JSON.stringify(task.projectTransfer) !== JSON.stringify(stay.projectTransfer)) planConflict("作业须沿本订单同场站及准确接收依据的有效存储任务");
    const { positions, reservations, holds } = await this.workflow.cargoFacts(context, task.orderId);
    if (task.process === "load") {
      if (!task.outboundWaybillId) planConflict("装车作业须关联原下一段运单");
      const outbound = await this.workflow.waybill(context, task.outboundWaybillId);
      if (outbound.waybill.orderId !== (stay.projectTransfer?.receiver.orderId ?? task.orderId) || outbound.waybill.operatorEnterpriseId !== task.operatorEnterpriseId || outbound.waybill.state !== "planned"
        || outbound.segment.from.id !== stay.node.id || outbound.segment.from.version !== stay.node.version
        || stay.projectTransfer && (outbound.project?.project.id !== stay.projectTransfer.receiver.projectId || outbound.project.flow.id !== stay.projectTransfer.receiver.flowId)) planConflict("装车须沿本企业本节点本接收合同已分派运单和原领用预留");
    } else if (task.outboundWaybillId) planConflict("只有装车任务可关联下一段运单");
    const quality = task.qualityId ? await this.workflow.get(context, "quality", task.qualityId) : null;
    if (task.process === "rework" ? !quality || quality.operatorEnterpriseId !== task.operatorEnterpriseId || quality.state !== "recorded" || quality.evaluation?.outcome === "passed" : quality !== null) planConflict("返工须关联本企业尚未通过的原检验，其他工序不混用检验来源");
    for (const line of task.lines) {
      const position = positions.find(value => value.id === line.positionId); if (revision) expectPlanRevision(position, line.expectedRevision);
      if (!position || position.unit !== task.unit || position.tenantId !== task.tenantId) handoverDenied("作业货物原位置、计量单位或范围不符");
      if ("projectId" in position) {
        const transfer = stay.projectTransfer, incoming = task.process === "unload";
        if (!transfer || position.projectId !== transfer.source.projectId || position.contractId !== (incoming ? transfer.source.orderId : transfer.receiver.orderId)
          || position.custodianEnterpriseId !== (incoming ? transfer.sourceEnterpriseId : transfer.receiverEnterpriseId)) handoverDenied("作业不属于本次原项目交出或接收保管关系");
      } else if (position.enterpriseId !== task.enterpriseId) handoverDenied("作业货物不属于原单合同企业");
      positive(line.quantity, position.unit);
      if (task.process === "unload") {
        if (position.location.kind !== "waybill" || position.location.waybillId !== stay.waybillId || position.location.phase !== "arrived") planConflict("实际卸货须来自本运单已到达保管量");
      } else if (position.location.kind !== "node" || position.location.node.id !== stay.node.id || position.location.node.version !== stay.node.version || !stay.positionIds.includes(position.id)) planConflict("站内作业须沿本次已确认实收原位置");
      const allowance = positionAvailability(position, reservations, holds);
      const loading = reservations.filter(value => value.state === "reserved" && value.positionId === position.id && value.waybillId === task.outboundWaybillId).reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n));
      const available = recording || task.process === "unload" ? decimal(position.quantity) : task.process === "rework" ? allowance.frozen : task.process === "load" ? loading : allowance.free;
      if (compare(decimal(line.quantity), available) > 0) planConflict("作业量超出实存可用或对应隔离量，不能复用已出库数量");
      if (task.process === "rework") {
        const owned = holds.filter(value => value.positionId === position.id && value.state === "frozen" && quality!.holdId === value.id && quality!.positionId === value.positionId);
        if (compare(owned.reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n)), decimal(line.quantity)) < 0) handoverDenied("返工仅能沿本企业原检验隔离，不能处理其他来源冻结");
      }
    }
    return stay;
  }
  private async qualifications(context: HandoversContext, task: StationTask) {
    const order = await this.workflow.order(context, task.orderId), { positions } = await this.workflow.cargoFacts(context, task.orderId);
    if (order.payload.kind !== "transport") planConflict("场站运输作业缺少原货物");
    const ids = task.lines.map(line => positions.find(value => value.id === line.positionId)?.lineId), lines = order.payload.cargo.filter(value => ids.includes(value.lineId));
    if (!lines.length || lines.some(value => value.dangerousGoods === "unknown")) planConflict("作业货物危险性尚未核清");
    return assertStationQualifications(context, task.operatorEnterpriseId, task.until, this.workflow.clock(), lines.some(value => value.dangerousGoods === "yes"));
  }
  private async dependencies(context: HandoversContext, task: StationTask, starting: boolean) {
    const all = await context.store.handovers.stationRecords(task.stationId, "task"), map = new Map(all.map(value => [value.id, value])); map.set(task.id, task);
    const visit = (value: StationTask, path: Set<string>) => {
      if (path.has(value.id)) planConflict("场站工序依赖不能形成循环");
      const next = new Set([...path, value.id]);
      for (const id of value.predecessorIds) {
        const prior = map.get(id);
        if (!prior || prior.orderId !== task.orderId || prior.stayId !== task.stayId || prior.operatorEnterpriseId !== task.operatorEnterpriseId || prior.state === "cancelled") planConflict("前序作业须属于同份货物存储关系且未取消");
        if (value.id === task.id && (Date.parse(prior.until) > Date.parse(task.from) || starting && prior.state !== "completed")) planConflict("前序工序尚未完成或预定时窗无法衔接");
        visit(prior, next);
      }
    };
    visit(task, new Set());
    // 同一存储/工序可分批，已做量和未完承诺不能重复覆盖同一来源数量。
    const { movements } = await this.workflow.cargoFacts(context, task.orderId);
    for (const line of task.lines) {
      const received = movements.flatMap(value => value.to).filter(value => value.positionId === line.positionId).reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n));
      const other = all.filter(value => value.id !== task.id && value.stayId === task.stayId && value.process === task.process && value.qualityId === task.qualityId && value.state !== "draft");
      const amount = other.reduce((sum, value) => add(sum, decimal((value.state === "cancelled" ? value.completed : value.lines).find(row => row.positionId === line.positionId)?.quantity ?? "0")), decimal(line.quantity));
      if (compare(amount, received) > 0) planConflict("同一工序重复安排的累计量超过原到位量，已完成量不能再次当新任务");
    }
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveStationTask.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "save_station_task", command.id ?? command.stayId, command, async context => {
      const stay = await this.stations.stay(context, command.stayId, enterpriseId), station = await this.stations.station(context, stay.stationId, enterpriseId);
      const previous = command.id ? await workflow.get(context, "task", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.stayId !== stay.id || previous.operatorEnterpriseId !== enterpriseId)) planConflict("只能编辑本企业同份存储的作业草稿");
      const { operationId: _operation, id: _id, expectedRevision: _expected, ...fields } = command;
      const value = StationTaskSchema.parse({ ...fields, ...workflow.stamp(context, previous), enterpriseId: stay.enterpriseId, operatorEnterpriseId: enterpriseId,
        orderId: stay.orderId, stationId: station.id, stationRevision: station.revision, ...(stay.projectTransfer ? { projectTransfer: stay.projectTransfer } : {}),
        state: "draft", completed: [], occurrences: [], scheduleStatus: "within_window", scheduleIssues: [], safetyReview: null });
      await this.source(context, value, true); await this.dependencies(context, value, false);
      checkStationTasks(station, [], value, workflow.clock());
      await context.store.handovers.save({ kind: "task", value }, command.expectedRevision); return workflow.result(context, enterpriseId, command.operationId, "save_station_task", { kind: "task", value });
    });
  }
  schedule(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = StationAction.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "schedule_station_task", id, command, async context => {
      const previous = await workflow.get(context, "task", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "draft" || previous.operatorEnterpriseId !== enterpriseId) handoverDenied("只能提交本企业原作业草稿");
      const station = await this.stations.station(context, previous.stationId, enterpriseId); expectPlanRevision(station, previous.stationRevision);
      const now = workflow.clock();
      if (Date.parse(previous.from) < now.getTime()) planConflict("不能为已过去的窗口新增作业承诺");
      await this.source(context, previous, true); await this.dependencies(context, previous, false);
      const equipmentEvidence = await assertStationStaff(context, station, previous), qualifications = await this.qualifications(context, previous), node = await assertStationNode(context, station, previous.from, previous.until, now);
      checkStationTasks(station, await context.store.handovers.activeTasks(), previous, now);
      const value: StationTask = { ...previous, ...workflow.stamp(context, previous), state: "scheduled", safetyReview: { evaluatedAt: now.toISOString(), equipmentEvidence, qualifications, node }, evidence: command.evidence };
      await context.store.handovers.save({ kind: "task", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, "schedule_station_task", { kind: "task", value });
      await workflow.event(context, receipt, "station_task_scheduled", { kind: "task", value }, command.evidence); return receipt;
    });
  }
  act(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, action: StationTask["occurrences"][number]["action"]) {
    const progress = ["progress", "complete"].includes(action) ? StationTaskProgress.parse(input) : null,
      command = progress ?? StationTaskAction.parse(input), { workflow } = this, receiptAction = `${action}_station_task` as const;
    return workflow.change(principal, enterpriseId, "handovers:manage", receiptAction, id, command, async context => {
      const previous = await workflow.get(context, "task", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.operatorEnterpriseId !== enterpriseId || action !== "cancel" && !previous.assignedUserIds.includes(context.access.userId)) handoverDenied("须由原企业指派的实际作业人办理");
      const allowed: Record<typeof action, StationTask["state"][]> = { accept: ["scheduled"], start: ["accepted"], pause: ["running"], resume: ["paused"], progress: ["running"], complete: ["running"], cancel: ["scheduled", "accepted", "running", "paused"] };
      if (!allowed[action].includes(previous.state)) planConflict("原作业状态不能执行本次动作");
      const last = previous.occurrences.at(-1);
      if (Date.parse(command.occurredAt) > workflow.clock().getTime() || last && Date.parse(command.occurredAt) < Date.parse(last.occurredAt)) planConflict("实际作业时间不能在未来或倒序覆盖原事实");
      const started = !["accept", "cancel"].includes(action), outsideWindow = started && (Date.parse(command.occurredAt) < Date.parse(previous.from) || Date.parse(command.occurredAt) > Date.parse(previous.until));
      let safetyReview = previous.safetyReview;
      if (action === "start" || action === "resume") {
        if (outsideWindow) planConflict("新开始或恢复作业须先取得覆盖实际时段的原资源排程");
        const station = await this.stations.station(context, previous.stationId, enterpriseId); expectPlanRevision(station, previous.stationRevision);
        const now = workflow.clock(), from = new Date(Math.max(now.getTime(), Date.parse(command.occurredAt))).toISOString();
        if (Date.parse(from) >= Date.parse(previous.until)) planConflict("作业排程已结束，当前不能取得新的开始或恢复授权");
        await this.source(context, previous, false); await this.dependencies(context, previous, true);
        const equipmentEvidence = await assertStationStaff(context, station, { ...previous, from }), qualifications = await this.qualifications(context, previous), node = await assertStationNode(context, station, from, previous.until, now);
        safetyReview = { evaluatedAt: now.toISOString(), equipmentEvidence, qualifications, node };
        checkStationTasks(station, await context.store.handovers.activeTasks(), previous, now);
      }
      const completed = new Map(previous.completed.map(value => [value.positionId, decimal(value.quantity)]));
      if (progress) {
        await this.source(context, previous, false, true);
        if (action === "progress" && !progress.completed.length) planConflict("登记进度须有实际完成量");
        if (new Set(progress.completed.map(value => value.positionId)).size !== progress.completed.length) planConflict("本次作业完成位置不能重复");
        for (const line of progress.completed) {
          const planned = previous.lines.find(value => value.positionId === line.positionId), total = add(completed.get(line.positionId) ?? exact(0n), positive(line.quantity, previous.unit));
          if (!planned || compare(total, decimal(planned.quantity)) > 0) planConflict("累计实际处理量超过本任务原指派量");
          completed.set(line.positionId, total);
        }
        if (action === "complete" && previous.lines.some(value => compare(completed.get(value.positionId) ?? exact(0n), decimal(value.quantity)) !== 0)) planConflict("尚未完成全部原指派量，须登记进度或部分取消");
      }
      const state = ({ accept: "accepted", start: "running", pause: "paused", resume: "running", progress: "running", complete: "completed", cancel: "cancelled" } as const)[action];
      const value: StationTask = { ...previous, ...workflow.stamp(context, previous), state, safetyReview, completed: [...completed].map(([positionId, amount]) => ({ positionId, quantity: quantity(amount) })),
        scheduleStatus: outsideWindow ? "overrun" : previous.scheduleStatus, scheduleIssues: outsideWindow ? [...new Set([...previous.scheduleIssues, "实际作业超出原排程窗口，需核对受影响后续任务"])] : previous.scheduleIssues,
        occurrences: [...previous.occurrences, { operationId: command.operationId, action, occurredAt: command.occurredAt, recordedAt: workflow.clock().toISOString(), userId: context.access.userId, evidence: command.evidence }], evidence: command.evidence };
      await context.store.handovers.save({ kind: "task", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, receiptAction, { kind: "task", value });
      await workflow.event(context, receipt, "station_task_updated", { kind: "task", value }, command.evidence); return receipt;
    });
  }
}
