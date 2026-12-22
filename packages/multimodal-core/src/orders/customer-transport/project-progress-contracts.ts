/** 项目按原合同分页；各合同的计划、运单及位置证据保持各自来源。 */
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import { CargoTrackingProjection } from "../../handovers/container-contracts";
import { CustomerContainerUsage, CustomerContainerUsageRow } from "../../handovers/container-usage/customer-contracts";
import { TransportRevision } from "../../transport-resources/contracts";
import { ProjectMode, TransportProjectSchema } from "../project-contracts";
import { CustomerTransportProgress } from "./contracts";

export const CUSTOMER_PROJECT_TRANSPORT_PATH = "my/transport/projects/:id/progress";
export const CUSTOMER_PROJECT_TRACKING_ROUTE = "transport-project-tracking";
export const CUSTOMER_PROJECT_CONTRACT_LIMIT = 5, CUSTOMER_PROJECT_PREVIEW_LIMIT = 4;
const offset = z.number().int().min(0).max(1000).multipleOf(CUSTOMER_PROJECT_CONTRACT_LIMIT);
export const CustomerProjectTransportQuery = z.object({ offset: offset.default(0), expectedProjectRevision: TransportRevision.optional() }).strict();
export const CustomerProjectTrackingPoint = CargoTrackingProjection.shape.points.element.pick({ id: true, kind: true, provider: true,
  originalEventId: true, occurredAt: true, receivedAt: true, node: true, quality: true, sourceMethod: true, displayCoordinates: true }).strict();
const projectContract = z.object({ number: z.string().min(1).max(160), state: z.enum(["customer_confirmed", "cancelled"]),
  progress: CustomerTransportProgress.extend({ waybills: CustomerTransportProgress.shape.waybills.max(CUSTOMER_PROJECT_PREVIEW_LIMIT) }).strict(),
  tracking: z.object({ connectionStatus: CargoTrackingProjection.shape.connectionStatus, total: z.number().int().nonnegative(),
    points: z.array(CustomerProjectTrackingPoint).max(CUSTOMER_PROJECT_PREVIEW_LIMIT) }).strict() }).strict();
export const CustomerProjectTransportProgress = z.object({ projectId: Id, projectRevision: TransportRevision, number: TransportProjectSchema.shape.number,
  mode: ProjectMode, offset, previousOffset: offset.nullable(), nextOffset: offset.nullable(),
  rows: z.array(projectContract).max(CUSTOMER_PROJECT_CONTRACT_LIMIT) }).strict();
export type CustomerProjectTransportProgress = z.infer<typeof CustomerProjectTransportProgress>;

const count = z.number().int().nonnegative();
const containerOverview = CustomerContainerUsageRow.pick({ id: true, box: true, state: true, dueAt: true, returnStation: true }).strict();
const usageBasis = { delivery: CustomerContainerUsage.shape.delivery, agreedUseCharges: z.boolean() };
export const CustomerProjectContractUsage = z.discriminatedUnion("status", [
  z.object({ status: z.literal("not_agreed"), delivery: usageBasis.delivery }).strict(),
  z.object({ status: z.literal("awaiting_original_records"), ...usageBasis }).strict(),
  z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("available"), ...usageBasis,
    observed: z.object({ in_use: count, awaiting_receipt: count, return_rejected: count, returned: count }).strict(),
    boxes: z.array(containerOverview).max(CUSTOMER_PROJECT_PREVIEW_LIMIT) }).strict(),
]);
export type CustomerProjectContractUsage = z.infer<typeof CustomerProjectContractUsage>;
/** 普通项目页面可附原履约和箱况；任务成果仍使用未扩充的进度合同。 */
export const CustomerProjectTransportOverview = CustomerProjectTransportProgress.extend({
  rows: z.array(projectContract.extend({ containerUsage: CustomerProjectContractUsage.optional() }).strict()).max(CUSTOMER_PROJECT_CONTRACT_LIMIT),
}).strict();
export type CustomerProjectTransportOverview = z.infer<typeof CustomerProjectTransportOverview>;
