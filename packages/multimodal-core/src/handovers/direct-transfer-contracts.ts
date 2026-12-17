/** 直接过驳准备沿两侧原运单及实际保管位置，只返回本次拟办理的货物依据。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { CargoLine } from "../transport-plans/contracts";
import { ProjectExecutionReference } from "../transport-plans/project-execution-contracts";
import { TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
import { AssignWaybill, DirectLoadTargetQuery, LoadWaybill } from "../waybills/contracts";
import { ConfirmHandover, HandoverSchema, HandoversQuery } from "./contracts";
import { WholeBoxObservation, WholeBoxObservations } from "./whole-box-contracts";

const source = z.object({ waybillId: Id, expectedRevision: TransportRevision,
  allocations: AssignWaybill.shape.allocations }).strict();
export const PrepareProjectDirectTransfer = z.object({ target: DirectLoadTargetQuery, sources: z.array(source).min(1).max(100) }).strict();
export type PrepareProjectDirectTransfer = z.infer<typeof PrepareProjectDirectTransfer>;

const selected = CargoLine.extend({ positionId: Id, revision: TransportRevision, available: TransportQuantity }).strict();
const loadWindow = z.object({ from: z.string().datetime(), until: z.string().datetime() }).strict();
export const ProjectDirectTransferPreparation = z.object({ node: TransportReference,
  target: z.object({ waybillId: Id, revision: TransportRevision, tripId: Id, tripRevision: TransportRevision,
    execution: ProjectExecutionReference, window: loadWindow }).strict(),
  sources: z.array(z.object({ waybillId: Id, revision: TransportRevision, enterpriseId: Id, arrivedAt: z.string().datetime(),
    execution: ProjectExecutionReference, positions: z.array(selected).min(1).max(100) }).strict()).min(1).max(100) }).strict();
export type ProjectDirectTransferPreparation = z.infer<typeof ProjectDirectTransferPreparation>;

export const ConfirmProjectDirectTransfer = LoadWaybill.omit({ expectedRevision: true }).extend({ target: DirectLoadTargetQuery,
  measurements: LoadWaybill.shape.measurements.min(0), sealedBoxes: WholeBoxObservations.optional(),
  sources: z.array(ConfirmHandover.pick({ expectedRevision: true, lines: true }).extend({ handoverId: Id }).strict()).min(1).max(100) }).strict();
export type ConfirmProjectDirectTransfer = z.infer<typeof ConfirmProjectDirectTransfer>;

export const DirectTransferTargetsQuery = HandoversQuery.pick({ offset: true, limit: true });
const directBoxOption = WholeBoxObservation.pick({ registry: true, identifier: true }).extend({ container: TransportReference,
  containerType: z.string().min(1).max(80), teu: TransportQuantity }).strict();
export const DirectTransferTargets = z.object({ source: z.object({ revision: TransportRevision, arrivedAt: z.string().datetime(),
  positions: z.array(selected), boxes: z.array(directBoxOption).max(100).optional() }).strict(), total: z.number().int().min(0), rows: z.array(z.object({ waybillId: Id, revision: TransportRevision,
    number: z.string(), enterpriseId: Id, legalName: z.string(), commissionId: Id.nullable(), cargo: z.array(CargoLine) }).strict()) }).strict();
export type DirectTransferTargets = z.infer<typeof DirectTransferTargets>;
const pendingSource = HandoverSchema.pick({ id: true, revision: true, waybillId: true, operatorEnterpriseId: true, node: true, lines: true, occurredAt: true,
  evidence: true, photos: true, wholeBoxTransfer: true }).extend({ waybillNumber: z.string(), legalName: z.string() }).strict();
export const DirectTransferPending = z.object({ waybillId: Id, revision: TransportRevision, rows: z.array(pendingSource).max(100) }).strict();
export type DirectTransferPending = z.infer<typeof DirectTransferPending>;
