/** 用箱提还与货物装拆分开。证据为本次实际作业及约定版本，不推定费用或归还。 */
import { z } from "zod";
import { Id, PlatformId } from "../../enterprise-contracts";
import { TransportEvidence, TransportReference, TransportRevision } from "../../transport-resources/contracts";
import { ContainerSchema } from "../container-contracts";

const At = z.string().datetime();
const Caption = z.string().trim().min(1).max(160);
export const ContainerUsageState = z.enum(["in_use", "awaiting_receipt", "return_rejected", "returned"]);
export const ContainerCondition = z.enum(["intact", "damaged", "needs_review"]);
const Observation = z.object({ occurredAt: At, condition: ContainerCondition, evidence: TransportEvidence }).strict();
const Recorded = Observation.extend({ operationId: Id, by: PlatformId, recordedAt: At }).strict();
const ReturnRecorded = Recorded.extend({ station: TransportReference }).strict();
const StationBasis = z.object({ station: TransportReference, enterpriseId: Id, node: TransportReference, title: Caption }).strict();
const Agreement = z.object({ reference: Caption, version: Caption, evidence: TransportEvidence, freeUntil: At.nullable() }).strict();
export const IssueContainerUsage = z.object({ operationId: Id, container: TransportReference, grant: TransportReference.nullable(),
  pickupStation: TransportReference, returnStation: TransportReference, issue: Observation,
  dueAt: At, agreement: Agreement }).strict();
export const PresentContainerReturn = Observation.extend({ operationId: Id, expectedRevision: TransportRevision, station: TransportReference }).strict();
export const DecideContainerReturn = PresentContainerReturn.extend({ decision: z.enum(["receive", "reject"]) }).strict();
export const ContainerUsageSchema = z.object({ id: Id, tenantId: PlatformId, revision: TransportRevision, state: ContainerUsageState,
  managerEnterpriseId: Id, managerLegalName: Caption, responsibleEnterpriseId: Id, responsibleLegalName: Caption,
  container: TransportReference.extend({ registry: ContainerSchema.shape.registry, identifier: ContainerSchema.shape.identifier,
    containerType: ContainerSchema.shape.containerType, controlBasis: ContainerSchema.shape.controlBasis }).strict(), grant: TransportReference.nullable(),
  pickup: StationBasis, destination: StationBasis, issue: Recorded, dueAt: At, agreement: Agreement,
  presentation: ReturnRecorded.nullable(), decision: ReturnRecorded.extend({ decision: DecideContainerReturn.shape.decision }).strict().nullable(),
  updatedAt: At }).strict();
export type ContainerUsage = z.infer<typeof ContainerUsageSchema>;
export const ContainerUsageReceipt = z.object({ tenantId: PlatformId, enterpriseId: Id, operationId: Id,
  action: z.enum(["issue", "present_return", "receive_return", "reject_return"]), record: TransportReference }).strict();
export type ContainerUsageReceipt = z.infer<typeof ContainerUsageReceipt>;
export type ContainerUsageAction = ContainerUsageReceipt["action"];
export const ContainerUsageReceiptLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: ContainerUsageReceipt }).strict(),
]);
export const ContainerUsageQuery = z.object({ containerId: Id.optional(), offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20) }).strict();
export const ContainerUsagePage = z.object({ rows: z.array(ContainerUsageSchema), total: z.number().int().nonnegative() }).strict();
