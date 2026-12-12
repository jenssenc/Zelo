/** 原资源和运单容量的即时只读观察；没有预留、历史安全推定或跨单位换算。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { CargoLimits, TransportCapacity, TransportMode, TransportQuantity, TransportReference } from "../transport-resources/contracts";
export const CapacityObservationQuery = z.object({ target: TransportReference, mode: TransportMode,
  from: z.string().datetime(), until: z.string().datetime(), unit: z.enum([...TransportCapacity.shape.unit.options, "exclusive"]),
  driverPolicy: TransportReference.optional() }).strict();
export type CapacityObservationQuery = z.infer<typeof CapacityObservationQuery>;
export const CapacityObservation = z.object({ tenantId: z.string().min(1), enterpriseId: Id, request: CapacityObservationQuery,
  target: TransportReference, title: z.string(), kind: z.enum(["resource", "schedule"]), mode: TransportMode,
  state: z.enum(["eligible", "blocked", "needs_review"]), confirmed: TransportQuantity.nullable(), occupied: TransportQuantity,
  remaining: TransportQuantity.nullable(), available: TransportQuantity.nullable(), exclusiveOccupied: z.boolean(),
  safety: z.object({ state: z.enum(["eligible", "blocked", "needs_review"]), resourceCount: z.number().int().min(0),
    reasonCount: z.number().int().min(0) }).strict(),
  limits: CargoLimits, issues: z.array(z.string()).max(50), issueCount: z.number().int().min(0),
  evaluatedAt: z.string().datetime(), sourceObservedAt: z.string().datetime(), basisHash: z.string().regex(/^[a-f0-9]{64}$/),
  occupancyBasis: z.literal("original_waybill_overlap"), reservation: z.literal("none"),
  scope: z.literal("unassigned_resource"), externalConnection: z.literal("not_connected") }).strict();
export type CapacityObservation = z.infer<typeof CapacityObservation>;
