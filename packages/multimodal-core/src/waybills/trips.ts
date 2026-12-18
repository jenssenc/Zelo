/** 趟次控制真实物理出发与到达；多运单一起推进保管阶段，发运不再次扣货，到达不代替交接。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { SaveTrip, TripOccurrence, WaybillAction, type Trip, type Waybill, type WaybillRecord } from "./contracts";
import { WaybillsWorkflow } from "./context";
import { WaybillResources } from "./resources";
import { WaybillLifecycle } from "./lifecycle";
import { validateTrip } from "./rules";
import { assertRailwayTransportIn } from "./rail-requests/gates";
import { finishRailwayCapacityIn } from "./rail-requests/capacity";

export class WaybillTrips {
  constructor(readonly workflow: WaybillsWorkflow, readonly resources: WaybillResources, readonly lifecycle: WaybillLifecycle) {}
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveTrip.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:manage", "save_trip", command.id ?? null, command, true, async context => {
      const previous = command.id ? await workflow.get(context, "trip", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.enterpriseId !== enterpriseId || previous.state !== "draft")) planConflict("只能编辑本企业尚未占用资源的趟次草稿");
      const { operationId: _operation, expectedRevision: _expected, id: _id, ...fields } = command;
      const value: Trip = { ...fields, ...workflow.stamp(context, enterpriseId, previous), state: "draft", actualDepartureAt: null, actualArrivalAt: null, occurrences: previous?.occurrences ?? [], externalConnection: "not_connected" };
      validateTrip(value, workflow.clock()); await this.resources.checkTripIn(context, value, false); await context.store.waybills.save({ kind: "trip", value }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_trip", [{ kind: "trip", value }]);
    });
  }
  schedule(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = WaybillAction.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:manage", "schedule_trip", id, command, true, async context => {
      const previous = await workflow.get(context, "trip", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.state !== "draft") planConflict("只能为本企业趟次草稿预留原资源");
      const reserved = await this.resources.reserveTripIn(context, previous), value: Trip = { ...previous, ...workflow.stamp(context, enterpriseId, previous), state: "scheduled", sourceEvidence: command.evidence };
      await context.store.waybills.save({ kind: "trip", value }, previous.revision); return workflow.result(context, enterpriseId, command.operationId, "schedule_trip", [{ kind: "trip", value }, ...reserved]);
    });
  }
  depart(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = TripOccurrence.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:execute", "depart_trip", id, command, false, async context => {
      const previous = await workflow.get(context, "trip", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.state !== "scheduled") planConflict("仅本企业尚未出发的安排可登记实际发运");
      if (Date.parse(command.occurrence.occurredAt) > workflow.clock().getTime() || Date.parse(command.occurrence.occurredAt) < Date.parse(previous.loadFrom)) planConflict("实际发运时间无效");
      const bills = (await context.store.waybills.waybills({ tripId: id })).filter(value => !["cancelled", "deleted"].includes(value.state));
      if (bills.some(value => value.state !== "loaded")) planConflict("本趟尚有未装载运单，须明确卸回或取消其占用后再登记实际发运");
      if (!workflow.dependencies.containers) planConflict("原箱货参加者尚未接入，不能核实整箱实际发运");
      await workflow.dependencies.containers.assertDepartIn(context, previous);
      await this.resources.checkTripIn(context, previous, true, true); const changed: WaybillRecord[] = [];
      for (const original of bills) {
        const scope = await this.lifecycle.scope(context, enterpriseId, original, true), occurrence = this.lifecycle.occurrence(original, "depart", command.occurrence);
        await assertRailwayTransportIn(workflow, context, original, previous, "depart");
        if (scope.reverse) await workflow.reverses().reverseExecution.phaseIn(context, enterpriseId, scope.reverse.reference, original.id, "loaded", "in_transit");
        else if (scope.project) await workflow.projects().execution.phaseIn(context, enterpriseId, scope.project.reference, original.id, "loaded", "in_transit");
        else await this.lifecycle.cargo.phaseIn(this.lifecycle.cargoContext(context), scope.order, original.id, "loaded", "in_transit");
        const value: Waybill = { ...original, ...workflow.stamp(context, original.enterpriseId, original), state: "departed", departedAt: command.occurrence.occurredAt,
          occurrences: [...original.occurrences, occurrence], evidence: command.evidence };
        await context.store.waybills.save({ kind: "waybill", value }, original.revision); changed.push({ kind: "waybill", value });
        await workflow.event(context, command.operationId, value, "waybill_departed", command.evidence);
      }
      changed.push(...await this.resources.setCapacityStateIn(context, { tripId: id }, "occupied", command.evidence));
      const value: Trip = { ...previous, ...workflow.stamp(context, enterpriseId, previous), state: "departed", actualDepartureAt: command.occurrence.occurredAt, sourceEvidence: command.evidence,
        occurrences: [...previous.occurrences, { ...command.occurrence, action: "depart", recordedAt: workflow.clock().toISOString() }] };
      await context.store.waybills.save({ kind: "trip", value }, previous.revision); return workflow.result(context, enterpriseId, command.operationId, "depart_trip", [{ kind: "trip", value }, ...changed]);
    });
  }
  arrive(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = TripOccurrence.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:execute", "arrive_trip", id, command, false, async context => {
      const previous = await workflow.get(context, "trip", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.state !== "departed" || !previous.actualDepartureAt) planConflict("趟次尚未实际出发或已登记到达");
      if (Date.parse(command.occurrence.occurredAt) > workflow.clock().getTime() || Date.parse(command.occurrence.occurredAt) < Date.parse(previous.actualDepartureAt)) planConflict("实际到达须晚于实际发运且不能在未来");
      const bills = (await context.store.waybills.waybills({ tripId: id })).filter(value => value.state === "departed"), changed: WaybillRecord[] = [];
      for (const original of bills) {
        const scope = await workflow.basis(context, original, "progress"), occurrence = this.lifecycle.occurrence(original, "arrive", command.occurrence);
        if (scope.reverse) await workflow.reverses().reverseExecution.phaseIn(context, enterpriseId, scope.reverse.reference, original.id, "in_transit", "arrived");
        else if (scope.project) await workflow.projects().execution.phaseIn(context, enterpriseId, scope.project.reference, original.id, "in_transit", "arrived");
        else await this.lifecycle.cargo.phaseIn(this.lifecycle.cargoContext(context), scope.order, original.id, "in_transit", "arrived");
        const value: Waybill = { ...original, ...workflow.stamp(context, original.enterpriseId, original), state: "arrived", arrivedAt: command.occurrence.occurredAt,
          occurrences: [...original.occurrences, occurrence], evidence: command.evidence };
        await context.store.waybills.save({ kind: "waybill", value }, original.revision); changed.push({ kind: "waybill", value });
        await workflow.event(context, command.operationId, value, "waybill_arrived", command.evidence);
      }
      const value: Trip = { ...previous, ...workflow.stamp(context, enterpriseId, previous), state: "arrived", actualArrivalAt: command.occurrence.occurredAt, sourceEvidence: command.evidence,
        occurrences: [...previous.occurrences, { ...command.occurrence, action: "arrive", recordedAt: workflow.clock().toISOString() }] };
      await context.store.waybills.save({ kind: "trip", value }, previous.revision); return workflow.result(context, enterpriseId, command.operationId, "arrive_trip", [{ kind: "trip", value }, ...changed]);
    });
  }
  finish(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, cancel = false) {
    const command = WaybillAction.parse(input), { workflow } = this, action = cancel ? "cancel_trip" : "finish_trip";
    return workflow.change(principal, enterpriseId, "waybills:execute", action, id, command, false, async context => {
      const previous = await workflow.get(context, "trip", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || !(cancel ? ["draft", "scheduled"] : ["arrived"]).includes(previous.state)) planConflict("本趟当前不能取消或结束");
      const bills = await context.store.waybills.waybills({ tripId: id });
      if (bills.some(value => !["completed", "cancelled", "deleted"].includes(value.state))) planConflict("尚有未结束运单，须先完成实际卸货交接或原取消");
      for (const bill of bills) {
        const scope = await workflow.basis(context, bill, "read"), positions = scope.reverse
          ? (await workflow.reverses().reverseExecution.factsIn(context, scope.reverse)).positions : scope.project
          ? await context.store.transportPlans.projects.records(scope.project.project.id, "position")
          : await context.store.transportPlans.records(bill.orderId, "position");
        if (positions.some(value => value.location.kind === "waybill" && value.location.waybillId === bill.id && value.quantity !== "0")) planConflict("尚有运单保管货物，不能释放资源");
      }
      const released = await this.resources.setCapacityStateIn(context, { tripId: id }, "released", command.evidence);
      const value: Trip = { ...previous, ...workflow.stamp(context, enterpriseId, previous), state: cancel ? "cancelled" : "completed", sourceEvidence: command.evidence };
      await context.store.waybills.save({ kind: "trip", value }, previous.revision);
      if (!cancel) released.push(...await finishRailwayCapacityIn(workflow, context, value, bills, command.evidence));
      return workflow.result(context, enterpriseId, command.operationId, action, [{ kind: "trip", value }, ...released]);
    });
  }
}
