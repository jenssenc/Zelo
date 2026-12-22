/** 已交付服务的客户原评分；不适用保留 null，不补零、不生成责任或奖惩结论。 */
import { z } from "zod";

const Id = z.string().uuid(), UserId = z.string().min(1).max(191);
const Revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const CustomerEvaluationSourceInput = z.object({ kind: z.enum(["transport", "service"]),
  orderId: Id, orderRevision: Revision, deliveryId: Id, deliveryRevision: Revision }).strict();
export type CustomerEvaluationSourceInput = z.infer<typeof CustomerEvaluationSourceInput>;
export const CustomerEvaluationDeliveryInput = CustomerEvaluationSourceInput.pick({ kind: true, orderId: true, deliveryId: true });
export type CustomerEvaluationDeliveryInput = z.infer<typeof CustomerEvaluationDeliveryInput>;
export const CustomerEvaluationHistoryQuery = CustomerEvaluationDeliveryInput.extend({
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(20).default(20)
}).strict();
export type CustomerEvaluationHistoryQuery = z.infer<typeof CustomerEvaluationHistoryQuery>;
export const CustomerEvaluationPreparation = CustomerEvaluationSourceInput.extend({ tenantId: UserId, userId: UserId,
  enterpriseId: Id, customerId: Id, deliveredAt: z.string().datetime() }).strict();
export type CustomerEvaluationPreparation = z.infer<typeof CustomerEvaluationPreparation>;
export const CustomerEvaluationScores = z.object({
  cargoCondition: z.number().int().min(1).max(10).nullable(),
  delivery: z.number().int().min(1).max(10).nullable(),
  packaging: z.number().int().min(1).max(10).nullable(),
  service: z.number().int().min(1).max(10).nullable()
}).strict();
export const SubmitCustomerEvaluation = z.object({ operationId: Id, source: CustomerEvaluationSourceInput,
  scores: CustomerEvaluationScores, explanation: z.string().trim().min(1).max(2000) }).strict();
export type SubmitCustomerEvaluation = z.infer<typeof SubmitCustomerEvaluation>;
export const CustomerEvaluation = SubmitCustomerEvaluation.omit({ operationId: true }).extend({
  id: Id, operationId: Id, tenantId: UserId, userId: UserId, enterpriseId: Id, customerId: Id,
  deliveredAt: z.string().datetime(), recordedAt: z.string().datetime()
}).strict();
export type CustomerEvaluation = z.infer<typeof CustomerEvaluation>;
export const CustomerEvaluationHistory = z.object({ source: CustomerEvaluationSourceInput,
  rows: z.array(CustomerEvaluation).max(20), total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }).strict();
export const CustomerEvaluationReceipt = z.object({ operationId: Id, tenantId: UserId, userId: UserId,
  enterpriseId: Id, customerId: Id, action: z.literal("submit_service_evaluation"),
  evaluationId: Id, source: CustomerEvaluationSourceInput, recordedAt: z.string().datetime() }).strict();
export type CustomerEvaluationReceipt = z.infer<typeof CustomerEvaluationReceipt>;
export const CustomerEvaluationLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unknown") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: CustomerEvaluationReceipt }).strict()
]);
