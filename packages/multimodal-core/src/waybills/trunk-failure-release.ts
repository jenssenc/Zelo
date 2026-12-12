/** 绑定原Native消费失败投影并调用原运单/趟次/委托取消；不授跨企业经营权，不抹实物或外部未决责任。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "../contracts";
import type { Order } from "../orders/contracts";
import type { OrdersContext, OrdersDependencies } from "../orders/ports";
import { TrunkTransportRelease, type TrunkOriginReturn } from "../orders/trunk-failure-contracts";
import { PlansCommissions } from "../transport-plans/commissions";
import { PlansWorkflow } from "../transport-plans/context";
import type { PlansExecution } from "../transport-plans/ports";
import type { MultimodalTransportPlansService } from "../transport-plans/service";
import { planConflict } from "../transport-plans/rules";
import type { ProjectTransferSnapshot } from "../transport-plans/project-execution-contracts";
import { WaybillsWorkflow } from "./context";
import { WaybillLifecycle } from "./lifecycle";
import { WaybillResources } from "./resources";
import { WaybillTrips } from "./trips";
import { assertUnloadedProjectCargoIn } from "./unloaded-cargo";
import type { WaybillsContext, WaybillsExecution } from "./ports";
import type { MultimodalWaybillsService } from "./service";

function childOperation(parent: string, kind: string, id: string) {
  const hex = createHash("sha256").update(JSON.stringify(["multimodal-trunk-failure", parent, kind, id])).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
/** 原异常域参加者仅核同一Native中的真实收回；不获运输取消或合同写权。 */
export interface TrunkOriginReturnParticipant {
  inspectIn(context: OrdersContext, order: Order): Promise<TrunkOriginReturn[]>;
  assertIn(context: OrdersContext, order: Order, references: readonly TrunkOriginReturn[]): Promise<void>;
}
async function assertNoPhysicalIn(context: WaybillsContext, order: Order, originReturns?: TrunkOriginReturnParticipant): Promise<TrunkOriginReturn[]> {
  const projectId = order.projectScope?.projectId;
  if (!projectId) return planConflict("成团解除缺少原项目范围");
  const repository = context.store.transportPlans.projects, positions = await repository.records(projectId, "position"),
    movements = await repository.records(projectId, "movement"), holds = await repository.records(projectId, "hold"),
    reservations = await repository.records(projectId, "reservation"), promises = (transfer: ProjectTransferSnapshot | undefined) => Boolean(transfer
      && [transfer.source.orderId, transfer.receiver.orderId].includes(order.id));
  if ([...positions, ...movements, ...holds, ...reservations].some(value => value.tenantId !== order.tenantId || value.projectId !== projectId))
    return planConflict("原项目保管及预留集合范围不符");
  if (holds.some(value => value.state === "frozen" && (value.contractId === order.id || promises(value.projectTransfer)))
    || reservations.some(value => value.contractId === order.id && value.state !== "released"))
    return planConflict("原合同仍有冻结或有效货物预留，须先沿原处置释放");
  if ((await context.store.orders.deliveries(order.id)).length) return planConflict("原场站服务已有履行记录，须沿实际责任办理");
  if (!positions.some(value => value.contractId === order.id) && !movements.some(value => value.contractId === order.id || promises(value.projectTransfer))) return [];
  if (!originReturns) return planConflict("原合同已有实收、保管或交接承诺；须真实退回并核原收据，不能以未发运抹掉实物");
  const result = await originReturns.inspectIn(context, order);
  if (!result.length) return planConflict("原实收历史缺少完整实际退还结果");
  return result;
}
export function createTrunkFailureReleaseParticipant(getWaybills: () => Pick<MultimodalWaybillsService, "workflow" | "bookings">,
  getPlans: () => Pick<MultimodalTransportPlansService, "workflow">,
  scope: (context: OrdersContext) => WaybillsContext, originReturns?: TrunkOriginReturnParticipant): NonNullable<OrdersDependencies["trunkFailures"]> {
  const native = (context: OrdersContext) => {
    const converted = scope(context);
    if (converted.store !== context.store || converted.access !== context.access || converted.principal !== context.principal)
      return planConflict("成团处置必须消费原订单同一Native、认证与当前权限，不能另开事务");
    return converted;
  };
  return {
    choicesIn(original, order) { return getWaybills().bookings.failureChoicesForConditionIn(native(original), order.id); },
    async assertPhysicalIn(original, order, transport) {
      const context = native(original);
      if (transport.physicalDisposition !== "origin_returned_before_departure") return;
      if (!originReturns || !transport.originReturns?.length) return planConflict("原起点退还参加者未接，不能回读解除结果");
      await originReturns.assertIn(context, order, transport.originReturns);
    },
    async readIn(original, order, reference) {
      const context = native(original), service = getWaybills(), source = await service.bookings.failureForConditionIn(context, order.id, reference),
        trunk = await context.store.orders.get("order", source.trunkOrderId);
      if (!trunk || trunk.revision !== source.trunkOrderRevision) return planConflict("原失败干线合同已变化");
      await assertNoPhysicalIn(context, trunk);
      const bills = await context.store.waybills.waybills({ orderId: trunk.id }), commissions = await context.store.transportPlans.records(trunk.id, "commission");
      if (bills.some(value => value.tenantId !== order.tenantId || value.orderId !== trunk.id || !["cancelled", "deleted"].includes(value.state) || value.occurrences.length)
        || commissions.some(value => value.tenantId !== order.tenantId || value.orderId !== trunk.id || !["cancelled", "rejected"].includes(value.state)))
        return planConflict("原干线仍有运输或受托承诺，不能按一次订舱失败解除关联短驳");
      for (const bill of bills) if ((await context.store.waybills.capacities({ waybillId: bill.id })).some(value => value.state !== "released"))
        return planConflict("原干线运力占用尚未核清");
      return source;
    },
    async releaseIn(original, order, operationId, evidence) {
      const context = native(original), service = getWaybills(), plans = getPlans().workflow;
      await service.workflow.enterprise(context, order.enterpriseId, "waybills:manage", true);
      const returned = await assertNoPhysicalIn(context, order, originReturns);
      const bills = await context.store.waybills.waybills({ orderId: order.id }), commissions = await context.store.transportPlans.records(order.id, "commission"),
        actions: TrunkTransportRelease["actions"] = [], preservedTripIds: string[] = [],
        unloaded = returned.length ? await assertUnloadedProjectCargoIn(context, order,
          (await context.store.transportPlans.projects.records(order.projectScope!.projectId, "movement")).filter(value => value.contractId === order.id)) : [],
        unloadedIds = new Set(unloaded.map(value => value.waybillId));
      if (bills.length + commissions.length > 1000 || new Set(bills.map(value => value.id)).size !== bills.length)
        return planConflict("原取消集合过大或重复，须先核准确范围");
      for (const bill of bills) {
        if (bill.tenantId !== order.tenantId || bill.orderId !== order.id || bill.enterpriseId !== order.enterpriseId || bill.operatorEnterpriseId !== order.enterpriseId
          || bill.occurrences.length && !unloadedIds.has(bill.id) || !["draft", "planned", "cancelled", "deleted"].includes(bill.state))
          return planConflict("仅可解除本企业未开始或原收据已核实际卸回的运单；发运和外委责任须沿原处置");
        const capacities = await context.store.waybills.capacities({ waybillId: bill.id });
        if (capacities.some(value => value.bookingId && value.state !== "released")) return planConflict("短驳仍有原外部订舱占用，须先核真实释放");
      }
      for (const commission of commissions) if (commission.tenantId !== order.tenantId || commission.orderId !== order.id || commission.enterpriseId !== order.enterpriseId
        || !["draft", "pending", "accepted", "rejected", "change_requested", "cancelled"].includes(commission.state)
        || commission.arrangement === "delegated" && ["accepted", "change_requested"].includes(commission.state))
        return planConflict("已接受外委不能由关联条款替另一企业取消，须先沿原双方解除");

      const cancelWaybill = async (kind: "waybill" | "trip", id: string, revision: number) => {
        const child = childOperation(operationId, kind, id);
        if ((await context.store.waybills.operation(child)).status !== "absent") throw new MultimodalError("operation_conflict", "原释放子号已占用，须核父操作结果");
        let calls = 0;
        const permission = kind === "trip" ? "waybills:execute" : "waybills:manage", execution: WaybillsExecution = { run: async (request, work) => {
          if (++calls !== 1 || request.principal !== context.principal || request.permission !== permission || request.purpose !== "business"
            || request.write !== true || request.startsNewBusiness !== false) return planConflict("原运输取消未绑定本次Native和权限");
          return work(context.store, context.access);
        } }, workflow = new WaybillsWorkflow(execution, service.workflow.dependencies, service.workflow.clock), resources = new WaybillResources(workflow),
          lifecycle = new WaybillLifecycle(workflow, resources), command = { operationId: child, expectedRevision: revision, evidence },
          receipt = kind === "trip" ? await new WaybillTrips(workflow, resources, lifecycle).finish(context.principal, order.enterpriseId, id, command, true)
            : await lifecycle.cancel(context.principal, order.enterpriseId, id, command);
        if (calls !== 1 || receipt.action !== `cancel_${kind}` || receipt.records[0].kind !== kind || receipt.records[0].id !== id
          || receipt.records[0].revision !== revision + 1 || receipt.records[0].state !== "cancelled") return planConflict("原取消返回范围外结果");
        actions.push({ domain: "waybills", operationId: child, kind, id, sourceRevision: revision, resultRevision: revision + 1 });
      };
      for (const bill of bills.filter(value => !["cancelled", "deleted"].includes(value.state)).sort((a, b) => a.id.localeCompare(b.id)))
        await cancelWaybill("waybill", bill.id, bill.revision);
      for (const commission of commissions.filter(value => !["cancelled", "rejected"].includes(value.state)).sort((a, b) => a.id.localeCompare(b.id))) {
        const child = childOperation(operationId, "commission", commission.id);
        if ((await context.store.transportPlans.operation(child)).status !== "absent") throw new MultimodalError("operation_conflict", "原委托释放子号已占用");
        let calls = 0;
        const execution: PlansExecution = { run: async (request, work) => {
          if (++calls !== 1 || request.principal !== context.principal || request.permission !== "plans:confirm" || request.purpose !== "business"
            || request.write !== true || request.startsNewBusiness !== false) return planConflict("原委托取消未绑定本次Native和权限");
          return work(context.store, context.access);
        } }, receipt = await new PlansCommissions(new PlansWorkflow(execution, plans.dependencies, plans.clock)).cancel(context.principal, order.enterpriseId,
          commission.id, { operationId: child, expectedRevision: commission.revision, evidence });
        if (calls !== 1 || receipt.action !== "cancel_commission" || receipt.records.length !== 1 || receipt.records[0].id !== commission.id
          || receipt.records[0].revision !== commission.revision + 1 || receipt.records[0].state !== "cancelled") return planConflict("原委托尚未解除，不能终止合同");
        actions.push({ domain: "plans", operationId: child, kind: "commission", id: commission.id, sourceRevision: commission.revision, resultRevision: commission.revision + 1 });
      }
      // 卸回会解除运单当前tripId；仍须沿准确历史释放原空趟资源，共享趟次保留其他合同任务。
      for (const id of [...new Set([...bills.flatMap(value => value.tripId ? [value.tripId] : []), ...unloaded.map(value => value.tripId)])].sort()) {
        const trip = await context.store.waybills.get("trip", id), members = await context.store.waybills.waybills({ tripId: id });
        if (!trip || trip.tenantId !== order.tenantId || trip.enterpriseId !== order.enterpriseId) return planConflict("原趟次归属不符");
        if (members.some(value => !["cancelled", "deleted", "completed"].includes(value.state)
          || value.orderId !== order.id && value.state === "completed")) { preservedTripIds.push(id); continue; }
        if (["draft", "scheduled"].includes(trip.state)) await cancelWaybill("trip", trip.id, trip.revision);
        else if (trip.state !== "cancelled") return planConflict("原趟次已执行或未核释放，须先按实际运输责任处理");
      }
      for (const bill of bills) if ((await context.store.waybills.capacities({ waybillId: bill.id })).some(value => value.state !== "released"))
        return planConflict("原运单容量尚未实际释放，不能解除合同");
      const checked = await assertNoPhysicalIn(context, order, originReturns);
      if (JSON.stringify(returned) !== JSON.stringify(checked)) return planConflict("取消期间原退还依据发生变化，须重新核对");
      return TrunkTransportRelease.parse({ actions, preservedTripIds,
        physicalDisposition: returned.length ? "origin_returned_before_departure" : "unstarted_no_custody",
        ...(returned.length ? { originReturns: returned } : {}) });
    },
  };
}
