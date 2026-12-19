/** 成团条件随原报价接受；确认只证明当时干线合同范围已落实，不表示配车、发运、解除或退款完成。 */
import { z } from "zod";
import { ProjectShareReference } from "./project-contracts";
import { TransportEvidence, TransportQuantity, TransportRevision } from "../transport-resources/contracts";

const Id = z.string().uuid(), At = z.string().datetime();
export const TrunkFormationCondition = z.object({ trunk: ProjectShareReference, deadline: At,
  failureDisposition: z.literal("release_unstarted_without_liability"), prepaymentDisposition: z.literal("refund_original_payment"),
  evidence: TransportEvidence }).strict();
export type TrunkFormationCondition = z.infer<typeof TrunkFormationCondition>;
export const TrunkFormationRecord = z.object({ operationId: Id, orderRevision: TransportRevision, projectRevision: TransportRevision,
  condition: TrunkFormationCondition, confirmedAt: At, confirmedBy: z.string().min(1).max(191), evidence: TransportEvidence,
  cargo: z.array(z.object({ lineId: Id, unit: z.string().min(1).max(40), quantity: TransportQuantity }).strict()).min(1).max(100),
  contracts: z.array(z.object({ id: Id, revision: TransportRevision, quoteId: Id, quoteVersion: TransportRevision }).strict()).min(1).max(1000) }).strict();
export type TrunkFormationRecord = z.infer<typeof TrunkFormationRecord>;
export const ConfirmTrunkFormation = z.object({ operationId: Id, expectedRevision: TransportRevision, evidence: TransportEvidence }).strict();
export const TrunkFormationChoices = z.object({ choices: z.array(z.object({ reference: ProjectShareReference,
  title: z.string().min(1).max(160), mode: z.enum(["rail", "water", "air"]) }).strict()).max(100), reasons: z.array(z.string()) }).strict();
export const TrunkFormationPreview = z.object({ orderId: Id, orderRevision: TransportRevision, condition: TrunkFormationCondition,
  evaluatedAt: At, status: z.enum(["formed", "pending", "needs_reconciliation"]), canConfirm: z.boolean(), reasons: z.array(z.string()) }).strict();

/** 仅由同Native原条件参加者产生；缺观察不得由页面缓存或当前付款投影补成已生效。 */
export interface OriginalTrunkFormationFacts {
  tenantId: string; enterpriseId: string; orderId: string; orderRevision: number;
  status: "formed" | "pending" | "needs_reconciliation"; operationId: string | null; reasons: string[];
}
