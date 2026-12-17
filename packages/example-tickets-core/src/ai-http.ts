/** 工单可选任务的浏览器安全合同；HTTP、OpenAPI与页面共用，无Runtime/Node依赖。
 * schema只校验传输形状，原输入摘要、当前身份、批准与执行权继续由服务端核定。
 */
import { z } from "zod";
import { validateAiDevelopmentInput } from "@rental-os/core-contracts/development-ai";
import { AI_TASK_STATUSES_DRAFT, AI_STEP_STATUSES_DRAFT, AI_TASK_DRAFT_VERSION, AI_TASK_TRANSITION_REASONS_DRAFT,
  AI_STEP_TRANSITION_REASONS_DRAFT } from "@rental-os/platform-contracts/ai-task";
import { AI_TASK_ATTENTION_PAGE_SIZE, AI_TASK_DELIVERY_WINDOW } from "@rental-os/platform-contracts";
import { ChangeTicketStateSchema, TicketIdSchema, TicketSchema } from "./contracts";
import { TicketReceiptSchema } from "./http";
import { TicketAiRouteStateSchema } from "./ai-status";
import { PLATFORM_DIAGNOSTIC_SCHEMAS, assertDiagnosticObservation, type DiagnosticObjectSnapshot } from '@rental-os/platform-contracts/diagnostics';
import { validateAiLeafSchemaValue } from '@rental-os/platform-contracts/ai-gateway';

/** 消费05正式闭合schema，不在业务Core复制诊断DTO或放宽字段集合。 */
// 两个公共schema接口仅索引签名不同；转换器和校验器始终使用原对象、原字段集合。
export const TICKETS_TASK_DIAGNOSTICS_DOCUMENT = PLATFORM_DIAGNOSTIC_SCHEMAS.DiagnosticObjectSnapshot as unknown as Parameters<typeof validateAiLeafSchemaValue>[0];
export const TicketsTaskDiagnosticsSchema = z.custom<DiagnosticObjectSnapshot>(value => {
  if (!validateAiLeafSchemaValue(TICKETS_TASK_DIAGNOSTICS_DOCUMENT, value, {})) return false;
  try { (value as DiagnosticObjectSnapshot).observations.forEach(assertDiagnosticObservation); return true; }
  catch { return false; }
});

const ref = z.string().uuid(), revision = z.number().int().min(1).max(4294967295), textHash = z.string().regex(/^[a-f0-9]{64}$/);
/** 此元数据与原计划/执行登记共用；发现入口不发布工具或授予权限。 */
export const TICKETS_START_TOOL = Object.freeze({ code: "example-tickets.ticket.start", version: "1", scene: "example-tickets.start" });
export const TicketsStartOutputSchema = z.object({ operationId: TicketIdSchema, ticketId: TicketIdSchema, replayed: z.boolean() }).strict();
/** 作者用原公开业务输入调试；正式Runner仍执行已保存source引用，不接客户端批准证明。 */
export const TICKETS_START_DEVELOPMENT = Object.freeze({ code: TICKETS_START_TOOL.code, version: TICKETS_START_TOOL.version,
  permissions: ["example-tickets:ticket:read", "example-tickets:ticket:start"], effect: "idempotent" as const,
  input: ChangeTicketStateSchema, output: TicketsStartOutputSchema });
export function validateTicketsAiInput(value: unknown) {
  return validateAiDevelopmentInput({ source: { module: "@rental-os/example-tickets-core", file: "src/contracts.ts", symbol: "ChangeTicketStateSchema" },
    schema: ChangeTicketStateSchema, value });
}
export const TicketsStartOriginalSchema = z.object({ version: z.literal("example-tickets-start-1"),
  principal: z.object({ tenantId: TicketIdSchema, subjectId: TicketIdSchema, audience: z.literal("operator") }).strict(),
  command: ChangeTicketStateSchema, fact: TicketSchema }).strict().superRefine((value, context) => {
    if (value.fact.tenantId !== value.principal.tenantId || value.fact.id !== value.command.ticketId
      || value.fact.revision !== value.command.expectedRevision)
      context.addIssue({ code: z.ZodIssueCode.custom, message: "工单原输入与受权事实不一致" });
  });
export const TicketsStartBindingDataSchema = z.object({
  source: z.object({ recordId: ref, revision: z.number().int().positive().max(4294967294), contentHash: textHash }).strict(),
  original: TicketsStartOriginalSchema }).strict();
const taskRef = z.object({ taskId: ref }).strict(), sourceRef = z.object({ inputRef: ref }).strict();
const taskCursor = z.string().min(1).max(512);
const taskList = z.object({ createdFrom: z.string().datetime({ offset: true }).optional(), createdBefore: z.string().datetime({ offset: true }).optional(),
  sceneCode: z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/).optional(),
  status: z.enum(AI_TASK_STATUSES_DRAFT).optional(), statuses: z.array(z.enum(AI_TASK_STATUSES_DRAFT)).min(1).max(AI_TASK_STATUSES_DRAFT.length).optional(),
  query: z.string().trim().min(1).max(160).optional(), taskIds: z.array(ref).min(1).max(20).optional(),
  cursor: taskCursor.optional(), limit: z.number().int().min(1).max(50).default(20) }).strict();
const taskAttentionList = taskList.pick({ createdFrom: true, createdBefore: true, sceneCode: true, status: true, query: true, cursor: true });
const taskLabelBasis = taskRef.extend({ revision, sceneCode: z.literal(TICKETS_START_TOOL.scene), sceneVersion: z.literal(TICKETS_START_TOOL.version) });
const taskLabelLimit = 20;
// 工单的 C05 提案待确认时，原 Task 仍是 running；异常来自当前原 Step。
export const TICKETS_AI_TASK_ATTENTION = Object.freeze({ attentionKinds: ["approval", "exception"] as const, approvalWhileRunning: true as const });
export const TicketsAiDecisionSchema = taskRef.extend({ proposalId: ref, proposalRevision: z.literal(1),
  reviewedPayloadHash: textHash, decision: z.enum(["approved", "rejected"]) }).strict();
export const TicketsAiRunCommandSchema = taskRef.extend({ runId: ref, expectedRevision: z.number().int().min(1).max(4294967294) }).strict();
export const TICKETS_AI_TASK_INPUTS = {
  status: z.object({ ticketId: TicketIdSchema, taskId: ref.optional() }).strict(),
  readFacts: ChangeTicketStateSchema,
  taskList: z.union([taskList, taskList.extend({ query: taskList.shape.query.unwrap(),
    searchSceneCodes: z.array(z.literal(TICKETS_START_TOOL.scene)).length(1) })]),
  taskAttention: z.union([taskRef, taskAttentionList, taskAttentionList.extend({ query: taskList.shape.query.unwrap(),
    searchSceneCodes: z.array(z.literal(TICKETS_START_TOOL.scene)).length(1) })]),
  taskLabels: z.object({ tasks: z.array(taskLabelBasis).min(1).max(taskLabelLimit) }).strict(),
  taskDeliveries: z.object({}).strict(), taskDeliveryPreview: z.object({ includeCommitTime: z.literal(true).optional() }).strict(),
  taskEvents: taskRef.extend({ after: z.string().regex(/^(0|[1-9][0-9]{0,19})$/).default("0"), limit: z.number().int().min(1).max(100).default(30) }).strict(),
  taskDiagnostics: taskRef,
  prepareInput: ChangeTicketStateSchema, originalInput: z.object({ operationId: TicketIdSchema }).strict(),
  createTask: sourceRef, originalTask: sourceRef, prepareApproval: TicketsAiRunCommandSchema,
  approval: taskRef, decide: TicketsAiDecisionSchema, execute: TicketsAiRunCommandSchema,
  observeInterrupted: TicketsAiRunCommandSchema, result: taskRef
} as const;
export type TicketsAiTaskAction = keyof typeof TICKETS_AI_TASK_INPUTS;
const originalTask = z.discriminatedUnion("state", [
  z.object({ state: z.literal("observed"), creationKey: z.string(), retryable: z.literal(false), nextAction: z.literal("read_original_task"),
    task: z.object({ taskId: ref, runId: ref, status: z.enum(AI_TASK_STATUSES_DRAFT), revision, replayed: z.boolean() }).strict() }).strict(),
  z.object({ state: z.literal("not_observed"), creationKey: z.string(), retryable: z.literal(false), nextAction: z.literal("reconcile"), task: z.null() }).strict(),
  z.object({ state: z.literal("unknown"), creationKey: z.string(), retryable: z.literal(false), nextAction: z.literal("reconcile"), task: z.null() }).strict()
]);
const approval = z.object({ taskId: ref, proposalId: ref, proposalRevision: z.literal(1), payloadHash: textHash,
  status: z.enum(["NOT_OBSERVED", "PENDING_CONFIRMATION", "CONFIRMED", "CANCELLED"]), original: TicketsStartOriginalSchema,
  decision: z.object({ approvalId: ref, decision: z.enum(["approved", "rejected"]), issuedAt: z.string().datetime(), expiresAt: z.string().datetime() }).strict().nullable(),
  retryable: z.literal(false), executionGranted: z.literal(false) }).strict();
const counts = { completedSteps: z.number().int().nonnegative(), cleanupFailed: z.number().int().nonnegative() };
const cursor = z.string().regex(/^(0|[1-9][0-9]{0,19})$/), eventBase = { contractVersion: z.literal(AI_TASK_DRAFT_VERSION), taskId: ref,
  cursor, taskRevision: revision, occurredAt: z.string().datetime() };
const event = z.discriminatedUnion("type", [
  z.object({ ...eventBase, type: z.literal("task.transition"), data: z.object({ from: z.enum(AI_TASK_STATUSES_DRAFT), to: z.enum(AI_TASK_STATUSES_DRAFT), reason: z.enum(AI_TASK_TRANSITION_REASONS_DRAFT) }).strict() }).strict(),
  z.object({ ...eventBase, type: z.literal("step.registered"), data: z.object({ stepId: ref, runId: ref, sequence: revision, stepRevision: z.literal(1) }).strict() }).strict(),
  z.object({ ...eventBase, type: z.literal("step.changed"), data: z.object({ stepId: ref, runId: ref, stepRevision: revision, status: z.enum(AI_STEP_STATUSES_DRAFT), reason: z.enum(AI_STEP_TRANSITION_REASONS_DRAFT) }).strict() }).strict(),
  z.object({ ...eventBase, type: z.literal("task.output_ready"), data: z.object({ resultId: ref }).strict() }).strict(),
  z.object({ ...eventBase, type: z.literal("task.input_refreshed"), data: z.object({ requestId: ref, previousRevision: revision, revision }).strict() }).strict(),
  z.object({ ...eventBase, type: z.literal("access.revoked"), data: z.object({ code: z.enum(["AI_ACCESS_DENIED", "AI_SCOPE_CHANGED"]) }).strict() }).strict()
]);
const outcome = z.union([
  z.object({ status: z.enum(["succeeded", "partially_succeeded", "paused", "cancel_requested", "cancelled", "unknown"]), ...counts }).strict(),
  z.object({ status: z.literal("unavailable"), ...counts, stopReason: z.literal("input_limit_reached").optional(), nextAction: z.literal("manual_handoff").optional() }).strict(),
  z.object({ status: z.literal("failed"), ...counts, errorCode: z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/) }).strict()
]);
const result = z.object({ taskId: ref, runId: ref, taskStatus: z.enum(AI_TASK_STATUSES_DRAFT), taskRevision: revision,
  runStatus: z.enum(AI_TASK_STATUSES_DRAFT), runRevision: revision, operationId: TicketIdSchema, ticketId: TicketIdSchema,
  step: z.object({ stepId: ref, status: z.enum(AI_STEP_STATUSES_DRAFT), effect: z.enum(["none", "possible", "committed"]), revision, resultId: ref.nullable() }).strict().nullable(),
  approvalConsumption: z.enum(["not_observed", "reserved", "committed", "unknown", "failed_no_effect"]),
  business: z.enum(["committed", "not_confirmed"]), originalReceipt: TicketReceiptSchema.nullable(),
  resources: z.array(z.object({ kind: z.enum(["steps", "calls", "active_ms", "output_bytes"]), maximum: z.string().regex(/^[1-9][0-9]*$/),
    consumed: z.string().regex(/^(0|[1-9][0-9]*)$/), reserved: z.string().regex(/^(0|[1-9][0-9]*)$/) }).strict()).length(4).nullable(),
  retryable: z.literal(false), execution: z.literal("not_invoked"), taskReconciliationRequired: z.boolean(),
  result: z.object({ resultId: ref, status: z.enum(["succeeded", "failed", "unknown"]), errorCode: z.string().nullable(),
    completeMeasurement: z.boolean(), observedAt: z.string().datetime() }).strict().nullable() }).strict();
const taskMetadata = z.object({ taskId: ref, status: z.enum(AI_TASK_STATUSES_DRAFT), revision,
  sceneCode: z.literal(TICKETS_START_TOOL.scene), sceneVersion: z.literal(TICKETS_START_TOOL.version),
  createdAt: z.string().datetime(), updatedAt: z.string().datetime(), cancelRequestedAt: z.string().datetime().nullable() }).strict();
const taskAttentionOriginal = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("approval"), id: ref, revision: z.literal(1), expiresAt: z.string().datetime() }).strict(),
  z.object({ kind: z.literal("exception"), id: ref, revision, expiresAt: z.null() }).strict(),
]);
const taskReadValidity = (limit: number) => z.object({ checkedAt: z.string().datetime(),
  items: z.array(z.object({ taskId: ref, metadataUntil: z.string().datetime() }).strict()).max(limit),
  nextCursorUntil: z.string().datetime().optional() }).strict().optional();
const taskDeliveryPage = z.object({ items: z.array(z.object({ task: taskMetadata, observations: z.array(z.object({
  kind: z.enum(["original_core_receipt", "unresolved"]), observedAt: z.string().datetime() }).strict()).min(1).max(2) }).strict())
  .max(AI_TASK_DELIVERY_WINDOW), incomplete: z.boolean(), hasMore: z.boolean(), readValidity: taskReadValidity(AI_TASK_DELIVERY_WINDOW) }).strict();
/** A locator for the same original result reader. The ticket revision is
 * from the immutable operation receipt, never the live ticket revision. */
export const TicketsTaskReceiptReferenceSchema = taskRef.extend({ runId: ref, stepId: ref, operationId: TicketIdSchema,
  receiptRevision: revision }).strict();
export type TicketsTaskReceiptReference = z.infer<typeof TicketsTaskReceiptReferenceSchema>;
export const TICKETS_AI_TASK_RESPONSES = { status: TicketAiRouteStateSchema,
  taskDiagnostics: TicketsTaskDiagnosticsSchema,
  taskList: z.object({ items: z.array(taskMetadata).max(50), nextCursor: taskCursor.nullable(), readValidity: taskReadValidity(50) }).strict(),
  taskLabels: z.object({ checkedAt: z.string().datetime(), incomplete: z.boolean(),
    items: z.array(taskLabelBasis.extend({ label: z.string().min(1).max(160).regex(/^[^\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]+$(?![\s\S])/),
      until: z.string().datetime() })).max(taskLabelLimit) }).strict(),
  taskAttention: z.object({ items: z.array(z.object({ task: taskMetadata, original: taskAttentionOriginal }).strict()).max(AI_TASK_ATTENTION_PAGE_SIZE),
    nextCursor: taskCursor.nullable(), incomplete: z.boolean(), readValidity: taskReadValidity(AI_TASK_ATTENTION_PAGE_SIZE) }).strict(),
  taskDeliveries: taskDeliveryPage,
  taskDeliveryPreview: z.object({ page: taskDeliveryPage,
    receiptReferences: z.array(TicketsTaskReceiptReferenceSchema.extend({ committedAt: z.string().datetime().optional() }))
      .max(AI_TASK_DELIVERY_WINDOW) }).strict(),
  taskEvents: z.union([
    z.object({ contractVersion: z.literal(AI_TASK_DRAFT_VERSION), taskId: ref, events: z.array(event).max(100), nextCursor: cursor, hasMore: z.boolean() }).strict(),
    z.object({ contractVersion: z.literal(AI_TASK_DRAFT_VERSION), taskId: ref, status: z.literal("reset_required"), reason: z.enum(["cursor_expired", "unsupported_version"]) }).strict()
  ]),
  readFacts: z.object({ layer: z.literal("facts"), original: TicketsStartOriginalSchema, observedAt: z.string().datetime(),
    persisted: z.literal(false), executionGranted: z.literal(false) }).strict(), prepareInput: TicketsStartBindingDataSchema,
  originalInput: z.object({ binding: TicketsStartBindingDataSchema.nullable(), retryable: z.literal(false), absence: z.literal("not_proof_of_no_commit") }).strict(),
  createTask: originalTask, originalTask, prepareApproval: approval, approval, decide: approval, execute: outcome, observeInterrupted: outcome, result } as const;
export const TICKETS_AI_TASK_HTTP = Object.fromEntries(Object.entries(TICKETS_AI_TASK_INPUTS).map(([action, body]) =>
  [action, { path: `/ai/${action.replace(/[A-Z]/gu, letter => `-${letter.toLowerCase()}`)}`, body, response: TICKETS_AI_TASK_RESPONSES[action as TicketsAiTaskAction] }])) as {
    [Action in TicketsAiTaskAction]: { path: string; body: typeof TICKETS_AI_TASK_INPUTS[Action]; response: typeof TICKETS_AI_TASK_RESPONSES[Action] }
  };
export type TicketsAiTaskResponses = { [Action in TicketsAiTaskAction]: z.infer<typeof TICKETS_AI_TASK_RESPONSES[Action]> };

export function ticketsOriginalReceiptReference(value: TicketsAiTaskResponses["result"]): TicketsTaskReceiptReference | undefined {
  const receipt = value.originalReceipt;
  if (value.business !== "committed" || value.approvalConsumption !== "committed" || !value.step || !receipt
    || receipt.operationId !== value.operationId || receipt.ticket.id !== value.ticketId) return;
  return TicketsTaskReceiptReferenceSchema.parse({ taskId: value.taskId, runId: value.runId, stepId: value.step.stepId,
    operationId: receipt.operationId, receiptRevision: receipt.ticket.revision });
}

export function matchesTicketsOriginalReceipt(value: TicketsAiTaskResponses["result"], expected: TicketsTaskReceiptReference) {
  const current = ticketsOriginalReceiptReference(value);
  return !!current && current.taskId === expected.taskId && current.runId === expected.runId && current.stepId === expected.stepId
    && current.operationId === expected.operationId && current.receiptRevision === expected.receiptRevision;
}
