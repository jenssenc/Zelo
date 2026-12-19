/** 项目按原合同分页；各合同的计划、运单及位置证据保持各自来源。 */
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import { CargoTrackingProjection } from "../../handovers/container-contracts";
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
export const CustomerProjectTransportProgress = z.object({ projectId: Id, projectRevision: TransportRevision, number: TransportProjectSchema.shape.number,
  mode: ProjectMode, offset, previousOffset: offset.nullable(), nextOffset: offset.nullable(),
  rows: z.array(z.object({ number: z.string().min(1).max(160), state: z.enum(["customer_confirmed", "cancelled"]),
    progress: CustomerTransportProgress.extend({ waybills: CustomerTransportProgress.shape.waybills.max(CUSTOMER_PROJECT_PREVIEW_LIMIT) }).strict(),
    tracking: z.object({ connectionStatus: CargoTrackingProjection.shape.connectionStatus, total: z.number().int().nonnegative(),
      points: z.array(CustomerProjectTrackingPoint).max(CUSTOMER_PROJECT_PREVIEW_LIMIT) }).strict() }).strict()).max(CUSTOMER_PROJECT_CONTRACT_LIMIT) }).strict();
