/** 普通质检来源只投影本企业保管量、原方式和隔离定位；不开放项目合同价格或客户资料。 */
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import { CargoLine } from "../../transport-plans/contracts";
import { TransportMode, TransportQuantity, TransportReference, TransportRevision } from "../../transport-resources/contracts";

export const ProjectQualityQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20) }).strict();
export const ProjectQualityHoldSource = z.object({ id: Id, revision: TransportRevision, quantity: TransportQuantity, sourceId: Id,
  kind: z.enum(["handover", "quality"]), qualityId: Id.nullable() }).strict();
export const ProjectQualitySourceRow = z.object({ id: Id, revision: TransportRevision, lineId: Id, title: z.string().min(1).max(160), unit: CargoLine.shape.unit,
  quantity: TransportQuantity, available: TransportQuantity, reserved: TransportQuantity, frozen: TransportQuantity, node: TransportReference,
  receivedAt: z.string().datetime().nullable(), modes: z.array(TransportMode).max(4), status: z.enum(["available", "needs_reconciliation"]),
  reasons: z.array(z.string().min(1).max(2000)).max(20), holds: z.array(ProjectQualityHoldSource).max(100) }).strict();
export type ProjectQualitySourceRow = z.infer<typeof ProjectQualitySourceRow>;
export const ProjectQualitySourcesPage = z.object({ enterpriseId: Id, orderId: Id, orderNumber: z.string().min(1).max(160), projectId: Id, projectRevision: TransportRevision,
  total: z.number().int().nonnegative(), offset: z.number().int().nonnegative(), limit: z.number().int().positive(), rows: z.array(ProjectQualitySourceRow).max(100) }).strict();
export type ProjectQualitySourcesPage = z.infer<typeof ProjectQualitySourcesPage>;
