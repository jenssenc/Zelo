/** 订舱只绑定货主选择的原干线合同；当前承诺与历史申请分别核对，不以同客户／同班期推导合同来源。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal, exact } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import { activeOrderAllocations } from "../orders/contract-obligations";
import type { TransportProject } from "../orders/project-contracts";
import { planConflict } from "../transport-plans/rules";
import { BookingContractSnapshot, RequestBooking, type Booking } from "./booking-contracts";
import type { WaybillsWorkflow } from "./context";
import type { Waybill, WaybillReceipt } from "./contracts";
import type { WaybillsContext } from "./ports";
import { railwayBookingOriginalIn, railwayBookingScopeIn } from "./rail-requests/source";
import type { WaybillExecutionScope } from "./context";

export function bookingOperationFingerprint(principal: CorePrincipal, enterpriseId: string | null, action: WaybillReceipt["action"], target: string | null, input: unknown) {
  return createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, action, target, input])).digest("hex");
}
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
type Schedule = NonNullable<Booking["requestedSchedule"]>;

export class BookingContracts {
  constructor(readonly workflow: WaybillsWorkflow) {}

  private eligible(order: Order, enterpriseId: string, requesterUserId: string) {
    return order.enterpriseId === enterpriseId && order.customerUserId === requesterUserId && order.state === "customer_confirmed"
      && order.kind === "transport" && order.payload.kind === "transport" && order.projectScope?.mode === "MULTI_DIRECT"
      && order.projectScope.service.category === "transport_segment" && !order.projectScope.service.includedInScopeId
      && Boolean(order.acceptedQuote) && activeOrderAllocations(order).length > 0;
  }
  private matches(order: Order, project: TransportProject, schedule: Schedule) {
    const scope = order.projectScope, segment = project.segments.find(value => value.id === scope?.service.segmentId);
    return Boolean(scope && segment && ["rail", "water", "air"].includes(segment.mode) && segment.mode === schedule.mode
      && same(scope.service.from, schedule.from) && same(scope.service.to, schedule.to)
      && same(segment.from, schedule.from) && same(segment.to, schedule.to)
      && Date.parse(schedule.departureAt) >= Date.parse(scope.service.fromAt) && Date.parse(schedule.arrivalAt) <= Date.parse(scope.service.untilAt));
  }
  private snapshot(order: Order, project: TransportProject): BookingContractSnapshot {
    const scope = order.projectScope!, segment = project.segments.find(value => value.id === scope.service.segmentId)!;
    return BookingContractSnapshot.parse({ orderId: order.id, orderRevision: order.revision, orderNumber: order.internalNumber,
      projectId: project.id, projectRevision: project.revision, projectNumber: project.number, configurationRevision: scope.configurationRevision,
      scopeId: scope.scopeId, scopeRevision: scope.scopeRevision, scopeTitle: scope.service.title, segmentId: segment.id, mode: segment.mode,
      quoteId: order.quoteId, quoteVersion: order.quoteVersion, from: scope.service.from, to: scope.service.to,
      fromAt: scope.service.fromAt, untilAt: scope.service.untilAt, cargo: activeOrderAllocations(order) });
  }
  railwaySnapshot(scope: WaybillExecutionScope) {
    return !scope.reverse && scope.project && scope.order.projectScope?.mode === "MULTI_DIRECT" && scope.project.project.mode === "MULTI_DIRECT"
      && scope.order.projectScope.service.category === "transport_segment" && !scope.order.projectScope.service.includedInScopeId
      ? this.snapshot(scope.order, scope.project.project) : null;
  }
  private async projectIn(context: WaybillsContext, order: Order) {
    const original = await this.workflow.projects().workflow.dependencies().orders.contractScopeIn(context, order);
    if (original.source !== "customer_confirmed" || original.project.mode !== "MULTI_DIRECT") return planConflict("订舱合同缺少原货主确认的多合同项目范围");
    return original.project;
  }
  async readIn(context: WaybillsContext, enterpriseId: string, requesterUserId: string,
    reference: { orderId: string; orderRevision: number }, schedule: Schedule) {
    const order = await context.store.orders.get("order", reference.orderId);
    if (!order || order.tenantId !== context.access.tenantId || !this.eligible(order, enterpriseId, requesterUserId)
      || order.revision !== reference.orderRevision) return planConflict("所选干线合同不是当前本人、本企业已接受的有效货物范围");
    const project = await this.projectIn(context, order);
    if (!this.matches(order, project, schedule)) return planConflict("班期方式、起讫节点或时段不符合原干线合同范围");
    return this.snapshot(order, project);
  }
  async choicesIn(context: WaybillsContext, enterpriseId: string, schedule: Schedule, offset: number) {
    if (!this.workflow.dependencies.projects) return { rows: [], offset, total: 0, reasons: ["项目合同来源尚未接入，暂不可关联干线合同"] };
    const page = await context.store.orders.page({ kind: "order", enterpriseId, state: "customer_confirmed", offset, limit: 20 },
      { kind: "customer", userId: context.access.userId }), rows: BookingContractSnapshot[] = [];
    for (const record of page.rows) {
      if (record.kind !== "order" || record.value.tenantId !== context.access.tenantId || record.value.customerUserId !== context.access.userId)
        return planConflict("本人合同选项返回了范围外对象");
      const order = record.value;
      if (!this.eligible(order, enterpriseId, context.access.userId)) continue;
      const project = await this.projectIn(context, order);
      if (this.matches(order, project, schedule)) rows.push(this.snapshot(order, project));
    }
    return { rows, offset, total: page.total, reasons: rows.length ? [] : ["本页没有与当前班期区间、方式和时段相符的本人干线合同"] };
  }
  assertQuantities(source: BookingContractSnapshot, requested: Booking["requested"]) {
    // 箱只数不能换算成TEU，申报车皮也不冒充货物量；只比较原合同同单位的维度。
    for (const value of requested) {
      const lines = source.cargo.filter(line => line.unit === value.unit);
      if (lines.length && compare(decimal(value.quantity), lines.reduce((sum, line) => add(sum, decimal(line.quantity)), exact(0n))) > 0)
        planConflict("本次申请量超过所选原干线合同同单位的有效货物量");
    }
  }
  async originalIn(context: WaybillsContext, booking: Booking) {
    if (booking.railwayRequest) {
      const request = await railwayBookingOriginalIn(this.workflow, context, booking), source = booking.contractSource;
      if (!source) return null;
      const order = await context.store.orders.version("order", source.orderId, source.orderRevision), project = await context.store.orders.projectVersion(source.projectId, source.projectRevision);
      const { requestOperationId, ...snapshot } = source;
      if (!order || !project || order.tenantId !== booking.tenantId || project.tenantId !== booking.tenantId || order.id !== request.source.orderId
        || requestOperationId !== request.origin.operationId || order.customerUserId !== booking.requesterUserId || project.requesterUserId !== booking.requesterUserId
        || order.projectScope?.mode !== "MULTI_DIRECT" || !project.contractIds.includes(order.id) || !same(this.snapshot(order, project), snapshot))
        return planConflict("铁路请车合同绑定与原企业申请及项目历史不符");
      return source;
    }
    const source = booking.contractSource;
    if (!source) return null;
    const first = await context.store.waybills.version("booking", booking.id, 1), operation = await context.store.waybills.operation(source.requestOperationId),
      order = await context.store.orders.version("order", source.orderId, source.orderRevision), project = await context.store.orders.projectVersion(source.projectId, source.projectRevision);
    if (booking.tenantId !== context.access.tenantId || !first || !same(first.contractSource, source) || first.state !== "submitted"
      || first.tenantId !== booking.tenantId || first.enterpriseId !== booking.enterpriseId || first.requesterUserId !== booking.requesterUserId
      || first.createdBy !== booking.requesterUserId || first.updatedBy !== booking.requesterUserId || first.revision !== 1
      || !order || !project || order.tenantId !== booking.tenantId || project.tenantId !== booking.tenantId
      || !this.eligible(order, booking.enterpriseId, booking.requesterUserId) || project.requesterUserId !== booking.requesterUserId
      || project.mode !== "MULTI_DIRECT" || !project.contractIds.includes(order.id) || order.projectScope?.projectId !== project.id
      || order.projectScope.configurationRevision !== project.configurationRevision || !same(order.acceptedQuote?.projectScope, order.projectScope)
      || !first.requestedSchedule || !this.matches(order, project, first.requestedSchedule)) return planConflict("订舱合同来源缺少原申请及准确合同／项目历史");
    const { requestOperationId: _operation, ...snapshot } = source;
    if (!same(this.snapshot(order, project), snapshot)) return planConflict("订舱合同来源与原版本不符");
    const command = RequestBooking.parse({ operationId: source.requestOperationId, schedule: first.requestedSchedule.reference,
      requested: first.requested, cargoDescription: first.cargoDescription, customerRequirements: first.customerRequirements,
      contactName: first.contactName, contactPhone: first.contactPhone, evidence: first.evidence,
      contract: { orderId: source.orderId, orderRevision: source.orderRevision } });
    const principal = { tenantId: booking.tenantId, subjectId: booking.requesterUserId, audience: "client" } as CorePrincipal;
    if (operation.status !== "recorded" || operation.receipt.operationId !== source.requestOperationId || operation.receipt.tenantId !== booking.tenantId
      || operation.receipt.action !== "request_booking" || operation.receipt.actorId !== booking.requesterUserId || operation.receipt.enterpriseId !== booking.enterpriseId
      || operation.receipt.requesterUserId !== booking.requesterUserId || operation.receipt.records.length !== 1
      || !same(operation.receipt.records[0], { kind: "booking", id: booking.id, revision: 1, state: "submitted" })
      || operation.receipt.fingerprint !== bookingOperationFingerprint(principal, null, "request_booking", command.schedule.id, command))
      return planConflict("订舱合同绑定缺少客户原申请操作收据");
    return source;
  }
  async currentIn(context: WaybillsContext, booking: Booking, schedule: Schedule, mode: "lock" | "read" = "lock") {
    if (booking.railwayRequest) {
      await railwayBookingScopeIn(this.workflow, context, booking, "reserve");
      const source = await this.originalIn(context, booking);
      if (schedule.mode !== "rail" || !same(schedule.from, booking.railwayRequest.source.from) || !same(schedule.to, booking.railwayRequest.source.to))
        planConflict("铁路批复班期不属于原请车区间");
      return source;
    }
    const source = await this.originalIn(context, booking);
    if (!source) return null;
    if (mode === "lock") await context.store.orders.lockProject(source.projectId);
    const current = await context.store.orders.get("order", source.orderId);
    if (!current) return planConflict("原订舱合同已不可用");
    const actual = await this.readIn(context, booking.enterpriseId, booking.requesterUserId, { orderId: current.id, orderRevision: current.revision }, schedule);
    if (actual.projectId !== source.projectId || actual.scopeId !== source.scopeId || actual.scopeRevision !== source.scopeRevision
      || actual.configurationRevision !== source.configurationRevision || actual.quoteId !== source.quoteId || actual.quoteVersion !== source.quoteVersion
      || !same(actual.cargo, source.cargo)) return planConflict("订舱所据合同范围或有效货物量已变化，须先核原申请处置");
    return source;
  }
  async assertAllocationIn(context: WaybillsContext, booking: Booking, waybill: Waybill, order: Order, mode: "lock" | "read" = "lock") {
    if (order.projectScope?.mode === "MULTI_DIRECT" && !booking.contractSource) return planConflict("项目干线运单须使用货主明确关联本合同的预订，不能按客户和班期推定来源");
    if (!booking.contractSource) return;
    const source = await this.currentIn(context, booking, booking.offer!.schedule, mode);
    if (!source || source.orderId !== order.id || waybill.orderId !== source.orderId || !waybill.projectExecution
      || waybill.projectExecution.projectId !== source.projectId || "reverseExecution" in waybill && Boolean(waybill.reverseExecution)
      || waybill.cargo.some(line => !source.cargo.some(original => original.lineId === line.lineId && original.unit === line.unit
        && compare(decimal(line.quantity), decimal(original.quantity)) <= 0)))
      planConflict("已确认订舱只能转配到原绑定合同、项目和货物范围");
  }
}
