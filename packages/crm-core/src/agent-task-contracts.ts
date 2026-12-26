/** CRM 研究与续租任务合同。交办登记、人工决定和已核实的 CRM 业务收据分别投影。 */
import { z } from "zod";
import { AI_ERROR_CODES, AI_TASK_STATUSES_DRAFT } from "@rental-os/platform-contracts/ai-task";
import { AI_TASK_DELIVERY_KINDS, type AiTaskAttentionKind } from "@rental-os/platform-contracts";
import { isAiTaskPlanObservation, type AiTaskPlanObservationDraft } from "@rental-os/platform-contracts/ai-task-plan";
import { isAiTaskGoalVerification, type AiTaskGoalVerificationDraft } from "@rental-os/platform-contracts/ai-goal-verification";
import { isAiGatewayModelObservation, type AiGatewayModelObservationDraft } from "@rental-os/platform-contracts/ai-gateway";
import { AI_COLLABORATION_ROLES } from "@rental-os/platform-contracts/ai-collaboration";
import { CreateCrmCustomerTaskSchema, CrmCustomerTaskReceiptSchema } from "./customer-task-contracts";
import { CrmCustomerNameSchema, CrmCustomerSchema, CrmRenewalCheckSchema, CrmRenewalReviewSchema, CrmRenewalSelectionSchema } from "./customer-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CRM_AI_RESEARCH_SCENE } from "./ai-research-contracts";

export const CrmAgentResearchTaskRequestSchema = z.object({ goalId: CrmIdSchema,
  expectedRevision: CrmRevisionSchema.max(4294967295), expectedPlanVersion: CrmRevisionSchema.max(4294967295) }).strict();
export type CrmAgentResearchTaskRequest = z.infer<typeof CrmAgentResearchTaskRequestSchema>;
export function crmAgentResearchTaskCommand(tenantId: string, ownerId: string, raw: unknown) {
  const request = CrmAgentResearchTaskRequestSchema.parse(raw);
  return { creationKey: "crm.research." + requestFingerprint([tenantId, ownerId, request]), sceneCode: CRM_AI_RESEARCH_SCENE.code,
    inputRef: "crm-goal:" + request.goalId + ":" + request.expectedRevision + ":" + request.expectedPlanVersion };
}
export function parseCrmAgentResearchTaskReference(sceneCode: string, inputRef: string) {
  if (sceneCode !== CRM_AI_RESEARCH_SCENE.code) throw Error("crm_agent_research_scene_mismatch");
  const match = /^crm-goal:([A-Za-z0-9_-]{1,36}):([1-9][0-9]{0,9}):([1-9][0-9]{0,9})$(?![\s\S])/.exec(inputRef);
  if (!match) throw Error("crm_agent_research_input_mismatch");
  return CrmAgentResearchTaskRequestSchema.parse({ goalId: match[1], expectedRevision: Number(match[2]), expectedPlanVersion: Number(match[3]) });
}
export const CrmAgentResearchTaskLinkSchema = z.object({ goalId: CrmIdSchema, goalRevision: CrmRevisionSchema.max(4294967295),
  planVersion: CrmRevisionSchema.max(4294967295), creationKey: z.string().regex(/^crm\.research\.[a-f0-9]{64}$(?![\s\S])/),
  taskId: z.string().uuid(), runId: z.string().uuid() }).strict();
export type CrmAgentResearchTaskLink = z.infer<typeof CrmAgentResearchTaskLinkSchema>;

/** 原工作台只返回本人任务、计划角色和已核对的最小收据。正文需单独核对全部来源。 */
export const CRM_RENEWAL_SCENE = Object.freeze({ code: "crm-customer-renewal", version: "1" });
export const CrmRenewalPlanSchema = z.custom<AiTaskPlanObservationDraft>(value => {
  const task = (value as AiTaskPlanObservationDraft | undefined)?.task;
  return task?.sceneCode === CRM_RENEWAL_SCENE.code && task.sceneVersion === CRM_RENEWAL_SCENE.version
    && CrmIdSchema.safeParse(task.taskId).success && isAiTaskPlanObservation(value, task.taskId);
});
export const CrmRenewalVerificationSchema = z.custom<AiTaskGoalVerificationDraft>(value => {
  const plans = (value as AiTaskGoalVerificationDraft | undefined)?.plans;
  return plans !== undefined && CrmRenewalPlanSchema.safeParse(plans).success && isAiTaskGoalVerification(value, plans.task.taskId);
});
const taskStatus = z.enum(AI_TASK_STATUSES_DRAFT);
const timestamp = z.string().datetime({ precision: 3 });
const payloadHash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const policyVersion = z.number().int().min(0).max(2147483646);
const renewalRoute = z.object({ routeRef: z.string().min(1).max(128), routeRevision: CrmRevisionSchema,
  model: z.string().min(1).max(256) }).strict();
const knowledgeId = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const knowledgeLocator = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("page"), page: z.number().int().min(1).max(100000), paragraph: z.number().int().min(1).max(100000) }).strict(),
  z.object({ kind: z.literal("section"), sectionId: knowledgeId, paragraph: z.number().int().min(1).max(100000) }).strict(),
]);
export const CrmRenewalKnowledgeRefSchema = z.object({
  kind: z.literal("document"),
  documentId: knowledgeId,
  documentVersion: knowledgeId,
  chunkId: knowledgeId,
  scope: z.object({ kind: z.literal("workspace"), tenantId: knowledgeId, workspaceId: knowledgeId }).strict(),
  aclRevision: CrmRevisionSchema,
  locator: knowledgeLocator,
}).strict();
export type CrmRenewalKnowledgeRef = z.infer<typeof CrmRenewalKnowledgeRefSchema>;
export const CrmRenewalKnowledgeQuerySchema = z.object({
  workspaceId: knowledgeId.optional(),
  after: knowledgeId.optional(),
  afterChunk: CrmRenewalKnowledgeRefSchema.optional(),
}).strict();
export const CrmRenewalKnowledgeCatalogSchema = z.object({
  readWindow: z.object({ checkedAt: timestamp, visibleUntil: timestamp }).strict().optional(),
  workspaces: z.array(z.object({ id: knowledgeId, name: z.string().min(1).max(256) }).strict()).max(50),
  selectedWorkspaceId: knowledgeId.nullable(),
  items: z.array(z.object({ title: z.string().min(1).max(256), source: CrmRenewalKnowledgeRefSchema }).strict()).max(60),
  nextAfter: knowledgeId.nullable(),
  nextChunk: CrmRenewalKnowledgeRefSchema.optional(),
  partial: z.boolean().optional(),
  truncated: z.boolean(),
  unavailable: z.boolean(),
}).strict();
export type CrmRenewalKnowledgeCatalog = z.infer<typeof CrmRenewalKnowledgeCatalogSchema>;
// 只收窄已注册的跟进模板。工具、审批方式和模型连接均由宿主绑定。
export const CrmRenewalPolicyLimitsSchema = z.object({ customerAnalysis: z.boolean(), rentalAnalysis: z.boolean(),
  policyKnowledge: z.boolean(), allowSupplements: z.boolean().optional(),
  wallMinutes: z.number().int().min(1).max(1440), queueSeconds: z.number().int().min(1).max(3600),
  tenantConcurrency: z.number().int().min(1).max(64), outputTokens: z.number().int().min(1).max(32768),
  contextBytes: z.number().int().min(1).max(1048576), activeSeconds: z.number().int().min(1).max(21600),
  outputBytes: z.number().int().min(1).max(4194304) }).strict();
export const CrmRenewalPolicySchema = z.object({ revision: policyVersion, enabled: z.boolean(), expiresAt: timestamp.nullable(),
  limits: CrmRenewalPolicyLimitsSchema.nullable(), route: renewalRoute.nullable(), routeCurrent: z.boolean(),
  currentTime: timestamp }).strict();
export const CrmRenewalPolicyChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("enable"), expectedRevision: policyVersion, expiresAt: timestamp,
    route: renewalRoute, limits: CrmRenewalPolicyLimitsSchema }).strict(),
  z.object({ action: z.literal("disable"), expectedRevision: CrmRevisionSchema }).strict(),
]);
export const CrmRenewalPolicyReceiptSchema = z.object({ revision: CrmRevisionSchema, replayed: z.boolean() }).strict();
export type CrmRenewalPolicy = z.infer<typeof CrmRenewalPolicySchema>;
const operationCount = z.number().int().nonnegative().safe();
export const CrmRenewalOperationsSchema = z.object({ checkedAt: timestamp, total: operationCount,
  queued: operationCount, running: operationCount, awaitingInput: operationCount, awaitingConfirmation: operationCount,
  awaitingExternal: operationCount, stopping: operationCount, cancelled: operationCount, succeeded: operationCount,
  partial: operationCount, failed: operationCount, failedSpecialists: operationCount,
  gatewayHeld: operationCount, gatewayPending: operationCount, resourceHeld: operationCount, resourcePending: operationCount,
  watch: z.object({ state: z.enum(["not_installed", "disabled", "starting", "observed", "unavailable", "stopped"]),
    lastScanAt: timestamp.nullable() }).strict() }).strict();
export type CrmRenewalPolicyChange = z.infer<typeof CrmRenewalPolicyChangeSchema>;
export const CrmRenewalPreparationSchema = CrmRenewalCheckSchema.required({ configuration: true }).extend({
  customerId: CrmIdSchema, goal: z.string().trim().min(1).max(4000).regex(/^[^\u0000]+$/),
  mode: z.enum(["single", "multi"]),
  /** 省略时沿用企业给本次资料开放的岗位。成员只能缩小专业分工。 */
  specialists: z.array(z.enum(AI_COLLABORATION_ROLES).exclude(["coordinator"])).min(1).max(3).optional(),
  knowledge: z.array(CrmRenewalKnowledgeRefSchema).max(6).optional(),
});
export type CrmRenewalPreparation = z.infer<typeof CrmRenewalPreparationSchema>;
export const CrmRenewalAssignmentSchema = CrmRenewalPreparationSchema.extend({ operationId: CrmIdSchema, reviewedHash: payloadHash });
export type CrmRenewalAssignment = z.infer<typeof CrmRenewalAssignmentSchema>;
const modelLimit = z.discriminatedUnion("unit", [
  z.object({ unit: z.literal("tokens"), value: z.number().int().safe().nonnegative() }).strict(),
  z.object({ unit: z.literal("calls"), value: z.number().int().safe().nonnegative() }).strict(),
  z.object({ unit: z.literal("money"), amount: z.string().regex(/^(0|[1-9][0-9]{0,17})\.[0-9]{6}$/),
    currency: z.string().regex(/^[A-Z]{3}$/), scale: z.literal(6) }).strict(),
]);
const knowledgeReferences = z.array(z.object({ documentId: z.string().min(1).max(191), documentVersion: z.string().min(1).max(191),
  chunkId: z.string().min(1).max(191), workspaceId: knowledgeId.optional(), locator: knowledgeLocator.optional(),
  excerpt: z.string().min(1).max(2000).optional() }).strict()).max(6);
export const CrmRenewalPreparationReviewSchema = z.object({
  reviewedHash: payloadHash, mode: CrmRenewalPreparationSchema.shape.mode,
  visibleUntil: timestamp.optional(),
  supplementsPerRole: z.literal(1).optional(),
  knowledge: knowledgeReferences.optional(),
  organizationModel: renewalRoute.omit({ routeRef: true }).optional(),
  roles: z.array(z.enum(AI_COLLABORATION_ROLES)).min(1).max(4),
  policyRevision: CrmRevisionSchema, policyExpiresAt: timestamp, checkedAt: timestamp,
  maxWallMs: CrmRevisionSchema, maxQueueMs: CrmRevisionSchema, modelLimit,
  resources: z.object({ steps: CrmRevisionSchema, calls: CrmRevisionSchema, active_ms: CrmRevisionSchema,
    output_bytes: CrmRevisionSchema }).strict(),
}).strict();
export type CrmRenewalPreparationReview = z.infer<typeof CrmRenewalPreparationReviewSchema>;
export function matchesCrmRenewalRoles(command: Pick<CrmRenewalPreparation, "mode" | "specialists" | "knowledge">,
  review: Pick<CrmRenewalPreparationReview, "mode" | "roles">) {
  const { roles } = review;
  if (review.mode !== command.mode || roles[0] !== "coordinator" || new Set(roles).size !== roles.length) return false;
  if (command.mode === "single") return roles.length === 1 && !command.specialists;
  if (roles.length < 2 || roles.includes("policy_knowledge") && !command.knowledge?.length) return false;
  const selected = command.specialists;
  return !selected || selected.length === roles.length - 1 && new Set(selected).size === selected.length
    && selected.every(role => roles.includes(role));
}
export const CrmRenewalBasisSchema = z.object({ taskId: CrmIdSchema, customerName: CrmCustomerNameSchema,
  operationId: CrmIdSchema,
  goal: CrmRenewalPreparationSchema.shape.goal, selection: CrmRenewalSelectionSchema, orders: CrmRenewalReviewSchema,
  knowledge: knowledgeReferences.optional(),
  limits: CrmRenewalPreparationReviewSchema, visibleUntil: timestamp, needsReauthorization: z.boolean().optional() }).strict();
// 单独核对已请求停止、还没开始下一步的原运行。空步骤也必须绑定成员看到的运行修订。
const interruptedStop = z.object({ participantTaskId: CrmIdSchema, participantRevision: CrmRevisionSchema,
  runId: CrmIdSchema, runRevision: CrmRevisionSchema, stepId: CrmIdSchema.nullable() }).strict();
export const CrmRenewalStopSchema = z.object({ expectedRevision: CrmRevisionSchema, settle: interruptedStop.optional() }).strict();
export const CrmRenewalStopReceiptSchema = z.object({ taskId: CrmIdSchema, revision: CrmRevisionSchema,
  cancellationRequested: z.literal(true) }).strict();
const controlVersion = z.object({ expectedRevision: CrmRevisionSchema,
  expectedControlRevision: z.number().int().min(0).max(2147483646) }).strict();
export const CrmRenewalControlSchema = controlVersion.extend({ action: z.enum(["pause", "human_takeover", "resume"]) });
export const CrmRenewalControlReceiptSchema = z.object({ taskId: CrmIdSchema, revision: CrmRevisionSchema,
  state: z.enum(["active", "paused", "taken_over_by_human"]) }).strict();
export const CrmRenewalManualSchema = controlVersion.extend({ customerId: CrmIdSchema, reviewedHash: payloadHash,
  command: CreateCrmCustomerTaskSchema });
export const CrmRenewalManualReceiptSchema = CrmCustomerTaskReceiptSchema.extend({ action: z.literal("created") });
export const CrmRenewalAssignmentReceiptSchema = z.object({ operationId: CrmIdSchema, taskId: CrmIdSchema,
  mode: CrmRenewalAssignmentSchema.shape.mode, expiresAt: timestamp }).strict();
export const CrmRenewalAssignmentLookupSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("registered"), receipt: CrmRenewalAssignmentReceiptSchema }).strict(),
  z.object({ state: z.literal("unknown") }).strict(),
]);
const proposal = z.object({ proposalId: CrmIdSchema, proposalRevision: CrmRevisionSchema, reviewedPayloadHash: payloadHash }).strict();
const taskVersion = z.object({ expectedRevision: CrmRevisionSchema, taskRevision: CrmRevisionSchema }).strict();
const followup = CreateCrmCustomerTaskSchema.omit({ operationId: true });
export const CrmRenewalDraftVersionSchema = z.object({ revision: CrmRevisionSchema.max(2147483647), fingerprint: payloadHash }).strict();
const draftFields = followup.partial({ dueAt: true });
export const CrmRenewalFollowupDraftSchema = CrmRenewalDraftVersionSchema.extend({ fields: draftFields, savedAt: timestamp });
export type CrmRenewalFollowupDraft = z.infer<typeof CrmRenewalFollowupDraftSchema>;
const drafts = z.array(CrmRenewalFollowupDraftSchema).max(2);
export const CrmRenewalDraftHistorySchema = z.object({ taskId: CrmIdSchema, resultId: CrmIdSchema,
  latestRevision: CrmRenewalDraftVersionSchema.shape.revision, drafts: drafts.min(1),
  checkedAt: timestamp, visibleUntil: timestamp }).strict();
const analysisVersion = taskVersion.extend({ resultId: CrmIdSchema, contentHash: payloadHash });
export const CrmRenewalSettlementSchema = taskVersion.extend({ action: z.literal("reconcile"), participantTaskId: CrmIdSchema,
  participantRevision: CrmRevisionSchema, runId: CrmIdSchema, stepId: CrmIdSchema });
export const CrmRenewalProgressSchema = z.discriminatedUnion("action", [
  taskVersion.extend({ action: z.literal("analyze") }),
  taskVersion.extend({ action: z.literal("specialists") }),
  taskVersion.extend({ action: z.literal("supplement"), participantTaskId: CrmIdSchema, resultId: CrmIdSchema }),
  CrmRenewalSettlementSchema.extend({ approval: proposal.extend({ runRevision: CrmRevisionSchema }).optional() }),
  analysisVersion.extend({ action: z.literal("save_draft"), base: CrmRenewalDraftVersionSchema.nullable(), fields: draftFields }),
  analysisVersion.extend({ action: z.literal("propose"), draft: CrmRenewalDraftVersionSchema.optional(), command: followup }),
  taskVersion.extend({ action: z.literal("execute"), ...proposal.shape }),
  taskVersion.extend({ action: z.literal("reauthorize"), reviewedHash: payloadHash }),
]);
export type CrmRenewalProgress = z.infer<typeof CrmRenewalProgressSchema>;
export const CrmRenewalProgressReceiptSchema = z.discriminatedUnion("state", [
  z.object({ taskId: CrmIdSchema, state: z.enum(["read_original", "awaiting_approval", "reauthorized"]) }).strict(),
  z.object({ taskId: CrmIdSchema, state: z.literal("draft_saved"), resultId: CrmIdSchema,
    contentHash: payloadHash, draft: CrmRenewalFollowupDraftSchema }).strict(),
]);
const actualModel = z.custom<AiGatewayModelObservationDraft>(isAiGatewayModelObservation).optional();
const renewalAnalyses = z.array(z.object({ role: z.enum(["customer_analysis", "rental_analysis", "policy_knowledge"]),
  actualModel,
  roleVersion: CrmRevisionSchema, generation: z.union([z.literal(1), z.literal(2)]), resultId: CrmIdSchema,
  planRevision: CrmRevisionSchema, generatedAt: timestamp, text: z.string().min(1).max(128000) }).strict()).max(6);
// 单独核对专业成果时只返回该岗位的原依据，不随任务列表返回正文。
const participantResult = renewalAnalyses.element.extend({ taskId: CrmIdSchema, participantTaskId: CrmIdSchema,
  collaborationRevision: CrmRevisionSchema, runId: CrmIdSchema, stepId: CrmIdSchema, actualModel: actualModel.unwrap(),
  checkedAt: timestamp, visibleUntil: timestamp });
export const CrmRenewalParticipantResultSchema = z.discriminatedUnion("role", [
  participantResult.extend({ role: z.literal("customer_analysis"),
    customer: CrmCustomerSchema.pick({ id: true, kind: true, lifecycle: true, revision: true }) }),
  participantResult.extend({ role: z.literal("rental_analysis"), orders: CrmRenewalReviewSchema, selection: CrmRenewalSelectionSchema }),
  participantResult.extend({ role: z.literal("policy_knowledge"), knowledge: knowledgeReferences.min(1) }),
]);
export const CrmRenewalResultSchema = z.object({ taskId: CrmIdSchema, resultId: CrmIdSchema, contentHash: payloadHash,
  drafts: drafts.optional(),
  actualModel,
  recommendation: z.string().min(1).max(128000), generatedAt: timestamp, checkedAt: timestamp, visibleUntil: timestamp,
  selection: CrmRenewalSelectionSchema, knowledge: knowledgeReferences, analyses: renewalAnalyses,
  sources: CrmRenewalReviewSchema, customerName: CrmCustomerNameSchema, goal: CrmRenewalPreparationSchema.shape.goal }).strict();
const decision = proposal.extend({ decision: z.enum(["approved", "rejected"]) });
// 控制、续签可能只推进协作修订。提交须绑定审阅时的修订，原决定和只读凭据仍按原提案定位。
export const CrmRenewalDecisionSchema = decision.extend({ expectedRevision: CrmRevisionSchema });
export const CrmRenewalDecisionReceiptSchema = decision.extend({ taskId: CrmIdSchema, decidedAt: timestamp });
export const CrmRenewalApprovalReviewSchema = proposal.extend({ taskId: CrmIdSchema, planRevision: CrmRevisionSchema,
  collaborationRevision: CrmRevisionSchema,
  drafts: drafts.optional(),
  approvalState: z.enum(["pending", "approved"]),
  actualModel,
  ownerId: CrmMemberIdSchema, customerName: CrmCustomerNameSchema, command: CreateCrmCustomerTaskSchema,
  orders: CrmRenewalReviewSchema, selection: CrmRenewalSelectionSchema, resultId: CrmIdSchema,
  recommendation: z.string().min(1).max(128000),
  knowledge: knowledgeReferences, analyses: renewalAnalyses,
  expiresAt: timestamp, checkedAt: timestamp, visibleUntil: timestamp });
const resourceUsage = z.array(z.object({ resource: z.enum(["steps", "calls", "active_ms", "output_bytes"]),
  limit: CrmRevisionSchema, consumed: z.number().int().nonnegative().safe(), reserved: z.number().int().nonnegative().safe(),
  pending: z.number().int().nonnegative().safe(), remaining: z.number().int().nonnegative().safe() }).strict()).length(4);
export const CrmRenewalTaskRecordSchema = z.object({
  taskId: CrmIdSchema, revision: CrmRevisionSchema, status: taskStatus, updatedAt: timestamp,
  shareUntil: timestamp.optional(),
  planCursor: z.string().regex(/^(0|[1-9][0-9]{0,19})$/).optional(),
  role: z.enum(AI_COLLABORATION_ROLES), mode: z.enum(["single", "multi"]), planRevision: z.number().int().min(0).max(8),
  supplementsPerRole: z.literal(1).optional(),
  expiresAt: timestamp, collaborationRevision: CrmRevisionSchema, cancellationRequested: z.boolean(),
  settlement: z.enum(["unverified", "pending", "settled"]), hasAnalysis: z.boolean().optional(),
  grantState: z.enum(["current", "renewal_required", "unavailable"]).optional(),
  modelUsage: z.object({ limit: modelLimit, consumed: modelLimit, reserved: modelLimit,
    reportedUsage: z.object({ settledCalls: z.number().int().positive().max(256), inputTokens: z.number().int().nonnegative().safe(),
      outputTokens: z.number().int().nonnegative().safe() }).strict().optional(),
    pending: modelLimit, remaining: modelLimit, professionalRemaining: modelLimit.optional(),
    reservationsRemaining: z.number().int().min(0).max(256).optional() }).strict().nullable(),
  resourceUsage: resourceUsage.nullable().optional(),
  roleUsage: z.object({ professional: resourceUsage, roles: z.array(z.object({ role: z.enum(AI_COLLABORATION_ROLES),
    resources: resourceUsage }).strict()).min(1).max(4) }).strict().optional(),
  control: z.object({ state: CrmRenewalControlReceiptSchema.shape.state, revision: z.number().int().nonnegative(),
    manualSaved: z.boolean(), executionSettled: z.boolean().optional() }).strict(),
  participants: z.array(z.object({ role: z.enum(AI_COLLABORATION_ROLES), roleVersion: CrmRevisionSchema,
    generation: z.union([z.literal(1), z.literal(2)]),
    taskId: CrmIdSchema.optional(), runId: CrmIdSchema.optional(), stepId: CrmIdSchema.optional(),
    dispatched: z.boolean().optional(), inProgress: z.boolean().optional(), needsReconciliation: z.boolean().optional(),
    queueDeadline: timestamp.optional(), failureCode: z.enum(AI_ERROR_CODES).optional(),
    reconcileRevision: CrmRevisionSchema.optional(),
    interruptedApprovalRunRevision: CrmRevisionSchema.optional(),
    interruptedStop: interruptedStop.optional(),
    required: z.boolean(), status: taskStatus.nullable() }).strict()).max(7),
  approval: z.object({ proposalId: CrmIdSchema, revision: CrmRevisionSchema, payloadHash, expiresAt: timestamp,
    state: z.enum(["pending", "approved", "rejected", "expired", "closed"]), decidedAt: timestamp.nullable() }).strict().nullable(),
  business: z.discriminatedUnion("state", [
    z.object({ state: z.literal("recorded"), receipt: CrmCustomerTaskReceiptSchema.extend({ action: z.literal("created") }) }).strict(),
    z.object({ state: z.literal("unknown"), reason: z.literal("receipt_unavailable").optional() }).strict(),
    z.object({ state: z.literal("unconfirmed") }).strict(),
  ]),
  checkedAt: timestamp, visibleUntil: timestamp,
}).strict();
export type CrmRenewalTaskRecord = z.infer<typeof CrmRenewalTaskRecordSchema>;

/** 已提交版本的只读核对。审批有效期与当前正文可见期各自独立。 */
export const CrmRenewalApprovalSnapshotQuerySchema = proposal;
export const CrmRenewalApprovalSnapshotSchema = CrmRenewalApprovalReviewSchema.pick({
  taskId: true, ownerId: true, planRevision: true, resultId: true, customerName: true, command: true,
  drafts: true, checkedAt: true, visibleUntil: true,
}).extend({ approval: CrmRenewalTaskRecordSchema.shape.approval.unwrap() });

// 只对照两份已登记的本人交办。运行、审批和原收据各自展示，缺证的时间和用量保留为空。
const elapsed = z.number().int().safe().nonnegative().nullable();
const comparisonItem = CrmRenewalTaskRecordSchema.pick({ taskId: true, revision: true, mode: true, status: true,
  settlement: true, modelUsage: true }).extend({
  outcome: z.enum(["recorded", "unknown", "unconfirmed"]), manualSaved: z.boolean(),
  approval: CrmRenewalTaskRecordSchema.shape.approval.unwrap().shape.state.nullable(),
  roles: z.array(CrmRenewalTaskRecordSchema.shape.participants.element.pick({ role: true, status: true })
    .extend({ generation: z.union([z.literal(1), z.literal(2)]).optional() })).min(1).max(7),
  createdAt: timestamp, firstStartMs: elapsed, approvalWaitMs: elapsed, elapsedMs: elapsed, activeMs: elapsed,
  analysis: CrmRenewalResultSchema.pick({ resultId: true, recommendation: true, actualModel: true }).extend({
    savedVersions: z.number().int().safe().nonnegative().nullable(),
    changedFields: z.array(z.enum(["title", "dueAt", "remindAt"])).max(3).nullable(),
    editHistory: z.object({ fromRevision: CrmRevisionSchema, editedVersions: z.number().int().min(0).max(100),
      fieldChanges: z.number().int().min(0).max(300) }).strict().nullable().optional(),
  }).nullable(),
});
export const CrmRenewalComparisonQuerySchema = z.object({ revision: CrmRevisionSchema,
  otherTaskId: CrmIdSchema, otherRevision: CrmRevisionSchema }).strict();
export const CrmRenewalComparisonSchema = z.object({ original: comparisonItem, other: comparisonItem,
  sources: z.object({ orderCount: z.number().int().min(1).max(10), mappingCoverage: CrmRenewalReviewSchema.shape.mappingCoverage,
    knowledgeCount: z.number().int().min(0).max(6) }).strict().optional(),
  checkedAt: timestamp, visibleUntil: timestamp }).strict();
export type CrmRenewalComparison = z.infer<typeof CrmRenewalComparisonSchema>;
export function matchesCrmRenewalComparison(taskId: string, query: z.infer<typeof CrmRenewalComparisonQuerySchema>,
  { original, other, checkedAt, visibleUntil }: CrmRenewalComparison) {
  return original.taskId === taskId && original.revision === query.revision && other.taskId === query.otherTaskId
    && other.revision === query.otherRevision && original.taskId !== other.taskId && original.mode !== other.mode
    && checkedAt < visibleUntil;
}

/** 人工填表不消耗模型额度。只有本人已接管且原执行已核清才可进入，保存时由原事务再次核权。 */
export function canPrepareCrmRenewalTakeover(task: CrmRenewalTaskRecord) {
  const { control } = task;
  return task.role === "coordinator" && control.state === "taken_over_by_human" && control.revision > 0
    && control.executionSettled === true && !control.manualSaved && !task.cancellationRequested
    && task.business.state === "unconfirmed" && task.approval?.state !== "approved" && task.expiresAt > task.checkedAt
    && ["queued", "waiting_input", "waiting_confirmation"].includes(task.status);
}

type UsageReview = Pick<CrmRenewalTaskRecord, "modelUsage" | "resourceUsage" | "roleUsage"> & {
  participants?: readonly Pick<CrmRenewalTaskRecord["participants"][number], "role" | "required" | "status">[];
};
type BudgetBlocker = "unverified" | "pending" | "reserved" | "exhausted";
export type CrmRenewalProgressBlocker = BudgetBlocker | "expired" | "queueExpired" | "ended" | "working" | "specialist" | "grantUnavailable" | "reauthorize";

/** 两类用量各按原单位核对。跟进待办消耗任务资源，分析完成后无需再留一次模型调用。 */
export function crmRenewalBudgetBlocker({ modelUsage, resourceUsage: total, roleUsage, participants }: UsageReview,
  requiresModel: boolean): BudgetBlocker | null {
  if (!modelUsage || !total || new Set(total.map(row => row.resource)).size !== 4) return "unverified";
  const empty = (quantity: typeof modelUsage.remaining) => quantity.unit === "money" ? quantity.amount === "0.000000" : quantity.value === 0;
  if (!empty(modelUsage.pending) || total.some(row => row.pending > 0)) return "pending";
  if (!empty(modelUsage.reserved) || total.some(row => row.reserved > 0)) return "reserved";
  const outstanding = requiresModel ? (participants ?? []).filter(item => item.required && item.role !== "coordinator"
    && item.status !== "succeeded") : [];
  // 现行计划中每次专业分析和最终汇总各走一次模型，已完成的岗位无需重新占用。
  const steps = outstanding.length + 1, pool = modelUsage.professionalRemaining;
  const insufficient = (balance: typeof modelUsage.remaining, count: number) => balance.unit === "calls" ? balance.value < count : empty(balance);
  if (requiresModel && (insufficient(modelUsage.remaining, steps)
    || modelUsage.reservationsRemaining !== undefined && modelUsage.reservationsRemaining < steps
    || outstanding.length > 0 && pool && insufficient(pool, outstanding.length))) return "exhausted";
  // 毫秒和字节的具体预占量由 Runner 核定，不能把步骤数当作时间或输出大小。
  const short = (rows: typeof total, count: number) => count > 0 && rows.some(row => {
    if (row.resource === "calls") return requiresModel && row.remaining < count;
    return row.resource === "steps" ? row.remaining < count : row.remaining === 0;
  });
  if (short(total, steps)) return "exhausted";
  if (roleUsage) {
    const roles = new Map(roleUsage.roles.map(entry => [entry.role, entry.resources]));
    const coordinator = roles.get("coordinator");
    if (!coordinator || roles.size !== roleUsage.roles.length) return "unverified";
    if (short(coordinator, 1) || short(roleUsage.professional, outstanding.length)) return "exhausted";
    for (const role of new Set(outstanding.map(item => item.role))) {
      const resources = roles.get(role);
      if (!resources) return "unverified";
      if (short(resources, outstanding.filter(item => item.role === role).length)) return "exhausted";
    }
  }
  return null;
}

/** 任务详情和工作台使用相同的原记录提示。推进时仍由服务端在原事务复核。 */
export function crmRenewalProgressBlocker(task: CrmRenewalTaskRecord): CrmRenewalProgressBlocker | null {
  if (task.business.state === "unknown" || task.settlement === "pending" || task.status === "waiting_external"
    || task.status === "cancel_requested" || task.participants.some(item => item.needsReconciliation)) return "pending";
  if (task.business.state === "recorded" || task.cancellationRequested || task.control.manualSaved || task.status === "cancelled") return null;
  // 终态与交付分开。缺少原收据时只提示核对已完成的部分，不能再给出执行或续签入口。
  if (["failed", "partially_succeeded", "succeeded"].includes(task.status)) return "ended";
  if (task.expiresAt <= task.checkedAt || task.approval && task.approval.expiresAt <= task.checkedAt) return "expired";
  if (task.participants.some(item => item.inProgress)) return "working";
  if (task.participants.some(item => item.required && item.status === "queued"
    && item.queueDeadline && item.queueDeadline < task.checkedAt)) return "queueExpired";
  if (task.participants.some(item => item.role !== "coordinator" && item.required && item.status !== "succeeded"
    && !(task.status === "queued" && (item.status === null || item.status === "queued")))) return "specialist";
  if (task.grantState === "unavailable") return "grantUnavailable";
  const budget = crmRenewalBudgetBlocker(task, task.status === "queued");
  if (budget) return budget;
  return task.grantState === "renewal_required" ? "reauthorize" : null;
}

/** 原负责人任务在汇总前仍排队。首版和每次补充各有一版分工，再次修订后汇总输入已冻结。 */
export function crmRenewalAwaitingSummary(task: CrmRenewalTaskRecord): boolean {
  if (task.mode !== "multi" || task.role !== "coordinator" || task.status !== "queued" || task.approval || task.hasAnalysis
    || task.control.state !== "active" || task.control.manualSaved || task.cancellationRequested || task.business.state !== "unconfirmed"
    || task.grantState !== "current" || crmRenewalProgressBlocker(task)) return false;
  const specialists = task.participants.filter(item => item.role !== "coordinator");
  const lead = task.participants.find(item => item.role === "coordinator");
  return lead?.taskId === task.taskId && lead.dispatched === false && lead.status === "queued"
    && specialists.length > 0 && specialists.length === task.participants.length - 1
    && task.planRevision === 1 + specialists.filter(item => item.generation === 2).length
    && specialists.every(item => item.dispatched && item.taskId && item.runId && item.stepId && item.status === "succeeded");
}

export const CRM_RENEWAL_ATTENTION_KINDS = ["input", "approval", "execution", "exception", "handoff", "analysis_review"] as const satisfies readonly AiTaskAttentionKind[];

/** 工作台预览只带核过的原事项定位、成果种类和有效期。正文与业务编号另行核权。 */
export const CrmRenewalObservationSchema = CrmRenewalTaskRecordSchema.pick({ taskId: true, revision: true, status: true,
  checkedAt: true, visibleUntil: true }).extend({
  attention: z.object({ kind: z.enum(CRM_RENEWAL_ATTENTION_KINDS), id: CrmIdSchema,
    revision: CrmRevisionSchema, expiresAt: timestamp.nullable() }).strict().nullable(),
  deliveries: z.array(z.enum(AI_TASK_DELIVERY_KINDS)).max(AI_TASK_DELIVERY_KINDS.length),
  savedDraftRevision: CrmRenewalDraftVersionSchema.shape.revision.optional(),
  incomplete: z.boolean(),
});
export type CrmRenewalObservation = z.infer<typeof CrmRenewalObservationSchema>;

/** 销售助手持续委托（AGW-07）。独立于单次续租任务与浏览器会话，未观察到的原账不按零处理。 */
const mandateIdSchema = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const mandateText = (max: number) => z.string().trim().min(1).max(max).regex(/^[^\u0000-\u001f\u007f]+$/);
const mandateTriggerReadSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("schedule"), scheduleId: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/) }).strict(),
  z.object({ kind: z.literal("domain_event"), coreId: z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/),
    eventType: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/),
    eventVersion: z.number().int().min(1).max(100) }).strict(),
]);
export const CRM_RENEWAL_WATCH_PURPOSE = ["核对本人负责客户的关联订单，统计未来 7 天内约定到期的订单。",
  "Check my customer's linked orders for end dates in the next 7 days."] as const;
export const CRM_RENEWAL_WATCH_TRIGGERS = [
  { kind: "schedule", scheduleId: "weekday-09-00" },
  { kind: "domain_event", coreId: "rental", eventType: "order.settled", eventVersion: 1 },
] as const;
const [calendar, settlement] = CRM_RENEWAL_WATCH_TRIGGERS;
export const CrmRenewalMandateTriggerSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal(calendar.kind), scheduleId: z.literal(calendar.scheduleId) }).strict(),
  z.object({ kind: z.literal(settlement.kind), coreId: z.literal(settlement.coreId),
    eventType: z.literal(settlement.eventType), eventVersion: z.literal(settlement.eventVersion) }).strict(),
]);
export type CrmRenewalMandateTrigger = z.infer<typeof CrmRenewalMandateTriggerSchema>;
// 一个周期只核该周期的原调用。0 关闭该周期，不能按天数在不同周期之间换算。
const watchCalls = z.number().int().min(0).max(200);
export const CrmRenewalWatchLimitsSchema = z.object({
  schedule: z.boolean(), settlement: z.boolean(),
  periodCalls: z.object({ hourly: watchCalls, daily: watchCalls, weekly: watchCalls, monthly: watchCalls }).strict(),
}).strict();
export const CrmRenewalWatchPolicySchema = z.object({ revision: policyVersion, limits: CrmRenewalWatchLimitsSchema }).strict();
export const CrmRenewalWatchPolicyChangeSchema = z.object({ expectedRevision: policyVersion.max(2147483645),
  limits: CrmRenewalWatchLimitsSchema }).strict();
export type CrmRenewalWatchPolicy = z.infer<typeof CrmRenewalWatchPolicySchema>;
export type CrmRenewalWatchPolicyChange = z.infer<typeof CrmRenewalWatchPolicyChangeSchema>;
const mandateQuotaSchema = z.object({
  maxCalls: z.number().int().min(1).max(1000000),
  maxInputTokens: z.number().int().nonnegative().max(100000000),
  maxOutputTokens: z.number().int().nonnegative().max(100000000),
  maxMoneyMinorUnits: z.number().int().nonnegative().optional(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/).optional(),
}).strict();
const mandateScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tenant"), tenantId: mandateIdSchema }).strict(),
  z.object({ kind: z.literal("container"), tenantId: mandateIdSchema,
    coreId: z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/),
    containerType: mandateIdSchema, containerId: mandateIdSchema }).strict(),
]);
export const CrmRenewalMandateDraftSchema = z.object({
  contractVersion: z.literal("ai-delegation-mandate-1"),
  mandateId: mandateIdSchema,
  tenantId: mandateIdSchema,
  scope: mandateScopeSchema,
  target: z.object({ tenantId: mandateIdSchema, coreId: z.literal("crm"), objectType: z.literal("customer"),
    objectId: CrmIdSchema, revision: mandateIdSchema }).strict().optional(),
  revision: CrmRevisionSchema,
  title: mandateText(160),
  purpose: mandateText(500),
  principal: z.object({ userId: mandateIdSchema, audience: z.enum(["operator", "staff"]),
    rolePolicyDigest: payloadHash, grantAuditRef: mandateIdSchema }).strict(),
  presetRef: z.object({ coreId: z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/),
    presetId: mandateIdSchema, templateVersion: mandateIdSchema, templateDigest: payloadHash }).strict(),
  autonomyBoundary: z.enum(["read", "simulate", "draft", "commit"]),
  allowedCapabilities: z.array(z.object({ id: mandateIdSchema, version: mandateIdSchema }).strict()).min(1).max(64),
  triggerAllowlist: z.array(mandateTriggerReadSchema).min(1).max(32),
  budget: z.object({ periodWindow: z.enum(["hourly", "daily", "weekly", "monthly"]),
    perWakeup: mandateQuotaSchema, period: mandateQuotaSchema }).strict(),
  concurrency: z.object({ maxActiveRuns: z.number().int().min(1).max(100),
    maxTotalPendingTasks: z.number().int().min(1).max(1000),
    coalesceWindowMs: z.number().int().min(0).max(86400000),
    maxCoalescedEventsPerBatch: z.number().int().min(1).max(64) }).strict(),
  validFrom: timestamp,
  expiresAt: timestamp,
  status: z.enum(["active", "paused", "revoked", "expired"]),
  pauseReason: z.string().max(300).nullable(),
  revokedAt: timestamp.nullable(),
  createdAt: timestamp,
  updatedAt: timestamp,
}).strict();
const mandateRound = z.object({ runId: mandateIdSchema, taskId: mandateIdSchema,
  review: z.enum(["result", "sources_changed"]).optional(),
  roundStatus: z.enum(["succeeded", "partial", "waiting_human", "failed", "unknown"]),
  receiptSummary: z.string().min(1).max(300), finishedAt: timestamp.nullable() }).strict();
export const CrmRenewalWakeupReceiptSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("observed"), mandateId: mandateIdSchema, eventKey: mandateIdSchema,
    wakeupId: mandateIdSchema, dispatchKey: mandateIdSchema, round: mandateRound }).strict(),
  z.object({ status: z.literal("unknown"), retryable: z.literal(false) }).strict(),
]);
export const CrmRenewalMandateItemSchema = z.object({
  targetLabel: CrmCustomerNameSchema.optional(),
  canResume: z.boolean().optional(),
  coverage: z.object({ from: timestamp, through: timestamp, nextAt: timestamp.nullable(), firstDeadline: timestamp.nullable().optional(),
    awaiting: z.number().int().nonnegative(), missed: z.number().int().nonnegative(), unverified: z.number().int().nonnegative(),
    interrupted: z.number().int().nonnegative().optional(), historyTruncated: z.boolean().optional(),
    firstGapAt: timestamp.nullable(), partial: z.boolean() }).strict().optional(),
  mandate: CrmRenewalMandateDraftSchema,
  waitState: z.enum(["waiting_event", "waiting_schedule", "waiting_budget", "waiting_human_approval", "waiting_external_receipt",
    "running_round", "unknown_reconcile_required", "stopped"]),
  nextWakeupSummary: z.string().min(1).max(300),
  activeRunningCount: z.number().int().nonnegative(),
  waitingCount: z.number().int().nonnegative(),
  lastRound: mandateRound.nullable(),
  hasMoreWakeups: z.boolean().optional(),
  budgetUsage: z.object({ observed: z.boolean(),
    effectivePeriodCalls: watchCalls.nullable().optional(),
    period: z.object({ start: timestamp, end: timestamp }).strict().optional(),
    periodCallsUsed: z.number().int().nonnegative().nullable(),
    periodInputTokensUsed: z.number().int().nonnegative().nullable(),
    periodOutputTokensUsed: z.number().int().nonnegative().nullable(),
    periodMoneyMinorUnitsUsed: z.number().int().nonnegative().nullable(),
    currencyCode: z.string().regex(/^[A-Z]{3}$/).nullable() }).strict(),
  recentWakeups: z.array(z.object({ wakeupId: mandateIdSchema, eventKey: mandateIdSchema, occurredAt: timestamp,
    disposition: z.enum(["dispatched", "coalesced", "duplicate_ignored", "reconcile_required", "blocked_self_trigger",
      "rejected_unmatched_trigger", "rejected_mandate_inactive", "rejected_mandate_expired",
      "rejected_principal_unauthorized", "rejected_budget_exhausted", "rejected_budget_unavailable",
      "rejected_slot_busy", "rejected_pending_limit", "unavailable"]),
    dispatchKey: mandateIdSchema.optional(), summary: z.string().min(1).max(300) }).strict()).max(20),
  pendingUnknownOperation: z.object({ operationId: mandateIdSchema, expectedRevision: CrmRevisionSchema,
    action: z.enum(["pause", "resume", "revoke"]), submittedAt: timestamp }).strict().nullable().optional(),
}).strict();
export const CrmRenewalMandateQuerySchema = z.union([
  z.object({ statusFilter: z.enum(["all", "active_waiting", "paused", "ended"]),
    cursor: z.string().min(1).max(512).nullable().optional() }).strict(),
  z.object({ statusFilter: z.literal("all"), mandateId: mandateIdSchema }).strict(),
]);
export const CrmRenewalWakeupQuerySchema = z.object({ revision: CrmRevisionSchema, beforeEventKey: mandateIdSchema.optional() }).strict();
export const CrmRenewalWakeupPageSchema = z.object({ mandateId: mandateIdSchema, revision: CrmRevisionSchema,
  items: CrmRenewalMandateItemSchema.shape.recentWakeups.max(10), hasMore: z.boolean() }).strict();
export const CrmRenewalMandatePageSchema = z.object({
  checkedAt: timestamp.optional(),
  items: z.array(CrmRenewalMandateItemSchema).max(20),
  nextCursor: z.string().min(1).max(512).nullable(),
  hostReady: z.boolean(),
  watchEnabled: z.boolean().optional(),
  watchPolicy: CrmRenewalWatchPolicySchema.optional(),
}).strict();
export const CrmCreateRenewalMandateSchema = z.object({
  operationId: mandateIdSchema,
  target: z.object({ objectId: CrmIdSchema, revision: z.string().regex(/^[1-9][0-9]{0,14}$/) }).strict(),
  title: mandateText(160),
  purpose: z.enum(CRM_RENEWAL_WATCH_PURPOSE),
  trigger: CrmRenewalMandateTriggerSchema,
  periodWindow: z.enum(["hourly", "daily", "weekly", "monthly"]),
  perWakeupCalls: z.literal(1),
  periodCalls: z.number().int().min(1).max(200),
  perWakeupInputTokens: z.literal(0),
  periodInputTokens: z.literal(0),
  perWakeupOutputTokens: z.literal(0),
  periodOutputTokens: z.literal(0),
  maxActiveRuns: z.literal(1),
  maxTotalPendingTasks: z.number().int().min(1).max(20),
  coalesceWindowMs: z.number().int().min(0).max(3600000),
  maxCoalescedEventsPerBatch: z.number().int().min(1).max(20),
  expiresAt: timestamp,
}).strict();
export type CrmCreateRenewalMandate = z.infer<typeof CrmCreateRenewalMandateSchema>;
const mandateCreated = z.object({ status: z.literal("ok"), mandateId: mandateIdSchema, operationId: mandateIdSchema,
  revision: z.literal(1), replayed: z.boolean() }).strict();
export const CrmCreateRenewalMandateReceiptSchema = z.discriminatedUnion("status", [
  mandateCreated,
  z.object({ status: z.literal("rejected"), reason: z.string().min(1).max(128) }).strict(),
]);
export const CrmRenewalMandateCreationLookupSchema = z.discriminatedUnion("status", [
  mandateCreated,
  z.object({ status: z.literal("unknown"), operationId: mandateIdSchema, retryable: z.literal(false) }).strict(),
]);
export const CrmRenewalMandateTransitionSchema = z.object({
  expectedRevision: CrmRevisionSchema,
  operationId: mandateIdSchema,
  action: z.enum(["pause", "resume", "revoke"]),
  reason: mandateText(300),
}).strict();
export const CrmRenewalMandateOutcomeSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("observed"), tenantId: mandateIdSchema, mandateId: mandateIdSchema,
    operationId: mandateIdSchema, action: z.enum(["pause", "resume", "revoke"]),
    revision: CrmRevisionSchema, outcome: z.enum(["paused", "active", "revoked"]) }).strict(),
  z.object({ status: z.literal("unknown"), operationId: mandateIdSchema,
    retryable: z.literal(false), nextAction: z.literal("reconcile") }).strict(),
  z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("not_observed") }).strict(),
  z.object({ status: z.literal("rejected"), tenantId: mandateIdSchema, mandateId: mandateIdSchema,
    operationId: mandateIdSchema, action: z.enum(["pause", "resume", "revoke"]),
    expectedRevision: CrmRevisionSchema, reason: z.string().min(1).max(128) }).strict(),
]);
