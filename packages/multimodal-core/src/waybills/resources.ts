/** 实体资源在共享趟次占一次；班期与货物容量另按实际维度预留，超时不释放已装载或在途占用。 */
import { compare, decimal, divide, exact, subtract } from "../billing/decimal";
import { assessResourceSafetyIn } from "../resource-safety/readiness";
import type { TransportRecord, TransportReference } from "../transport-resources/contracts";
import { planConflict, quantity, sumQuantity } from "../transport-plans/rules";
import { assignmentResources, overlaps, tripTargets, validateCapacityUses, validateTrip } from "./rules";
import type { BoxPlacement, CapacityReservation, CapacityUse, Trip, Waybill, WaybillRecord } from "./contracts";
import type { WaybillsContext } from "./ports";
import type { Booking } from "./booking-contracts";
import { WaybillsWorkflow } from "./context";
import { BookingContracts } from "./booking-contract-source";
import { assertRailwayTransportIn } from "./rail-requests/gates";
import { railwayBookingScopeIn } from "./rail-requests/source";
import { railwayCargoFactsIn } from "./rail-requests/cargo";
import { restoreRailwayCapacityIn } from "./rail-requests/capacity";
import { saveRailwayBookingIn } from "./rail-requests/persistence";
import { assertBoxCapacityTargets, changeBoxSharesIn, prepareBoxAllocationIn, saveBoxDraftsIn, type DirectPlacedBox } from "./box-capacity";

export class WaybillResources {
  constructor(readonly workflow: WaybillsWorkflow) {}
  async published(context: WaybillsContext, reference: TransportReference, owner: string | null) {
    const current = await context.store.transportResources.get(reference.id), version = await context.store.transportResources.version(reference);
    if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId || version.enterpriseId !== owner
      || current.enterpriseId !== owner || current.publishedVersion !== reference.version || version.state !== "published" || ["withdrawn", "deleted"].includes(current.state)) planConflict("原资源或节点版本已变化、未发布或不可使用");
    return version!;
  }
  async checkTripIn(context: WaybillsContext, trip: Trip, safety: boolean, dispatch = false) {
    const evaluatedAt = this.workflow.clock(), now = evaluatedAt.toISOString();
    validateTrip(trip, evaluatedAt); const resources: TransportRecord[] = [];
    const road = trip.assignment.mode === "road";
    if (safety && !dispatch && road && evaluatedAt.getTime() > Date.parse(trip.departureAt))
      planConflict("原趟次已过装货窗口，请先调整安排");
    // 公路装货窗口开启后只对当前至释放时段作安全承诺，司机仍按整趟核工时。
    const from = dispatch || (road && Date.parse(trip.loadFrom) < evaluatedAt.getTime()) ? now : trip.loadFrom;
    for (const reference of [trip.from, trip.to]) {
      const node = await this.published(context, reference, null);
      if (node.data.kind !== "node" || !node.data.modes.includes(trip.assignment.mode)) planConflict("节点不支持本次运输方式");
    }
    const carrier = trip.actualCarrierPartyId ? await context.store.directory.party(trip.enterpriseId, trip.actualCarrierPartyId) : null;
    if (trip.actualCarrierPartyId && (!carrier || carrier.kind !== "carrier" || carrier.state !== "active" || !carrier.serviceScopes.includes(trip.assignment.mode))) planConflict("实际执行承运方须为原目录内当前有资格的合作方");
    await this.workflow.qualification(context, trip.enterpriseId, trip.assignment.mode, trip.actualCarrierPartyId, false);
    for (const target of assignmentResources(trip.assignment)) {
      const resource = await this.published(context, target.reference, trip.enterpriseId);
      if (resource.data.kind !== "resource" || resource.data.resourceType !== target.type || resource.data.controlBasis === "reported") planConflict("只可调度本企业真实可支配资源，申报资料不能直接作为占用依据");
      if (resource.source.confirmation !== "confirmed" || !resource.source.confirmedAt || resource.data.operatorPartyId !== trip.actualCarrierPartyId) planConflict("资源来源或实际承运关系未核实");
      if (Date.parse(resource.data.availableFrom) > Date.parse(trip.loadFrom) || Date.parse(resource.data.availableUntil) < Date.parse(trip.releaseUntil)) planConflict("原资源可用时段不能覆盖装卸与运输");
      if (safety) {
        const driver = trip.assignment.mode === "road" ? trip.assignment.drivers.find(value => value.resource.id === resource.id) : undefined;
        const gate = await assessResourceSafetyIn(context.store, { tenantId: context.access.tenantId, enterpriseId: trip.enterpriseId,
          driverDutyFrom: driver ? trip.loadFrom : undefined }, target.reference,
          { from, until: trip.releaseUntil, ...(driver ? { driverPolicy: driver.policy, activity: "driving" } : {}) }, () => evaluatedAt);
        if (gate.state !== "eligible") planConflict(`资源 ${resource.title} 不可调度：${gate.reasons.join("；")}`);
      }
      resources.push(resource);
    }
    if ("schedule" in trip.assignment) {
      const schedule = await this.published(context, trip.assignment.schedule, trip.enterpriseId);
      if (schedule.data.kind !== "schedule" || schedule.data.mode !== trip.assignment.mode || schedule.data.movementState === "cancelled" || schedule.data.capacityBasis === "reported"
        || schedule.source.confirmation !== "confirmed" || !schedule.source.confirmedAt || schedule.data.carrierPartyId !== trip.actualCarrierPartyId
        || schedule.data.from.id !== trip.from.id || schedule.data.from.version !== trip.from.version || schedule.data.to.id !== trip.to.id || schedule.data.to.version !== trip.to.version
        || schedule.data.departureAt !== trip.departureAt || schedule.data.arrivalAt !== trip.arrivalAt) planConflict("班期、区间、实际承运或确认份额与本趟不符");
      if (schedule.data.cutoffAt && !dispatch && Date.parse(now) > Date.parse(schedule.data.cutoffAt)) planConflict("本班已过截单时间，须取得新的真实安排");
      if (schedule.data.cutoffAt && Date.parse(trip.loadFrom) > Date.parse(schedule.data.cutoffAt)) planConflict("计划交货时间不能晚于原班期截单");
      const physical = assignmentResources(trip.assignment);
      if (schedule.data.resourceRefs.length && physical.some(resource => !schedule.data.kind || schedule.data.kind !== "schedule" || !schedule.data.resourceRefs.some(value => value.id === resource.reference.id && value.version === resource.reference.version))) planConflict("所选实际资源不属于原班期确认配置");
      resources.push(schedule);
    }
    return resources;
  }
  async reserveTripIn(context: WaybillsContext, trip: Trip) {
    const targets = assignmentResources(trip.assignment).filter(value => value.type !== "air_quota");
    await context.store.waybills.lockResources(tripTargets(trip).map(value => value.id));
    await this.checkTripIn(context, trip, true);
    const occupied = await context.store.waybills.capacities({ targetIds: targets.map(value => value.reference.id) });
    if (occupied.some(value => value.unit === "exclusive" && value.tripId !== trip.id && overlaps(value, trip.loadFrom, trip.releaseUntil))) planConflict("车辆、驾驶员、船舶或车皮已有重叠趟次，不能重复调度");
    const records: WaybillRecord[] = [];
    for (const target of targets) {
      const value: CapacityReservation = { ...this.workflow.stamp(context, trip.enterpriseId), state: "reserved", tripId: trip.id, waybillId: null, bookingId: null,
        target: target.reference, unit: "exclusive", quantity: "1", from: trip.loadFrom, until: trip.releaseUntil, releasedAt: null, evidence: trip.sourceEvidence };
      await context.store.waybills.save({ kind: "capacity", value }, 0); records.push({ kind: "capacity", value });
    }
    return records;
  }
  private async cargoCapacityIn(context: WaybillsContext, waybill: Waybill, trip: Trip, uses: CapacityUse[], bookingId: string | null,
    railwayAllocationOperationId: string | undefined, mode: "lock" | "read", boxPlacements?: readonly BoxPlacement[], directBoxes?: readonly DirectPlacedBox[]) {
    const resources = await this.checkTripIn(context, trip, true), existing = await context.store.waybills.capacities({ targetIds: tripTargets(trip).map(value => value.id) });
    const task = mode === "read" ? await this.workflow.inspectAssignmentBasisIn(context, waybill, "reserve") : await this.workflow.basis(context, waybill, "reserve"), payload = task.order.payload;
    const booking = bookingId ? await this.workflow.get(context, "booking", bookingId) : null;
    const railway = booking?.railwayRequest ? await assertRailwayTransportIn(this.workflow, context, waybill, trip, "assign", uses, booking.id, railwayAllocationOperationId, mode) : undefined;
    const booked = booking ? existing.filter(value => value.bookingId === booking.id && value.state !== "released" && (!railway
      || value.waybillId === null && value.tripId === null && value.state === "reserved" && value.railwayAllocationOperationId === railway.allocation.operationId && value.unit !== "wagon")) : [];
    if (booking && !railway) {
      const schedule = "schedule" in trip.assignment ? trip.assignment.schedule : null;
      if (booking.enterpriseId !== trip.enterpriseId || booking.requesterUserId !== task.order.customerUserId || booking.state !== "confirmed" || booking.linkedWaybillId
        || !booking.offer || booking.acceptedOfferVersion !== booking.offer.version || !schedule || schedule.id !== booking.offer.schedule.reference.id
        || schedule.version !== booking.offer.schedule.reference.version || !booked.length || booked.length !== booking.capacityReservationIds.length
        || booked.some(value => !booking.capacityReservationIds.includes(value.id) || value.tripId || value.waybillId || value.state !== "reserved")) planConflict("须使用本客户、本承运企业和本班准确版本尚未转配的已确认预订");
      await new BookingContracts(this.workflow).assertAllocationIn(context, booking, waybill, task.order, mode);
      const assigned = uses.filter(value => value.target.id === schedule!.id);
      if (assigned.length !== booked.length || assigned.some(use => !booked.some(value => value.target.id === use.target.id && value.target.version === use.target.version
        && value.unit === use.unit && compare(decimal(value.quantity), decimal(use.quantity)) === 0))) planConflict("转配须完整沿用客户已确认份额，改量须先取得原申请的新确认");
    }
    if (railway) {
      const assigned = uses.filter(value => value.target.id === railway.allocation.schedule.id);
      if (assigned.length !== railway.allocation.capacities.length || assigned.some(use => !booked.some(value => value.unit === use.unit
        && value.target.version === use.target.version && railway.allocation.capacityReservationIds.includes(value.id)
        && compare(decimal(use.quantity), decimal(value.quantity)) <= 0))) planConflict("本实际运单只能承接所选原批复的剩余确认份额");
    }
    const boxes = await prepareBoxAllocationIn(context, waybill, trip, uses, existing, booked, boxPlacements, this.workflow.clock().toISOString(), directBoxes);
    validateCapacityUses(waybill, trip, resources, uses, existing.filter(value => !booked.some(original => original.id === value.id)), boxes, directBoxes);
    const cargo = payload.kind === "transport" ? payload.cargo.filter(value => waybill.cargo.some(line => line.lineId === value.lineId && line.unit === value.unit)) : [];
    const dangerous = cargo.some(value => value.dangerousGoods === "yes");
    await this.workflow.qualification(context, trip.enterpriseId, trip.assignment.mode, trip.actualCarrierPartyId, dangerous);
    if (payload.kind !== "transport" || cargo.length !== waybill.cargo.length || cargo.some(value => [value.dangerousGoods, value.coldChain, value.oversize].includes("unknown"))) planConflict("原特殊货物条件未核实");
    for (const resource of resources.filter(value => uses.some(use => use.target.id === value.id))) {
      if (!(resource.data.kind === "resource" || resource.data.kind === "schedule")) continue;
      if (dangerous && resource.data.limits.dangerousGoods !== "supported") planConflict("所选资源未提供对应危险品支持依据");
      if (cargo.some(value => value.coldChain === "yes") && !resource.data.limits.temperatureRequirements.trim()) planConflict("所选资源缺少温控条件");
      const weight = uses.filter(value => value.target.id === resource.id && ["tonne", "kg"].includes(value.unit));
      if (resource.data.limits.maximumWeightTonnes !== null && (!weight.length || weight.some(value => compare(value.unit === "kg" ? divide(decimal(value.quantity), exact(1000n)) : decimal(value.quantity), decimal(resource.data.limits.maximumWeightTonnes!)) > 0))) planConflict("资源缺少对应重量分配或装载超出原限制");
      const volume = uses.filter(value => value.target.id === resource.id && value.unit === "m3");
      if (resource.data.limits.maximumVolumeM3 !== null && (!volume.length || volume.some(value => compare(decimal(value.quantity), decimal(resource.data.limits.maximumVolumeM3!)) > 0))) planConflict("资源缺少对应体积分配或装载超出原限制");
    }
    return { task, booking, booked, railway, boxes };
  }

  /** 准备直接过驳时只核可用性，实际办理仍须取锁后按同一规则重新核定。 */
  async inspectCargoCapacityIn(context: WaybillsContext, waybill: Waybill, trip: Trip, uses: CapacityUse[], bookingId: string | null,
    railwayAllocationOperationId?: string): Promise<void> {
    await this.cargoCapacityIn(context, waybill, trip, uses, bookingId, railwayAllocationOperationId, "read");
  }

  async reserveCargoIn(context: WaybillsContext, waybill: Waybill, trip: Trip, uses: CapacityUse[], evidence: string, operationId: string, bookingId: string | null,
    railwayAllocationOperationId?: string, boxPlacements?: readonly BoxPlacement[], directBoxes?: readonly DirectPlacedBox[]) {
    await context.store.waybills.lockResources(tripTargets(trip).map(value => value.id));
    const { task, booking, booked, railway, boxes } = await this.cargoCapacityIn(context, waybill, trip, uses, bookingId, railwayAllocationOperationId, "lock", boxPlacements, directBoxes);
    const result: WaybillRecord[] = [];
    for (const use of uses) {
      if (use.unit === "teu") {
        result.push(...await saveBoxDraftsIn(this.workflow, context, trip, boxes.get(use.target.id)!.drafts, evidence)); continue;
      }
      const original = booked.find(value => value.target.id === use.target.id && value.unit === use.unit);
      if (original) {
        if (railway && compare(decimal(original.quantity), decimal(use.quantity)) > 0) {
          const remaining: CapacityReservation = { ...original, ...this.workflow.stamp(context, trip.enterpriseId, original), quantity: quantity(subtract(decimal(original.quantity), decimal(use.quantity))), evidence },
            value: CapacityReservation = { ...original, ...this.workflow.stamp(context, trip.enterpriseId), quantity: use.quantity, tripId: trip.id, waybillId: waybill.id, evidence };
          await context.store.waybills.save({ kind: "capacity", value: remaining }, original.revision); result.push({ kind: "capacity", value: remaining });
          await context.store.waybills.save({ kind: "capacity", value }, 0); result.push({ kind: "capacity", value }); continue;
        }
        const value: CapacityReservation = { ...original, ...this.workflow.stamp(context, trip.enterpriseId, original), tripId: trip.id, waybillId: waybill.id, evidence };
        await context.store.waybills.save({ kind: "capacity", value }, original.revision); result.push({ kind: "capacity", value }); continue;
      }
      const value: CapacityReservation = { ...this.workflow.stamp(context, trip.enterpriseId), state: "reserved", tripId: trip.id, waybillId: waybill.id, bookingId: null, target: use.target,
        unit: use.unit, quantity: use.quantity, from: trip.loadFrom, until: trip.releaseUntil, releasedAt: null, evidence };
      await context.store.waybills.save({ kind: "capacity", value }, 0); result.push({ kind: "capacity", value });
    }
    if (booking) {
      let value: Booking;
      if (railway) {
        const facts = await railwayCargoFactsIn(this.workflow, context, task), cargo = facts.reservations.filter(value => value.bookingId === booking.id && value.waybillId === waybill.id && value.state === "reserved"),
          capacities = await context.store.waybills.capacities({ bookingId: booking.id });
        if (!cargo.length || waybill.cargo.some(line => compare(sumQuantity(cargo.filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity), decimal(line.quantity)) !== 0))
          planConflict("本批实际转配缺少同次原货物预留，不能仅占班期容量");
        value = await saveRailwayBookingIn(this.workflow, context, booking, { ...railway.request,
          reservationIds: facts.reservations.filter(value => value.bookingId === booking.id).map(value => value.id),
          allocations: railway.request.allocations.map(allocation => allocation.operationId === railway.allocation.operationId
            ? { ...allocation, capacityReservationIds: capacities.filter(value => value.railwayAllocationOperationId === allocation.operationId).map(value => value.id) } : allocation),
          assignments: [...railway.request.assignments, { operationId, waybillId: waybill.id, waybillRevision: waybill.revision + 1, tripId: trip.id, tripRevision: trip.revision,
            allocationOperationId: railway.allocation.operationId, wagons: railway.wagons, cargo: waybill.cargo.map(({ lineId, unit, quantity }) => ({ lineId, unit, quantity })),
            cargoReservationIds: cargo.map(value => value.id), recordedAt: this.workflow.clock().toISOString(), state: "allocated", restoredOperationId: null, restoredAt: null }] },
          operationId, "assign_waybill", evidence, { capacityReservationIds: capacities.map(value => value.id) });
      } else {
        value = { ...booking, ...this.workflow.stamp(context, booking.enterpriseId, booking), state: "allocated", linkedWaybillId: waybill.id, evidence };
        await context.store.waybills.save({ kind: "booking", value }, booking.revision);
      }
      result.push({ kind: "booking", value });
    }
    return result;
  }
  /** 分配/恢复消息须等原运单准确新版本保存后产生，仍在同Native及原收据提交之前。 */
  async bookingEventsIn(context: WaybillsContext, records: readonly WaybillRecord[], operationId: string,
    type: "booking_allocated" | "booking_restored", evidence: string) {
    const bookings = records.filter(record => record.kind === "booking");
    if (new Set(bookings.map(record => record.value.id)).size !== bookings.length) planConflict("同次转配或恢复不能重复产生原订舱事件");
    for (const record of bookings) await this.bookingEvent(context, record.value, operationId, type, evidence);
  }
  private async bookingEvent(context: WaybillsContext, value: Booking, operationId: string, type: "booking_allocated" | "booking_restored", evidence: string) {
    if (!this.workflow.dependencies.bookingEvents) planConflict("原预订消息参加者尚未接入，本次动作未提交");
    const stored = await context.store.waybills.version("booking", value.id, value.revision);
    if (!stored || stored.state !== value.state) planConflict("预订转配事件缺少准确已存版本");
    await this.workflow.dependencies.bookingEvents!.appendIn(context, { tenantId: value.tenantId, enterpriseId: value.enterpriseId, requesterUserId: value.requesterUserId,
      operationId, type, record: { kind: "booking", id: value.id, revision: value.revision, state: value.state }, evidence, occurredAt: stored.updatedAt });
  }
  async setCapacityStateIn(context: WaybillsContext, filter: { tripId?: string; waybillId?: string; physicalOnly?: boolean }, state: "occupied" | "released", evidence: string,
    restoreBookingOperationId?: string, boxCapacityTargets?: readonly TransportReference[]) {
    const raw = await context.store.waybills.capacities(filter);
    if (filter.waybillId && boxCapacityTargets) assertBoxCapacityTargets(raw, filter.waybillId, boxCapacityTargets);
    const shared = filter.waybillId && !filter.physicalOnly
      ? await changeBoxSharesIn(this.workflow, context, filter.waybillId, raw, state, evidence, restoreBookingOperationId) : undefined;
    const values = raw.filter(value => value.state !== "released" && value.state !== state && (!filter.physicalOnly || value.unit === "exclusive")
      && (!filter.waybillId || !value.boxShares || shared?.restore.has(value.id))), result: WaybillRecord[] = shared?.records ?? [];
    const restored = new Set<string>();
    const railwayRestored = new Map<string, Booking>();
    for (const previous of values) {
      if (state === "released" && previous.bookingId && restoreBookingOperationId) {
        const booking = await this.workflow.get(context, "booking", previous.bookingId);
        if (booking.railwayRequest) {
          const assignment = booking.railwayRequest.assignments.find(value => value.state === "allocated" && value.waybillId === filter.waybillId);
          if (!assignment || previous.waybillId !== filter.waybillId || booking.enterpriseId !== previous.enterpriseId
            || assignment.allocationOperationId !== previous.railwayAllocationOperationId || !booking.capacityReservationIds.includes(previous.id))
            planConflict("本批铁路恢复与原实际运单／订舱批复关系不符");
          result.push(...await restoreRailwayCapacityIn(this.workflow, context, previous, evidence)); railwayRestored.set(booking.id, booking); continue;
        }
        if (booking.enterpriseId !== previous.enterpriseId || booking.state !== (restored.has(booking.id) ? "confirmed" : "allocated")
          || !restored.has(booking.id) && booking.linkedWaybillId !== filter.waybillId || !booking.capacityReservationIds.includes(previous.id)) planConflict("原预订转配关系不符，不能释放外部已确认份额");
        const { boxShares: _allocatedBoxes, ...original } = previous;
        const value: CapacityReservation = { ...original, ...this.workflow.stamp(context, previous.enterpriseId, previous), state: "reserved", tripId: null, waybillId: null, releasedAt: null, evidence };
        await context.store.waybills.save({ kind: "capacity", value }, previous.revision); result.push({ kind: "capacity", value });
        if (!restored.has(booking.id)) {
          const value: Booking = { ...booking, ...this.workflow.stamp(context, booking.enterpriseId, booking), state: "confirmed", linkedWaybillId: null, evidence };
          await context.store.waybills.save({ kind: "booking", value }, booking.revision); result.push({ kind: "booking", value }); restored.add(booking.id);
        }
        continue;
      }
      const value: CapacityReservation = { ...previous, ...this.workflow.stamp(context, previous.enterpriseId, previous), state, evidence,
        releasedAt: state === "released" ? this.workflow.clock().toISOString() : null };
      await context.store.waybills.save({ kind: "capacity", value }, previous.revision); result.push({ kind: "capacity", value });
    }
    for (const booking of railwayRestored.values()) {
      const bill = await this.workflow.get(context, "waybill", filter.waybillId!), scope = await railwayBookingScopeIn(this.workflow, context, booking, "release"),
        facts = await railwayCargoFactsIn(this.workflow, context, scope), capacities = await context.store.waybills.capacities({ bookingId: booking.id }), request = booking.railwayRequest!;
      const value = await saveRailwayBookingIn(this.workflow, context, booking, { ...request,
        reservationIds: facts.reservations.filter(value => value.bookingId === booking.id).map(value => value.id),
        assignments: request.assignments.map(value => value.waybillId === filter.waybillId && value.state === "allocated" ? { ...value, state: "restored",
          restoredOperationId: restoreBookingOperationId!, restoredAt: this.workflow.clock().toISOString() } : value) }, restoreBookingOperationId!,
        bill.state === "loaded" ? "unload_waybill" : "cancel_waybill", evidence, { capacityReservationIds: capacities.map(value => value.id) });
      result.push({ kind: "booking", value });
    }
    return result;
  }
}
