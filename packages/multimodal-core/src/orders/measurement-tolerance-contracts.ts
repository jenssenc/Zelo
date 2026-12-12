/** 复磅容差是原报价的货物行条款；不认定损失、赔偿或放行，历史缺项不能按零补齐。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { TransportEvidence, TransportQuantity, TransportRevision } from "../transport-resources/contracts";

export const ContractMeasurementTolerance = z.object({
  lineId: Id, cargoTitle: z.string().trim().min(1).max(160),
  basis: z.literal("goods_net_mass"), method: z.literal("origin_net_absolute_delta_v1"),
  unit: z.literal("permille"), maximumDifference: TransportQuantity, evidence: TransportEvidence
}).strict();
export type ContractMeasurementTolerance = z.infer<typeof ContractMeasurementTolerance>;
export const ContractMeasurementToleranceSource = z.discriminatedUnion("status", [
  z.object({ status: z.literal("known"), quoteId: Id, quoteVersion: TransportRevision, tolerance: ContractMeasurementTolerance }).strict(),
  z.object({ status: z.literal("unavailable"), reason: z.enum(["missing_accepted_quote", "missing_contract_tolerance", "ambiguous_contract_tolerance"]) }).strict()
]);
export type ContractMeasurementToleranceSource = z.infer<typeof ContractMeasurementToleranceSource>;
