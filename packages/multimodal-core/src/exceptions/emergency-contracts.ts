/** 应急预案、已发生的保全事实和客户后补确认分开留版本；不含发运、改约、费用或救援指挥授权。 */
import { z } from "zod";
import { Id, PlatformId } from "../enterprise-contracts";
import { CargoLine } from "../transport-plans/contracts";
import { TransportEvidence as Evidence, TransportRevision as Revision } from "../transport-resources/contracts";
const At = z.string().datetime(), title = z.string().trim().min(1).max(160);
const stamp = { id: Id, tenantId: PlatformId, enterpriseId: Id, operatorEnterpriseId: Id, orderId: Id, customerUserId: PlatformId,
  projectId: Id.optional(), revision: Revision, createdBy: PlatformId, createdAt: At, updatedBy: PlatformId, updatedAt: At };
export const EmergencyScenario = z.enum(["accident", "equipment_failure", "cargo_loss", "weather", "delay", "other"]);
export const EmergencyMeasureKind = z.enum(["secure_cargo", "stop_work", "isolate", "rescue_coordination", "other"]);
export const EMERGENCY_SCENARIOS = { accident: "事故", equipment_failure: "故障", cargo_loss: "货损或丢失", weather: "天气", delay: "晚点或取消", other: "其他" } as const;
export const EMERGENCY_MEASURES = { secure_cargo: "货物保全", stop_work: "停止危险作业", isolate: "现场隔离", rescue_coordination: "救援联络与协调", other: "其他保全" } as const;
export const EmergencyPlanFields = z.object({ title, waybillId: Id.nullable(), lineIds: z.array(Id).min(1).max(100),
  scenarios: z.array(EmergencyScenario).min(1).max(6), validFrom: At, validUntil: At, responsibleName: title,
  triggers: Evidence, measures: Evidence, escalation: Evidence, customerNotice: Evidence, evidence: Evidence }).strict();
export const EmergencyPlanSchema = EmergencyPlanFields.extend({ ...stamp, state: z.enum(["draft", "active", "retired"]),
  activatedAt: At.nullable(), retiredAt: At.nullable(), revisionEvidence: Evidence }).strict();
export type EmergencyPlan = z.infer<typeof EmergencyPlanSchema>;
export const SaveEmergencyPlan = EmergencyPlanFields.extend({ operationId: Id, orderId: Id, expectedOrderRevision: Revision,
  id: Id.optional(), expectedRevision: z.number().int().min(0).max(9007199254740989) }).strict();
export const EmergencyPlanOptionsSchema = z.object({ orderId: Id, orderRevision: Revision,
  cargo: z.array(CargoLine.pick({ lineId: true, unit: true }).extend({ title })), waybills: z.array(z.object({ id: Id, revision: Revision, number: title, operatorEnterpriseId: Id }).strict()) }).strict();
export const EmergencyActualMeasure = z.object({ kind: EmergencyMeasureKind, description: Evidence, performedBy: title, occurredAt: At, evidence: Evidence }).strict();
export const EmergencyDecision = z.object({ decision: z.enum(["confirm", "dispute"]), method: z.enum(["customer_platform", "external_customer_document"]),
  by: PlatformId, signedBy: title, signedAt: At, recordedAt: At, identityEvidence: Evidence, evidence: Evidence }).strict();
export const RecordEmergency = z.object({ operationId: Id, incidentId: Id, expectedIncidentRevision: Revision, scenario: EmergencyScenario,
  plan: z.object({ id: Id, revision: Revision }).strict().nullable(), cargo: z.array(CargoLine).min(1).max(100),
  reason: Evidence, responsibleName: title, measures: z.array(EmergencyActualMeasure).min(1).max(100),
  nextArrangement: Evidence, confirmationDueAt: At, confirmationDeadlineEvidence: Evidence, evidence: Evidence }).strict();
export const TransportEmergencySchema = RecordEmergency.omit({ operationId: true, expectedIncidentRevision: true }).extend({ ...stamp,
  state: z.enum(["pending_confirmation", "confirmed", "disputed", "closed"]), incidentRevision: Revision, waybillId: Id.nullable(),
  waybillRevision: Revision.nullable(), planSnapshot: EmergencyPlanSchema.pick({ title: true, scenarios: true, measures: true, validFrom: true, validUntil: true }).nullable(), decision: EmergencyDecision.nullable(),
  cargoSnapshot: z.array(CargoLine.extend({ title })).min(1).max(100),
  closedAt: At.nullable(), closeEvidence: Evidence.nullable(), revisionEvidence: Evidence, externalDispatch: z.literal("not_connected") }).strict();
export type TransportEmergency = z.infer<typeof TransportEmergencySchema>;
export const DecideEmergency = z.object({ operationId: Id, expectedRevision: Revision, decision: z.enum(["confirm", "dispute"]), evidence: Evidence }).strict();
export const RegisterEmergencyDecision = DecideEmergency.extend({ signedBy: title, signedAt: At, identityEvidence: Evidence }).strict();
export const CloseEmergency = z.object({ operationId: Id, expectedRevision: Revision, completedAt: At, evidence: Evidence }).strict();
export const EmergencyPreparationSchema = z.object({ orderId: Id, incidentId: Id, incidentRevision: Revision, occurredAt: At,
  cargo: z.array(CargoLine.extend({ title })), plans: z.array(EmergencyPlanSchema), waybillId: Id.nullable() }).strict();
