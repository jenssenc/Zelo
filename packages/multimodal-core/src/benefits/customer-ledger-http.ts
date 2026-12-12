/** 本人积分原流水HTTP贡献；使用既有benefits:self及client准入，由中心统一登记。 */
import { z } from "zod";
import { CustomerPointsLedgerPage, CustomerPointsLedgerQuery } from "./customer-ledger-contracts";
export const MULTIMODAL_BENEFITS_LEDGER_CLIENT_HTTP = {
  selfBenefitPointsLedger: { purpose: "business", startsNewBusiness: false, audience: "client", method: "GET",
    path: "enterprises/:enterpriseId/customers/:customerId/benefits/points-ledger", permission: "benefits:self", summary: "读取本人积分获得兑换到期及撤回原流水",
    params: z.object({ enterpriseId: z.string().uuid(), customerId: z.string().uuid() }).strict(), query: CustomerPointsLedgerQuery, response: CustomerPointsLedgerPage }
} as const;
