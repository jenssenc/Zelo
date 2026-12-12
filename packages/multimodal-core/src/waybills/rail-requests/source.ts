/** 请车来源沿原合同／共同计划／委托或逆向批准读取；操作身份不由客户字段推定，历史恢复不重做原动作。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { compare, decimal } from "../../billing/decimal";
import { planConflict, sumQuantity } from "../../transport-plans/rules";
import { activeOrderAllocations } from "../../orders/contract-obligations";
import type { ProjectExecutionStage } from "../../transport-plans/project-execution-scope";
import type { WaybillBasis, WaybillExecutionScope, WaybillsWorkflow } from "../context";
import type { Booking } from "../booking-contracts";
import type { WaybillsContext } from "../ports";
import { CreateRailRequest, RailwayRequestSource, type RailwayExecution, type RailwayRequestAction } from "./contracts";

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
export function railwayOperationFingerprint(principal: CorePrincipal, enterpriseId: string, action: RailwayRequestAction, id: string | null, command: unknown) {
  const permission = action === "record_rail_loading" ? "waybills:execute" : "waybills:manage";
  return createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, permission, action, id, command])).digest("hex");
}
export function railwayExecutionInput(execution: RailwayExecution) {
  if (execution.kind === "commission") return { orderId: execution.orderId, commissionId: execution.commissionId, flowId: execution.flowId };
  const reference = execution.reference;
  return { orderId: reference.orderId, flowId: reference.flowId, commissionId: execution.kind === "project"
    ? execution.reference.basis.kind === "commission" ? execution.reference.basis.id : null : execution.reference.commission?.id ?? null,
    ...(execution.kind === "project" ? { projectExecution: execution.reference } : { reverseExecution: execution.reference }) };
}
export async function railwayPreparationIn(workflow: WaybillsWorkflow, context: WaybillsContext, enterpriseId: string, execution: RailwayExecution, readOnly = false) {
  let scope: WaybillExecutionScope;
  if (!readOnly) scope = await workflow.prepareBasis(context, enterpriseId, railwayExecutionInput(execution));
  else if (execution.kind === "project") {
    const project = await workflow.projects().execution.readIn(context, enterpriseId, execution.reference);
    scope = { order: project.order, commission: project.commission, segment: project.segment, plan: project.plan, project, reverse: null };
  } else if (execution.kind === "reverse") {
    const reverse = await workflow.reverses().reverseExecution.readIn(context, enterpriseId, execution.reference);
    scope = { order: reverse.order, commission: reverse.commission, segment: reverse.segment, plan: reverse.plan, project: null, reverse };
  } else {
    const task = await workflow.task(context, enterpriseId, execution.commissionId, execution.orderId, false),
      plan = await context.store.transportPlans.get("plan", task.commission.planId);
    if (!plan || task.order.projectScope || plan.orderId !== task.order.id || plan.enterpriseId !== task.order.enterpriseId
      || plan.tenantId !== context.access.tenantId || !["confirmed", "superseded"].includes(plan.state)) planConflict("铁路来源缺少原已确认合同计划");
    scope = { ...task, plan: plan!, segment: task.commission.segment, project: null, reverse: null };
  }
  if (scope.order.revision !== execution.orderRevision || scope.segment.mode !== "rail" || scope.order.payload.kind !== "transport")
    planConflict("请车须选择当前原运输合同及铁路执行范围");
  if (execution.kind === "commission" && (scope.commission?.version !== execution.commissionVersion || scope.plan.id !== execution.planId
    || scope.plan.version !== execution.planVersion)) planConflict("请车原委托或计划版本已变化");
  const flowId = railwayExecutionInput(execution).flowId, flow = scope.plan.flows.find(value => value.id === flowId);
  if (!flow || flow.segmentId !== scope.segment.id) planConflict("请车须沿原确认铁路批次流");
  const allowed = scope.commission?.cargo ?? flow.cargo, effective = scope.reverse ? flow.cargo : activeOrderAllocations(scope.order);
  return { scope, source: RailwayRequestSource.parse({ tenantId: scope.order.tenantId, enterpriseId: scope.order.enterpriseId, operatorEnterpriseId: enterpriseId,
    orderId: scope.order.id, orderRevision: scope.order.revision, orderNumber: scope.order.internalNumber, planId: scope.plan.id,
    planVersion: scope.plan.version, planRevision: scope.plan.revision, ...(scope.commission ? { commissionRevision: scope.commission.revision } : {}),
    segmentId: scope.segment.id, flowId, from: scope.segment.from, to: scope.segment.to,
    departureFrom: scope.segment.departureFrom, departureUntil: scope.segment.departureUntil, arrivalUntil: scope.segment.arrivalUntil,
    cargo: flow.cargo.flatMap(line => { const allocated = allowed.find(value => value.lineId === line.lineId && value.unit === line.unit),
      current = effective.find(value => value.lineId === line.lineId && value.unit === line.unit),
      original = scope.order.payload.kind === "transport" ? scope.order.payload.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit) : undefined;
      if (allocated && !original) planConflict("铁路来源缺少原合同货物名称");
      if (!allocated || !current) return [];
      const quantity = [line.quantity, allocated.quantity, current.quantity].reduce((minimum, value) => compare(decimal(minimum), decimal(value)) > 0 ? value : minimum);
      return [{ ...line, title: original!.title, quantity }]; }) }) };
}
export function railwayBookingBasis(booking: Booking): WaybillBasis {
  const request = booking.railwayRequest;
  if (!request || booking.requestedSchedule !== null || booking.tenantId !== request.source.tenantId || booking.enterpriseId !== request.source.operatorEnterpriseId)
    planConflict("原大宗请车须有准确企业、合同来源且未冒造公开班期");
  const input = railwayExecutionInput(request!.origin.execution), source = request!.source;
  return { ...input, tenantId: booking.tenantId, enterpriseId: source.enterpriseId, operatorEnterpriseId: booking.enterpriseId,
    planId: source.planId, segmentId: source.segmentId, mode: "rail", commissionVersion: request!.origin.execution.kind === "commission"
      ? request!.origin.execution.commissionVersion : request!.origin.execution.kind === "project"
        ? request!.origin.execution.reference.basis.kind === "commission" ? request!.origin.execution.reference.basis.version : null
        : request!.origin.execution.reference.commission?.version ?? null };
}
export async function railwayBookingOriginalIn(workflow: WaybillsWorkflow, context: WaybillsContext, booking: Booking) {
  const request = booking.railwayRequest;
  if (!request) planConflict("原订舱不是大宗铁路请车");
  railwayBookingBasis(booking);
  const first = await context.store.waybills.version("booking", booking.id, 1), command = CreateRailRequest.parse(request!.origin),
    operation = await context.store.waybills.operation(command.operationId), source = request!.source;
  const order = await context.store.orders.version("order", source.orderId, source.orderRevision), plan = request!.origin.execution.kind === "project"
    ? await context.store.transportPlans.projects.version("plan", source.planId, source.planRevision)
    : await context.store.transportPlans.version(request!.origin.execution.kind === "reverse" ? "reverse_plan" : "plan", source.planId, source.planRevision);
  if (!first || !first.railwayRequest || first.requestedSchedule !== null || first.state !== "submitted" || first.tenantId !== booking.tenantId
    || first.enterpriseId !== booking.enterpriseId || first.requesterUserId !== booking.requesterUserId
    || !same(first.railwayRequest.origin, command) || !same(first.railwayRequest.source, source)
    || !order || order.tenantId !== booking.tenantId || order.enterpriseId !== source.enterpriseId || order.customerUserId !== booking.requesterUserId
    || order.revision !== command.execution.orderRevision || !plan || plan.tenantId !== booking.tenantId || plan.version !== source.planVersion
    || !plan.segments.some(segment => segment.id === source.segmentId && segment.mode === "rail" && same(segment.from, source.from) && same(segment.to, source.to))
    || !plan.flows.some(flow => flow.id === source.flowId && flow.segmentId === source.segmentId)) planConflict("请车来源缺少原申请、准确合同及铁路计划历史");
  if (operation.status !== "recorded" || operation.receipt.action !== "create_rail_request" || operation.receipt.actorId !== first.createdBy
    || operation.receipt.tenantId !== booking.tenantId || operation.receipt.enterpriseId !== booking.enterpriseId
    || operation.receipt.requesterUserId !== booking.requesterUserId || operation.receipt.records.length !== 1
    || !same(operation.receipt.records[0], { kind: "booking", id: booking.id, revision: 1, state: "submitted" })
    || operation.receipt.fingerprint !== railwayOperationFingerprint({ ...context.principal, tenantId: booking.tenantId, subjectId: first.createdBy, audience: "operator" },
      booking.enterpriseId, "create_rail_request", null, command)) planConflict("请车来源缺少原企业办理的唯一操作收据");
  return request!;
}
export async function railwayBookingScopeIn(workflow: WaybillsWorkflow, context: WaybillsContext, booking: Booking, stage: ProjectExecutionStage, mode: "lock" | "read" = "lock"): Promise<WaybillExecutionScope> {
  const request = await railwayBookingOriginalIn(workflow, context, booking), basis = railwayBookingBasis(booking);
  const scope = stage === "read" ? await workflow.readBasisIn(context, basis)
    : mode === "read" && stage === "reserve" ? await workflow.inspectAssignmentBasisIn(context, basis, stage) : await workflow.basis(context, basis, stage);
  const flow = scope.plan.flows.find(value => value.id === request.source.flowId), limits = scope.commission?.cargo ?? flow?.cargo;
  if (scope.order.id !== request.source.orderId || scope.order.enterpriseId !== request.source.enterpriseId || scope.order.customerUserId !== booking.requesterUserId
    || scope.plan.id !== request.source.planId || scope.plan.version !== request.source.planVersion || scope.segment.id !== request.source.segmentId
    || !same(scope.segment.from, request.source.from) || !same(scope.segment.to, request.source.to) || !flow || !limits
    || ["reserve", "load", "depart"].includes(stage) && request.goods.lines.some(line => {
      const requested = sumQuantity(request.goods.lines.filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity),
        allocated = limits.find(value => value.lineId === line.lineId && value.unit === line.unit),
        effective = scope.reverse ? allocated : activeOrderAllocations(scope.order).find(value => value.lineId === line.lineId && value.unit === line.unit);
      return !allocated || !effective || compare(requested, decimal(allocated.quantity)) > 0 || compare(requested, decimal(effective.quantity)) > 0;
    })) planConflict("原请车合同、批次范围或有效量已变化，须先办理原申请处置");
  return scope;
}
