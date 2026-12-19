/** 运单受控调用的同事务货物参加者；调用者先核原委托与资源，本模块唯一写入数量位置，不暴露通用移动HTTP。 */
import { randomUUID } from "node:crypto";
import { Id } from "../enterprise-contracts";
import { compare, decimal, subtract, add } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import type { CargoMovement, CargoPosition, CargoReservation, PlanRecord, TransportPlan } from "./contracts";
import type { TransportPlansRepository } from "./ports";
import { expectPlanRevision } from "./context";
import { cargoBalances, planConflict, positive, positionAvailability, quantity, segmentCargo, sumQuantity } from "./rules";
import { allocateBookingCargoIn, releaseBookingCargoIn, restoreBookingCargoIn, type BookingCargoPort } from "./booking-reservations";

export interface CargoExecutionContext { tenantId: string; userId: string; repository: TransportPlansRepository }
export class CargoExecutionTransactions {
  constructor(readonly clock: () => Date = () => new Date()) {}
  private stamp(context: CargoExecutionContext, order: Order, previous?: { id: string; revision: number; createdBy: string; createdAt: string }) {
    expectPlanRevision(previous, previous?.revision ?? 0);
    if (context.tenantId !== order.tenantId) planConflict("货物执行范围与原合同不符");
    const now = this.clock().toISOString(); return { id: previous?.id ?? randomUUID(), tenantId: order.tenantId, enterpriseId: order.enterpriseId, orderId: order.id,
      revision: (previous?.revision ?? 0) + 1, createdBy: previous?.createdBy ?? context.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.userId, updatedAt: now };
  }
  private async facts(context: CargoExecutionContext, order: Order) {
    const positions = await context.repository.records(order.id, "position"), reservations = await context.repository.records(order.id, "reservation"),
      holds = await context.repository.records(order.id, "hold"), movements = await context.repository.records(order.id, "movement");
    cargoBalances(order, positions, movements, reservations, holds); return { positions, reservations, holds, movements };
  }
  private async save(context: CargoExecutionContext, order: Order, records: PlanRecord[]) {
    for (const record of records) await context.repository.save(record, record.value.revision - 1);
    await this.facts(context, order);
  }
  private bookingPort(context: CargoExecutionContext, order: Order, plan: TransportPlan, segmentId: string): BookingCargoPort<CargoReservation, CargoPosition> {
    const segment = plan.segments.find(value => value.id === segmentId);
    if (order.tenantId !== context.tenantId || plan.tenantId !== context.tenantId || plan.enterpriseId !== order.enterpriseId
      || plan.orderId !== order.id || !["confirmed", "superseded"].includes(plan.state) || !segment) planConflict("订舱预留须沿原合同确认计划");
    return { facts: () => this.facts(context, order), lock: ids => context.repository.lockPositions(ids),
      ownsReservation: value => { if (value.tenantId !== order.tenantId || value.orderId !== order.id || value.enterpriseId !== order.enterpriseId
        || value.planId !== plan.id || value.segmentId !== segmentId || value.reverseExecution) planConflict("原订舱预留不属于本合同执行范围"); },
      ownsPosition: value => { if (value.tenantId !== order.tenantId || value.orderId !== order.id || value.enterpriseId !== order.enterpriseId
        || value.reverseCustody || value.location.kind !== "node" || value.location.node.id !== segment!.from.id
        || value.location.node.version !== segment!.from.version) planConflict("订舱恢复须沿原起点真实货物位置"); },
      stamp: previous => this.stamp(context, order, previous), save: changes => this.save(context, order, changes), now: () => this.clock().toISOString() };
  }
  allocateBookingIn(context: CargoExecutionContext, order: Order, plan: TransportPlan, segmentId: string, bookingId: string, waybillId: string,
    lines: readonly { positionId: string; expectedRevision: number; lineId: string; quantity: string }[], evidence: string) {
    return allocateBookingCargoIn(this.bookingPort(context, order, plan, segmentId), bookingId, waybillId, lines, evidence);
  }
  restoreBookingIn(context: CargoExecutionContext, order: Order, plan: TransportPlan, segmentId: string, bookingId: string, waybillId: string,
    ids: readonly string[], evidence: string) {
    return restoreBookingCargoIn(this.bookingPort(context, order, plan, segmentId), bookingId, waybillId, ids, evidence);
  }
  releaseBookingIn(context: CargoExecutionContext, order: Order, plan: TransportPlan, segmentId: string, bookingId: string, evidence: string) {
    return releaseBookingCargoIn(this.bookingPort(context, order, plan, segmentId), bookingId, evidence);
  }
  async reserveIn(context: CargoExecutionContext, order: Order, plan: TransportPlan, segmentId: string, waybillId: string | null,
    lines: readonly { positionId: string; expectedRevision: number; lineId: string; quantity: string }[], evidence: string, bookingId?: string) {
    if ((waybillId !== null) === Boolean(bookingId)) planConflict("货物预留须明确唯一运单或原订舱，不得混用定位");
    Id.parse(waybillId ?? bookingId);
    if (order.tenantId !== context.tenantId || plan.tenantId !== context.tenantId || plan.enterpriseId !== order.enterpriseId || plan.orderId !== order.id || !["confirmed", "superseded"].includes(plan.state)) planConflict("装载预留须属于原合同确认计划");
    if (!lines.length || new Set(lines.map(value => value.positionId)).size !== lines.length) planConflict("货物预留位置不能为空或重复");
    await context.repository.lockPositions(lines.map(value => value.positionId)); const facts = await this.facts(context, order), segment = plan.segments.find(value => value.id === segmentId);
    if (!segment) planConflict("原计划运输段缺失");
    const limits = segmentCargo(plan, segmentId), reservations: CargoReservation[] = [], changed: PlanRecord[] = [];
    if (facts.reservations.some(value => value.state !== "released" && (bookingId ? value.bookingId === bookingId : value.waybillId === waybillId)))
      planConflict("原运输申请已有未释放货物预留，请核同一原号");
    for (const line of lines) {
      const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!position || position.reverseCustody || position.lineId !== line.lineId || position.location.kind !== "node" || position.location.node.id !== segment.from.id
        || position.location.node.version !== segment.from.version) planConflict("货物尚未到原段起点版本或尚未由上段完成交接");
      if (!limits.some(value => value.lineId === position.lineId && value.unit === position.unit)) planConflict("预留货物不属于原计划段承运范围");
      if (compare(positive(line.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0) planConflict("货物实际可用量不足，冻结和有效预留不能重复占用");
      const reservation: CargoReservation = { ...this.stamp(context, order), state: "reserved", positionId: position.id, batchId: position.batchId, lineId: position.lineId, unit: position.unit,
        quantity: line.quantity, planId: plan.id, segmentId, waybillId, ...(bookingId ? { bookingId } : {}), evidence, endedAt: null };
      reservations.push(reservation); changed.push({ kind: "reservation", value: reservation }, { kind: "position", value: { ...position, ...this.stamp(context, order, position) } });
    }
    for (const line of limits) {
      const used = sumQuantity([...facts.reservations.filter(value => value.segmentId === segmentId && value.state !== "released"), ...reservations].filter(value => value.lineId === line.lineId), value => value.quantity);
      if (compare(used, decimal(line.quantity)) > 0) planConflict("原运输段累计领用量超过已确认计划");
    }
    await this.save(context, order, changed); return reservations;
  }
  async releaseIn(context: CargoExecutionContext, order: Order, waybillId: string, ids: readonly string[], evidence: string) {
    const facts = await this.facts(context, order), reservations = ids.map(id => facts.reservations.find(value => value.id === id));
    if (!ids.length || new Set(ids).size !== ids.length || reservations.some(value => !value || value.waybillId !== waybillId || value.state !== "reserved")) planConflict("原预留重复或已装载；已装载货物须真实卸回");
    await context.repository.lockPositions(reservations.map(value => value!.positionId)); const changed: PlanRecord[] = [];
    for (const reservation of reservations) changed.push({ kind: "reservation", value: { ...reservation!, ...this.stamp(context, order, reservation), state: "released", evidence, endedAt: this.clock().toISOString() } });
    for (const id of new Set(reservations.map(value => value!.positionId))) {
      const position = facts.positions.find(value => value.id === id)!; changed.push({ kind: "position", value: { ...position, ...this.stamp(context, order, position) } });
    }
    await this.save(context, order, changed);
  }
  async loadIn(context: CargoExecutionContext, order: Order, waybillId: string, waybillRevision: number, ids: readonly string[], operationId: string, occurredAt: string, evidence: string) {
    const facts = await this.facts(context, order), reservations = ids.map(id => facts.reservations.find(value => value.id === id));
    if (!ids.length || new Set(ids).size !== ids.length || reservations.some(value => !value || value.waybillId !== waybillId || value.state !== "reserved")) planConflict("原装载预留已变化或重复");
    if (new Set(reservations.map(value => value!.positionId)).size !== reservations.length) planConflict("本次装载须合并同一来源位置的原预留，不能重复覆盖位置量");
    await context.repository.lockPositions(reservations.map(value => value!.positionId)); const changed: PlanRecord[] = [], custody: CargoPosition[] = [], from: CargoMovement["from"] = [];
    for (const reservation of reservations) {
      const reserved = reservation!, position = facts.positions.find(value => value.id === reserved.positionId)!;
      if (!position || position.reverseCustody || position.location.kind !== "node") planConflict("装载来源须是原普通节点实存，逆向货物沿其原执行依据办理");
      positionAvailability(position, facts.reservations, facts.holds);
      const target: CargoPosition = { ...this.stamp(context, order), state: "recorded", batchId: position.batchId, lineId: position.lineId, unit: position.unit,
        quantity: reserved.quantity, location: { kind: "waybill", waybillId, phase: "loaded" } };
      custody.push(target); from.push({ positionId: position.id, batchId: position.batchId, lineId: position.lineId, unit: position.unit, quantity: reserved.quantity });
      changed.push({ kind: "position", value: { ...position, ...this.stamp(context, order, position), quantity: quantity(subtract(decimal(position.quantity), decimal(reserved.quantity))) } },
        { kind: "position", value: target }, { kind: "reservation", value: { ...reserved, ...this.stamp(context, order, reserved), state: "consumed", endedAt: this.clock().toISOString(), evidence } });
    }
    const movement: CargoMovement = { ...this.stamp(context, order), state: "recorded", operationId, movementType: "load", from,
      to: custody.map(value => ({ positionId: value.id, batchId: value.batchId, lineId: value.lineId, unit: value.unit, quantity: value.quantity })), reversedMovementId: null,
      source: { kind: "waybill", id: waybillId, revision: waybillRevision }, occurredAt, evidence, measurement: null };
    changed.push({ kind: "movement", value: movement }); await this.save(context, order, changed); return custody;
  }
  async phaseIn(context: CargoExecutionContext, order: Order, waybillId: string, from: "loaded" | "in_transit", to: "in_transit" | "arrived") {
    const facts = await this.facts(context, order), custody = facts.positions.filter(value => value.location.kind === "waybill" && value.location.waybillId === waybillId && value.quantity !== "0");
    if (!custody.length || custody.some(value => value.reverseCustody || value.location.kind !== "waybill" || value.location.phase !== from)) planConflict("原普通运单保管阶段不符，逆向货物须沿原逆向发到动作");
    await context.repository.lockPositions(custody.map(value => value.id));
    const changed: PlanRecord[] = custody.map(value => ({ kind: "position", value: { ...value, ...this.stamp(context, order, value), location: { kind: "waybill", waybillId, phase: to } } }));
    await this.save(context, order, changed);
  }
  async unloadIn(context: CargoExecutionContext, order: Order, waybillId: string, waybillRevision: number, operationId: string, occurredAt: string, evidence: string) {
    const facts = await this.facts(context, order), loads = facts.movements.filter(value => value.source.kind === "waybill" && value.source.id === waybillId && value.movementType === "load"
      && !facts.movements.some(reverse => reverse.reversedMovementId === value.id));
    if (loads.length !== 1) planConflict("缺少本次唯一未撤销装载原记录");
    const load = loads[0], custody = load.to.map(value => facts.positions.find(position => position.id === value.positionId));
    if (custody.some((value, index) => !value || value.reverseCustody || value.location.kind !== "waybill" || value.location.waybillId !== waybillId || value.location.phase !== "loaded"
      || compare(decimal(value.quantity), decimal(load.to[index].quantity)) !== 0)) planConflict("货物已经发运或发生下游领用，不能按未发卸回");
    await context.repository.lockPositions([...load.from, ...load.to].map(value => value.positionId)); const changed: PlanRecord[] = [];
    for (const target of load.from) {
      const position = facts.positions.find(value => value.id === target.positionId);
      if (!position || position.location.kind !== "node" || position.batchId !== target.batchId) planConflict("原装载节点位置不符");
      changed.push({ kind: "position", value: { ...position, ...this.stamp(context, order, position), quantity: quantity(add(decimal(position.quantity), decimal(target.quantity))) } });
    }
    for (const position of custody) changed.push({ kind: "position", value: { ...position!, ...this.stamp(context, order, position), quantity: "0" } });
    for (const reservation of facts.reservations.filter(value => value.waybillId === waybillId && value.state === "consumed")) changed.push({ kind: "reservation", value: { ...reservation,
      ...this.stamp(context, order, reservation), state: "released", evidence, endedAt: this.clock().toISOString() } });
    const movement: CargoMovement = { ...this.stamp(context, order), state: "recorded", operationId, movementType: "unload", from: load.to, to: load.from, reversedMovementId: load.id,
      source: { kind: "waybill", id: waybillId, revision: waybillRevision }, occurredAt, evidence, measurement: null };
    changed.push({ kind: "movement", value: movement }); await this.save(context, order, changed);
  }
}
