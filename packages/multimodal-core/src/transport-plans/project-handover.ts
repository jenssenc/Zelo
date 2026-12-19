/** 原MM08完成双方复权/确认后参加同一事务；跨合同只转移保管量，首接、计价和操作收据不在此重建。 */
import { add, compare, decimal, exact, multiply, subtract } from "../billing/decimal";
import { HandoverAcceptedLine } from "../handovers/contracts";
import type { PlansContext } from "./ports";
import { expectPlanRevision, planDenied } from "./context";
import type { ProjectPlansWorkflow } from "./project-context";
import { ProjectCargoExecutionTransactions } from "./project-execution";
import type { ProjectExecutionScope } from "./project-execution-scope";
import { assertProjectFlowsPreserved } from "./project-continuation";
import type { CargoHold, CargoMovement } from "./contracts";
import type { ProjectHold, ProjectMovement, ProjectPlanRecord, ProjectPosition } from "./project-contracts";
import { ProjectTransferHandoverSchema, type ProjectTransferHandover } from "./project-handover-contracts";
import type { ProjectTransferSnapshot } from "./project-execution-contracts";
import { projectCargoBalances } from "./project-rules";
import { planConflict, positive, positionAvailability, quantity, sumQuantity, validateMeasurement } from "./rules";

const locationLine = (value: ProjectPosition, amount = value.quantity) => ({ positionId: value.id, batchId: value.batchId, lineId: value.lineId, unit: value.unit, quantity: amount });
const sameNode = (a: { id: string; version: number }, b: { id: string; version: number }) => a.id === b.id && a.version === b.version;
interface TransferScopes { handover: ProjectTransferHandover; source: ProjectExecutionScope; receiver: ProjectExecutionScope; snapshot: ProjectTransferSnapshot }

export interface ProjectHandoverAmount { sourceFlowId: string; lineId: string; unit: ProjectPosition["unit"]; quantity: string }

/** 暂存和直接过驳共用同一前序份额及受托累计量。一个拟合批动作的各来源须一并核算。 */
export function assertProjectHandoverCapacity(facts: { movements: readonly (CargoMovement | ProjectMovement)[]; holds: readonly (CargoHold | ProjectHold)[] },
  receiver: ProjectExecutionScope, proposed: readonly ProjectHandoverAmount[], excludingHandoverId?: string) {
  const reversed = new Set(facts.movements.map(value => value.reversedMovementId).filter(Boolean));
  const active = facts.movements.filter((value): value is ProjectMovement => "projectId" in value && value.projectId === receiver.project.id
    && value.movementType === "handover" && !!value.projectTransfer && !value.reversedMovementId && !reversed.has(value.id));
  const pending = facts.holds.filter((value): value is ProjectHold => "projectId" in value && value.projectId === receiver.project.id
    && value.state === "frozen" && !!value.projectTransfer && value.sourceId !== excludingHandoverId);
  const sameTarget = (snapshot: ProjectTransferSnapshot) => snapshot.receiver.orderId === receiver.order.id && snapshot.receiver.flowId === receiver.flow.id;
  const seenSources = new Set<string>(), seenLines = new Set<string>();
  for (const line of proposed) {
    const sameLine = (row: { lineId: string; unit: string }) => row.lineId === line.lineId && row.unit === line.unit;
    const linesOf = (scope: (snapshot: ProjectTransferSnapshot) => boolean) => [...active.filter(value => scope(value.projectTransfer!)).flatMap(value => value.to),
      ...pending.filter(value => scope(value.projectTransfer!))].filter(sameLine);
    const lineKey = `${line.lineId}:${line.unit}`, sourceKey = `${line.sourceFlowId}:${lineKey}`;
    if (!seenSources.has(sourceKey)) {
      seenSources.add(sourceKey);
      const allocation = receiver.flow.sources.find(source => source.flowId === line.sourceFlowId)?.cargo.find(sameLine);
      const used = sumQuantity(linesOf(snapshot => sameTarget(snapshot) && snapshot.source.flowId === line.sourceFlowId), value => value.quantity);
      const planned = sumQuantity(proposed.filter(value => value.sourceFlowId === line.sourceFlowId && sameLine(value)), value => value.quantity);
      if (!allocation || compare(add(used, planned), decimal(allocation.quantity)) > 0) planConflict("该后继批次从本前序实收及待确认量超过原共同计划份额");
    }
    if (receiver.commission && !seenLines.has(lineKey)) {
      seenLines.add(lineKey);
      const commission = receiver.commission, limit = commission.cargo.find(sameLine);
      const used = sumQuantity(linesOf(snapshot => snapshot.receiver.basis.kind === "commission" && snapshot.receiver.basis.id === commission.id), value => value.quantity);
      const planned = sumQuantity(proposed.filter(sameLine), value => value.quantity);
      if (!limit || compare(add(used, planned), decimal(limit.quantity)) > 0) planConflict("原受托方累计实收及待确认量超过该份真实委托");
    }
  }
}

export class ProjectHandoverCargoTransactions {
  private readonly execution: ProjectCargoExecutionTransactions;
  constructor(readonly workflow: ProjectPlansWorkflow) { this.execution = new ProjectCargoExecutionTransactions(workflow); }
  private occurred(occurredAt: string) {
    if (!Number.isFinite(Date.parse(occurredAt)) || Date.parse(occurredAt) > this.workflow.clock().getTime()) planConflict("实际交接时间须有真实来源且不能在未来");
  }
  private actor(scope: TransferScopes, enterpriseId: string) {
    if (![scope.handover.operatorEnterpriseId, scope.handover.receiverEnterpriseId].includes(enterpriseId)) planDenied("项目数量移动须登记本次真实交接办理企业");
    return enterpriseId;
  }
  private async scopes(context: PlansContext, input: ProjectTransferHandover, stage: "submit" | "confirm" | "restore"): Promise<TransferScopes> {
    const handover = ProjectTransferHandoverSchema.parse(input), route = handover.projectTransfer;
    this.workflow.original.context(context.principal, context);
    if (context.access.supervisionRead) planDenied("监管读权不能代企业交接项目货物");
    if (route.source.projectId !== route.receiver.projectId || handover.tenantId !== context.access.tenantId
      || route.sourceEnterpriseId !== handover.operatorEnterpriseId || route.receiverEnterpriseId !== handover.receiverEnterpriseId) planConflict("双边交接必须属于同租户同项目及准确交接企业");
    const source = await this.execution.scopeIn(context, handover.operatorEnterpriseId, route.source, "progress"),
      receiver = await this.execution.scopeIn(context, handover.receiverEnterpriseId, route.receiver, stage === "submit" ? "reserve" : stage === "confirm" ? "load" : "progress");
    if (handover.orderId !== source.order.id || handover.enterpriseId !== source.order.enterpriseId
      || handover.receiverCommissionId !== (receiver.commission?.id ?? null) || source.flow.id === receiver.flow.id
      || !sameNode(handover.node, source.segment.to) || !sameNode(handover.node, receiver.segment.from)
      || !receiver.flow.sources.some(value => value.flowId === source.flow.id)) planConflict("上下段真实合同、委托、原批次来源或交接节点不一致");
    assertProjectFlowsPreserved(source.plan, receiver.plan, [source.flow.id]);
    return { handover, source, receiver, snapshot: { ...route, sourceEnterpriseId: source.executorEnterpriseId, receiverEnterpriseId: receiver.executorEnterpriseId } };
  }
  private async facts(context: PlansContext, scope: TransferScopes) {
    const repository = context.store.transportPlans.projects, project = scope.source.project,
      positions = await repository.records(project.id, "position"), reservations = await repository.records(project.id, "reservation"),
      holds = await repository.records(project.id, "hold"), movements = await repository.records(project.id, "movement");
    projectCargoBalances(project, positions, movements, reservations, holds); return { positions, reservations, holds, movements };
  }
  private stamp(context: PlansContext, scope: TransferScopes, previous?: ProjectPosition | ProjectHold) { return this.workflow.stamp(context, scope.source.project.id, previous); }
  private async save(context: PlansContext, scope: TransferScopes, changes: ProjectPlanRecord[]) {
    for (const change of changes) await context.store.transportPlans.projects.save(change, change.value.revision - 1);
    await this.facts(context, scope);
  }
  private position(scope: TransferScopes, positions: readonly ProjectPosition[], id: string) {
    const value = positions.find(position => position.id === id), handover = scope.handover;
    if (!value || value.tenantId !== handover.tenantId || value.projectId !== scope.source.project.id || value.contractId !== scope.source.order.id
      || value.custodianEnterpriseId !== handover.operatorEnterpriseId || value.sourceFlowId !== scope.source.flow.id
      || value.location.kind !== "waybill" || value.location.waybillId !== handover.waybillId || value.location.phase !== "arrived")
      return planConflict("交出数量须来自本企业本合同已到达的准确项目运单保管");
    return value;
  }
  private measure(position: ProjectPosition, amount: string, measurement: HandoverAcceptedLine["measurement"], occurredAt: string) {
    validateMeasurement(measurement, occurredAt, this.workflow.clock());
    if (Date.parse(measurement.measuredAt) > Date.parse(occurredAt)) planConflict("交接计量时间不能晚于所确认实际时间");
    if (["tonne", "kg"].includes(position.unit) && (measurement.net === null || compare(multiply(decimal(amount), exact(position.unit === "tonne" ? 1000n : 1n)),
      multiply(decimal(measurement.net), exact(measurement.weightUnit === "tonne" ? 1000n : 1n))) !== 0)) planConflict("实收重量须与本行原净重一致");
    if (position.unit === "m3" && (measurement.volumeM3 === null || compare(decimal(amount), decimal(measurement.volumeM3)) !== 0)) planConflict("实收体积须与本行实际体积一致");
  }
  private hold(context: PlansContext, scope: TransferScopes, position: ProjectPosition, amount: string, reason: string, transfer = false): ProjectHold {
    positive(amount, position.unit);
    return { ...this.stamp(context, scope), state: "frozen", responsibleEnterpriseId: position.custodianEnterpriseId, contractId: position.contractId,
      positionId: position.id, lineId: position.lineId, unit: position.unit, quantity: amount, sourceId: scope.handover.id, reason, releasedAt: null, releaseEvidence: null,
      ...(transfer ? { projectTransfer: scope.snapshot } : {}) };
  }
  private released(context: PlansContext, scope: TransferScopes, hold: ProjectHold, evidence: string): ProjectHold {
    return { ...hold, ...this.stamp(context, scope, hold), state: "released", releasedAt: this.workflow.clock().toISOString(), releaseEvidence: evidence };
  }
  private submitted(scope: TransferScopes, facts: Awaited<ReturnType<ProjectHandoverCargoTransactions["facts"]>>) {
    const handover = scope.handover;
    if (handover.state !== "submitted" || !handover.submittedBy || !handover.submittedAt || handover.holdIds.length !== handover.lines.length
      || new Set(handover.holdIds).size !== handover.holdIds.length || new Set(handover.lines.map(value => value.positionId)).size !== handover.lines.length)
      planConflict("原交接尚未提交或冻结关系不完整");
    return handover.lines.map(line => {
      const position = this.position(scope, facts.positions, line.positionId), matches = facts.holds.filter(value => handover.holdIds.includes(value.id) && value.positionId === position.id);
      if (matches.length !== 1 || matches[0].state !== "frozen" || matches[0].sourceId !== handover.id || matches[0].responsibleEnterpriseId !== position.custodianEnterpriseId
        || matches[0].contractId !== position.contractId || matches[0].lineId !== position.lineId || matches[0].unit !== position.unit
        || compare(decimal(matches[0].quantity), decimal(line.quantity)) !== 0 || JSON.stringify(matches[0].projectTransfer) !== JSON.stringify(scope.snapshot))
        planConflict("原待确认冻结与双边项目交接不一致");
      return { line, position, hold: matches[0] };
    });
  }
  private capacity(scope: TransferScopes, facts: Awaited<ReturnType<ProjectHandoverCargoTransactions["facts"]>>, proposed: readonly { lineId: string; unit: ProjectPosition["unit"]; quantity: string }[]) {
    assertProjectHandoverCapacity(facts, scope.receiver, proposed.map(line => ({ ...line, sourceFlowId: scope.source.flow.id })), scope.handover.id);
  }
  async submitIn(context: PlansContext, input: ProjectTransferHandover): Promise<string[]> {
    const scope = await this.scopes(context, input, "submit"), handover = scope.handover;
    if (handover.state !== "draft" || handover.holdIds.length || new Set(handover.lines.map(value => value.positionId)).size !== handover.lines.length)
      planConflict("须提交无重复来源且尚未冻结的原交接草稿");
    this.occurred(handover.occurredAt);
    await context.store.transportPlans.projects.lockPositions(handover.lines.map(value => value.positionId));
    const facts = await this.facts(context, scope), changes: ProjectPlanRecord[] = [], holds: ProjectHold[] = [], amounts: { lineId: string; unit: ProjectPosition["unit"]; quantity: string }[] = [];
    for (const line of handover.lines) {
      const position = this.position(scope, facts.positions, line.positionId); expectPlanRevision(position, line.expectedRevision);
      this.measure(position, line.quantity, line.measurement, handover.occurredAt);
      if (facts.movements.some(value => [...value.from, ...value.to].some(item => item.positionId === position.id) && Date.parse(value.occurredAt) > Date.parse(handover.occurredAt)))
        planConflict("交出实际时间不能早于该位置已有物流事实");
      if (compare(positive(line.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0) planConflict("交出量超过本运单未冻结保管量");
      const hold = this.hold(context, scope, position, line.quantity, "项目原交接已提交，待对方确认", true); holds.push(hold);
      amounts.push({ lineId: position.lineId, unit: position.unit, quantity: line.quantity });
      changes.push({ kind: "hold", value: hold }, { kind: "position", value: { ...position, ...this.stamp(context, scope, position) } });
    }
    this.capacity(scope, facts, amounts); await this.save(context, scope, changes); return holds.map(value => value.id);
  }
  async releaseSubmittedIn(context: PlansContext, input: ProjectTransferHandover, evidence: string): Promise<void> {
    const scope = await this.scopes(context, input, "restore"); await context.store.transportPlans.projects.lockPositions(scope.handover.lines.map(value => value.positionId));
    const facts = await this.facts(context, scope), changes: ProjectPlanRecord[] = [];
    for (const { position, hold } of this.submitted(scope, facts)) changes.push({ kind: "hold", value: this.released(context, scope, hold, evidence) },
      { kind: "position", value: { ...position, ...this.stamp(context, scope, position) } });
    await this.save(context, scope, changes);
  }
  async confirmIn(context: PlansContext, actorEnterpriseId: string, input: ProjectTransferHandover, lines: readonly HandoverAcceptedLine[], operationId: string, occurredAt: string, evidence: string,
    directWaybillId?: string)
    : Promise<{ movementId: string; destinationPositionIds: string[]; holdIds: string[] }> {
    const scope = await this.scopes(context, input, "confirm"), handover = scope.handover, accepted = lines.map(value => HandoverAcceptedLine.parse(value));
    this.actor(scope, actorEnterpriseId);
    if (directWaybillId !== handover.directTarget?.waybillId || directWaybillId && actorEnterpriseId !== handover.receiverEnterpriseId)
      planConflict("直接过驳只能由原接收企业确认并实装到原下段运单");
    this.occurred(occurredAt);
    if (Date.parse(occurredAt) < Date.parse(handover.occurredAt) || accepted.length !== handover.lines.length || new Set(accepted.map(value => value.positionId)).size !== accepted.length)
      planConflict("须逐项确认全部原交接位置，实收时间不得早于交出");
    await context.store.transportPlans.projects.lockPositions(handover.lines.map(value => value.positionId)); const facts = await this.facts(context, scope),
      changes: ProjectPlanRecord[] = [], from: ProjectMovement["from"] = [], to: ProjectMovement["to"] = [], holds: ProjectHold[] = [], amounts: { lineId: string; unit: ProjectPosition["unit"]; quantity: string }[] = [];
    for (const { line, position, hold } of this.submitted(scope, facts)) {
      const actual = accepted.find(value => value.positionId === position.id); if (!actual) planConflict("实收明细不属于原交出位置");
      const received = decimal(actual.acceptedQuantity), difference = subtract(decimal(line.quantity), received);
      if (directWaybillId && (compare(difference, exact(0n)) !== 0 || line.condition !== "intact" || !["none", "measurement"].includes(actual.difference)))
        planConflict("本次直接实装只接收可装载且全量相符的货物；差异须先按原交接和隔离处理");
      if (compare(difference, exact(0n)) < 0 || compare(difference, exact(0n)) !== 0 && actual.difference === "none") planConflict("超收须先核实来源，短少必须保留差异分类和依据");
      this.measure(position, actual.acceptedQuantity, actual.measurement, occurredAt);
      if (compare(received, exact(0n)) > 0) {
        positive(actual.acceptedQuantity, position.unit);
        const target: ProjectPosition = { ...this.stamp(context, scope), state: "recorded", contractId: scope.receiver.order.id,
          custodianEnterpriseId: handover.receiverEnterpriseId, batchId: position.batchId, lineId: position.lineId, unit: position.unit, quantity: actual.acceptedQuantity,
          ...(directWaybillId ? { sourceFlowId: scope.receiver.flow.id, location: { kind: "waybill" as const, waybillId: directWaybillId, phase: "loaded" as const } }
            : { sourceFlowId: position.sourceFlowId, receivingFlowId: scope.receiver.flow.id, location: { kind: "node" as const, node: handover.node } }) };
        changes.push({ kind: "position", value: target }); from.push(locationLine(position, actual.acceptedQuantity)); to.push(locationLine(target));
        amounts.push({ lineId: position.lineId, unit: position.unit, quantity: actual.acceptedQuantity });
        if (line.condition !== "intact" || ["damage", "needs_review"].includes(actual.difference)) {
          const qualityHold = this.hold(context, scope, target, target.quantity, "项目交接货况不明或破损，待检验/处置"); holds.push(qualityHold); changes.push({ kind: "hold", value: qualityHold });
        }
      }
      changes.push({ kind: "hold", value: this.released(context, scope, hold, evidence) },
        { kind: "position", value: { ...position, ...this.stamp(context, scope, position), quantity: quantity(subtract(decimal(position.quantity), received)) } });
      if (compare(difference, exact(0n)) > 0) {
        const shortage = this.hold(context, scope, position, quantity(difference), `原项目交接差异待处置：${actual.difference}；${actual.evidence}`);
        holds.push(shortage); changes.push({ kind: "hold", value: shortage });
      }
    }
    this.capacity(scope, facts, amounts);
    const movement: ProjectMovement = { ...this.stamp(context, scope), state: "recorded", actorEnterpriseId, contractId: scope.source.order.id,
      operationId, movementType: "handover", from, to, projectTransfer: scope.snapshot, source: { kind: "handover", id: handover.id, revision: handover.revision + 1 },
      occurredAt, evidence, measurement: null, reversedMovementId: null };
    changes.push({ kind: "movement", value: movement }); await this.save(context, scope, changes);
    return { movementId: movement.id, destinationPositionIds: to.map(value => value.positionId), holdIds: holds.map(value => value.id) };
  }
  async reverseIn(context: PlansContext, actorEnterpriseId: string, input: ProjectTransferHandover, operationId: string, evidence: string): Promise<string> {
    const scope = await this.scopes(context, input, "restore"), handover = scope.handover;
    this.actor(scope, actorEnterpriseId);
    if (handover.directTarget) planConflict("已实装过驳须沿原下段真实处置，不能按场站实收更正");
    if (handover.state !== "correction_requested" || !handover.movementId) planConflict("原项目交接未申请双方逆向更正");
    const facts = await this.facts(context, scope), movement = facts.movements.find(value => value.id === handover.movementId);
    if (!movement || movement.source.kind !== "handover" || movement.source.id !== handover.id || movement.reversedMovementId
      || JSON.stringify(movement.projectTransfer) !== JSON.stringify(scope.snapshot) || facts.movements.some(value => value.reversedMovementId === movement.id)) planConflict("原项目交接移动缺失、已更正或双方依据不符");
    await context.store.transportPlans.projects.lockPositions([...movement.from, ...movement.to].map(value => value.positionId)); const changes: ProjectPlanRecord[] = [];
    for (const line of movement.to) {
      const position = facts.positions.find(value => value.id === line.positionId);
      if (!position || position.contractId !== scope.receiver.order.id || position.custodianEnterpriseId !== handover.receiverEnterpriseId
        || position.sourceFlowId !== scope.source.flow.id || position.receivingFlowId !== scope.receiver.flow.id || position.location.kind !== "node" || !sameNode(position.location.node, handover.node)
        || position.batchId !== line.batchId || position.lineId !== line.lineId || position.unit !== line.unit || compare(decimal(position.quantity), decimal(line.quantity)) !== 0
        || facts.reservations.some(value => value.positionId === position.id && value.state !== "released")
        || facts.movements.some(value => value.id !== movement.id && value.from.some(source => source.positionId === position.id))
        || facts.holds.some(value => value.positionId === position.id && value.state === "frozen" && value.sourceId !== handover.id)) planConflict("项目实收量已有下游领用、预留或其他隔离，须处理原事实后更正");
      changes.push({ kind: "position", value: { ...position, ...this.stamp(context, scope, position), quantity: "0" } });
    }
    for (const line of movement.from) {
      const position = this.position(scope, facts.positions, line.positionId);
      if (position.batchId !== line.batchId || position.lineId !== line.lineId || position.unit !== line.unit) planConflict("原项目交出行与不可变移动不一致");
      changes.push({ kind: "position", value: { ...position, ...this.stamp(context, scope, position), quantity: quantity(add(decimal(position.quantity), decimal(line.quantity))) } });
    }
    for (const hold of facts.holds.filter(value => value.sourceId === handover.id && value.state === "frozen")) changes.push({ kind: "hold", value: this.released(context, scope, hold, evidence) });
    const reverse: ProjectMovement = { ...this.stamp(context, scope), state: "recorded", actorEnterpriseId, contractId: scope.source.order.id,
      operationId, movementType: "handover", from: movement.to, to: movement.from, projectTransfer: scope.snapshot, reversedMovementId: movement.id,
      source: { kind: "handover", id: handover.id, revision: handover.revision + 1 }, occurredAt: this.workflow.clock().toISOString(), evidence, measurement: null };
    changes.push({ kind: "movement", value: reverse }); await this.save(context, scope, changes); return reverse.id;
  }
}
