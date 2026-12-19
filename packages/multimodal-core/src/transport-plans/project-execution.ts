/** 项目装载/发到只改原项目位置、预留及不可变移动；由原运单事务调用并写唯一运单收据，无独立移动HTTP。 */
import { add, compare, decimal, exact, subtract } from "../billing/decimal";
import { Id } from "../enterprise-contracts";
import type { PlansContext } from "./ports";
import { expectPlanRevision } from "./context";
import type { ProjectPlansWorkflow } from "./project-context";
import type { ProjectMovement, ProjectPlanRecord, ProjectPosition, ProjectReservation } from "./project-contracts";
import type { ProjectExecutionReference } from "./project-execution-contracts";
import { projectExecutionObservationIn, projectExecutionScopeIn, type ProjectExecutionScope, type ProjectExecutionStage } from "./project-execution-scope";
import { contractSegmentCargo, projectCargoBalances } from "./project-rules";
import { planConflict, positive, positionAvailability, quantity, sumQuantity } from "./rules";
import { allocateBookingCargoIn, releaseBookingCargoIn, restoreBookingCargoIn, type BookingCargoPort } from "./booking-reservations";
const locationLine = (value: ProjectPosition, amount = value.quantity) => ({ positionId: value.id, batchId: value.batchId, lineId: value.lineId, unit: value.unit, quantity: amount });
export class ProjectCargoExecutionTransactions {
  constructor(readonly workflow: ProjectPlansWorkflow) {}
  /** 无锁、无写入；只供已完成原对象授权的同事务业务参加者读取。 */
  readIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference) {
    return projectExecutionObservationIn(this.workflow, context, enterpriseId, reference);
  }
  /** 准备读取使用当前可执行门槛。实际分派或装载须通过取锁后的 scopeIn 再核。 */
  inspectIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference, stage: "reserve" | "load") {
    return projectExecutionScopeIn(this.workflow, context, enterpriseId, reference, stage);
  }
  async scopeIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference, stage: ProjectExecutionStage) {
    if (stage !== "read") await context.store.orders.lockProject(reference.projectId);
    return projectExecutionScopeIn(this.workflow, context, enterpriseId, reference, stage);
  }
  private async facts(context: PlansContext, scope: ProjectExecutionScope) {
    const repository = context.store.transportPlans.projects, id = scope.project.id,
      positions = await repository.records(id, "position"), reservations = await repository.records(id, "reservation"),
      holds = await repository.records(id, "hold"), movements = await repository.records(id, "movement");
    projectCargoBalances(scope.project, positions, movements, reservations, holds); return { positions, reservations, holds, movements };
  }
  private stamp(context: PlansContext, scope: ProjectExecutionScope, previous?: ProjectPosition | ProjectReservation) { return this.workflow.stamp(context, scope.project.id, previous); }
  private async save(context: PlansContext, scope: ProjectExecutionScope, changes: ProjectPlanRecord[]) {
    for (const change of changes) await context.store.transportPlans.projects.save(change, change.value.revision - 1);
    await this.facts(context, scope);
  }
  private owns(scope: ProjectExecutionScope, value: ProjectPosition | ProjectReservation) {
    const enterpriseId = "custodianEnterpriseId" in value ? value.custodianEnterpriseId : value.executorEnterpriseId;
    if (value.tenantId !== scope.project.tenantId || value.projectId !== scope.project.id || value.contractId !== scope.order.id || enterpriseId !== scope.executorEnterpriseId)
      planConflict("实际保管或预留不属于本执行企业和原合同，须先完成真实双边交接");
    if ("executorEnterpriseId" in value && (value.planId !== scope.plan.id || value.segmentId !== scope.segment.id || value.flowId !== scope.flow.id
      || value.commissionId !== (scope.commission?.id ?? null))) planConflict("原预留与准确执行依据不符");
    if ("custodianEnterpriseId" in value && value.uncollectedReturnId)
      planConflict("原未提货退运货物只供同次逆向执行领用");
    if ("custodianEnterpriseId" in value && value.location.kind === "node" && value.receivingCommissionId && value.receivingCommissionId !== scope.commission?.id)
      planConflict("节点实收指定原接受委托，不能转给其他委托领用");
    if ("custodianEnterpriseId" in value && value.location.kind === "waybill" && value.sourceFlowId !== scope.flow.id)
      planConflict("运单实际保管量不属于本次原批次流");
  }
  private occurred(occurredAt: string) {
    if (!Number.isFinite(Date.parse(occurredAt)) || Date.parse(occurredAt) > this.workflow.clock().getTime()) planConflict("实际物流时间须有真实来源，不能是未来时间");
  }
  private bookingPort(context: PlansContext, scope: ProjectExecutionScope): BookingCargoPort<ProjectReservation, ProjectPosition> {
    return { facts: () => this.facts(context, scope), lock: ids => context.store.transportPlans.projects.lockPositions(ids),
      ownsReservation: value => this.owns(scope, value), ownsPosition: value => {
        this.owns(scope, value);
        if (value.location.kind !== "node" || value.location.node.id !== scope.segment.from.id || value.location.node.version !== scope.segment.from.version
          || value.receivingFlowId && value.receivingFlowId !== scope.flow.id || (scope.flow.sources.length
            ? !scope.flow.sources.some(source => source.flowId === value.sourceFlowId) : value.sourceFlowId !== null)) planConflict("订舱恢复须沿原已实收批次流及起点");
      }, stamp: previous => this.workflow.stamp(context, scope.project.id, previous),
      save: changes => this.save(context, scope, changes), now: () => this.workflow.clock().toISOString() };
  }
  async allocateBookingIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference, bookingId: string, waybillId: string,
    lines: readonly { positionId: string; expectedRevision: number; lineId: string; quantity: string }[], evidence: string) {
    const scope = await this.scopeIn(context, enterpriseId, reference, "reserve");
    return allocateBookingCargoIn(this.bookingPort(context, scope), bookingId, waybillId, lines, evidence);
  }
  async restoreBookingIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference, bookingId: string, waybillId: string,
    ids: readonly string[], evidence: string) {
    const scope = await this.scopeIn(context, enterpriseId, reference, "release");
    return restoreBookingCargoIn(this.bookingPort(context, scope), bookingId, waybillId, ids, evidence);
  }
  async releaseBookingIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference, bookingId: string, evidence: string) {
    const scope = await this.scopeIn(context, enterpriseId, reference, "release");
    return releaseBookingCargoIn(this.bookingPort(context, scope), bookingId, evidence);
  }
  async reserveIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference, waybillId: string | null,
    lines: readonly { positionId: string; expectedRevision: number; lineId: string; quantity: string }[], evidence: string, bookingId?: string) {
    if ((waybillId !== null) === Boolean(bookingId)) planConflict("项目预留须明确唯一运单或原订舱");
    Id.parse(waybillId ?? bookingId); const scope = await this.scopeIn(context, enterpriseId, reference, "reserve"), repository = context.store.transportPlans.projects;
    if (!lines.length || lines.length > 100 || new Set(lines.map(value => value.positionId)).size !== lines.length) planConflict("货物预留位置不能为空或重复");
    await repository.lockPositions(lines.map(value => value.positionId)); const facts = await this.facts(context, scope), changes: ProjectPlanRecord[] = [], result: ProjectReservation[] = [];
    if (facts.reservations.some(value => (bookingId ? value.bookingId === bookingId : value.waybillId === waybillId) && value.state !== "released")) planConflict("该运输申请已有未释放的项目预留，请读取原操作");
    for (const line of lines) {
      const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!position || position.lineId !== line.lineId || position.location.kind !== "node" || position.location.node.id !== scope.segment.from.id
        || position.location.node.version !== scope.segment.from.version) planConflict("尚未在原段起点实收本批货物");
      this.owns(scope, position);
      if (position.receivingFlowId && position.receivingFlowId !== scope.flow.id) planConflict("该批实收已明确交给其他后继批次，不能绕过原双边交接改派");
      if (scope.flow.sources.length ? !position.sourceFlowId || !scope.flow.sources.some(source => source.flowId === position.sourceFlowId)
        : position.sourceFlowId !== null) planConflict("本批次实收来源不属于原计划前序，不能把同节点其他货物当成本批来源");
      if (!scope.flow.cargo.some(value => value.lineId === position.lineId && value.unit === position.unit)
        || compare(positive(line.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0) planConflict("本批货物不在执行范围或无争议可用量不足");
      const value: ProjectReservation = { ...this.stamp(context, scope), state: "reserved", executorEnterpriseId: enterpriseId, contractId: scope.order.id,
        positionId: position.id, batchId: position.batchId, lineId: position.lineId, unit: position.unit, quantity: line.quantity, planId: scope.plan.id,
        segmentId: scope.segment.id, flowId: scope.flow.id, sourceFlowId: position.sourceFlowId, commissionId: scope.commission?.id ?? null, waybillId,
        ...(bookingId ? { bookingId } : {}), evidence, endedAt: null };
      result.push(value); changes.push({ kind: "reservation", value }, { kind: "position", value: { ...position, ...this.stamp(context, scope, position) } });
    }
    const occupied = facts.reservations.filter(value => value.contractId === scope.order.id && value.segmentId === scope.segment.id && value.state !== "released"),
      commissions = (await context.store.transportPlans.records(scope.order.id, "commission")).filter(value => !value.reverseExecution && value.segmentId === scope.segment.id && ["pending", "accepted", "cancel_pending"].includes(value.state));
    for (const line of contractSegmentCargo(scope.plan, scope.order.id, scope.segment.id)) {
      const total = sumQuantity([...occupied, ...result].filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity);
      if (compare(total, decimal(line.quantity)) > 0) planConflict("本合同本段累计预留/装载超过原共同计划");
      if (!scope.commission) {
        const direct = sumQuantity([...occupied.filter(value => (value.waybillId || value.bookingId) && value.commissionId === null), ...result].filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity),
          delegated = sumQuantity(commissions.flatMap(value => value.cargo).filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity);
        if (compare(add(direct, delegated), decimal(line.quantity)) > 0) planConflict("直接执行量与已发真实委托重叠，请先处理原委托");
      }
    }
    for (const line of scope.flow.cargo) if (compare(sumQuantity([...occupied.filter(value => value.flowId === scope.flow.id), ...result]
      .filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity), decimal(line.quantity)) > 0) planConflict("本批次流累计领用超过原确认计划");
    for (const source of scope.flow.sources) for (const line of source.cargo) if (compare(sumQuantity([...occupied, ...result]
      .filter(value => value.flowId === scope.flow.id && value.sourceFlowId === source.flowId && value.lineId === line.lineId && value.unit === line.unit), value => value.quantity),
      decimal(line.quantity)) > 0) planConflict("从该前序批次领用超过原拆分/合并来源数量");
    if (scope.commission) for (const line of result) {
      const limit = scope.commission.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit),
        used = sumQuantity([...occupied.filter(value => value.commissionId === scope.commission!.id), ...result].filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity);
      if (!limit || compare(used, decimal(limit.quantity)) > 0) planConflict("执行量超过该份真实委托的承接数量");
    }
    await this.save(context, scope, changes); return result;
  }
  private reservations(scope: ProjectExecutionScope, facts: Awaited<ReturnType<ProjectCargoExecutionTransactions["facts"]>>, waybillId: string, ids: readonly string[]) {
    if (!ids.length || new Set(ids).size !== ids.length) planConflict("原运单预留不能为空或重复");
    const values = ids.map(id => facts.reservations.find(value => value.id === id));
    if (values.some(value => !value || value.waybillId !== waybillId || value.state !== "reserved")
      || facts.reservations.some(value => value.waybillId === waybillId && value.state === "reserved" && !ids.includes(value.id))) planConflict("须处理本运单准确且完整的原预留");
    const result = values as ProjectReservation[];
    for (const value of result) this.owns(scope, value);
    if (new Set(result.map(value => value.positionId)).size !== result.length) planConflict("同位置预留须合并后再装载"); return result;
  }
  async releaseIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference, waybillId: string, ids: readonly string[], evidence: string) {
    const scope = await this.scopeIn(context, enterpriseId, reference, "release"), facts = await this.facts(context, scope), values = this.reservations(scope, facts, waybillId, ids);
    await context.store.transportPlans.projects.lockPositions(values.map(value => value.positionId)); const changes: ProjectPlanRecord[] = [];
    for (const value of values) {
      const position = facts.positions.find(position => position.id === value.positionId); if (!position) planConflict("原预留位置缺失"); this.owns(scope, position);
      changes.push({ kind: "reservation", value: { ...value, ...this.stamp(context, scope, value), state: "released", endedAt: this.workflow.clock().toISOString(), evidence } },
        { kind: "position", value: { ...position, ...this.stamp(context, scope, position) } });
    }
    await this.save(context, scope, changes);
  }
  async loadIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference, waybillId: string, waybillRevision: number,
    ids: readonly string[], operationId: string, occurredAt: string, evidence: string) {
    this.occurred(occurredAt); const scope = await this.scopeIn(context, enterpriseId, reference, "load"), facts = await this.facts(context, scope), values = this.reservations(scope, facts, waybillId, ids);
    await context.store.transportPlans.projects.lockPositions(values.map(value => value.positionId)); const changes: ProjectPlanRecord[] = [], custody: ProjectPosition[] = [], from: ProjectMovement["from"] = [];
    for (const value of values) {
      const position = facts.positions.find(position => position.id === value.positionId);
      if (!position || position.location.kind !== "node" || position.location.node.id !== scope.segment.from.id || position.location.node.version !== scope.segment.from.version) planConflict("装载来源不是原段节点实存");
      this.owns(scope, position); positionAvailability(position, facts.reservations, facts.holds);
      if (facts.movements.some(movement => [...movement.from, ...movement.to].some(line => line.positionId === position.id)
        && Date.parse(movement.occurredAt) > Date.parse(occurredAt))) planConflict("装载实际时间不能早于原位置已有接收或卸回事实");
      const target: ProjectPosition = { ...this.stamp(context, scope), state: "recorded", custodianEnterpriseId: enterpriseId, contractId: scope.order.id,
        batchId: position.batchId, lineId: position.lineId, unit: position.unit, quantity: value.quantity, sourceFlowId: scope.flow.id, location: { kind: "waybill", waybillId, phase: "loaded" } };
      custody.push(target); from.push(locationLine(position, value.quantity));
      changes.push({ kind: "position", value: { ...position, ...this.stamp(context, scope, position), quantity: quantity(subtract(decimal(position.quantity), decimal(value.quantity))) } },
        { kind: "position", value: target }, { kind: "reservation", value: { ...value, ...this.stamp(context, scope, value), state: "consumed", evidence, endedAt: this.workflow.clock().toISOString() } });
    }
    const movement: ProjectMovement = { ...this.stamp(context, scope), state: "recorded", actorEnterpriseId: enterpriseId, contractId: scope.order.id, operationId,
      movementType: "load", from, to: custody.map(value => locationLine(value)), source: { kind: "waybill", id: waybillId, revision: waybillRevision },
      occurredAt, evidence, measurement: null, reversedMovementId: null };
    changes.push({ kind: "movement", value: movement }); await this.save(context, scope, changes); return custody;
  }
  async phaseIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference, waybillId: string, from: "loaded" | "in_transit", to: "in_transit" | "arrived") {
    if (!(from === "loaded" && to === "in_transit" || from === "in_transit" && to === "arrived")) planConflict("原运单只可顺序发运/到达");
    const scope = await this.scopeIn(context, enterpriseId, reference, to === "in_transit" ? "depart" : "progress"), facts = await this.facts(context, scope),
      custody = facts.positions.filter(value => value.location.kind === "waybill" && value.location.waybillId === waybillId && compare(decimal(value.quantity), exact(0n)) > 0);
    if (!custody.length || custody.some(value => value.location.kind !== "waybill" || value.location.phase !== from)) planConflict("原项目运单保管阶段不符合本次发到");
    await context.store.transportPlans.projects.lockPositions(custody.map(value => value.id));
    for (const value of custody) { this.owns(scope, value); if (to === "in_transit" && compare(positionAvailability(value, facts.reservations, facts.holds).frozen, exact(0n)) > 0) planConflict("该运单存在冻结货物，须先处置后发运"); }
    await this.save(context, scope, custody.map(value => ({ kind: "position", value: { ...value, ...this.stamp(context, scope, value), location: { kind: "waybill", waybillId, phase: to } } })));
  }
  async unloadIn(context: PlansContext, enterpriseId: string, reference: ProjectExecutionReference, waybillId: string, waybillRevision: number,
    operationId: string, occurredAt: string, evidence: string) {
    this.occurred(occurredAt); const scope = await this.scopeIn(context, enterpriseId, reference, "release"), facts = await this.facts(context, scope),
      loads = facts.movements.filter(value => value.movementType === "load" && value.source.kind === "waybill" && value.source.id === waybillId
        && !facts.movements.some(reverse => reverse.reversedMovementId === value.id));
    if (loads.length !== 1 || loads[0].contractId !== scope.order.id || loads[0].actorEnterpriseId !== enterpriseId || Date.parse(occurredAt) < Date.parse(loads[0].occurredAt)) planConflict("未找到本执行依据唯一未撤销装载，或卸回时间早于装载");
    const load = loads[0]; await context.store.transportPlans.projects.lockPositions([...load.from, ...load.to].map(value => value.positionId)); const changes: ProjectPlanRecord[] = [];
    for (const line of load.to) {
      const position = facts.positions.find(value => value.id === line.positionId);
      if (!position || position.location.kind !== "waybill" || position.location.waybillId !== waybillId || position.location.phase !== "loaded"
        || position.batchId !== line.batchId || compare(decimal(position.quantity), decimal(line.quantity)) !== 0
        || compare(positionAvailability(position, facts.reservations, facts.holds).free, decimal(line.quantity)) !== 0) planConflict("原货物已经发运、冻结或变动，不能按未发卸回");
      this.owns(scope, position); changes.push({ kind: "position", value: { ...position, ...this.stamp(context, scope, position), quantity: "0" } });
    }
    for (const line of load.from) {
      const position = facts.positions.find(value => value.id === line.positionId);
      if (!position || position.location.kind !== "node" || position.batchId !== line.batchId || position.lineId !== line.lineId || position.unit !== line.unit) planConflict("原装载来源位置不符");
      this.owns(scope, position); changes.push({ kind: "position", value: { ...position, ...this.stamp(context, scope, position), quantity: quantity(add(decimal(position.quantity), decimal(line.quantity))) } });
    }
    for (const value of facts.reservations.filter(value => value.waybillId === waybillId && value.state === "consumed")) { this.owns(scope, value);
      changes.push({ kind: "reservation", value: { ...value, ...this.stamp(context, scope, value), state: "released", evidence, endedAt: this.workflow.clock().toISOString() } }); }
    changes.push({ kind: "movement", value: { ...this.stamp(context, scope), state: "recorded", actorEnterpriseId: enterpriseId, contractId: scope.order.id, operationId,
      movementType: "unload", from: load.to, to: load.from, reversedMovementId: load.id, source: { kind: "waybill", id: waybillId, revision: waybillRevision }, occurredAt, evidence, measurement: null } });
    await this.save(context, scope, changes);
  }
}
