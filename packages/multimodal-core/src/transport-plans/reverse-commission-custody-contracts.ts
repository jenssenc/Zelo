/** 后继委托区分同企业原保管承接与跨企业待交接；两者均保留准确位置及原接受证据。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { CargoQuantityUnit } from "../orders/contracts";
import { TransportQuantity, TransportReference, TransportRevision } from "../transport-resources/contracts";
export const ReverseCommissionCustody = z.object({ requestId: Id, requestRevision: TransportRevision,
  agreementHash: z.string().regex(/^[a-f0-9]{64}$/), enterpriseId: Id,
  decision: z.object({ operationId: Id, requestRevision: TransportRevision, preparationHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict(),
  positions: z.array(z.object({ positionId: Id, revision: TransportRevision, lineId: Id, unit: CargoQuantityUnit, quantity: TransportQuantity,
    node: TransportReference, originalCommission: z.object({ id: Id, version: TransportRevision, acceptedRevision: TransportRevision, acceptanceOperationId: Id }).strict()
  }).strict()).min(1).max(10000), effect: z.literal("carry_original_custody_under_new_commission") }).strict();
export type ReverseCommissionCustody = z.infer<typeof ReverseCommissionCustody>;

/** 只记录运输承诺的待交范围；接受本委托不转移原企业保管，也不授予位置领用权。 */
export const ReverseCommissionHandover = ReverseCommissionCustody.omit({ effect: true }).extend({
  receiverEnterpriseId: Id, effect: z.literal("await_bilateral_handover") }).strict();
export type ReverseCommissionHandover = z.infer<typeof ReverseCommissionHandover>;
