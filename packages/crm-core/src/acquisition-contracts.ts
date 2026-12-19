/** 获客计划、来源报告及候选独立于正式线索；来源核验不授联系许可或销售事实写权。 */
import { z } from "zod";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CrmOutreachFeedbackServiceSourceSchema } from "./outreach-feedback-contracts";
import { CrmDuplicateCursorSchema, CrmDuplicatePageSchema } from "./duplicate-contracts";

const at = z.string().datetime({ precision: 3 });
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const plain = (maximum: number) => z.string().trim().min(1).max(maximum).regex(/^[^\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]+$/);
const terms = z.array(plain(80)).max(10);
export const CrmAcquisitionTargetSchema = z.object({
  kind: z.enum(["organization", "person", "either"]), industries: terms, regions: terms, sizes: terms,
  needTerms: terms, contactRoles: terms, excludeTerms: terms
}).strict();
export const CRM_ACQUISITION_SCORE_CRITERIA = ["verified_identity", "verified_need", "contact_point", "named_contact", "industry_match",
  "region_match", "size_match", "need_match", "role_match"] as const;
export const CrmAcquisitionScoringSchema = z.object({ version: z.literal(1), threshold: z.number().int().min(1).max(100),
  rules: z.array(z.object({ criterion: z.enum(CRM_ACQUISITION_SCORE_CRITERIA), weight: z.number().int().min(1).max(100) }).strict()).min(1).max(9)
}).strict();
export type CrmAcquisitionScoring = z.infer<typeof CrmAcquisitionScoringSchema>;
export const CrmAcquisitionDefinitionSchema = z.object({
  name: plain(100), source: z.literal("service_api"), target: CrmAcquisitionTargetSchema,
  candidateLimit: z.number().int().min(1).max(1000), reportLimit: z.number().int().min(1).max(5000), expiresAt: at,
  scoring: CrmAcquisitionScoringSchema.optional()
}).strict();
export type CrmAcquisitionDefinition = z.infer<typeof CrmAcquisitionDefinitionSchema>;
export const CrmAcquisitionPlanStateSchema = z.enum(["draft", "published", "running", "paused", "completed", "archived"]);
export const CrmAcquisitionPublicationSchema = z.object({
  planId: CrmIdSchema, version: CrmRevisionSchema, definition: CrmAcquisitionDefinitionSchema,
  definitionHash: hash, delegationHash: hash, at, publishedBy: CrmMemberIdSchema
}).strict();
export type CrmAcquisitionPublication = z.infer<typeof CrmAcquisitionPublicationSchema>;
export const CrmAcquisitionPlanSchema = z.object({
  id: CrmIdSchema, ownerId: CrmMemberIdSchema, revision: CrmRevisionSchema, state: CrmAcquisitionPlanStateSchema,
  draft: CrmAcquisitionDefinitionSchema, draftHash: hash, publication: CrmAcquisitionPublicationSchema.nullable(),
  candidateCount: z.number().int().min(0).max(1000), reportCount: z.number().int().min(0).max(5000), createdAt: at, updatedAt: at,
  admissionsStarted: z.literal(true).optional(), discoveryStarted: z.literal(true).optional()
}).strict();
export type CrmAcquisitionPlan = z.infer<typeof CrmAcquisitionPlanSchema>;
const original = z.object({ operationId: CrmIdSchema }).strict();
const command = original.extend({ expectedRevision: CrmRevisionSchema, reason: plain(240) }).strict();
export const CreateCrmAcquisitionPlanSchema = original.extend({ definition: CrmAcquisitionDefinitionSchema }).strict();
export const SaveCrmAcquisitionPlanSchema = command.extend({ definition: CrmAcquisitionDefinitionSchema }).strict();
export const PublishCrmAcquisitionPlanSchema = command.extend({ draftHash: hash }).strict();
export const ControlCrmAcquisitionPlanSchema = command.extend({ action: z.enum(["pause", "complete", "archive"]) }).strict();
export const CrmAcquisitionCursorSchema = z.object({ id: CrmIdSchema, createdAt: at }).strict();
export const CrmAcquisitionPlanQuerySchema = z.object({ state: CrmAcquisitionPlanStateSchema.optional(),
  before: CrmAcquisitionCursorSchema.optional(), limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmAcquisitionAvailabilitySchema = z.object({ passiveApi: z.enum(["configured", "unavailable"]),
  activeDiscovery: z.enum(["configured", "unavailable"]), candidateVerification: z.boolean().default(false), duplicateReview: z.boolean().default(false),
  candidateScoring: z.boolean().default(false), candidateAdmission: z.boolean().default(false) }).strict();
export const CrmAcquisitionPlanPageSchema = z.object({ rows: z.array(CrmAcquisitionPlanSchema).max(30),
  next: CrmAcquisitionCursorSchema.nullable(), availability: CrmAcquisitionAvailabilitySchema }).strict();
export const CrmAcquisitionPlanDetailSchema = z.object({ plan: CrmAcquisitionPlanSchema, availability: CrmAcquisitionAvailabilitySchema }).strict();
export const CrmAcquisitionPublicationQuerySchema = z.object({ before: CrmRevisionSchema.optional(), limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmAcquisitionPublicationPageSchema = z.object({ rows: z.array(CrmAcquisitionPublicationSchema).max(30), next: CrmRevisionSchema.nullable() }).strict();

const evidence = <T extends z.ZodTypeAny>(value: T) => z.object({ value, obtainedAt: at,
  verification: z.enum(["unverified", "source_verified"]), evidenceRef: plain(240) }).strict();
export const CrmAcquisitionFieldsSchema = z.object({
  name: evidence(plain(160)), kind: evidence(z.enum(["organization", "person", "unknown"])).optional(),
  industry: evidence(plain(80)).optional(), region: evidence(plain(80)).optional(), size: evidence(plain(80)).optional(),
  demand: evidence(plain(1000)).optional(), contactName: evidence(plain(160)).optional(), contactRole: evidence(plain(80)).optional(),
  email: evidence(z.string().trim().email().max(254)).optional(), phone: evidence(z.string().regex(/^\+[1-9][0-9]{6,14}$(?![\s\S])/)).optional()
}).strict();
export type CrmAcquisitionFields = z.infer<typeof CrmAcquisitionFieldsSchema>;
export const CRM_ACQUISITION_VALUE_FIELDS = ["name", "kind", "industry", "region", "size", "demand", "contactName", "contactRole", "email", "phone"] as const;
const fieldName = z.enum(CRM_ACQUISITION_VALUE_FIELDS);
export const CrmAcquisitionVerifiedFieldsSchema = z.object({
  name: plain(160), kind: z.enum(["organization", "person"]), demand: plain(1000),
  industry: plain(80).nullable(), region: plain(80).nullable(), size: plain(80).nullable(),
  contactName: plain(160).nullable(), contactRole: plain(80).nullable(),
  email: z.string().trim().email().max(254).nullable(), phone: z.string().regex(/^\+[1-9][0-9]{6,14}$(?![\s\S])/).nullable()
}).strict();
export type CrmAcquisitionVerifiedFields = z.infer<typeof CrmAcquisitionVerifiedFieldsSchema>;
export const CrmAcquisitionVerificationSchema = z.object({ reportId: CrmIdSchema, reportHash: hash,
  publishedVersion: CrmRevisionSchema, fields: CrmAcquisitionVerifiedFieldsSchema, fieldsHash: hash,
  overrides: z.array(fieldName).max(CRM_ACQUISITION_VALUE_FIELDS.length), reason: plain(240), verifiedBy: CrmMemberIdSchema, at }).strict();
export type CrmAcquisitionVerification = z.infer<typeof CrmAcquisitionVerificationSchema>;
export const VerifyCrmAcquisitionCandidateSchema = command.extend({ reportId: CrmIdSchema, fields: CrmAcquisitionVerifiedFieldsSchema }).strict();
export const ScoreCrmAcquisitionCandidateSchema = original.extend({ expectedRevision: CrmRevisionSchema }).strict();
export const CrmAcquisitionScoreSchema = z.object({ publishedVersion: CrmRevisionSchema, ruleVersion: z.literal(1), ruleHash: hash,
  verificationHash: hash, points: z.number().int().min(0).max(100), maximum: z.number().int().min(1).max(100),
  threshold: z.number().int().min(1).max(100), eligible: z.boolean(),
  reasons: z.array(z.object({ criterion: z.enum(CRM_ACQUISITION_SCORE_CRITERIA), weight: z.number().int().min(1).max(100),
    awarded: z.number().int().min(0).max(100), reason: z.enum(["matched", "missing", "no_target_terms", "outside_target"]) }).strict()).min(1).max(9),
  calculatedBy: CrmMemberIdSchema, at }).strict();
export type CrmAcquisitionScore = z.infer<typeof CrmAcquisitionScoreSchema>;
export const ReceiveCrmAcquisitionCandidateSchema = z.object({
  planId: CrmIdSchema, publishedVersion: CrmRevisionSchema, sourceEventId: plain(191), externalId: plain(191), observedAt: at,
  fields: CrmAcquisitionFieldsSchema
}).strict();
export type CrmAcquisitionReportInput = z.infer<typeof ReceiveCrmAcquisitionCandidateSchema>;
export const CrmAcquisitionAssessmentSchema = z.object({ match: z.enum(["matched", "incomplete", "excluded"]),
  reasons: z.array(z.object({ field: z.enum(["kind", "industry", "region", "size", "demand", "contactRole", "exclusion"]),
    reason: z.enum(["missing", "outside_target", "excluded_term"]) }).strict()).max(8) }).strict();
export type CrmAcquisitionAssessment = z.infer<typeof CrmAcquisitionAssessmentSchema>;
export const CrmAcquisitionCandidateStateSchema = z.enum(["needs_verification", "excluded", "requires_review", "verified", "ready", "pending_assignment", "admitted"]);
export const CrmAcquisitionCandidateSchema = z.object({
  id: CrmIdSchema, ownerId: CrmMemberIdSchema, planId: CrmIdSchema, publishedVersion: CrmRevisionSchema,
  revision: CrmRevisionSchema, state: CrmAcquisitionCandidateStateSchema, externalId: plain(191),
  source: CrmOutreachFeedbackServiceSourceSchema,
  initialReportId: CrmIdSchema, latestReportId: CrmIdSchema, initialFields: CrmAcquisitionFieldsSchema,
  assessment: CrmAcquisitionAssessmentSchema, reportCount: z.number().int().min(1).max(100),
  review: z.object({ action: z.enum(["exclude", "hold"]), reason: plain(240), actorId: CrmMemberIdSchema, at }).strict().nullable(),
  verification: CrmAcquisitionVerificationSchema.optional(), sourceConflicts: z.array(fieldName).max(CRM_ACQUISITION_VALUE_FIELDS.length).optional(),
  score: CrmAcquisitionScoreSchema.optional(),
  admissionRevision: CrmRevisionSchema.optional(),
  createdAt: at, updatedAt: at
}).strict();
export type CrmAcquisitionCandidate = z.infer<typeof CrmAcquisitionCandidateSchema>;
export const CrmAcquisitionIngressReceiptSchema = z.object({
  reportId: CrmIdSchema, planId: CrmIdSchema, status: z.enum(["candidate_recorded", "duplicate_source"]),
  candidateId: CrmIdSchema.nullable(), candidateRevision: CrmRevisionSchema.nullable()
}).strict();
export type CrmAcquisitionIngressReceipt = z.infer<typeof CrmAcquisitionIngressReceiptSchema>;
export const CrmAcquisitionReportSchema = z.object({
  id: CrmIdSchema, source: CrmOutreachFeedbackServiceSourceSchema, input: ReceiveCrmAcquisitionCandidateSchema,
  recordedAt: at, receipt: CrmAcquisitionIngressReceiptSchema
}).strict();
export type CrmAcquisitionReport = z.infer<typeof CrmAcquisitionReportSchema>;
export const ReviewCrmAcquisitionCandidateSchema = command.extend({ action: z.enum(["exclude", "hold"]) }).strict();
export const CrmAcquisitionCandidateQuerySchema = z.object({ state: CrmAcquisitionCandidateStateSchema.optional(),
  before: CrmAcquisitionCursorSchema.optional(), limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmAcquisitionCandidatePageSchema = z.object({ rows: z.array(CrmAcquisitionCandidateSchema).max(30), next: CrmAcquisitionCursorSchema.nullable() }).strict();
export const CrmAcquisitionReportQuerySchema = z.object({ before: CrmAcquisitionCursorSchema.optional(), limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmAcquisitionReportPageSchema = z.object({ rows: z.array(CrmAcquisitionReportSchema).max(30), next: CrmAcquisitionCursorSchema.nullable() }).strict();
export const CrmAcquisitionDuplicateQuerySchema = z.object({ expectedRevision: CrmRevisionSchema,
  after: CrmDuplicateCursorSchema.optional(), limit: z.number().int().min(1).max(30).default(20) }).strict();
export const CrmAcquisitionDuplicatePageSchema = z.object({ candidateId: CrmIdSchema, candidateRevision: CrmRevisionSchema,
  verificationHash: hash, page: CrmDuplicatePageSchema }).strict();
export const CrmAcquisitionReceiptSchema = z.object({ operationId: CrmIdSchema, planId: CrmIdSchema,
  candidateId: CrmIdSchema.nullable(), revision: CrmRevisionSchema,
  action: z.enum(["created", "saved", "published", "paused", "completed", "archived", "excluded", "held", "verified", "scored", "assignment_queued", "admitted", "admission_cancelled",
    "discovery_scheduled", "discovery_paused", "discovery_resumed", "discovery_stopped", "discovery_discarded"]),
  leadId: CrmIdSchema.optional(), taskId: CrmIdSchema.optional(), discoveryId: CrmIdSchema.optional() }).strict();
export type CrmAcquisitionReceipt = z.infer<typeof CrmAcquisitionReceiptSchema>;
export const CrmAcquisitionReceiptLookupSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("recorded"), receipt: CrmAcquisitionReceiptSchema }).strict(),
  z.object({ status: z.literal("unavailable") }).strict()
]);
export const CRM_ACQUISITION_PERMISSIONS = [
  { resource: "acquisition", action: "read", name: "读取本人获客计划、原来源候选与收据" },
  { resource: "acquisition", action: "manage", name: "维护本人获客计划草稿" },
  { resource: "acquisition", action: "publish", name: "明确发布本人有限获客计划版本" },
  { resource: "acquisition", action: "receive", name: "委托原服务在选定计划内接纳来源候选" },
  { resource: "acquisition", action: "review", name: "将本人来源候选排除或交人工核实" },
  { resource: "acquisition", action: "verify", name: "按原报告核定本人候选资料，保留人工修正依据" },
  { resource: "acquisition", action: "score", name: "按已发布规则计算本人已核定候选，评分不授联系许可" },
  { resource: "acquisition", action: "admit", name: "沿原线索/联系点/待办命令接纳本人合格候选或保留待分配" },
  { resource: "acquisition", action: "discover", name: "明确排期并委托登记来源发现本人获客计划的候选" },
  { resource: "acquisition", action: "control", name: "暂停、完成或归档本人获客计划" }
] as const;
export const CRM_ACQUISITION_SERVICE_FIELDS = ["publishedVersion", "sourceEventId", "externalId", "observedAt",
  "name", "kind", "industry", "region", "size", "demand", "contactName", "contactRole", "email", "phone"] as const;
export const CRM_ACQUISITION_SERVICE_HTTP = [{ operation: "acquisition.candidate", version: 1,
  body: ReceiveCrmAcquisitionCandidateSchema, response: CrmAcquisitionIngressReceiptSchema }] as const;
