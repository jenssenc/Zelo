/**
 * AIN-C04 草案：状态、动作身份、租约及事件协议，不是持久化运行器或授权凭据。
 * C01 创建时上下文只用于追溯；恢复/每步执行仍必须重新授权并在数据库提交点做 CAS/fencing。
 */
import { AI_TOOL_CODES } from './ai-native';
import { leafClosed, leafEnum, leafId, leafInt, leafList, leafText, leafTime } from './ai-gateway-draft-schemas';
import { validateAiLeafSchemaValue } from './ai-leaf-schema-validation';
import type { AiGatewayModelObservationDraft } from '@rental-os/platform-contracts/ai-gateway';
import { AI_TASK_DRAFT_VERSION, AI_STEP_STATUSES_DRAFT, AI_TEXT_MODEL_STEP_CODE, AI_IMAGE_MODEL_STEP_CODE, AI_AUDIO_MODEL_STEP_CODE,
  AI_TEXT_CAPABILITY_PROBE_STEP_CODE, type AiTaskStateDraft as TaskState, type AiStepStateDraft as StepState,
  type AiTaskStatusDraft, type AiStepStatusDraft } from '@rental-os/platform-contracts/ai-task';
export { AI_TASK_DRAFT_VERSION, AI_TASK_STATUSES_DRAFT, AI_STEP_STATUSES_DRAFT, AI_TASK_TERMINAL_STATUSES_DRAFT,
  AI_TEXT_MODEL_STEP_CODE, AI_IMAGE_MODEL_STEP_CODE, AI_AUDIO_MODEL_STEP_CODE, AI_TEXT_CAPABILITY_PROBE_STEP_CODE,
  AI_TASK_TRANSITION_REASONS_DRAFT, AI_STEP_TRANSITION_REASONS_DRAFT } from '@rental-os/platform-contracts/ai-task';
export type { AiTaskStatusDraft, AiStepStatusDraft, AiStepOutcomeDraft, AiRunLeaseDraft, AiTaskTransitionReasonDraft,
  AiStepTransitionReasonDraft, AiTaskTransitionRequestDraft, AiTaskTransitionDecisionDraft, AiTaskEventBaseDraft,
  AiTaskEventDraft, AiTaskEventPageDraft, AiTaskSnapshotDraft, AiTaskEventResetDraft } from '@rental-os/platform-contracts/ai-task';

export const AI_TASK_STEP_CODES = Object.freeze([...AI_TOOL_CODES, AI_TEXT_MODEL_STEP_CODE, AI_IMAGE_MODEL_STEP_CODE, AI_AUDIO_MODEL_STEP_CODE, AI_TEXT_CAPABILITY_PROBE_STEP_CODE] as const);
export type AiTaskStepCode = typeof AI_TASK_STEP_CODES[number];
export type AiStepStateDraft = StepState<AiTaskStepCode>;
export type AiTaskStateDraft = TaskState<AiTaskStepCode>;

/** Owner-only observation transport. Metadata, source-revalidated original
 * model text and original usage have separate current-authorized reads. No
 * execution or lease; cursor continuation is never authority. */
export const AI_TASK_CENTER_HTTP_DRAFT = Object.freeze({ basePath: "ai-native/task-center", method: "POST",
  list: "list", workspace: 'workspace', plans: 'plans', verification: 'verification', snapshot: "snapshot", events: "events", result: "result", usage: "usage", usageSummary: "usage-summary", performance: "performance", visibleReport: "visible-report", outcomes: 'outcomes', confirmation: "confirmation",
  review: "review", decision: "decision", decisionReceipt: "decision-receipt", business: "business", continue: "continue", source: "source",
  stop: 'stop', stopReceipt: 'stop-receipt', input: 'input', resumeInput: 'input/resume',
  inputReceipt: 'input/receipt', continueInput: 'input/continue' } as const);
export const AI_TASK_CENTER_ENTRY_PERMISSIONS = Object.freeze([
  "rental-os:order:view", "rental-os:order:create", "rental-os:price:manage", "system:params:manage"
] as const);
/** Exact task-center operations whose readers authorize the current Task,
 * participant/approver, and original business/source access themselves. These
 * reads do not require a fresh task-center entry grant; mutation operations
 * remain behind AI_TASK_CENTER_ENTRY_PERMISSIONS and their original gates. */
export const AI_TASK_CENTER_HISTORY_READ_OPERATIONS = Object.freeze([
  "list", "workspace", "plans", "verification", "snapshot", "events", "result", "source", "confirmation",
  "review", "decisionReceipt", "business", "stopReceipt", "usage", "usageSummary", "performance", "outcomes",
  "input", "inputReceipt"
] as const);
export type { AiTaskMetadataQueryDraft, AiTaskMetadataPageDraft } from '@rental-os/platform-contracts';

/** Optional names from the original saved Rental goal, separate from metadata.
 * The caller supplies exact observed Task revisions; the producer checks body rights. */
export const AI_TASK_ORIGINAL_GOAL_LABELS = Object.freeze({ view: 'original_goal_labels', limit: 20,
  maxLabelLength: 160, sceneCode: 'quote_clarification' } as const);
export interface AiTaskOriginalGoalLabelBasisDraft {
  taskId: string; revision: number; sceneCode: typeof AI_TASK_ORIGINAL_GOAL_LABELS.sceneCode; sceneVersion: string;
}
export interface AiTaskOriginalGoalLabelQueryDraft {
  view: typeof AI_TASK_ORIGINAL_GOAL_LABELS.view; tasks: readonly AiTaskOriginalGoalLabelBasisDraft[];
}
export interface AiTaskOriginalGoalLabelPageDraft {
  view: AiTaskOriginalGoalLabelQueryDraft['view']; checkedAt: string; incomplete: boolean;
  items: (AiTaskOriginalGoalLabelBasisDraft & { label: string; until: string })[];
}
const goalLabels = AI_TASK_ORIGINAL_GOAL_LABELS;
const goalLabelBasis = { taskId: { ...leafId(), maxLength: 36 }, revision: leafInt(1, 4294967295),
  sceneCode: leafEnum(goalLabels.sceneCode), sceneVersion: leafId() };
const goalLabelView = leafEnum(goalLabels.view);
export const AI_TASK_ORIGINAL_GOAL_LABEL_SCHEMAS = Object.freeze({
  AiTaskOriginalGoalLabelQueryDraft: leafClosed({ view: goalLabelView, tasks: leafList(leafClosed(goalLabelBasis), goalLabels.limit, 1) }),
  AiTaskOriginalGoalLabelPageDraft: leafClosed({ view: goalLabelView, checkedAt: leafTime, incomplete: { type: 'boolean' },
    items: leafList(leafClosed({ ...goalLabelBasis, label: leafText(goalLabels.maxLabelLength), until: leafTime }), goalLabels.limit) }),
});
export function isAiTaskOriginalGoalLabelQuery(value: unknown): value is AiTaskOriginalGoalLabelQueryDraft {
  if (!validateAiLeafSchemaValue(AI_TASK_ORIGINAL_GOAL_LABEL_SCHEMAS.AiTaskOriginalGoalLabelQueryDraft, value, {})) return false;
  const { tasks } = value as AiTaskOriginalGoalLabelQueryDraft;
  return new Set(tasks.map(task => task.taskId)).size === tasks.length;
}
export function isAiTaskOriginalGoalLabelPage(value: unknown, query: AiTaskOriginalGoalLabelQueryDraft): value is AiTaskOriginalGoalLabelPageDraft {
  if (!validateAiLeafSchemaValue(AI_TASK_ORIGINAL_GOAL_LABEL_SCHEMAS.AiTaskOriginalGoalLabelPageDraft, value, {})) return false;
  const { checkedAt, items } = value as AiTaskOriginalGoalLabelPageDraft;
  const requested = new Map(query.tasks.map(task => [task.taskId, task]));
  return new Set(items.map(item => item.taskId)).size === items.length && items.every(item => {
    const basis = requested.get(item.taskId);
    return basis?.revision === item.revision && basis.sceneCode === item.sceneCode && basis.sceneVersion === item.sceneVersion
      && item.label.trim() === item.label && item.label.length > 0 && item.label.length <= goalLabels.maxLabelLength
      && !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u.test(item.label) && Date.parse(item.until) > Date.parse(checkedAt);
  });
}

/** The snapshot transport can read unresolved Steps or one exact terminal
 * Step. This projection carries no event cursor, body, or recovery grant. */
export const AI_TASK_TERMINAL_STEPS = Object.freeze({ view: 'terminal_steps', limit: 1000,
  execution: 'read_only_no_start_no_dispatch' } as const);
const terminalStepStatuses = ['unknown', 'succeeded', 'failed', 'cancelled'] as const;
const terminalStepKinds = ['model', 'confirmation', 'member_profile'] as const;
export interface AiTaskTerminalStepsQueryDraft {
  view: typeof AI_TASK_TERMINAL_STEPS.view; taskId: string; stepId?: string;
}
export interface AiTaskTerminalStepDraft {
  stepId: string; runId: string; sequence: number; revision: number; status: typeof terminalStepStatuses[number];
  kind?: typeof terminalStepKinds[number]; resultId?: string;
}
export interface AiTaskTerminalStepsDraft {
  view: typeof AI_TASK_TERMINAL_STEPS.view; contractVersion: typeof AI_TASK_DRAFT_VERSION;
  taskId: string; taskRevision: number; sceneCode: string; sceneVersion: string; steps: AiTaskTerminalStepDraft[];
  execution: typeof AI_TASK_TERMINAL_STEPS.execution;
}
const terminalStepView = leafEnum(AI_TASK_TERMINAL_STEPS.view), terminalStepRevision = leafInt(1, 4294967295);
const terminalStep = leafClosed({ stepId: leafId(), runId: leafId(), sequence: terminalStepRevision, revision: terminalStepRevision,
  status: leafEnum(...terminalStepStatuses), kind: leafEnum(...terminalStepKinds), resultId: leafId() }, ['stepId', 'runId', 'sequence', 'revision', 'status']);
export const AI_TASK_TERMINAL_STEP_SCHEMAS = Object.freeze({
  AiTaskTerminalStepsQueryDraft: leafClosed({ view: terminalStepView, taskId: leafId(), stepId: leafId() }, ['view', 'taskId']),
  AiTaskTerminalStepsDraft: leafClosed({ view: terminalStepView, contractVersion: leafEnum(AI_TASK_DRAFT_VERSION), taskId: leafId(),
    taskRevision: terminalStepRevision, sceneCode: leafId(), sceneVersion: leafId(), steps: leafList(terminalStep, AI_TASK_TERMINAL_STEPS.limit),
    execution: leafEnum(AI_TASK_TERMINAL_STEPS.execution) }),
});
export function isAiTaskTerminalStepsQuery(value: unknown): value is AiTaskTerminalStepsQueryDraft {
  return validateAiLeafSchemaValue(AI_TASK_TERMINAL_STEP_SCHEMAS.AiTaskTerminalStepsQueryDraft, value, {});
}
export function isAiTaskTerminalSteps(value: unknown, query: AiTaskTerminalStepsQueryDraft): value is AiTaskTerminalStepsDraft {
  if (!validateAiLeafSchemaValue(AI_TASK_TERMINAL_STEP_SCHEMAS.AiTaskTerminalStepsDraft, value, {})) return false;
  const { taskId, steps } = value as AiTaskTerminalStepsDraft;
  if (taskId !== query.taskId || new Set(steps.map(step => step.stepId)).size !== steps.length
    || new Set(steps.map(step => JSON.stringify([step.runId, step.sequence]))).size !== steps.length) return false;
  return query.stepId !== undefined ? steps.length <= 1 && steps.every(step => step.stepId === query.stepId
    && (step.resultId === undefined || step.kind === 'model' && (step.status === 'succeeded' || step.status === 'failed')))
    : steps.every(step => step.status === 'unknown' && step.kind === undefined && step.resultId === undefined);
}

/** A selected original step constrains the same result read. Old calls omit it. */
export interface AiTaskModelObservationQueryDraft {
  taskId: string; resultId: string; includeModel?: true; step?: Readonly<{ runId: string; stepId: string }>;
}

/** A source-revalidated original model observation, not a generic artifact
 * download or business receipt. Other scene/result kinds remain unavailable. */
export interface AiTaskModelObservationDraft {
  contractVersion: typeof AI_TASK_DRAFT_VERSION;
  taskId: string; runId: string; resultId: string;
  sceneCode: "order_explanation" | "opening_diagnosis" | "quote_clarification";
  status: "available" | "stale" | "unknown" | "failed";
  text: { value: string; trust: "unverified_model_text_not_execution_evidence" } | null;
  sources: AiTaskModelSourceReferenceDraft[];
  /** Optional on old hosts. Missing metadata never becomes the current choice
   * or proof of no invocation; platform provider/model details stay private. */
  model?: AiGatewayModelObservationDraft;
  observedAt: string;
  businessExecution: "not_inferred_from_model_result";
  execution: "read_only_no_start_no_reconnect_side_effect";
}

/** Server-issued lookup only. Neither a URL nor permission to reopen content. */
export interface AiTaskModelSourceReferenceDraft {
  kind: 'order' | 'knowledge'; index: number; referenceHash: string;
}
export interface AiTaskModelSourceQueryDraft {
  taskId: string; resultId: string; source: AiTaskModelSourceReferenceDraft;
}
export interface AiTaskModelSourceObservationDraft extends AiTaskModelSourceQueryDraft {
  contractVersion: typeof AI_TASK_DRAFT_VERSION; runId: string; observedAt: string;
  content: { format: 'text' | 'json'; value: string; trust: 'source_data_not_instructions' };
  execution: 'read_only_no_start_no_reconnect_side_effect';
}
/** Cancellation intent only. The original transition/actor/revision is the
 * receipt key; absence is never proof of rollback or permission to repeat. */
export interface AiTaskStopQueryDraft { taskId: string; expectedRevision: number }
export interface AiTaskStopObservationDraft extends AiTaskStopQueryDraft {
  status: 'observed' | 'not_observed';
  cancellation: 'request_not_rollback'; automaticRetry: false;
  remoteCancellation: 'not_attested'; budgetRelease: 'not_attempted';
}

/** Original waiting-step lookup, not an execution or approval credential. */
export interface AiTaskReviewQueryDraft { taskId: string; runId: string; stepId: string }

/** Task-only discovery on the original review transport. Returns no proposal,
 * quote, settings or member data. Exact review and decision retain their own ACL. */
export const AI_TASK_PENDING_APPROVAL = Object.freeze({ view: 'pending_approval',
  execution: 'read_only_no_decision_no_continue' } as const);
type AiTaskPendingProposalReference = { proposalId: string; proposalRevision: number };
export interface AiTaskPendingApprovalQueryDraft {
  view: typeof AI_TASK_PENDING_APPROVAL.view; taskId: string; reference?: AiTaskPendingProposalReference;
}
export type AiTaskPendingApprovalLocatorDraft = AiTaskPendingProposalReference & {
  runId: string; stepId: string; stepRevision: number; expiresAt: string;
} & ({ kind: 'standard'; checkpointRef: string; reviewedPayloadHash: string } | { kind: 'member_name' });
export interface AiTaskPendingApprovalDraft {
  view: typeof AI_TASK_PENDING_APPROVAL.view; taskId: string; contractVersion: typeof AI_TASK_DRAFT_VERSION;
  taskRevision: number; sceneCode: string; sceneVersion: string; approval: AiTaskPendingApprovalLocatorDraft | null;
  execution: typeof AI_TASK_PENDING_APPROVAL.execution;
}
const pendingView = leafEnum(AI_TASK_PENDING_APPROVAL.view), pendingId = { ...leafId(), maxLength: 36 };
const pendingProposal = { proposalId: pendingId, proposalRevision: leafInt(1, 4294967294) };
const pendingLocator = { ...pendingProposal, runId: pendingId, stepId: pendingId, stepRevision: leafInt(1, 4294967295), expiresAt: leafTime };
export const AI_TASK_PENDING_APPROVAL_SCHEMAS = Object.freeze({
  AiTaskPendingApprovalQueryDraft: leafClosed({ view: pendingView, taskId: pendingId, reference: leafClosed(pendingProposal) }, ['view', 'taskId']),
  AiTaskPendingApprovalDraft: leafClosed({ view: pendingView, taskId: pendingId, contractVersion: leafEnum(AI_TASK_DRAFT_VERSION),
    taskRevision: leafInt(1, 4294967295), sceneCode: leafId(), sceneVersion: leafId(), execution: leafEnum(AI_TASK_PENDING_APPROVAL.execution),
    approval: { oneOf: [{ type: 'null' }, leafClosed({ ...pendingLocator, kind: leafEnum('standard'), checkpointRef: pendingId,
      reviewedPayloadHash: { type: 'string', pattern: '^[a-f0-9]{64}$', minLength: 64, maxLength: 64 } }),
    leafClosed({ ...pendingLocator, kind: leafEnum('member_name') })] } }),
});
export function isAiTaskPendingApprovalQuery(value: unknown): value is AiTaskPendingApprovalQueryDraft {
  return validateAiLeafSchemaValue(AI_TASK_PENDING_APPROVAL_SCHEMAS.AiTaskPendingApprovalQueryDraft, value, {});
}
export function isAiTaskPendingApproval(value: unknown, query: AiTaskPendingApprovalQueryDraft): value is AiTaskPendingApprovalDraft {
  if (!validateAiLeafSchemaValue(AI_TASK_PENDING_APPROVAL_SCHEMAS.AiTaskPendingApprovalDraft, value, {})) return false;
  const { taskId, approval } = value as AiTaskPendingApprovalDraft;
  return taskId === query.taskId && (!approval || !query.reference || approval.proposalId === query.reference.proposalId
    && approval.proposalRevision === query.reference.proposalRevision);
}

/** Closed lookup on the original business read. Only the original receipt
 * reader can open an individual reference under the current business ACL. */
export const AI_TASK_BUSINESS_LOCATORS = Object.freeze({ view: 'receipt_locators', idMax: 36, limit: 20, revisionMax: 4294967295 } as const);
export interface AiTaskBusinessLocatorQueryDraft { taskId: string; view: typeof AI_TASK_BUSINESS_LOCATORS.view }
export interface AiTaskBusinessLocatorDraft {
  runId: string; stepId: string; sequence: number; revision: number; status: AiStepStatusDraft;
}
export interface AiTaskBusinessLocatorPageDraft {
  contractVersion: typeof AI_TASK_DRAFT_VERSION;
  taskId: string; taskRevision: number; steps: AiTaskBusinessLocatorDraft[]; incomplete: boolean;
}
const receiptLocatorId = (value: unknown): value is string => typeof value === 'string'
  && value.length <= AI_TASK_BUSINESS_LOCATORS.idMax && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
const receiptLocatorRevision = (value: unknown, max: number = AI_TASK_BUSINESS_LOCATORS.revisionMax): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;
function closedReceiptLocatorRecord(value: unknown, keys: string): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).sort().join(',') === keys;
}
export function isAiTaskBusinessLocatorQuery(value: unknown): value is AiTaskBusinessLocatorQueryDraft {
  return closedReceiptLocatorRecord(value, 'taskId,view') && value.view === AI_TASK_BUSINESS_LOCATORS.view && receiptLocatorId(value.taskId);
}
export function isAiTaskBusinessLocatorPage(value: unknown, taskId: string): value is AiTaskBusinessLocatorPageDraft {
  if (!closedReceiptLocatorRecord(value, 'contractVersion,incomplete,steps,taskId,taskRevision')
    || value.contractVersion !== AI_TASK_DRAFT_VERSION || value.taskId !== taskId || !receiptLocatorId(taskId)
    || !receiptLocatorRevision(value.taskRevision) || typeof value.incomplete !== 'boolean' || !Array.isArray(value.steps)
    || value.steps.length > AI_TASK_BUSINESS_LOCATORS.limit) return false;
  const steps = new Set<string>(), positions = new Set<string>();
  for (const step of value.steps) {
    if (!closedReceiptLocatorRecord(step, 'revision,runId,sequence,status,stepId') || !receiptLocatorId(step.stepId)
      || !receiptLocatorId(step.runId) || !receiptLocatorRevision(step.sequence) || !receiptLocatorRevision(step.revision)
      || !AI_STEP_STATUSES_DRAFT.includes(step.status as AiStepStatusDraft)) return false;
    const position = JSON.stringify([step.runId, step.sequence]);
    if (steps.has(step.stepId) || positions.has(position)) return false;
    steps.add(step.stepId);
    positions.add(position);
  }
  return true;
}

export interface AiTaskDecisionQueryDraft extends AiTaskReviewQueryDraft {
  proposal: import('./ai-approval-application-draft').AiApprovalApplicationDecisionDraft;
}
export type AiTaskHumanReviewDraft = AiTaskReviewQueryDraft & {
  taskRevision: number; checkpointRef: string; businessExecution: 'not_attested';
} & (
  | { kind: 'order'; review: import('./ai-approval-application-draft').AiApprovalApplicationReviewDraft;
      /** Server-derived original selection for the existing linked reprepare flow. */
      selection?: import('./ai-quote-selection-draft').AiQuoteSelectionProofDraft }
  | { kind: 'settings'; review: import('./ai-approved-settings-draft').AiApprovedSettingsReviewDraft }
);
export type AiTaskHumanDecisionReceiptDraft = AiTaskReviewQueryDraft & {
  receipt: import('./ai-approval-application-draft').AiApprovalApplicationReceiptDraft;
  businessExecution: 'not_attested';
};

/** Read-only selectors for one stored receipt. These are not replay or write
 * references; null means no original receipt was observed for this selector. */
export const AI_TASK_STORED_RECEIPT = Object.freeze({ decision: 'stored_decision', answer: 'stored_answer', revisionMax: 4294967294 } as const);
export type AiTaskStoredDecisionQueryDraft = { view: typeof AI_TASK_STORED_RECEIPT.decision; taskId: string;
  proposalId: string; proposalRevision: number };
export type AiTaskStoredAnswerQueryDraft = { view: typeof AI_TASK_STORED_RECEIPT.answer; taskId: string;
  requestId: string; expectedRevision: number };
export type AiTaskStoredReceiptQueryDraft = AiTaskStoredDecisionQueryDraft | AiTaskStoredAnswerQueryDraft;
export type AiTaskStoredDecisionDraft = AiTaskStoredDecisionQueryDraft & { receipt: null | { runId: string; stepId: string;
  approvalId: string; decision: 'approved' | 'rejected'; issuedAt: string } };
export type AiTaskStoredAnswerDraft = AiTaskStoredAnswerQueryDraft & { receipt: null | { receiptId: string; runId: string; taskRevision: number } };
export type AiTaskStoredReceiptDraft = AiTaskStoredDecisionDraft | AiTaskStoredAnswerDraft;

export function isAiTaskStoredReceipt(value: unknown, query: AiTaskStoredReceiptQueryDraft): value is AiTaskStoredReceiptDraft {
  const decision = query.view === AI_TASK_STORED_RECEIPT.decision;
  if (!closedReceiptLocatorRecord(value, decision ? 'proposalId,proposalRevision,receipt,taskId,view' : 'expectedRevision,receipt,requestId,taskId,view')
    || value.taskId !== query.taskId || value.view !== query.view
    || (decision ? value.proposalId !== query.proposalId || value.proposalRevision !== query.proposalRevision
      : value.requestId !== query.requestId || value.expectedRevision !== query.expectedRevision)) return false;
  const { receipt } = value;
  if (receipt === null) return true;
  return decision
    ? closedReceiptLocatorRecord(receipt, 'approvalId,decision,issuedAt,runId,stepId') && receiptLocatorId(receipt.runId)
      && receiptLocatorId(receipt.stepId) && receiptLocatorId(receipt.approvalId)
      && (receipt.decision === 'approved' || receipt.decision === 'rejected') && typeof receipt.issuedAt === 'string'
      && receipt.issuedAt.length <= 40 && Number.isFinite(Date.parse(receipt.issuedAt))
    : closedReceiptLocatorRecord(receipt, 'receiptId,runId,taskRevision') && receiptLocatorId(receipt.receiptId)
      && receiptLocatorId(receipt.runId) && receiptLocatorRevision(receipt.taskRevision, AI_TASK_STORED_RECEIPT.revisionMax);
}

/** Each original receipt source has its own bounded page and authorization.
 * A continuation is only a locator; it is not proof that a receipt can be read. */
export const AI_TASK_STORED_RECEIPT_PAGE = Object.freeze({ decisions: 'stored_decisions', answers: 'stored_answers',
  limit: 3, cursorMax: 256 } as const);
export type AiTaskStoredReceiptPageQueryDraft = { view: typeof AI_TASK_STORED_RECEIPT_PAGE.decisions | typeof AI_TASK_STORED_RECEIPT_PAGE.answers;
  taskId: string; cursor?: string };
export type AiTaskRecordedHumanReceiptDraft = (AiTaskStoredDecisionDraft & { receipt: NonNullable<AiTaskStoredDecisionDraft['receipt']> })
  | (AiTaskStoredAnswerDraft & { receipt: NonNullable<AiTaskStoredAnswerDraft['receipt']> });
export type AiTaskStoredReceiptPageDraft = Omit<AiTaskStoredReceiptPageQueryDraft, 'cursor'> & {
  taskRevision: number; items: AiTaskRecordedHumanReceiptDraft[]; nextCursor: string | null; incomplete: boolean;
};

export function isAiTaskStoredReceiptPage(value: unknown, query: AiTaskStoredReceiptPageQueryDraft): value is AiTaskStoredReceiptPageDraft {
  if (!closedReceiptLocatorRecord(value, 'incomplete,items,nextCursor,taskId,taskRevision,view')
    || !receiptLocatorId(query.taskId) || value.taskId !== query.taskId || value.view !== query.view
    || !receiptLocatorRevision(value.taskRevision) || typeof value.incomplete !== 'boolean' || !Array.isArray(value.items)
    || value.items.length > AI_TASK_STORED_RECEIPT_PAGE.limit || (value.nextCursor !== null && (!value.items.length
      || typeof value.nextCursor !== 'string' || value.nextCursor.length > AI_TASK_STORED_RECEIPT_PAGE.cursorMax
      || !/^[A-Za-z0-9_-]+$/u.test(value.nextCursor) || value.nextCursor === query.cursor))) return false;
  const ids = new Set<string>(), selectors = new Set<string>();
  for (const row of value.items) {
    const item: unknown = row;
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const fields = item as Record<string, unknown>;
    const selection: AiTaskStoredReceiptQueryDraft | undefined = query.view === AI_TASK_STORED_RECEIPT_PAGE.decisions
      ? receiptLocatorId(fields.proposalId) && receiptLocatorRevision(fields.proposalRevision, AI_TASK_STORED_RECEIPT.revisionMax)
        ? { view: AI_TASK_STORED_RECEIPT.decision, taskId: query.taskId, proposalId: fields.proposalId, proposalRevision: fields.proposalRevision } : undefined
      : query.view === AI_TASK_STORED_RECEIPT_PAGE.answers && receiptLocatorId(fields.requestId)
        && receiptLocatorRevision(fields.expectedRevision, AI_TASK_STORED_RECEIPT.revisionMax)
        ? { view: AI_TASK_STORED_RECEIPT.answer, taskId: query.taskId, requestId: fields.requestId, expectedRevision: fields.expectedRevision } : undefined;
    if (!selection || !isAiTaskStoredReceipt(item, selection) || !item.receipt) return false;
    const key = item.view === AI_TASK_STORED_RECEIPT.decision ? item.receipt.approvalId : item.receipt.receiptId;
    const selector = JSON.stringify(selection);
    if (ids.has(key) || selectors.has(selector)) return false;
    ids.add(key); selectors.add(selector);
  }
  return true;
}
/** Original Core receipt only; not a lease, retry instruction or payment fact. */
export type AiTaskBusinessObservationDraft = AiTaskReviewQueryDraft & {
  observedAt: string; execution: 'read_only_no_start_no_reconnect_side_effect';
  payment: 'not_inferred'; fulfillment: 'not_inferred';
} & (
  | { status: 'committed'; kind: 'order'; order: { id: string; status: string; quoteId: string } }
  | { status: 'committed'; kind: 'settings'; receipt: import('./ai-approved-settings-draft').AiApprovedSettingsOperationReceiptDraft }
  | { status: 'unknown' | 'not_observed'; kind: 'order' | 'settings'; retryable: false }
);

/** Explicit member-profile receipt view on the existing original business read.
 * It carries no names, proposed fields, approval digest or operation key. */
export const AI_TASK_PROFILE_RECEIPT = Object.freeze({ view: 'member_profile_receipt', customerIdMax: 191,
  execution: 'read_only_no_start_no_reconnect_side_effect' } as const);
type ProfileReceiptStep = Readonly<{ runId: string; stepId: string }>;
export type AiTaskProfileReceiptReferenceDraft = Readonly<ProfileReceiptStep & { receiptId: string; resultRevision: number }>;
export type AiTaskProfileReceiptQueryDraft = Readonly<{ view: typeof AI_TASK_PROFILE_RECEIPT.view; taskId: string } & (
  | { reference?: AiTaskProfileReceiptReferenceDraft; step?: never }
  // An unresolved original Step may not yet have a receipt ID to open.
  | { reference?: never; step: ProfileReceiptStep }
)>;
export type AiTaskProfileReceiptDraft = Readonly<{
  view: typeof AI_TASK_PROFILE_RECEIPT.view; contractVersion: typeof AI_TASK_DRAFT_VERSION;
  taskId: string; taskRevision: number; runId: string; observedAt: string;
  execution: typeof AI_TASK_PROFILE_RECEIPT.execution;
} & (
  | { status: 'committed'; stepId: string; receipt: Readonly<{ receiptId: string; resultRevision: number; committedAt: string; customerId: string }> }
  | { status: 'unknown'; stepId: string; receipt: null; retryable: false }
  | { status: 'not_observed'; stepId: string | null; receipt: null; retryable: false }
)>;

export function isAiTaskProfileReceiptReference(value: unknown): value is AiTaskProfileReceiptReferenceDraft {
  return closedReceiptLocatorRecord(value, 'receiptId,resultRevision,runId,stepId') && receiptLocatorId(value.runId)
    && receiptLocatorId(value.stepId) && receiptLocatorId(value.receiptId) && receiptLocatorRevision(value.resultRevision);
}
export function isAiTaskProfileReceiptQuery(value: unknown): value is AiTaskProfileReceiptQueryDraft {
  return (closedReceiptLocatorRecord(value, 'taskId,view')
    || closedReceiptLocatorRecord(value, 'reference,taskId,view') && isAiTaskProfileReceiptReference(value.reference)
    || closedReceiptLocatorRecord(value, 'step,taskId,view') && closedReceiptLocatorRecord(value.step, 'runId,stepId')
      && receiptLocatorId(value.step.runId) && receiptLocatorId(value.step.stepId))
    && value.view === AI_TASK_PROFILE_RECEIPT.view && receiptLocatorId(value.taskId);
}
export function isAiTaskProfileReceipt(value: unknown, query: AiTaskProfileReceiptQueryDraft): value is AiTaskProfileReceiptDraft {
  const time = (candidate: unknown) => typeof candidate === 'string' && candidate.length === 24
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(candidate) && Number.isFinite(Date.parse(candidate));
  const base = 'contractVersion,execution,observedAt,receipt,';
  const tail = 'runId,status,stepId,taskId,taskRevision,view';
  const step = query.step ?? query.reference;
  if (!(closedReceiptLocatorRecord(value, base + tail) || closedReceiptLocatorRecord(value, base + 'retryable,' + tail))
    || value.view !== query.view || value.contractVersion !== AI_TASK_DRAFT_VERSION || value.execution !== AI_TASK_PROFILE_RECEIPT.execution
    || value.taskId !== query.taskId || !receiptLocatorId(value.taskId) || !receiptLocatorRevision(value.taskRevision)
    || !receiptLocatorId(value.runId) || !time(value.observedAt)
    || step && (value.runId !== step.runId || value.stepId !== step.stepId)) return false;
  const { receipt } = value;
  if (value.status !== 'committed') return !query.reference && value.retryable === false && receipt === null
    && (value.status === 'not_observed' && value.stepId === null
      || (value.status === 'unknown' || value.status === 'not_observed') && receiptLocatorId(value.stepId));
  return !Object.hasOwn(value, 'retryable') && receiptLocatorId(value.stepId)
    && closedReceiptLocatorRecord(receipt, 'committedAt,customerId,receiptId,resultRevision')
    && typeof receipt.customerId === 'string' && receipt.customerId.length <= AI_TASK_PROFILE_RECEIPT.customerIdMax
    && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(receipt.customerId) && receiptLocatorId(receipt.receiptId)
    && receiptLocatorRevision(receipt.resultRevision) && time(receipt.committedAt)
    && (!query.reference || receipt.receiptId === query.reference.receiptId && receipt.resultRevision === query.reference.resultRevision);
}
export interface AiTaskHumanContinueDraft extends AiTaskReviewQueryDraft {
  checkpointRef: string; expectedTaskRevision: number;
  proposal: import('./ai-approval-application-draft').AiApprovalApplicationReferenceDraft;
}
/** A runner response is not a Core receipt. Observe the original business
 * result independently; never auto retry an interrupted continuation. */
export type AiTaskHumanContinuationDraft = AiTaskReviewQueryDraft & {
  automaticRetry: false; businessExecution: 'read_original_receipt';
} & (
  | { kind: 'not_started'; reason: string }
  | { kind: 'run_outcome'; status: 'succeeded' | 'partially_succeeded' | 'paused' | 'cancel_requested' | 'cancelled' | 'unknown' | 'unavailable' | 'failed' }
);

/** Original clarification only. A response/selection is not business approval;
 * resuming can run the existing configured successor, never a caller's plan. */
export interface AiTaskClarificationQueryDraft { taskId: string }
export interface AiTaskClarificationObservationDraft extends AiTaskClarificationQueryDraft {
  input: { requestId: string; revision: number; expiresAt: string;
    contract: import('./ai-task-input-draft').AiTaskInputContractDraft } | null;
  execution: 'read_only_no_start_no_reconnect_side_effect';
}

/** Pending item for task collections. The exact input reader owns the form
 * contract; this locator cannot submit an answer or restart a Run. */
export const AI_TASK_PENDING_INPUT = 'pending_input' as const;
type AiTaskPendingInputReference = { requestId: string; revision: number };
export interface AiTaskPendingInputQueryDraft extends AiTaskClarificationQueryDraft {
  view: typeof AI_TASK_PENDING_INPUT; reference?: AiTaskPendingInputReference;
}
export interface AiTaskPendingInputDraft extends AiTaskClarificationQueryDraft {
  view: typeof AI_TASK_PENDING_INPUT; taskRevision: number; sceneCode: string; sceneVersion: string;
  input: (AiTaskPendingInputReference & { expiresAt: string }) | null;
  execution: AiTaskClarificationObservationDraft['execution'];
}
const pendingInputId = { ...leafId(), maxLength: 36 }, pendingInputView = leafEnum(AI_TASK_PENDING_INPUT);
const pendingInputReference = { requestId: pendingInputId, revision: leafInt(1, 4294967294) };
export const AI_TASK_PENDING_INPUT_SCHEMAS = Object.freeze({
  AiTaskPendingInputQueryDraft: leafClosed({ view: pendingInputView, taskId: pendingInputId, reference: leafClosed(pendingInputReference) }, ['view', 'taskId']),
  AiTaskPendingInputDraft: leafClosed({ view: pendingInputView, taskId: pendingInputId, taskRevision: leafInt(1, 4294967295),
    sceneCode: leafId(), sceneVersion: leafId(), input: { oneOf: [{ type: 'null' }, leafClosed({ ...pendingInputReference, expiresAt: leafTime })] },
    execution: leafEnum('read_only_no_start_no_reconnect_side_effect') }),
});
export function isAiTaskPendingInputQuery(value: unknown): value is AiTaskPendingInputQueryDraft {
  return validateAiLeafSchemaValue(AI_TASK_PENDING_INPUT_SCHEMAS.AiTaskPendingInputQueryDraft, value, {});
}
export function isAiTaskPendingInput(value: unknown, query: AiTaskPendingInputQueryDraft): value is AiTaskPendingInputDraft {
  if (!validateAiLeafSchemaValue(AI_TASK_PENDING_INPUT_SCHEMAS.AiTaskPendingInputDraft, value, {})) return false;
  const { taskId, input } = value as AiTaskPendingInputDraft;
  return taskId === query.taskId && (!input || !query.reference || input.requestId === query.reference.requestId && input.revision === query.reference.revision);
}

export interface AiTaskClarificationAnswerDraft { submission: import('./ai-task-input-draft').AiTaskInputSubmissionDraft }
/** Safe original-operation reference without answer content. Receipt lookup is
 * read-only; explicit continue must resolve stored answers on the server and
 * pass the original execution host. Never a new submission or retry grant. */
export interface AiTaskClarificationReceiptQueryDraft {
  reference: Pick<import('./ai-task-input-draft').AiTaskInputSubmissionDraft, 'taskId' | 'requestId' | 'expectedRevision' | 'submissionKey'>;
}
export type AiTaskClarificationContinueQueryDraft = AiTaskClarificationAnswerDraft | AiTaskClarificationReceiptQueryDraft;
export interface AiTaskClarificationProgressDraft {
  taskId: string; requestId: string; automaticRetry: false; businessExecution: 'not_inferred_from_input';
  receipt: { state: 'not_observed' } | { state: 'observed'; receiptId: string; taskRevision: number;
    runId: string | null; replayed: boolean | null };
  continuation: { kind: 'not_attempted' } | { kind: 'not_started'; reason: string } | { kind: 'unavailable'; errorCode: string }
    | { kind: 'run_outcome'; status: 'succeeded' | 'partially_succeeded' | 'paused' | 'cancel_requested' | 'cancelled' | 'unknown' | 'unavailable' | 'failed';
      stopReason: 'input_limit_reached' | null; nextAction: 'manual_handoff' | null; errorCode: string | null };
}
