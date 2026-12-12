/** 原资源检查草稿及其计划所用历史标准；只供已核业务范围的服务参加者，不授模型外发权。 */
import { z } from "zod";
import { SafetyRecordSchema, InspectionExecution, InspectionPlan, InspectionStandard } from "./contracts";
export const SafetyInspectionDraftRecord = SafetyRecordSchema.extend({ kind: z.literal("inspection"), state: z.literal("draft"), data: InspectionExecution }).strict();
export const InspectionStandardRecord = SafetyRecordSchema.extend({ kind: z.literal("standard"), data: InspectionStandard }).strict();
export const ResourceInspectionMaterialPreparation = z.object({ record: SafetyInspectionDraftRecord,
  plan: SafetyRecordSchema.extend({ kind: z.literal("plan"), data: InspectionPlan }).strict(), standard: InspectionStandardRecord,
  basisHash: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
export type ResourceInspectionMaterialPreparation = z.infer<typeof ResourceInspectionMaterialPreparation>;
