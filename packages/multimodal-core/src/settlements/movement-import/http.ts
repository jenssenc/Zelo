/** 原HTTP贡献，权限、原写锁、Native事务和清单由中心统一装配。 */
import { z } from "zod";
import { MoneyMovementSchema } from "../contracts";
import { BillingEvidence } from "../../billing/contracts";
import { SettlementReceiptSchema } from "../receipt-contracts";
import { MovementImportPreview, PreviewMovementImport, SaveImportedMovement } from "./contracts";
const base = { audience: "operator", purpose: "business", permission: "settlements:money", params: z.object({ enterpriseId: z.string().uuid() }).strict(), method: "POST" } as const;
const path = "enterprises/:enterpriseId/settlements/movement-import";
export const MOVEMENT_IMPORT_HTTP = {
  previewSettlementMovementImport: { ...base, path: `${path}/preview`, summary: "逐行预检原银行凭证及重复来源", body: PreviewMovementImport, response: MovementImportPreview },
  saveSettlementImportedMovement: { ...base, path, summary: "按原流水号保存一行待核凭证", body: SaveImportedMovement,
    response: SettlementReceiptSchema.extend({ settlement: z.object({ kind: z.literal("movement"), value: MoneyMovementSchema, evidence: BillingEvidence }).strict() }) }
} as const;
