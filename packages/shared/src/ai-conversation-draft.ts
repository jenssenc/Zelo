/** Conversation/turn contracts, separate from Task/Run and their budgets.
 * IDs locate owner-authorized records, never create grants. Contract publication
 * does not register a persistence provider, accept a message or start a model. */
import type { AiSceneCode, AiConversationRequestBodyDraft, AiSceneRequestReadDraft } from './ai-scene-request-draft';
import { AI_GATEWAY_MODEL_CATALOGUE_SCHEMA, isAiGatewayModelCatalogue, validateAiLeafSchemaValue,
  isAiGatewayModelObservation, type AiGatewayModelCatalogueDraft } from '@rental-os/platform-contracts/ai-gateway';
import { CoreAiPresetReferenceSchema, CoreAiConversationPresetSchema, type CoreAiPresetReference,
  type CoreAiConversationPreset } from '@rental-os/core-contracts/ai';
import { coreOpenApiSchema } from '@rental-os/core-contracts';
import { AI_SCENE_CODES, AI_SCENE_REQUEST_DRAFT_VERSION } from './ai-scene-request-draft';
import { AI_QUOTE_DELIVERABLES, type AiQuoteDeliverableDraft } from './ai-quote-goal-draft';
import type { AiSceneModelResultObservationDraft } from './ai-scene-model-observation-draft';
import { AI_TASK_DRAFT_VERSION, type AiTaskModelObservationDraft } from './ai-task-draft';
import { AI_WORKBENCH_DISPLAY_HTTP_SCHEMAS } from './ai-workbench-display-http-draft';
import { AI_WORKBENCH_MODEL_CONTROL_SCHEMAS } from './ai-workbench-model-control-draft';
import { leafClosed as object, leafEnum as choice, leafId as id, leafInt as integer,
  leafList as list, leafRef as ref, leafText as text, leafTime as time, type AiLeafSchemaDraft } from './ai-gateway-draft-schemas';

import { AI_CONVERSATION_DRAFT_VERSION, AI_ORIGINAL_RESULT_LOCATOR_SCHEMAS, AI_CONVERSATION_FILE_HTTP_DRAFT, AI_CONVERSATION_FILE_SCHEMAS, type AiConversationReferenceDraft,
  type AiConversationTurnReferenceDraft, AI_TASK_LIVE_TEXT_PREVIEW_SCHEMA, AI_LIVE_TEXT_PREVIEW_MAX_BYTES,
  AI_LIVE_TEXT_PREVIEW_MAX_REVISION, type AiTaskLiveTextPreviewDraft } from '@rental-os/platform-contracts/ai-original-result';
export { AI_CONVERSATION_DRAFT_VERSION, type AiConversationReferenceDraft, type AiConversationTurnReferenceDraft,
  type AiConversationTaskResultReadDraft,
  type AiConversationModelResultReadDraft } from '@rental-os/platform-contracts/ai-original-result';
interface Version { draftVersion: typeof AI_CONVERSATION_DRAFT_VERSION }
export const AI_CONVERSATION_UNSTARTED_DRAFT_VERSION = 'ain-conversation-unstarted-draft-1' as const;
export interface AiConversationUnstartedCloseDraft {
  draftVersion: typeof AI_CONVERSATION_UNSTARTED_DRAFT_VERSION;
  conversationId: string; operationKey: string; expectedRevision: number; turnId: string; originalInputRef: string;
}
export interface AiConversationUnstartedReceiptDraft {
  draftVersion: typeof AI_CONVERSATION_UNSTARTED_DRAFT_VERSION; operationKey: string; retryable: false;
  status: 'observed'; conversationId: string; revision: number; operation: 'close_unstarted';
  creation: 'permanently_closed'; task: 'not_created'; taskCancellation: 'not_requested'; businessRecords: 'not_modified';
}
export interface AiConversationCreateDraft extends Version {
  operationKey: string; capabilityCode: AiSceneCode;
  /** 仅选择准确模板；主体、摘要与配置修订由原服务端捕获。旧宿主不能忽略此选择。 */
  capabilityPreset?: CoreAiPresetReference;
}
/** A current capability or an existing owned conversation, never a model grant. */
export type AiConversationModelsReadDraft = Version & { capabilityCode: AiSceneCode; capabilityVersion: string }
  & ({ capabilityPreset: CoreAiConversationPreset; conversationId?: never }
    | { conversationId: string; capabilityPreset?: never });
export interface AiConversationModelsResponseDraft { request: AiConversationModelsReadDraft; catalogue: AiGatewayModelCatalogueDraft }
export interface AiConversationReadDraft extends AiConversationReferenceDraft { includeClosedTurn?: true }
export interface AiConversationOperationRequestDraft extends Version { operationKey: string }
export interface AiConversationTurnListDraft extends AiConversationReferenceDraft { limit: number; beforeId?: string }
export interface AiConversationMutationDraft extends AiConversationReferenceDraft { operationKey: string; expectedRevision: number }
/** The capability filter narrows owned history before pagination; it is not a grant. */
export interface AiConversationListDraft extends Version { status: 'active' | 'archived'; limit: number; beforeId?: string; capabilityCode?: AiSceneCode;
  /** 按原不可变绑定过滤后分页；不是当前模板授权。 */
  capabilityPreset?: CoreAiPresetReference }
/** No message text duplication: the original typed request owns its body and
 * retention. admissionKey identifies the attempted round even if its reply is
 * lost. Recovery must never silently choose a new original request key. */
export interface AiConversationTurnAdmissionDraft extends AiConversationReferenceDraft {
  expectedRevision: number; admissionKey: string; request: AiConversationRequestBodyDraft;
}
export type AiConversationModelResultResponseDraft = AiConversationTurnReferenceDraft & {
  turn: AiConversationTurnObservationDraft; execution: 'read_only_no_start_no_dispatch';
} & (
  | { status: 'observed'; result: AiSceneModelResultObservationDraft }
  | { status: 'material_erased'; result: null; nextAction: 'original_task_center' }
);
/** An erased body is not reconstructed from metadata. A Task locator needs its
 * current task-read authority; a no-Task closure needs the permanent creation
 * fence and original closure/erasure receipts. Neither grants a new send. */
export type AiConversationTurnObservationDraft = {
  admissionKey: string; turnId: string; originalRequestKey: string;
  requestHash: string; capabilityCode: AiSceneCode; capabilityVersion: string;
  createdAt: string; automaticRetry: false;
  status: 'original_bound'; original: AiSceneRequestReadDraft;
  execution: 'not_inferred_from_association';
  /** Original input projection only; erased bodies never retain this choice. */
  quoteDeliverable?: AiQuoteDeliverableDraft;
} & (
  | { material: 'retained'; task: { taskId: string; runId: string } | null }
  | { material: 'erased'; task: { taskId: string; runId: string } }
  | { material: 'retained' | 'erased'; task: null; creation: 'permanently_closed'; closeOperationKey: string }
);
export interface AiConversationAdmissionResponseDraft extends AiConversationTurnReferenceDraft {
  result: AiConversationTurnObservationDraft | null; absence: 'not_proof_of_no_commit'; retryable: false;
  /** Only an original durable rejection may release an admission journal.
   * A missing turn or ordinary error never supplies this proof. */
  rejection?: { kind: 'model_selection'; requestHash: string; expectedRevision: number;
    admission: 'permanently_rejected'; task: 'not_created_from_this_admission'; nextAction: 'refresh_models_and_select' };
}
export type AiConversationAdmissionRejectionDraft = AiConversationAdmissionResponseDraft & {
  result: null; rejection: NonNullable<AiConversationAdmissionResponseDraft['rejection']> };
export interface AiConversationObservationDraft extends AiConversationReferenceDraft {
  revision: number; capabilityCode: AiSceneCode; status: 'active' | 'archived';
  /** 仅已绑定的新会话提供；旧无绑定记录不补造元数据。 */
  capabilityBinding?: CoreAiConversationPreset;
  capabilityVersion?: string;
  currentTurn: AiConversationTurnObservationDraft | null;
  closedTurn?: { operationKey: string; turnId: string; admissionKey: string; originalInputRef: string; requestHash: string };
  createdAt: string; updatedAt: string;
  taskCancellation: 'separate_original_operation'; businessRecords: 'not_modified';
}
export type AiConversationOperationObservationDraft = AiConversationUnstartedReceiptDraft | (Version & { operationKey: string; retryable: false } & (
  | { status: 'observed'; conversationId: string; revision: number; operation: 'create' | 'archive' | 'delete' | 'release_turn';
      taskCancellation: 'not_requested'; businessRecords: 'not_modified' }
  | { status: 'not_observed'; nextAction: 'read_original_operation'; absence: 'not_proof_of_no_commit' }
));
export interface AiConversationListResponseDraft extends Version {
  items: Array<Pick<AiConversationObservationDraft, 'conversationId' | 'revision' | 'capabilityCode' | 'status' | 'createdAt' | 'updatedAt'
    | 'capabilityBinding' | 'capabilityVersion'>>;
  nextBeforeId: string | null; coverage: 'page_not_total';
}
export interface AiConversationTurnPageDraft extends Version {
  conversationId: string; items: AiConversationTurnObservationDraft[]; nextBeforeId: string | null;
  coverage: 'page_not_total'; execution: 'not_started_by_read';
}
/** A server-selected original or receipt-proven successor. The admission Run
 * remains unchanged; a new locator is read authority, never permission to run. */
export type AiConversationTaskResultDraft = Version & {
  conversationId: string; admissionKey: string; turn: AiConversationTurnObservationDraft;
  execution: 'read_only_no_start_no_dispatch';
} & ({ status: 'observed'; result: AiTaskModelObservationDraft; lineage: {
  kind: 'original_run' | 'human_answer' | 'model_control'; originRunId: string;
  runId: string; runSequence: number; proofHash: string;
} } | { status: 'material_erased' | 'no_task_observed'; result: null; lineage: null }
  | { status: 'no_unique_result'; result: null; lineage: null; liveText?: AiTaskLiveTextPreviewDraft });

export const AI_CONVERSATION_HTTP_DRAFT = Object.freeze({ basePath: AI_CONVERSATION_FILE_HTTP_DRAFT.basePath, operations: {
  models: { request: 'AiConversationModelsReadDraft', response: 'AiConversationModelsResponseDraft', write: false },
  create: { request: 'AiConversationCreateDraft', response: 'AiConversationOperationObservationDraft', write: true },
  read: { request: 'AiConversationReferenceDraft', response: 'AiConversationObservationDraft', write: false },
  list: { request: 'AiConversationListDraft', response: 'AiConversationListResponseDraft', write: false },
  archive: { request: 'AiConversationMutationDraft', response: 'AiConversationOperationObservationDraft', write: true },
  delete: { request: 'AiConversationMutationDraft', response: 'AiConversationOperationObservationDraft', write: true },
  operation: { request: 'AiConversationOperationRequestDraft', response: 'AiConversationOperationObservationDraft', write: false },
  admit: { request: 'AiConversationTurnAdmissionDraft', response: 'AiConversationAdmissionResponseDraft', write: true },
  ...AI_CONVERSATION_FILE_HTTP_DRAFT.operations,
  admission: { request: 'AiConversationTurnReferenceDraft', response: 'AiConversationAdmissionResponseDraft', write: false },
  turns: { request: 'AiConversationTurnListDraft', response: 'AiConversationTurnPageDraft', write: false },
  release: { request: 'AiConversationMutationDraft', response: 'AiConversationOperationObservationDraft', write: true },
  modelResult: { request: 'AiConversationModelResultReadDraft', response: 'AiConversationModelResultResponseDraft', write: false },
  'task-result': { request: 'AiConversationTaskResultReadDraft', response: 'AiConversationTaskResultDraft', write: false },
  display: { request: 'AiWorkbenchDisplayReadDraft', response: 'AiWorkbenchDisplayMaterialDraft', write: false },
  'display-revalidate': { request: 'AiWorkbenchDisplayRevalidateDraft', response: 'AiWorkbenchDisplayMaterialDraft', write: false },
  'display-source': { request: 'AiWorkbenchDisplaySourceReadDraft', response: 'AiWorkbenchDisplaySourceDraft', write: false },
  'model-control-prepare': { request: 'AiWorkbenchDisplayReadDraft', response: 'AiWorkbenchModelControlPreparation', write: false },
  'model-control': { request: 'AiWorkbenchModelControlCommand', response: 'AiWorkbenchModelControlObservation', write: true },
  'model-control-read': { request: 'AiWorkbenchModelControlReference', response: 'AiWorkbenchModelControlObservation', write: false },
  closeUnstarted: { request: 'AiConversationUnstartedCloseDraft', response: 'AiConversationUnstartedReceiptDraft', write: true },
} } as const);
const key = { ...id(), maxLength: 128 };
// The server's original rejection records share this ledger. User lifecycle
// writes cannot occupy their namespace; historical operation reads stay valid.
const userOperationKey = { ...key, pattern: '^(?!admission-reject:)[A-Za-z0-9][A-Za-z0-9._:-]*$' };
const version = { draftVersion: choice(AI_CONVERSATION_DRAFT_VERSION) }, revision = integer(1, 4294967294);
const reference = { ...version, conversationId: id() }, operation = { ...reference, operationKey: userOperationKey, expectedRevision: revision };
const nil: AiLeafSchemaDraft = { type: 'null' }, no: AiLeafSchemaDraft = { type: 'boolean', const: false };
const hash: AiLeafSchemaDraft = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const capability = choice(...AI_SCENE_CODES);
const turn = { admissionKey: key, turnId: id(), originalRequestKey: text(128), requestHash: hash,
  capabilityCode: capability, capabilityVersion: id(), createdAt: time, automaticRetry: no };
const summary = { conversationId: id(), revision, capabilityCode: capability, status: choice('active', 'archived'), createdAt: time, updatedAt: time };
const boundSummary = { capabilityBinding: coreOpenApiSchema(CoreAiConversationPresetSchema), capabilityVersion: id() };
const unstartedReceipt = object({ draftVersion: choice(AI_CONVERSATION_UNSTARTED_DRAFT_VERSION), operationKey: key, retryable: no,
  status: choice('observed'), conversationId: id(), revision, operation: choice('close_unstarted'),
  creation: choice('permanently_closed'), task: choice('not_created'), taskCancellation: choice('not_requested'), businessRecords: choice('not_modified') });
export const AI_CONVERSATION_SCHEMAS: Record<string, AiLeafSchemaDraft> = {
  ...AI_CONVERSATION_FILE_SCHEMAS,
  ...AI_WORKBENCH_MODEL_CONTROL_SCHEMAS,
  ...AI_WORKBENCH_DISPLAY_HTTP_SCHEMAS,
  AiConversationModelsReadDraft: { oneOf: [
    object({ ...version, capabilityCode: capability, capabilityVersion: id(), capabilityPreset: coreOpenApiSchema(CoreAiConversationPresetSchema) }),
    object({ ...version, capabilityCode: capability, capabilityVersion: id(), conversationId: id() }),
  ] },
  AiConversationModelsResponseDraft: object({ request: ref('AiConversationModelsReadDraft'), catalogue: AI_GATEWAY_MODEL_CATALOGUE_SCHEMA }),
  AiConversationUnstartedCloseDraft: object({ draftVersion: choice(AI_CONVERSATION_UNSTARTED_DRAFT_VERSION),
    conversationId: id(), operationKey: userOperationKey, expectedRevision: revision, turnId: id(), originalInputRef: id() }),
  AiConversationUnstartedReceiptDraft: unstartedReceipt,
  AiConversationCreateDraft: object({ ...version, operationKey: userOperationKey, capabilityCode: capability,
    capabilityPreset: coreOpenApiSchema(CoreAiPresetReferenceSchema) }, ['draftVersion', 'operationKey', 'capabilityCode']),
  AiConversationReferenceDraft: object({ ...reference, includeClosedTurn: { type: 'boolean', const: true } }, Object.keys(reference)),
  AiConversationOperationRequestDraft: object({ ...version, operationKey: { ...id(), maxLength: 128 } }),
  AiConversationTurnListDraft: object({ ...reference, limit: integer(1, 20), beforeId: id() }, ['draftVersion', 'conversationId', 'limit']),
  AiConversationMutationDraft: object(operation),
  AiConversationListDraft: object({ ...version, status: choice('active', 'archived'), limit: integer(1, 20), beforeId: id(), capabilityCode: capability,
    capabilityPreset: coreOpenApiSchema(CoreAiPresetReferenceSchema) }, ['draftVersion', 'status', 'limit']),
  AiConversationTurnAdmissionDraft: object({ ...reference, expectedRevision: revision, admissionKey: { ...id(), maxLength: 128 }, request: ref('AiConversationRequestBodyDraft') }),
  AiConversationTurnReferenceDraft: AI_ORIGINAL_RESULT_LOCATOR_SCHEMAS.AiConversationTurnReferenceDraft,
  AiConversationTaskResultReadDraft: AI_ORIGINAL_RESULT_LOCATOR_SCHEMAS.AiConversationTaskResultReadDraft,
  AiConversationModelResultReadDraft: AI_ORIGINAL_RESULT_LOCATOR_SCHEMAS.AiConversationModelResultReadDraft,
  AiConversationTaskResultDraft: { oneOf: [
    object({ ...reference, admissionKey: key, turn: ref('AiConversationTurnObservationDraft'), status: choice('observed'),
      result: ref('AiTaskModelObservationDraft'), lineage: object({ kind: choice('original_run', 'human_answer', 'model_control'),
        originRunId: id(), runId: id(), runSequence: revision, proofHash: hash }), execution: choice('read_only_no_start_no_dispatch') }),
    object({ ...reference, admissionKey: key, turn: ref('AiConversationTurnObservationDraft'),
      status: choice('material_erased', 'no_task_observed', 'no_unique_result'), result: nil, lineage: nil,
      execution: choice('read_only_no_start_no_dispatch') }),
    object({ ...reference, admissionKey: key, turn: ref('AiConversationTurnObservationDraft'),
      status: choice('no_unique_result'), result: nil, lineage: nil, liveText: AI_TASK_LIVE_TEXT_PREVIEW_SCHEMA,
      execution: choice('read_only_no_start_no_dispatch') })] },
  AiConversationModelResultResponseDraft: { oneOf: [
    object({ ...reference, admissionKey: key, turn: ref('AiConversationTurnObservationDraft'), status: choice('observed'),
      result: ref('AiSceneModelResultObservationDraft'), execution: choice('read_only_no_start_no_dispatch') }),
    object({ ...reference, admissionKey: key, turn: ref('AiConversationTurnObservationDraft'), status: choice('material_erased'),
      result: nil, nextAction: choice('original_task_center'), execution: choice('read_only_no_start_no_dispatch') }),
  ] },
  AiConversationTurnObservationDraft: { oneOf: [
    object({ ...turn, status: choice('original_bound'), original: ref('AiSceneRequestReadDraft'), material: choice('retained'),
      quoteDeliverable: choice(...AI_QUOTE_DELIVERABLES), task: { oneOf: [object({ taskId: id(), runId: id() }), nil] }, execution: choice('not_inferred_from_association') },
      [...Object.keys(turn), 'status', 'original', 'material', 'task', 'execution']),
    object({ ...turn, status: choice('original_bound'), original: ref('AiSceneRequestReadDraft'), material: choice('erased'),
      task: object({ taskId: id(), runId: id() }), execution: choice('not_inferred_from_association') }),
    object({ ...turn, status: choice('original_bound'), original: ref('AiSceneRequestReadDraft'), material: choice('retained', 'erased'), task: nil,
      creation: choice('permanently_closed'), closeOperationKey: key, execution: choice('not_inferred_from_association') }),
  ] },
  AiConversationAdmissionResponseDraft: { oneOf: [
    object({ ...reference, admissionKey: key, result: { oneOf: [ref('AiConversationTurnObservationDraft'), nil] },
      absence: choice('not_proof_of_no_commit'), retryable: no }),
    ref('AiConversationAdmissionRejectionDraft'),
  ] },
  AiConversationAdmissionRejectionDraft: object({ ...reference, admissionKey: key, result: nil,
    absence: choice('not_proof_of_no_commit'), retryable: no, rejection: object({ kind: choice('model_selection'), requestHash: hash,
      expectedRevision: revision, admission: choice('permanently_rejected'), task: choice('not_created_from_this_admission'),
      nextAction: choice('refresh_models_and_select') }) }),
  AiConversationObservationDraft: object({ ...version, ...summary, ...boundSummary, currentTurn: { oneOf: [ref('AiConversationTurnObservationDraft'), nil] },
    closedTurn: object({ operationKey: key, turnId: id(), admissionKey: key, originalInputRef: id(), requestHash: hash }),
    taskCancellation: choice('separate_original_operation'), businessRecords: choice('not_modified') }, [...Object.keys(version), ...Object.keys(summary), 'currentTurn', 'taskCancellation', 'businessRecords']),
  AiConversationOperationObservationDraft: { oneOf: [unstartedReceipt, object({ ...version, operationKey: key, retryable: no, status: choice('observed'),
    conversationId: id(), revision, operation: choice('create', 'archive', 'delete', 'release_turn'), taskCancellation: choice('not_requested'), businessRecords: choice('not_modified') }),
    object({ ...version, operationKey: key, retryable: no, status: choice('not_observed'), nextAction: choice('read_original_operation'),
      absence: choice('not_proof_of_no_commit') })] },
  AiConversationListResponseDraft: object({ ...version, items: list(object({ ...summary, ...boundSummary }, Object.keys(summary)), 20),
    nextBeforeId: { oneOf: [id(), nil] }, coverage: choice('page_not_total') }),
  AiConversationTurnPageDraft: object({ ...reference, items: list(ref('AiConversationTurnObservationDraft'), 20), nextBeforeId: { oneOf: [id(), nil] },
    coverage: choice('page_not_total'), execution: choice('not_started_by_read') }),
};

function conversationClosed(input: unknown, keys: readonly string[]): input is Record<string, unknown> {
  return !!input && typeof input === 'object' && !Array.isArray(input)
    && Object.keys(input).length === keys.length && Object.keys(input).every(key => keys.includes(key));
}
export function validateAiConversationModelsResponseDraft(value: unknown, query: AiConversationModelsReadDraft): value is AiConversationModelsResponseDraft {
  if (!validateAiLeafSchemaValue(AI_CONVERSATION_SCHEMAS.AiConversationModelsReadDraft, query, AI_CONVERSATION_SCHEMAS)
    || !validateAiLeafSchemaValue(AI_CONVERSATION_SCHEMAS.AiConversationModelsResponseDraft, value, AI_CONVERSATION_SCHEMAS)) return false;
  const result = value as AiConversationModelsResponseDraft, request = result.request;
  if (request.draftVersion !== query.draftVersion || request.capabilityCode !== query.capabilityCode
    || request.capabilityVersion !== query.capabilityVersion || request.conversationId !== query.conversationId
    || !isAiGatewayModelCatalogue(result.catalogue)) return false;
  if (query.capabilityPreset) return Boolean(request.capabilityPreset && Object.keys(query.capabilityPreset).every(key =>
    query.capabilityPreset![key as keyof CoreAiConversationPreset] === request.capabilityPreset![key as keyof CoreAiConversationPreset]));
  return !request.capabilityPreset;
}
function conversationId(input: unknown): input is string {
  return typeof input === 'string' && input.length >= 1 && input.length <= 191 && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(input);
}
function conversationTime(input: unknown): input is string {
  if (typeof input !== 'string' || input.length < 20 || input.length > 40 || !Number.isFinite(Date.parse(input))) return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/u.exec(input);
  if (!match || Number(match[4]) > 23 || Number(match[5]) > 59 || Number(match[6]) > 59) return false;
  const date = new Date(0); date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3]);
}
function conversationRevision(input: unknown): input is number {
  return typeof input === 'number' && Number.isSafeInteger(input) && input >= 1 && input <= 4294967294;
}
/** Browser-safe validation of the closed history page. Schema validity does not
 * authorize a row: the server rechecks the current owner/scope before returning. */
export function validateAiConversationListResponseDraft(value: unknown, query: AiConversationListDraft): value is AiConversationListResponseDraft {
  const closed = conversationClosed, identifier = conversationId, timestamp = conversationTime;
  if (!closed(value, ['draftVersion', 'items', 'nextBeforeId', 'coverage']) || value.draftVersion !== AI_CONVERSATION_DRAFT_VERSION
    || value.coverage !== 'page_not_total' || !Array.isArray(value.items) || value.items.length > 20 || value.items.length > query.limit
    || value.nextBeforeId !== null && !identifier(value.nextBeforeId)) return false;
  const seen = new Set<string>();
  for (const row of value.items) {
    const bound = !!row && typeof row === 'object' && 'capabilityBinding' in row;
    if (!closed(row, ['conversationId', 'revision', 'capabilityCode', 'status', 'createdAt', 'updatedAt',
      ...(bound ? ['capabilityBinding', 'capabilityVersion'] : [])])
      || !identifier(row.conversationId) || seen.has(row.conversationId)
      || typeof row.revision !== 'number' || !Number.isSafeInteger(row.revision) || row.revision < 1 || row.revision > 4294967294
      || !AI_SCENE_CODES.includes(row.capabilityCode as AiSceneCode) || row.status !== query.status
      || query.capabilityCode !== undefined && row.capabilityCode !== query.capabilityCode
      || !timestamp(row.createdAt) || !timestamp(row.updatedAt)
      || bound && (!CoreAiConversationPresetSchema.safeParse(row.capabilityBinding).success || !identifier(row.capabilityVersion))) return false;
    if (query.capabilityPreset) {
      const binding = CoreAiConversationPresetSchema.safeParse(row.capabilityBinding);
      if (!binding.success || !CoreAiPresetReferenceSchema.safeParse(query.capabilityPreset).success
        || binding.data.coreId !== query.capabilityPreset.coreId || binding.data.presetId !== query.capabilityPreset.presetId
        || binding.data.templateVersion !== query.capabilityPreset.templateVersion) return false;
    }
    seen.add(row.conversationId);
  }
  // A continuation must name the last returned row, not an arbitrary cursor.
  return value.nextBeforeId === null || value.items.length === query.limit && value.items.at(-1)?.conversationId === value.nextBeforeId;
}

/** A retained/erased locator is not an execution or re-send grant. Only the
 * closed original-reference fields may reach a history consumer. */
export function validateAiConversationTurnDraft(value: unknown): value is AiConversationTurnObservationDraft {
  const base = ['admissionKey', 'turnId', 'originalRequestKey', 'requestHash', 'capabilityCode', 'capabilityVersion',
    'createdAt', 'automaticRetry', 'status', 'original', 'execution', 'material', 'task'];
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>, closed = row.creation === 'permanently_closed';
  if (Object.hasOwn(row, 'quoteDeliverable')) {
    if (closed || row.material !== 'retained' || row.capabilityCode !== 'quote_clarification'
      || !AI_QUOTE_DELIVERABLES.includes(row.quoteDeliverable as AiQuoteDeliverableDraft)) return false;
    base.push('quoteDeliverable');
  }
  if (!conversationClosed(row, closed ? [...base, 'creation', 'closeOperationKey'] : base)
    || !conversationId(row.admissionKey) || row.admissionKey.length > 128 || !conversationId(row.turnId)
    || typeof row.originalRequestKey !== 'string' || !row.originalRequestKey.length || row.originalRequestKey.length > 128
    || typeof row.requestHash !== 'string' || !/^[a-f0-9]{64}$/u.test(row.requestHash)
    || !AI_SCENE_CODES.includes(row.capabilityCode as AiSceneCode) || !conversationId(row.capabilityVersion)
    || !conversationTime(row.createdAt) || row.automaticRetry !== false || row.status !== 'original_bound'
    || row.execution !== 'not_inferred_from_association' || !['retained', 'erased'].includes(row.material as string)
    || !conversationClosed(row.original, ['draftVersion', 'inputRef'])
    || row.original.draftVersion !== AI_SCENE_REQUEST_DRAFT_VERSION || !conversationId(row.original.inputRef)) return false;
  if (closed) return row.task === null && conversationId(row.closeOperationKey) && row.closeOperationKey.length <= 128;
  return row.task === null ? row.material === 'retained'
    : conversationClosed(row.task, ['taskId', 'runId']) && conversationId(row.task.taskId) && conversationId(row.task.runId);
}
/** Original admission lookup only; absence never authorizes another send. */
export function validateAiConversationAdmissionDraft(value: unknown, query: AiConversationTurnReferenceDraft): value is AiConversationAdmissionResponseDraft {
  if (validateAiConversationAdmissionRejectionDraft(value, query)) return true;
  if (!conversationClosed(value, ['draftVersion', 'conversationId', 'admissionKey', 'result', 'absence', 'retryable'])
    || value.draftVersion !== AI_CONVERSATION_DRAFT_VERSION || value.conversationId !== query.conversationId
    || value.admissionKey !== query.admissionKey || value.absence !== 'not_proof_of_no_commit' || value.retryable !== false) return false;
  return value.result === null || validateAiConversationTurnDraft(value.result) && value.result.admissionKey === query.admissionKey;
}
/** Verified original refusal, not inferred absence/rollback or a resend grant. */
export function validateAiConversationAdmissionRejectionDraft(value: unknown,
  query: AiConversationTurnReferenceDraft & { requestHash?: string; expectedRevision?: number }): value is AiConversationAdmissionRejectionDraft {
  if (!validateAiLeafSchemaValue(AI_CONVERSATION_SCHEMAS.AiConversationAdmissionRejectionDraft, value, AI_CONVERSATION_SCHEMAS)) return false;
  const result = value as AiConversationAdmissionRejectionDraft;
  return result.draftVersion === query.draftVersion && result.conversationId === query.conversationId && result.admissionKey === query.admissionKey
    && (query.requestHash === undefined || result.rejection.requestHash === query.requestHash)
    && (query.expectedRevision === undefined || result.rejection.expectedRevision === query.expectedRevision);
}

export function validateAiConversationObservationDraft(value: unknown, query: AiConversationReferenceDraft): value is AiConversationObservationDraft {
  const hasClosed = !!value && typeof value === 'object' && 'closedTurn' in value;
  const bound = !!value && typeof value === 'object' && 'capabilityBinding' in value;
  if (!conversationClosed(value, ['draftVersion', 'conversationId', 'revision', 'capabilityCode', 'status', 'currentTurn',
    'createdAt', 'updatedAt', 'taskCancellation', 'businessRecords', ...(hasClosed ? ['closedTurn'] : []),
    ...(bound ? ['capabilityBinding', 'capabilityVersion'] : [])]) || value.draftVersion !== AI_CONVERSATION_DRAFT_VERSION
    || value.conversationId !== query.conversationId || !conversationId(value.conversationId) || !conversationRevision(value.revision)
    || !AI_SCENE_CODES.includes(value.capabilityCode as AiSceneCode) || !['active', 'archived'].includes(value.status as string)
    || !conversationTime(value.createdAt) || !conversationTime(value.updatedAt)
    || value.taskCancellation !== 'separate_original_operation' || value.businessRecords !== 'not_modified'
    || bound && (!CoreAiConversationPresetSchema.safeParse(value.capabilityBinding).success || !conversationId(value.capabilityVersion))) return false;
  if (hasClosed) {
    const proof = value.closedTurn;
    if (value.status !== 'active' || value.currentTurn !== null || !conversationClosed(proof, ['operationKey','turnId','admissionKey','originalInputRef','requestHash'])
      || ![proof.operationKey,proof.turnId,proof.admissionKey,proof.originalInputRef].every(conversationId)
      || typeof proof.requestHash !== 'string' || !/^[a-f0-9]{64}$/u.test(proof.requestHash)) return false;
  }
  return value.currentTurn === null || validateAiConversationTurnDraft(value.currentTurn) && value.currentTurn.capabilityCode === value.capabilityCode
    && (!bound || value.currentTurn.capabilityVersion === value.capabilityVersion);
}
export function validateAiConversationTurnPageDraft(value: unknown, query: AiConversationTurnListDraft, capabilityCode: AiSceneCode): value is AiConversationTurnPageDraft {
  if (!conversationClosed(value, ['draftVersion', 'conversationId', 'items', 'nextBeforeId', 'coverage', 'execution'])
    || value.draftVersion !== AI_CONVERSATION_DRAFT_VERSION || value.conversationId !== query.conversationId
    || value.coverage !== 'page_not_total' || value.execution !== 'not_started_by_read' || !Array.isArray(value.items)
    || value.items.length > 20 || value.items.length > query.limit || value.nextBeforeId !== null && !conversationId(value.nextBeforeId)) return false;
  const seen = new Set<string>();
  for (const row of value.items) {
    if (!validateAiConversationTurnDraft(row) || row.capabilityCode !== capabilityCode || seen.has(row.turnId)) return false;
    seen.add(row.turnId);
  }
  return value.nextBeforeId === null || value.items.length === query.limit && value.items.at(-1)?.turnId === value.nextBeforeId;
}

export function validateAiConversationOperationDraft(value: unknown, operationKey: string): value is AiConversationOperationObservationDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  if (row.operationKey !== operationKey || !conversationId(row.operationKey) || row.operationKey.length > 128 || row.retryable !== false) return false;
  if (row.draftVersion === AI_CONVERSATION_UNSTARTED_DRAFT_VERSION) return conversationClosed(row, ['draftVersion', 'operationKey', 'retryable',
    'status', 'conversationId', 'revision', 'operation', 'creation', 'task', 'taskCancellation', 'businessRecords'])
    && row.status === 'observed' && conversationId(row.conversationId) && conversationRevision(row.revision)
    && row.operation === 'close_unstarted' && row.creation === 'permanently_closed' && row.task === 'not_created'
    && row.taskCancellation === 'not_requested' && row.businessRecords === 'not_modified';
  if (row.draftVersion !== AI_CONVERSATION_DRAFT_VERSION) return false;
  if (row.status === 'not_observed') return conversationClosed(row, ['draftVersion', 'operationKey', 'retryable', 'status', 'nextAction', 'absence'])
    && row.nextAction === 'read_original_operation' && row.absence === 'not_proof_of_no_commit';
  return row.status === 'observed' && conversationClosed(row, ['draftVersion', 'operationKey', 'retryable', 'status', 'conversationId',
    'revision', 'operation', 'taskCancellation', 'businessRecords']) && conversationId(row.conversationId) && conversationRevision(row.revision)
    && ['create', 'archive', 'delete', 'release_turn'].includes(row.operation as string)
    && row.taskCancellation === 'not_requested' && row.businessRecords === 'not_modified';
}

/** Minimal task-center projection only; no full scene facts or raw artifact may
 * reach history. The admitted original Run, not the currently selected Task,
 * binds the result. Valid shape still requires the server's current read policy. */
export function validateAiConversationTaskModelDraft(value: unknown, turn: AiConversationTurnObservationDraft): value is AiTaskModelObservationDraft {
  return validateConversationTaskModel(value, turn, turn?.task?.runId);
}
function validateConversationTaskModel(value: unknown, turn: AiConversationTurnObservationDraft,
  permittedRun: string | undefined): value is AiTaskModelObservationDraft {
  if (!validateAiConversationTurnDraft(turn) || !turn.task || turn.material !== 'retained'
    || !conversationClosed(value, ['contractVersion', 'taskId', 'runId', 'resultId', 'sceneCode', 'status', 'text', 'sources',
      'observedAt', 'businessExecution', 'execution', ...(value && typeof value === 'object' && 'model' in value ? ['model'] : [])]) || value.contractVersion !== AI_TASK_DRAFT_VERSION
    || value.taskId !== turn.task.taskId || value.runId !== permittedRun || !conversationId(value.resultId)
    || value.sceneCode !== turn.capabilityCode || !['available', 'stale', 'unknown', 'failed'].includes(value.status as string)
    || !conversationTime(value.observedAt) || value.businessExecution !== 'not_inferred_from_model_result'
    || value.execution !== 'read_only_no_start_no_reconnect_side_effect' || !Array.isArray(value.sources) || value.sources.length > 9) return false;
  if ('model' in value && (!isAiGatewayModelObservation(value.model) || value.model.state === 'observed'
    && (value.model.runId !== value.runId || value.status === 'available' && value.model.resultStatus !== 'completed'))) return false;
  const seen = new Set<string>();
  for (const source of value.sources) {
    if (!conversationClosed(source, ['kind', 'index', 'referenceHash']) || !['order', 'knowledge'].includes(source.kind as string)
      || !Number.isSafeInteger(source.index) || (source.index as number) < 0 || (source.index as number) > (source.kind === 'order' ? 4 : 3)
      || typeof source.referenceHash !== 'string' || !/^[a-f0-9]{64}$/u.test(source.referenceHash)) return false;
    const key = `${source.kind}:${source.index}`; if (seen.has(key)) return false; seen.add(key);
  }
  if (value.status !== 'available') return value.text === null && value.sources.length === 0;
  return conversationClosed(value.text, ['value', 'trust']) && typeof value.text.value === 'string'
    && value.text.trust === 'unverified_model_text_not_execution_evidence'
    && value.text.value.length <= 131072 && new TextEncoder().encode(value.text.value).byteLength <= 131072;
}

/** The successor proof is delivered only by the original authorized reader.
 * Keep the old model validator pinned to its admitted Run for all old callers. */
export function validateAiConversationTaskResultDraft(value: unknown, reference: AiConversationTurnReferenceDraft,
  expected?: AiConversationTurnObservationDraft, projection: { includeLiveText?: true } = {}): value is AiConversationTaskResultDraft {
  const fields = ['draftVersion', 'conversationId', 'admissionKey', 'turn', 'status', 'result', 'lineage', 'execution'];
  const hasLiveText = value !== null && typeof value === 'object' && Object.hasOwn(value, 'liveText');
  if (hasLiveText && projection.includeLiveText !== true) return false;
  if (!conversationClosed(reference, ['draftVersion', 'conversationId', 'admissionKey'])
    || reference.draftVersion !== AI_CONVERSATION_DRAFT_VERSION || !conversationId(reference.conversationId)
    || !conversationId(reference.admissionKey) || reference.admissionKey.length > 128
    || !conversationClosed(value, hasLiveText ? [...fields, 'liveText'] : fields)
    || value.draftVersion !== AI_CONVERSATION_DRAFT_VERSION || value.conversationId !== reference.conversationId
    || value.admissionKey !== reference.admissionKey || value.execution !== 'read_only_no_start_no_dispatch'
    || !validateAiConversationTurnDraft(value.turn) || value.turn.admissionKey !== reference.admissionKey) return false;
  const turn = value.turn;
  if (expected && (!validateAiConversationTurnDraft(expected) || turn.turnId !== expected.turnId
    || turn.admissionKey !== expected.admissionKey || turn.originalRequestKey !== expected.originalRequestKey
    || turn.requestHash !== expected.requestHash || turn.capabilityCode !== expected.capabilityCode
    || turn.capabilityVersion !== expected.capabilityVersion || turn.createdAt !== expected.createdAt
    || turn.original.inputRef !== expected.original.inputRef || turn.material !== expected.material
    || turn.task?.taskId !== expected.task?.taskId || turn.task?.runId !== expected.task?.runId)) return false;
  if (hasLiveText) {
    const preview = value.liveText;
    if (value.status !== 'no_unique_result' || turn.capabilityCode !== 'opening_diagnosis' || !turn.task
      || !conversationClosed(preview, ['taskId', 'runId', 'revision', 'text', 'trust'])
      || preview.taskId !== turn.task.taskId || preview.runId !== turn.task.runId
      || !conversationRevision(preview.revision) || (preview.revision as number) > AI_LIVE_TEXT_PREVIEW_MAX_REVISION
      || preview.trust !== 'provisional_model_text' || typeof preview.text !== 'string' || !preview.text.length
      || preview.text.length > AI_LIVE_TEXT_PREVIEW_MAX_BYTES
      || new TextEncoder().encode(preview.text).byteLength > AI_LIVE_TEXT_PREVIEW_MAX_BYTES) return false;
  }
  if (value.status !== 'observed') return value.result === null && value.lineage === null
    && (value.status === 'material_erased' ? turn.material === 'erased'
      : value.status === 'no_task_observed' ? turn.material === 'retained' && !turn.task
        : value.status === 'no_unique_result' && turn.material === 'retained' && !!turn.task);
  const lineage = value.lineage;
  if (!turn.task || !conversationClosed(lineage, ['kind', 'originRunId', 'runId', 'runSequence', 'proofHash'])
    || lineage.originRunId !== turn.task.runId || !conversationId(lineage.runId) || !conversationRevision(lineage.runSequence)
    || typeof lineage.proofHash !== 'string' || !/^[a-f0-9]{64}$/u.test(lineage.proofHash)
    || (lineage.kind === 'original_run' ? lineage.runId !== lineage.originRunId || lineage.runSequence !== 1
      : !['human_answer', 'model_control'].includes(lineage.kind as string) || lineage.runId === lineage.originRunId
        || (lineage.runSequence as number) < 2)) return false;
  return validateConversationTaskModel(value.result, turn, lineage.runId);
}
