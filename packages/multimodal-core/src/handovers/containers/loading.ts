/** 整箱关系参加运单原装载事务；多票可同趟，不得把同一箱货分派到不同趟次。 */
import { add, compare, decimal, exact } from "../../billing/decimal";
import { planConflict } from "../../transport-plans/rules";
import type { Trip, Waybill } from "../../waybills/contracts";
import type { ContainersContext } from "./ports";
import type { ContainersWorkflow } from "./context";
import type { HandoversWorkflow } from "../context";
import { atNode, bindingCargo } from "./facts";

export class ContainerLoading {
  constructor(readonly workflow: ContainersWorkflow, readonly authority: Pick<HandoversWorkflow, "waybill"> = workflow.authority) {}
  async assertDepartIn(context: ContainersContext, trip: Trip): Promise<void> {
    this.workflow.context(context.principal, context.store, context.access);
    if (trip.tenantId !== context.access.tenantId || trip.state !== "scheduled") planConflict("整箱发运须沿原待发趟次");
    const bills = (await context.store.waybills.waybills({ tripId: trip.id })).filter(value => value.state === "loaded"), boxes = new Set(bills.flatMap(value => value.cargo.flatMap(line => line.containerIds)));
    for (const containerId of boxes) for (const binding of (await context.store.containers.bindings({ containerId })).filter(value => value.state === "packed")) {
      for (const fact of await bindingCargo(context, binding)) for (const position of fact.present) {
        if (position.location.kind !== "waybill" || !bills.some(bill => position.location.kind === "waybill" && bill.id === position.location.waybillId
          && bill.orderId === binding.orderId && bill.cargo.some(line => line.lineId === position.lineId && line.containerIds.includes(containerId)))) planConflict("同箱仍有未装上本趟的真实货物，须完成整箱装载或据实拆箱后发运");
      }
    }
  }
  async assertLoadIn(context: ContainersContext, waybill: Waybill, occurredAt: string): Promise<void> {
    this.workflow.context(context.principal, context.store, context.access);
    if (waybill.tenantId !== context.access.tenantId || !waybill.tripId || waybill.state !== "planned" || Date.parse(occurredAt) > this.workflow.clock().getTime()) planConflict("箱装载须沿当前原运单和实际时间");
    const original = await this.authority.waybill(context, waybill.id);
    if (original.waybill.revision !== waybill.revision || original.waybill.state !== waybill.state || original.waybill.orderId !== waybill.orderId
      || original.waybill.operatorEnterpriseId !== waybill.operatorEnterpriseId || JSON.stringify(original.waybill.projectExecution) !== JSON.stringify(waybill.projectExecution)
      || JSON.stringify(original.waybill.reverseExecution) !== JSON.stringify(waybill.reverseExecution)) planConflict("原装载运单及执行依据已变化");
    // 逆向项目仍沿原已接受委托核预留，不能在投影时丢掉受托依据。
    const projectScope = original.project ?? (original.reverse?.project ? { ...original.reverse, project: original.reverse.project } : null);
    const trip = await context.store.waybills.get("trip", waybill.tripId), reservations = projectScope
      ? await context.store.transportPlans.projects.records(projectScope.project.id, "reservation") : await context.store.transportPlans.records(waybill.orderId, "reservation");
    if (!trip || trip.state !== "scheduled" || trip.enterpriseId !== waybill.operatorEnterpriseId) planConflict("缺少原已安排趟次");
    const selected = reservations.filter(value => waybill.cargoReservationIds.includes(value.id));
    if (!selected.length || selected.length !== waybill.cargoReservationIds.length || new Set(waybill.cargoReservationIds).size !== selected.length
      || selected.some(value => value.state !== "reserved" || value.waybillId !== waybill.id)) planConflict("原装载预留已变化");
    if (projectScope) {
      const scope = projectScope;
      if (selected.some(value => !("projectId" in value) || value.projectId !== scope.project.id || value.contractId !== scope.order.id
        || value.executorEnterpriseId !== waybill.operatorEnterpriseId || value.planId !== scope.plan.id || value.flowId !== scope.flow.id
        || value.segmentId !== scope.segment.id || value.commissionId !== (scope.commission?.id ?? null)
        || original.reverse && JSON.stringify(value.reverseExecution) !== JSON.stringify(original.reverse.reference))) planConflict("项目预留与原装载执行依据不符");
      if (waybill.cargo.some(value => value.containerIds.length || value.containerType || value.unit === "container")) planConflict("项目箱货关系尚未接入，不能将箱货作为散货装载");
      // 旧箱货表仍是唯一权威；核全项目各合同，不能因当前接收合同没有绑定就漏掉上段仍在箱的货物。
      for (const orderId of scope.project.contractIds) if ((await context.store.containers.bindings({ orderId })).some(value => value.state === "packed"))
        planConflict("项目仍有原在箱货物，须接通真实项目箱货关系后办理");
      for (const line of waybill.cargo) if (compare(selected.filter(value => value.lineId === line.lineId && value.unit === line.unit)
        .reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n)), decimal(line.quantity)) !== 0) planConflict("项目散货装载预留与运单逐行数量不符");
      if (selected.some(value => !waybill.cargo.some(line => line.lineId === value.lineId && line.unit === value.unit))) planConflict("项目散货预留包含其他运单货物");
      return;
    }
    const allOwn = (await context.store.containers.bindings({ orderId: waybill.orderId })).filter(value => value.state === "packed"),
      boxIds = [...new Set(waybill.cargo.flatMap(value => value.containerIds))];
    // 即使运单漏填箱号，也不能把原仍在箱的货物作为散货装走。
    for (const binding of allOwn) {
      const facts = await bindingCargo(context, binding);
      if (facts.some(value => value.present.some(position => selected.some(reservation => reservation.positionId === position.id))) && !boxIds.includes(binding.containerId)) planConflict("原预留货物仍在箱内，运单不得漏填该箱");
    }
    for (const containerId of boxIds) {
      const container = await this.workflow.get(context, "container", containerId), bindings = (await context.store.containers.bindings({ containerId })).filter(value => value.state === "packed");
      if (container.state !== "active" || bindings.length === 0 || bindings.some(value => Date.parse(value.packedAt) > Date.parse(occurredAt))) planConflict("原箱或实际装箱区间不能支持本次装载");
      const own = bindings.filter(value => value.orderId === waybill.orderId), assigned = new Map<string, ReturnType<typeof exact>>();
      for (const binding of bindings) {
        const facts = await bindingCargo(context, binding), bills = await context.store.waybills.waybills({ orderId: binding.orderId }),
          held = await context.store.transportPlans.records(binding.orderId, "reservation");
        for (const fact of facts) for (const position of fact.present) {
          if (position.location.kind === "waybill") {
            const loaded = bills.find(value => position.location.kind === "waybill" && value.id === position.location.waybillId);
            if (!loaded || loaded.tripId !== trip.id || loaded.state !== "loaded" || !loaded.cargo.some(value => value.lineId === position.lineId && value.containerIds.includes(containerId))) planConflict("同一箱内其他货物已在不同趟次或运输阶段，不能重复占用箱");
            continue;
          }
          if (!atNode([position], trip.from)) planConflict("整箱关联货物不在本趟装载节点");
          const allocations = held.filter(value => value.positionId === position.id && value.state === "reserved"), amount = allocations.reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n));
          if (compare(amount, decimal(position.quantity)) !== 0 || allocations.some(value => !bills.some(bill => bill.id === value.waybillId && bill.tripId === trip.id && bill.state === "planned"
            && bill.cargoReservationIds.includes(value.id) && bill.cargo.some(line => line.lineId === value.lineId && line.containerIds.includes(containerId))))) planConflict("一箱多票须把完整在箱货物预留到同一趟，不能只装走其中一票");
          for (const reservation of allocations.filter(value => value.waybillId === waybill.id)) assigned.set(position.lineId, add(assigned.get(position.lineId) ?? exact(0n), decimal(reservation.quantity)));
        }
      }
      if (!own.length) planConflict("本运单没有该箱的原订单货物关系");
      for (const line of waybill.cargo.filter(value => value.containerIds.includes(containerId))) {
        if (line.containerType !== container.containerType || !assigned.has(line.lineId)) planConflict("运单箱型、货物行或预留与原装箱关系不符");
      }
    }
    for (const line of waybill.cargo.filter(value => value.containerIds.length)) {
      const total = selected.filter(value => value.lineId === line.lineId).reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n));
      let bound = exact(0n); const used = new Set<string>();
      for (const binding of allOwn.filter(value => line.containerIds.includes(value.containerId))) for (const fact of await bindingCargo(context, binding)) for (const position of fact.present) {
        if (position.lineId !== line.lineId || used.has(position.id)) continue; used.add(position.id);
        bound = selected.filter(value => value.positionId === position.id).reduce((sum, value) => add(sum, decimal(value.quantity)), bound);
      }
      if (compare(total, bound) !== 0 || compare(total, decimal(line.quantity)) !== 0) planConflict("有箱货物行必须完整对应原箱货和装载预留，散货须独立货物行");
    }
  }
}

/** 中心把真实运单依据接到原箱货装载检查；方法始终消费调用者同一事务，不另建箱货服务或业务账。 */
export function createContainerLoadingParticipant(containers: { workflow: ContainersWorkflow }, authority: Pick<HandoversWorkflow, "waybill">) {
  return new ContainerLoading(containers.workflow, authority);
}
