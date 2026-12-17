/** 原货物检验草稿、当前保管位置和适用标准；不推定数量已交接、检验合格或隔离可释放。 */
import { z } from "zod";
import { QualitySchema } from "./contracts";
import { InspectionStandardRecord } from "../resource-safety/material-preparation-contracts";
import { TransportRevision } from "../transport-resources/contracts";
export const CargoInspectionMaterialPreparation = z.object({ record: QualitySchema.extend({ state: z.literal("draft") }).strict(),
  position: z.object({ id: z.string().uuid(), revision: TransportRevision, lineId: z.string().uuid(), unit: z.string().min(1) }).strict(),
  standard: InspectionStandardRecord, basisHash: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
export type CargoInspectionMaterialPreparation = z.infer<typeof CargoInspectionMaterialPreparation>;
