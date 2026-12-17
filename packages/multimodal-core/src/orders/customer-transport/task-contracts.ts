/** Signed client transport task wire contract, shared by the selected API and website. */
import { z } from "zod";
import { AI_TASK_STATUSES_DRAFT } from "@rental-os/platform-contracts/ai-task";
import { CustomerTransportProgress, CustomerTransportQuery } from "./contracts";
import { CargoTrackingProjection } from "../../handovers/container-contracts";
import { CustomerProjectTransportProgress, CustomerProjectTransportQuery, CUSTOMER_PROJECT_TRACKING_ROUTE } from "./project-progress-contracts";

import { CustomerProjectExplainInput, CustomerProjectExplainTaskArtifact } from "./project-explain-contracts";
export { CustomerProjectExplainInput, CustomerProjectExplainTaskArtifact } from "./project-explain-contracts";

const root = "/my/transport/tasks";
export const CUSTOMER_TRANSPORT_TASK_PATHS = Object.freeze({ prepare: `${root}/prepare`, preparation: `${root}/preparation-receipt`,
  create: `${root}/create`, creation: `${root}/creation-receipt`, execute: `${root}/execute`, result: `${root}/result` });
export function isCustomerTransportTaskPath(path: string, method: "get" | "post") {
  return method === "post" && Object.values(CUSTOMER_TRANSPORT_TASK_PATHS).some(registered => registered === path);
}

export const TransportTaskId = z.string().uuid();
const id = TransportTaskId, revision = z.number().int().positive().max(4294967295), status = z.enum(AI_TASK_STATUSES_DRAFT);
export const CustomerTransportTrackingFocus = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("contract") }).strict(),
  z.object({ kind: z.literal("waybill"), id }).strict(),
  z.object({ kind: z.literal("container"), id }).strict()
]);
export type CustomerTransportTrackingFocus = z.infer<typeof CustomerTransportTrackingFocus>;
export const CustomerOrderTransportTaskInput = z.object({ kind: z.literal("customer_order"), orderId: id, query: CustomerTransportQuery,
  tracking: CustomerTransportTrackingFocus.optional() }).strict();
export const CustomerProjectTransportTaskInput = z.object({ kind: z.literal("customer_project_tracking"), projectId: id,
  query: CustomerProjectTransportQuery.extend({ expectedProjectRevision: revision }).strict() }).strict();
export const TransportTaskInput = z.discriminatedUnion("kind", [CustomerOrderTransportTaskInput, CustomerProjectTransportTaskInput, CustomerProjectExplainInput]);
export const TransportTaskPrepare = z.object({ operationId: id, input: TransportTaskInput }).strict();
export const TransportTaskPreparationReceipt = z.object({ operationId: id }).strict();
export const TransportTaskCreation = z.object({ inputRef: id }).strict();
export const TransportTaskReference = z.object({ taskId: id }).strict();
export const TransportTaskPrepared = z.object({ operationId: id, state: z.enum(["observed", "not_observed"]),
  original: z.discriminatedUnion("kind", [z.object({ kind: z.literal("customer_order").optional(), inputRef: id, orderId: id, orderRevision: revision, expiresAt: z.string().datetime(),
    tracking: CustomerTransportTrackingFocus.optional() }).strict(),
    z.object({ kind: z.literal("customer_project_tracking"), inputRef: id, projectId: id, projectRevision: revision,
      offset: CustomerProjectTransportQuery.shape.offset, expiresAt: z.string().datetime() }).strict(),
    z.object({ kind: z.literal("customer_project"), inputRef: id, shareId: id, projectRevision: revision,
      section: CustomerProjectExplainInput.shape.section, offset: CustomerProjectExplainInput.shape.offset, limit: CustomerProjectExplainInput.shape.limit,
      expiresAt: z.string().datetime() }).strict()]).nullable(),
  retryable: z.literal(false) }).strict();
export const TransportTaskCreated = z.object({ state: z.enum(["observed", "not_observed", "unknown"]), creationKey: z.string(), retryable: z.literal(false),
  nextAction: z.enum(["reconcile", "read_original_task"]), task: z.object({ taskId: id, runId: id, status, revision }).strict().nullable() }).strict();

const progress = CustomerTransportProgress.shape, plan = progress.currentPlan.unwrap().shape;
const bounds = { total: z.number().int().nonnegative(), offset: z.number().int().min(0).max(1000000),
  limit: z.number().int().min(1).max(50), hasMore: z.boolean() };
const trackingPoint = CargoTrackingProjection.shape.points.element.pick({ id: true, revision: true, target: true,
  kind: true, provider: true, originalEventId: true, occurredAt: true, receivedAt: true, node: true, quality: true,
  sourceMethod: true, displayCoordinates: true }).strict();
export const CustomerTransportTaskTracking = z.object({ orderId: id, focus: CustomerTransportTrackingFocus,
  connectionStatus: CargoTrackingProjection.shape.connectionStatus, offset: z.literal(0), limit: bounds.limit, total: bounds.total,
  hasMore: z.boolean(), points: z.array(trackingPoint).max(50) }).strict();
export type CustomerTransportTaskTracking = z.infer<typeof CustomerTransportTaskTracking>;
export const transportProgressLimitation = "仅本合同的计划、运单状态和实际装发到时间；不提供定位、ETA或签收证明。";
export const transportTrackingLimitation = "仅展示原记录中的定位或站点事件；外部定位未接入，不提供ETA或签收证明。";

export function sameCustomerTransportTrackingFocus(expected?: CustomerTransportTrackingFocus, actual?: CustomerTransportTrackingFocus) {
  return expected?.kind === actual?.kind && (expected && "id" in expected ? actual && "id" in actual && expected.id === actual.id : true);
}

export function matchesCustomerTransportTracking(orderId: string, focus: CustomerTransportTrackingFocus | undefined,
  tracking: CustomerTransportTaskTracking | undefined, limit?: number) {
  if (!focus || !tracking) return !focus && !tracking;
  return tracking.orderId === orderId && sameCustomerTransportTrackingFocus(focus, tracking.focus)
    && (limit === undefined || tracking.limit === limit)
    && tracking.points.length === Math.min(tracking.total, tracking.limit) && tracking.hasMore === (tracking.total > tracking.limit)
    && new Set(tracking.points.map(point => point.id)).size === tracking.points.length
    && (focus.kind !== "container" || tracking.points.every(point => point.target.kind === "container" && point.target.id === focus.id));
}

export const CustomerOrderTransportTaskArtifact = z.object({ kind: z.literal("customer_order"), orderId: progress.orderId,
  orderRevision: progress.orderRevision, currentPlan: z.object({ id: plan.id, version: plan.version,
    segments: z.object({ ...bounds, total: z.number().int().min(1).max(100), offset: z.literal(0), rows: plan.segments.element.array().min(1).max(50) }).strict()
  }).strict().nullable(), page: z.object({ ...bounds, rows: progress.waybills }).strict(),
  observed: z.literal("original_core"), coverage: z.literal("customer_contract_progress"),
  tracking: CustomerTransportTaskTracking.optional(),
  limitation: z.enum([transportProgressLimitation, transportTrackingLimitation]),
  manualEntry: z.object({ audience: z.literal("client"), coreId: z.literal("multimodal"), destination: z.object({
    routeId: z.literal("transport-order"), params: z.object({ id: progress.orderId }).strict()
  }).strict() }).strict() }).strict();
export const projectTransportLimitation = "按本项目当前受权合同分页展示原计划、运单与近期运踪；计划时间不是ETA，运踪不证明签收。";
export const CustomerProjectTransportTaskArtifact = CustomerProjectTransportProgress.extend({
  kind: z.literal("customer_project_tracking"), observed: z.literal("original_core"), coverage: z.literal("customer_project_progress"),
  limitation: z.literal(projectTransportLimitation), manualEntry: z.object({ audience: z.literal("client"), coreId: z.literal("multimodal"),
    destination: z.object({ routeId: z.literal(CUSTOMER_PROJECT_TRACKING_ROUTE),
      params: z.object({ id, offset: z.string().regex(/^(0|[1-9][0-9]*)$/), revision: z.string().regex(/^[1-9][0-9]*$/) }).strict() }).strict() }).strict()
}).strict();
export const CustomerTransportTaskArtifact = z.discriminatedUnion("kind", [CustomerOrderTransportTaskArtifact, CustomerProjectTransportTaskArtifact, CustomerProjectExplainTaskArtifact]);
export const TransportTaskRunObservation = z.object({ taskId: id, runId: id, taskStatus: status, runStatus: status,
  taskRevision: revision, runRevision: revision, retryable: z.literal(false),
  result: z.object({ resultId: id, observedAt: z.string().datetime(), status: z.enum(["succeeded", "failed"]),
    progress: CustomerTransportTaskArtifact.nullable() }).strict().nullable() }).strict();
