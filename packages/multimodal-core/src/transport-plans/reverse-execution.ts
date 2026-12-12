/** 逆向运单同事务货物参加者；实际接回不是首接，分派不移动量，发到仅推进保管阶段。 */
import { add, compare, decimal, exact, subtract } from "../billing/decimal";
import { Id } from "../enterprise-contracts";
import { expectPlanRevision } from "./context";
import { ReverseCargoLedger, type ReverseCargoContext, type ReverseCargoRecord, type ReversePosition, type ReverseReservation } from "./reverse-cargo";
import type { ReverseExecutionReference } from "./reverse-execution-contracts";
import type { ReverseExecutionScope } from "./reverse-execution-scope";
import { reverseCommittedCommissionsIn } from "./reverse-commissions";
import { planConflict, positive, positionAvailability, quantity, sumQuantity } from "./rules";
import { reversePositionCustody } from "./contract-reverse-custody";
import { allocateBookingCargoIn, releaseBookingCargoIn, restoreBookingCargoIn, type BookingCargoPort } from "./booking-reservations";

const locationLine = (position: ReversePosition, amount = position.quantity) => ({ positionId: position.id, batchId: position.batchId,
  lineId: position.lineId, unit: position.unit, quantity: amount });
export class ReverseCargoExecutionTransactions extends ReverseCargoLedger {
  private occurred(occurredAt: string) {
    if (!Number.isFinite(Date.parse(occurredAt)) || Date.parse(occurredAt) > this.plans.workflow.clock().getTime()) planConflict("逆向实际物流时间不能在未来或缺少原发生依据");
  }
  private async bookingPort(context: ReverseCargoContext, scope: ReverseExecutionScope): Promise<BookingCargoPort<ReverseReservation, ReversePosition>> {
    const options = await this.nodeOptionsIn(context, scope);
    return { facts: () => this.factsIn(context, scope), lock: ids => this.lockIn(context, scope, ids),
      ownsReservation: value => this.owns(scope, value), ownsPosition: value => {
        this.owns(scope, value);
        if (value.location.kind !== "node" || !options.positions.some(position => position.id === value.id)) planConflict("订舱恢复须沿原逆向实际接回或前段真实交接");
      }, stamp: previous => this.stampIn(context, scope, previous), save: changes => this.saveIn(context, scope, changes),
      now: () => this.plans.workflow.clock().toISOString() };
  }
  async allocateBookingIn(context: ReverseCargoContext, enterpriseId: string, reference: ReverseExecutionReference, bookingId: string, waybillId: string,
    lines: readonly { positionId: string; expectedRevision: number; lineId: string; quantity: string }[], evidence: string) {
    const scope = await this.scopeIn(context, enterpriseId, reference, "reserve");
    return allocateBookingCargoIn(await this.bookingPort(context, scope), bookingId, waybillId, lines, evidence);
  }
  async restoreBookingIn(context: ReverseCargoContext, enterpriseId: string, reference: ReverseExecutionReference, bookingId: string, waybillId: string,
    ids: readonly string[], evidence: string) {
    const scope = await this.scopeIn(context, enterpriseId, reference, "release");
    return restoreBookingCargoIn(await this.bookingPort(context, scope), bookingId, waybillId, ids, evidence);
  }
  async releaseBookingIn(context: ReverseCargoContext, enterpriseId: string, reference: ReverseExecutionReference, bookingId: string, evidence: string) {
    const scope = await this.scopeIn(context, enterpriseId, reference, "release");
    return releaseBookingCargoIn(await this.bookingPort(context, scope), bookingId, evidence);
  }
  async reserveIn(context: ReverseCargoContext, enterpriseId: string, reference: ReverseExecutionReference, waybillId: string | null,
    lines: readonly { positionId: string; expectedRevision: number; lineId: string; quantity: string }[], evidence: string, bookingId?: string) {
    if ((waybillId !== null) === Boolean(bookingId)) planConflict("逆向预留须明确唯一运单或原订舱");
    Id.parse(waybillId ?? bookingId); const scope = await this.scopeIn(context, enterpriseId, reference, "reserve");
    if (!lines.length || lines.length > 100 || new Set(lines.map(line => line.positionId)).size !== lines.length) planConflict("逆向预留来源不能为空或重复");
    await this.lockIn(context, scope, lines.map(line => line.positionId));
    const options = await this.nodeOptionsIn(context, scope), facts = await this.factsIn(context, scope), result: ReverseReservation[] = [], changes: ReverseCargoRecord[] = [],
      lineage = await this.lineageIn(context, scope, facts);
    if (facts.reservations.some(value => (bookingId ? value.bookingId === bookingId : value.waybillId === waybillId) && value.state !== "released")) planConflict("原逆向申请已有未释放预留，请核原操作");
    for (const line of lines) {
      const position = options.positions.find(position => position.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!position || position.lineId !== line.lineId || !scope.flow.cargo.some(cargo => cargo.lineId === position.lineId && cargo.unit === position.unit)
        || compare(positive(line.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0)
        planConflict("逆向领用须沿本次实际接回或真实前段交接的可用量，不能借同节点其他货物");
      this.owns(scope, position);
      const root = !scope.flow.sources.length ? scope.plan.continuation?.roots.find(value => value.flowId === scope.flow.id) : null,
        rootPositionId = this.rootPositionId(scope, position.id, lineage),
        binding = root?.positions.find(value => value.positionId === rootPositionId), sources = root ? [null] : [...lineage.get(position.id)!.sources];
      if (root) {
        const used = [...facts.reservations.filter(value => value.planId === scope.plan.id && value.reverseExecution?.flowId === scope.flow.id && value.state !== "released"), ...result]
          .filter(value => this.rootPositionId(scope, value.positionId, lineage) === rootPositionId);
        if (!binding || compare(add(sumQuantity(used, value => value.quantity), decimal(line.quantity)), decimal(binding.quantity)) > 0)
          planConflict("本后继起运批次从该位置累计领用超过原双方确认的准确分配");
      }
      if (sources.length !== 1) planConflict("合并货物须有逐前段准确数量来源，不能猜测逆向分配");
      const value = { ...this.stampIn(context, scope), state: "reserved" as const, positionId: position.id, batchId: position.batchId, lineId: position.lineId,
        unit: position.unit, quantity: line.quantity, planId: scope.plan.id, segmentId: scope.segment.id, waybillId,
        ...(bookingId ? { bookingId } : {}), reverseExecution: scope.reference, evidence, endedAt: null };
      const reservation: ReverseReservation = scope.project ? { ...value, projectId: scope.project.id, contractId: scope.order.id, executorEnterpriseId: enterpriseId,
        flowId: scope.flow.id, sourceFlowId: sources[0], commissionId: scope.commission?.id ?? null }
        : { ...value, enterpriseId: scope.order.enterpriseId, orderId: scope.order.id, reverseAllocation: {
          enterpriseId, flowId: scope.flow.id, sourceFlowId: sources[0], commissionId: scope.commission?.id ?? null } };
      result.push(reservation); changes.push({ kind: "reservation", value: reservation }, { kind: "position", value: this.touchIn(context, scope, position) });
    }
    const occupied = facts.reservations.filter(value => value.planId === scope.plan.id && value.state !== "released" && value.reverseExecution?.flowId === scope.flow.id);
    const commitments = await reverseCommittedCommissionsIn(context, scope.plan, scope.flow.id, scope.commission?.id),
      uncommitted = occupied.filter(value => !commitments.some(commission => commission.id === value.reverseExecution?.commission?.id));
    if (scope.commission) for (const line of scope.commission.cargo) {
      const used = [...occupied.filter(value => value.reverseExecution?.commission?.id === scope.commission!.id), ...result];
      if (compare(sumQuantity(used.filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity), decimal(line.quantity)) > 0)
        planConflict("本逆向受托累计领用超过原明确接受量");
    }
    if (scope.commission && result.some(value => !scope.commission!.cargo.some(line => line.lineId === value.lineId && line.unit === value.unit)))
      planConflict("逆向领用包含本委托之外的货物行");
    // 同一委托的全额承诺与其下实物预留只占一次批次容量。
    for (const line of scope.flow.cargo) if (compare(sumQuantity([...uncommitted, ...result, ...commitments.flatMap(value => value.cargo)].filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity), decimal(line.quantity)) > 0)
      planConflict("本逆向批次累计领用超过原客户确认及实际接回数量");
    for (const source of scope.flow.sources) for (const line of source.cargo) {
      const used = [...occupied, ...result].filter(value => value.lineId === line.lineId && value.unit === line.unit
        && ("sourceFlowId" in value ? value.sourceFlowId === source.flowId : lineage.get(value.positionId)?.sources.has(source.flowId)));
      if (compare(sumQuantity(used, value => value.quantity), decimal(line.quantity)) > 0) planConflict("逆向下段从该前序领用超过原拆分或合并分配");
    }
    await this.saveIn(context, scope, changes); return result;
  }
  private reservations(scope: ReverseExecutionScope, facts: Awaited<ReturnType<ReverseCargoLedger["factsIn"]>>, waybillId: string, ids: readonly string[]) {
    if (!ids.length || new Set(ids).size !== ids.length) planConflict("逆向原预留不能为空或重复");
    const result = ids.map(id => facts.reservations.find(value => value.id === id));
    if (result.some(value => !value || value.waybillId !== waybillId || value.state !== "reserved")
      || facts.reservations.some(value => value.waybillId === waybillId && value.state === "reserved" && !ids.includes(value.id)))
      planConflict("须处理原逆向运单准确且完整的有效预留");
    const values = result as ReverseReservation[];
    if (new Set(values.map(value => value.positionId)).size !== values.length) planConflict("逆向预留来源位置不得重复覆盖");
    for (const value of values) this.owns(scope, value);
    return values;
  }
  async releaseIn(context: ReverseCargoContext, enterpriseId: string, reference: ReverseExecutionReference, waybillId: string, ids: readonly string[], evidence: string) {
    const scope = await this.scopeIn(context, enterpriseId, reference, "release"), before = await this.factsIn(context, scope),
      originals = this.reservations(scope, before, waybillId, ids);
    await this.lockIn(context, scope, originals.map(value => value.positionId));
    const facts = await this.factsIn(context, scope), values = this.reservations(scope, facts, waybillId, ids), changes: ReverseCargoRecord[] = [];
    for (const value of values) {
      const position = facts.positions.find(position => position.id === value.positionId);
      if (!position) planConflict("原逆向预留位置缺失"); this.owns(scope, position);
      changes.push({ kind: "reservation", value: { ...this.touchIn(context, scope, value), state: "released", evidence, endedAt: this.plans.workflow.clock().toISOString() } },
        { kind: "position", value: this.touchIn(context, scope, position) });
    }
    await this.saveIn(context, scope, changes);
  }
  async loadIn(context: ReverseCargoContext, enterpriseId: string, reference: ReverseExecutionReference, waybillId: string, waybillRevision: number,
    ids: readonly string[], operationId: string, occurredAt: string, evidence: string) {
    this.occurred(occurredAt); const scope = await this.scopeIn(context, enterpriseId, reference, "load"), before = await this.factsIn(context, scope),
      originals = this.reservations(scope, before, waybillId, ids);
    await this.lockIn(context, scope, originals.map(value => value.positionId));
    const facts = await this.factsIn(context, scope), values = this.reservations(scope, facts, waybillId, ids), options = await this.nodeOptionsIn(context, scope),
      changes: ReverseCargoRecord[] = [], custody: ReversePosition[] = [], from: ReturnType<typeof locationLine>[] = [];
    for (const value of values) {
      const position = options.positions.find(position => position.id === value.positionId);
      if (!position) planConflict("原逆向装载来源已偏离接回或真实前序交接"); this.owns(scope, position);
      positionAvailability(position, facts.reservations, facts.holds);
      if (facts.movements.some(movement => [...movement.from, ...movement.to].some(line => line.positionId === position.id)
        && Date.parse(movement.occurredAt) > Date.parse(occurredAt))) planConflict("实际逆向装载不能早于原接回、交接或卸回事实");
      const target = this.positionIn(context, scope, position, value.quantity, { kind: "waybill", waybillId, phase: "loaded" }, scope.flow.id);
      custody.push(target); from.push(locationLine(position, value.quantity));
      changes.push({ kind: "position", value: { ...this.touchIn(context, scope, position), quantity: quantity(subtract(decimal(position.quantity), decimal(value.quantity))) } },
        { kind: "position", value: target }, { kind: "reservation", value: { ...this.touchIn(context, scope, value), state: "consumed", evidence, endedAt: this.plans.workflow.clock().toISOString() } });
    }
    changes.push({ kind: "movement", value: this.movementIn(context, scope, { operationId, movementType: "load", from, to: custody.map(value => locationLine(value)),
      source: { kind: "waybill", id: waybillId, revision: waybillRevision }, occurredAt, evidence, measurement: null, reversedMovementId: null }) });
    await this.saveIn(context, scope, changes); return custody;
  }
  async phaseIn(context: ReverseCargoContext, enterpriseId: string, reference: ReverseExecutionReference, waybillId: string, from: "loaded" | "in_transit", to: "in_transit" | "arrived") {
    if (!(from === "loaded" && to === "in_transit" || from === "in_transit" && to === "arrived")) planConflict("逆向运单须顺序登记真实发运、到达");
    const scope = await this.scopeIn(context, enterpriseId, reference, to === "in_transit" ? "depart" : "progress", waybillId), before = await this.factsIn(context, scope),
      ids = before.positions.filter(value => value.location.kind === "waybill" && value.location.waybillId === waybillId && compare(decimal(value.quantity), exact(0n)) > 0).map(value => value.id);
    await this.lockIn(context, scope, ids); const facts = await this.factsIn(context, scope), custody = facts.positions.filter(value => ids.includes(value.id)),
      waybill = await context.store.waybills.get("waybill", waybillId);
    if (!waybill || JSON.stringify(waybill.reverseExecution) !== JSON.stringify(scope.reference) || !custody.length
      || custody.some(value => value.location.kind !== "waybill" || value.location.phase !== from)) planConflict("逆向原运单保管阶段或执行依据不符合本次发到");
    for (const line of waybill.cargo) if (compare(sumQuantity(custody.filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity), decimal(line.quantity)) !== 0)
      planConflict("逆向运单保管量不完整，须先核原处置，不能部分发运或冒充整趟到达");
    for (const value of custody) {
      this.owns(scope, value);
      if (("projectId" in value || value.reverseCustody) && reversePositionCustody(value).sourceFlowId !== scope.flow.id)
        planConflict("逆向运单保管不属于本批次");
      if (to === "in_transit" && compare(positionAvailability(value, facts.reservations, facts.holds).frozen, exact(0n)) > 0) planConflict("原逆向货物存在冻结，须先处置再发运");
    }
    await this.saveIn(context, scope, custody.map(value => ({ kind: "position", value: { ...this.touchIn(context, scope, value), location: { kind: "waybill", waybillId, phase: to } } })));
  }
  async unloadIn(context: ReverseCargoContext, enterpriseId: string, reference: ReverseExecutionReference, waybillId: string, waybillRevision: number,
    operationId: string, occurredAt: string, evidence: string) {
    this.occurred(occurredAt); const scope = await this.scopeIn(context, enterpriseId, reference, "release"), before = await this.factsIn(context, scope),
      loads = before.movements.filter(value => value.movementType === "load" && value.source.kind === "waybill" && value.source.id === waybillId
        && !before.movements.some(reverse => reverse.reversedMovementId === value.id));
    if (loads.length !== 1 || Date.parse(occurredAt) < Date.parse(loads[0].occurredAt)) planConflict("逆向卸回缺少本运单唯一未撤销装载或时间早于原装载");
    const load = loads[0]; await this.lockIn(context, scope, [...load.from, ...load.to].map(line => line.positionId));
    const facts = await this.factsIn(context, scope), changes: ReverseCargoRecord[] = [];
    for (const line of load.to) {
      const position = facts.positions.find(value => value.id === line.positionId);
      if (!position || position.location.kind !== "waybill" || position.location.waybillId !== waybillId || position.location.phase !== "loaded"
        || position.batchId !== line.batchId || position.lineId !== line.lineId || position.unit !== line.unit || compare(decimal(position.quantity), decimal(line.quantity)) !== 0
        || compare(positionAvailability(position, facts.reservations, facts.holds).free, decimal(line.quantity)) !== 0) planConflict("逆向装载已有发运、冻结或数量变化，不能按未发卸回");
      this.owns(scope, position); changes.push({ kind: "position", value: { ...this.touchIn(context, scope, position), quantity: "0" } });
    }
    for (const line of load.from) {
      const position = facts.positions.find(value => value.id === line.positionId);
      if (!position || position.location.kind !== "node" || position.location.node.id !== scope.segment.from.id || position.location.node.version !== scope.segment.from.version
        || position.batchId !== line.batchId || position.lineId !== line.lineId || position.unit !== line.unit) planConflict("原逆向装载来源不符，不能卸回另一位置");
      this.owns(scope, position); changes.push({ kind: "position", value: { ...this.touchIn(context, scope, position), quantity: quantity(add(decimal(position.quantity), decimal(line.quantity))) } });
    }
    for (const value of facts.reservations.filter(value => value.waybillId === waybillId && value.state === "consumed")) {
      this.owns(scope, value); changes.push({ kind: "reservation", value: { ...this.touchIn(context, scope, value), state: "released", evidence, endedAt: this.plans.workflow.clock().toISOString() } });
    }
    changes.push({ kind: "movement", value: this.movementIn(context, scope, { operationId, movementType: "unload", from: load.to, to: load.from,
      reversedMovementId: load.id, source: { kind: "waybill", id: waybillId, revision: waybillRevision }, occurredAt, evidence, measurement: null }) });
    await this.saveIn(context, scope, changes);
  }
}
