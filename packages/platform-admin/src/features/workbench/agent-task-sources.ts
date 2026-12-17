/** Trusted host contributions for original task reads. This adapter has no
 * creator, approval or execution port, and never returns arbitrary routes. */
import { CorePageDescriptorSchema, CorePageTextSchema, CoreScopeReferenceSchema, coreOriginalReadPage, corePageKey, matchesCoreScope,
  type CoreManifest, type CorePageText, type CoreRegisteredPage, type CoreScopeReference, type CoreSessionContext } from '@rental-os/core-contracts';
import { CoreAiTaskWorkspaceReferenceSchema, type CoreAiTaskWorkspaceReference } from '@rental-os/core-contracts/ai';
import { AI_TASK_SEARCH_SCENE_LIMIT, bindAiTaskMetadataWindow, isAiTaskMetadataPage, type AiTaskAttentionOriginal, type AiTaskAttentionPage,
  type AiTaskDeliveryItem, type AiTaskDeliveryKind, type AiTaskDeliveryPage, type AiTaskMetadataPageDraft,
  type AiTaskMetadataQueryDraft } from '@rental-os/platform-contracts';
import type { PlatformAdminApplicationOptions } from '../../application-context';
import { isTransientRefreshError } from '../../runtime/query-errors';
import { agentCapabilityPath, type AgentCapabilityPreset } from './agent-capabilities';

type AgentTaskAttentionQueryLocator = (value: { scope: CoreScopeReference; subjectId: string; taskId: string; taskRevision: number;
  original: Pick<AiTaskAttentionOriginal, 'kind' | 'id' | 'revision'> }) => readonly [string, string] | undefined;
export type AgentTaskAttentionFilter = Pick<AiTaskMetadataQueryDraft, 'query' | 'sceneCode' | 'status' | 'createdFrom' | 'createdBefore'>;
type AgentTaskAttentionCollectionQuery = AgentTaskAttentionFilter & Pick<AiTaskMetadataQueryDraft, 'cursor' | 'searchSceneCodes'>;

type TaskLabelBasis = Pick<AiTaskMetadataPageDraft['items'][number], 'taskId' | 'revision' | 'sceneCode' | 'sceneVersion'>;
type AgentTaskLabels = {
  /** Exact registered scenes with an original title/goal projection. */
  scenes: readonly string[];
  /** Independently authorize each original field. Never resolve from a
   * cached display name, relation metadata alone or generated model text. */
  read(tasks: readonly TaskLabelBasis[], signal: AbortSignal, current: () => boolean): Promise<{
    checkedAt: string; items: readonly (TaskLabelBasis & { label: string; until: string })[]; incomplete: boolean;
  }>;
};

type AgentTaskDeliveryLocation = Readonly<{ taskId: string; query: readonly (readonly [string, string])[] }> & (
  | Readonly<{ kind: 'original_core_receipt'; committedAt?: string }>
  | Readonly<{ kind: Exclude<AiTaskDeliveryKind, 'unresolved' | 'original_core_receipt'>; committedAt?: never }>
);
type AgentTaskDeliveryNavigation = {
  /** Exact locations, and an optional commit time from that original receipt.
   * Same verified observations as the preview; no bodies, routes or permissions. */
  readPreview(signal: AbortSignal, current: () => boolean): Promise<{ page: AiTaskDeliveryPage; locations: readonly AgentTaskDeliveryLocation[] }>;
  /** Read the exact Task and result again. A changed, unavailable or revoked result must reject. */
  recheck(task: AiTaskDeliveryItem['task'], location: AgentTaskDeliveryLocation, signal: AbortSignal, current: () => boolean): Promise<void>;
};

export interface PlatformAgentTaskSource {
  id: string;
  coreId: string;
  /** Registered task-center page for current Core admission and page permissions.
   * Its new-business readiness is not a history-read permission. */
  pageId: string;
  label: CorePageText;
  sceneLabels?: Readonly<Record<string, CorePageText>>;
  taskLabels?: AgentTaskLabels;
  /** Set only when the original list accepts bounded exact scene matches as part of its search. */
  registeredSceneSearch?: true;
  /** This source opens its registered original record. It has no shared conversation destination. */
  originalRecordOnly?: true;
  /** 明确原读口实际覆盖的关系；未声明沿原兼容的本人发起范围，不能当作所有参与任务。 */
  relations?: readonly ('initiator' | 'assignee' | 'participant' | 'supervisor')[];
  /** Both reads retain the original server's subject, scope and object guards;
   * neither a visible source nor a successful read grants creation/execution. */
  list(query: AiTaskMetadataQueryDraft, signal: AbortSignal, current: () => boolean): Promise<AiTaskMetadataPageDraft>;
  workspace(taskId: string, signal: AbortSignal, current: () => boolean): Promise<CoreAiTaskWorkspaceReference>;
  /** Recognize only a positive absence signal from this source's original
   * read port. This affects failure presentation, never admission. */
  isNotConfigured?(error: unknown): boolean;
  /** Optional change hint from the same original source and current scope.
   * Readers discard their observation and still reauthorize through readAttention. */
  subscribeAttentionChanges?(changed: () => void): () => void;
  /** Apply the original Task filters before the source's pending-item cursor.
   * Exact work-item opens still use readAttention with the original Task ID. */
  readFilteredAttention?(query: AgentTaskAttentionCollectionQuery, signal: AbortSignal, current: () => boolean): Promise<AiTaskAttentionPage>;
  /** Validate this source's optional list presentation for an exact original Task return. */
  taskListReturnState?(state: unknown, taskId: string): object | undefined;
  /** Encode the validated return state's exact original result/item selection.
   * Undefined means list presentation only. A recognized but invalid exact
   * focus must keep its source's rejection marker. The platform owns the path and Task ID. */
  taskRecordReturnQuery?(presentation: object, taskId: string): readonly (readonly [string, string])[] | undefined;
  /** The registered management page may accept one source-owned locator. The
   * destination must reread it; this callback cannot choose a path or grant an action. */
  taskAttentionManagementQuery?: AgentTaskAttentionQueryLocator;
  /** Focus one item on the registered original-read page, without depending on
   * management access. The page reauthorizes the locator before rendering it. */
  taskAttentionRecordQuery?: AgentTaskAttentionQueryLocator;
  /** Optional exact-result opens when this host registers and admits the original-read page. */
  deliveryNavigation?: AgentTaskDeliveryNavigation;
}

/** Supply an initiator constraint only to the original owner-only reader. */
export function agentTaskSourceIsInitiatorOnly(source: PlatformAgentTaskSource): boolean {
  return source.relations === undefined || source.relations.length === 1 && source.relations[0] === 'initiator';
}

export function isAgentTaskSourceNotConfigured(source: PlatformAgentTaskSource, error: unknown): boolean {
  if (!error) return false;
  try { return source.isNotConfigured?.(error) === true; }
  catch { return false; }
}

/** Map trusted display names to exact codes before pagination. Different UI
 * languages can find the same source names without changing an active cursor. */
export function agentTaskSearchQuery(source: PlatformAgentTaskSource, filter: AiTaskMetadataQueryDraft): AiTaskMetadataQueryDraft {
  const { searchSceneCodes: _priorSourceMatches, ...query } = filter;
  if (source.registeredSceneSearch !== true || !source.sceneLabels || !query.query) return query;
  const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase();
  const term = normalize(query.query);
  if (!term) return query;
  const searchSceneCodes = Object.entries(source.sceneLabels).filter(([, label]) => {
    const names = typeof label === 'string' ? [label] : [label.default, ...Object.values(label.translations ?? {})];
    return names.some(text => normalize(text).includes(term));
  }).map(([code]) => code).sort();
  return searchSceneCodes.length ? { ...query, searchSceneCodes } : query;
}

/** Cap visible metadata even when an older source has no server deadline. */
export const AGENT_TASK_METADATA_READ_WINDOW_MS = 30_000;

/** Organizational supervision is a separate projection from My tasks. */
export function agentTaskSourceIsMine(source: PlatformAgentTaskSource): boolean {
  return !source.relations?.includes('supervisor');
}

export function agentTaskContainerKey(container: CoreScopeReference['container']): string {
  return container ? JSON.stringify({ type: container.type, id: container.id }) : '';
}

/** A missing host container is tenant scope only when the registered Core
 * explicitly permits it. Unknown Core scope or an incompatible container
 * cannot be normalized to the empty tenant key. */
export function agentTaskContainerKeyForCore(scope: CoreManifest['scope'] | undefined,
  container: CoreScopeReference['container']): string | null {
  return scope && CoreScopeReferenceSchema.shape.container.safeParse(container).success && matchesCoreScope(scope, container)
    ? agentTaskContainerKey(container) : null;
}

export function validateAgentTaskSources(sources: readonly PlatformAgentTaskSource[], pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>) {
  if (sources.length > 32) throw new Error('Agent任务最多登记32个原读取来源');
  const seen = new Set<string>();
  for (const source of sources) {
    const key = corePageKey(source.coreId, source.id), page = pages.get(corePageKey(source.coreId, source.pageId));
    const original = page && coreOriginalReadPage(pages, page);
    if (seen.has(key) || !page || page.path.includes(':') || page.definition.purpose === 'configuration'
      || !CorePageDescriptorSchema.shape.id.safeParse(source.id).success || !CorePageTextSchema.safeParse(source.label).success
      || typeof source.list !== 'function' || typeof source.workspace !== 'function'
      || source.originalRecordOnly !== undefined && (source.originalRecordOnly !== true
        || !original || original.path.includes(':'))
      || source.isNotConfigured !== undefined && typeof source.isNotConfigured !== 'function'
      || source.subscribeAttentionChanges !== undefined && typeof source.subscribeAttentionChanges !== 'function'
      || source.readFilteredAttention !== undefined && (typeof source.readFilteredAttention !== 'function'
        || typeof (source as { readAttention?: unknown }).readAttention !== 'function')
      || source.taskLabels !== undefined && (!source.taskLabels || typeof source.taskLabels.read !== 'function'
        || !Array.isArray(source.taskLabels.scenes) || !source.taskLabels.scenes.length || source.taskLabels.scenes.length > AI_TASK_SEARCH_SCENE_LIMIT
        || new Set(source.taskLabels.scenes).size !== source.taskLabels.scenes.length
        || source.taskLabels.scenes.some(scene => typeof scene !== 'string' || !source.sceneLabels || !Object.hasOwn(source.sceneLabels, scene)))
      || source.taskListReturnState !== undefined && typeof source.taskListReturnState !== 'function'
      || source.taskRecordReturnQuery !== undefined && (typeof source.taskRecordReturnQuery !== 'function'
        || typeof source.taskListReturnState !== 'function')
      || source.taskAttentionManagementQuery !== undefined && typeof source.taskAttentionManagementQuery !== 'function'
      || source.taskAttentionRecordQuery !== undefined && typeof source.taskAttentionRecordQuery !== 'function'
      || source.deliveryNavigation !== undefined && (!source.deliveryNavigation || typeof source.deliveryNavigation.readPreview !== 'function'
        || typeof source.deliveryNavigation.recheck !== 'function' || typeof (source as { readDeliveries?: unknown }).readDeliveries !== 'function')
      || (source.registeredSceneSearch !== undefined && (source.registeredSceneSearch !== true || !source.sceneLabels))
      || source.relations !== undefined && (!Array.isArray(source.relations) || !source.relations.length || new Set(source.relations).size !== source.relations.length
        || source.relations.some(relation => !['initiator', 'assignee', 'participant', 'supervisor'].includes(relation))
        || source.relations.includes('supervisor') && source.relations.length !== 1)
      || source.sceneLabels && (Object.keys(source.sceneLabels).length > AI_TASK_SEARCH_SCENE_LIMIT
        || Object.entries(source.sceneLabels).some(([code, label]) => !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(code)
          || !CorePageTextSchema.safeParse(label).success))) throw new Error('Agent任务来源须登记原页面、只读口和准确名称');
    seen.add(key);
  }
}

/** History admission uses only the explicit registered original reader. Ordinary
 * sources retain their previous gate; this never grants access to a mixed page. */
export function canReadAgentTaskSource(source: PlatformAgentTaskSource, pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>,
  canAccess: (coreId: string, permissions: readonly { resource: string; action: string }[]) => boolean,
  canReadPage?: (page: CoreRegisteredPage<unknown>) => boolean) {
  const page = pages.get(corePageKey(source.coreId, source.pageId));
  if (!page) return false;
  const original = coreOriginalReadPage(pages, page);
  return original && canReadPage ? canReadPage(original) : page.definition.purpose !== 'original_read'
    && canAccess(source.coreId, page.definition.permissions);
}

export function visibleAgentTaskSources(sources: readonly PlatformAgentTaskSource[], pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>,
  canAccess: (coreId: string, permissions: readonly { resource: string; action: string }[]) => boolean, chosen = '*',
  canReadPage?: (page: CoreRegisteredPage<unknown>) => boolean) {
  return sources.filter(source => (chosen === '*' || source.coreId === chosen) && canReadAgentTaskSource(source, pages, canAccess, canReadPage));
}

/** A retry hint for an otherwise permitted registered reader. It is not an
 * admission decision, and never authorizes a list or workspace request. */
export function hasUnconfirmedAgentTaskSourceAdmission(sources: readonly PlatformAgentTaskSource[],
  pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>, context: CoreSessionContext | undefined,
  isCurrent: (coreId: string) => boolean): boolean {
  return !!context && sources.some(source => {
    const registered = pages.get(corePageKey(source.coreId, source.pageId));
    if (!registered || registered.path.includes(':') || registered.definition.purpose === 'configuration') return false;
    const original = coreOriginalReadPage(pages, registered);
    if (!original && (registered.definition.purpose === 'original_read' || source.originalRecordOnly)) return false;
    const entry = context.cores.find(candidate => candidate.core.id === source.coreId);
    return !!entry && entry.admission.state === 'unknown' && isCurrent(source.coreId)
      && (original ?? registered).definition.permissions.every(permission =>
        entry.permissions.includes(`${source.coreId}:${permission.resource}:${permission.action}`));
  });
}

/** A preset directory cannot supply the missing consumer for an original turn. */
export function agentTaskConversationPresets(options: Pick<PlatformAdminApplicationOptions, 'agentWorkspace' | 'agentWorkspaceChat' | 'agentPage'>,
  presets: readonly AgentCapabilityPreset[]): readonly AgentCapabilityPreset[] {
  return options.agentWorkspace && options.agentWorkspaceChat && !options.agentPage ? presets : [];
}

function agentTaskConversationPath(source: PlatformAgentTaskSource, reference: CoreAiTaskWorkspaceReference,
  presets: readonly AgentCapabilityPreset[], isCapabilityCurrent: (preset: AgentCapabilityPreset) => boolean) {
  if (source.originalRecordOnly) return;
  const binding = reference.conversation?.capabilityPreset;
  const preset = binding && presets.find(item => item.coreId === source.coreId && item.coreId === binding.coreId && item.id === binding.presetId
    && item.configuration?.templateVersion === binding.templateVersion && item.configuration.templateDigest === binding.templateDigest
    && item.conversationScene?.code === reference.sceneCode && item.conversationScene.version === reference.sceneVersion);
  if (preset && isCapabilityCurrent(preset) && reference.conversation)
    return `${agentCapabilityPath(preset)}&conversation=${encodeURIComponent(reference.conversation.conversationId)}&admission=${encodeURIComponent(reference.conversation.admissionKey)}&task=${encodeURIComponent(reference.taskId)}`;
}

/** The same registered destination serves task lists and GUI return. A source
 * supplies only a reauthorized locator; it can never choose an arbitrary URL. */
export function agentTaskWorkspacePath(source: PlatformAgentTaskSource, value: CoreAiTaskWorkspaceReference,
  pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>, presets: readonly AgentCapabilityPreset[],
  isCapabilityCurrent: (preset: AgentCapabilityPreset) => boolean,
  canOpenTaskManagement?: (page: CoreRegisteredPage<unknown>) => boolean): string {
  const reference = CoreAiTaskWorkspaceReferenceSchema.parse(value);
  const page = pages.get(corePageKey(source.coreId, source.pageId));
  if (!page || page.path.includes(':')) throw new Error('原任务页面未登记');
  const conversation = agentTaskConversationPath(source, reference, presets, isCapabilityCurrent);
  if (conversation) return conversation;
  const original = coreOriginalReadPage(pages, page);
  // An explicit pending-item open may use the same registered task center if
  // current business page access also allows it. The Router and the original
  // action handlers still apply readiness and per-action authorization.
  const target = source.originalRecordOnly ? original
    : original && original !== page && canOpenTaskManagement?.(page) ? page : original ?? page;
  if (!target) throw Error('AI_RESOURCE_UNAVAILABLE');
  return `${target.path}?taskId=${encodeURIComponent(reference.taskId)}`;
}

type TaskIdentity = Pick<AiTaskMetadataPageDraft['items'][number], 'taskId' | 'sceneCode' | 'sceneVersion'>;
type TaskScene = Partial<Pick<TaskIdentity, 'sceneCode' | 'sceneVersion'>>;

/** Only a still-current hosted preset could consume an original turn. Its
 * presence here is a reason to ask for that turn, never a match or a grant. */
export function agentTaskHasCurrentConversation(source: PlatformAgentTaskSource, task: TaskScene,
  presets: readonly AgentCapabilityPreset[], isCapabilityCurrent: (preset: AgentCapabilityPreset) => boolean) {
  return !source.originalRecordOnly && presets.some(preset => {
    const scene = preset.conversationScene;
    return preset.coreId === source.coreId && preset.configuration !== undefined && scene !== undefined
      && (task.sceneCode === undefined || scene.code === task.sceneCode)
      && (task.sceneVersion === undefined || scene.version === task.sceneVersion) && isCapabilityCurrent(preset);
  });
}

type TaskOpenOptions = {
  pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>;
  presets: readonly AgentCapabilityPreset[];
  isCapabilityCurrent: (preset: AgentCapabilityPreset) => boolean;
  canReadPage: (page: CoreRegisteredPage<unknown>) => boolean;
  subjectId?: string;
  target?: 'original_record';
  signal: AbortSignal;
  current: () => boolean;
};

export function isAgentTaskAccessDenied(error: unknown): boolean {
  const failure = error as { code?: unknown; message?: unknown; response?: { status?: number; data?: { code?: unknown } } } | null;
  const status = failure?.response?.status;
  // A throttled, timed-out or failed upstream read cannot attest revocation,
  // even if an intermediary retained an older domain code in its envelope.
  if (status === 408 || status === 429 || status !== undefined && status >= 500) return false;
  return [401, 403].includes(status ?? 0)
    || [failure?.code, failure?.message, failure?.response?.data?.code].includes('AI_ACCESS_DENIED');
}

/** An absent registration is a source fact; a generic 404 is not evidence of it. */
export function agentTaskSourceReadFailure(source: PlatformAgentTaskSource, error: unknown) {
  if (error == null) return;
  if (isAgentTaskAccessDenied(error)) return 'denied';
  return isAgentTaskSourceNotConfigured(source, error) ? 'not_configured' : 'failed';
}

function canRecheckTaskWithoutWorkspace(error: unknown) {
  const failure = error as { name?: unknown; code?: unknown; message?: unknown; response?: { status?: number; data?: { code?: unknown } } } | null;
  const status = failure?.response?.status, codes = [failure?.code, failure?.message, failure?.response?.data?.code];
  if (status === 429 || status === 401 || status === 403 || status === 404 || status === 410 || failure?.name === 'AbortError'
    || codes.some(code => code === 'AI_ACCESS_DENIED' || code === 'AI_SCOPE_CHANGED' || code === 'AI_INVALID_INPUT' || code === 'ERR_CANCELED')) return false;
  return codes.includes('AI_STORAGE_UNAVAILABLE') || codes.includes('AI_RESOURCE_UNAVAILABLE') || codes.includes('AI_REVISION_CONFLICT')
    || isTransientRefreshError(error);
}

/** Use the original reader directly when explicitly requested or when this
 * host cannot open a corresponding conversation. Where a lookup was actually
 * attempted its denial or rate limits still apply. */
export async function resolveAgentTaskDestination(source: PlatformAgentTaskSource,
  task: Pick<TaskIdentity, 'taskId'> & Partial<Omit<TaskIdentity, 'taskId'>>,
  { pages, presets, isCapabilityCurrent, canReadPage, subjectId, target, signal, current }: TaskOpenOptions): Promise<() => string> {
  const page = pages.get(corePageKey(source.coreId, source.pageId));
  if (!page || page.path.includes(':') || !CoreAiTaskWorkspaceReferenceSchema.shape.taskId.safeParse(task.taskId).success)
    throw Error('AI_INVALID_INPUT');
  const original = coreOriginalReadPage(pages, page);
  const routeCurrent = () => !signal.aborted && current() && pages.get(page.key) === page && coreOriginalReadPage(pages, page) === original;
  const check = () => { if (!routeCurrent()) throw Error('AI_SCOPE_CHANGED'); };
  const canReadOriginal = () => !!original && !original.path.includes(':') && canReadPage(original);
  const sameTask = (value: TaskIdentity) => value.taskId === task.taskId
    && (task.sceneCode === undefined || value.sceneCode === task.sceneCode)
    && (task.sceneVersion === undefined || value.sceneVersion === task.sceneVersion);
  const readOriginal = async () => {
    if (!original || original.path.includes(':')) throw Error('AI_RESOURCE_UNAVAILABLE');
    const originalCurrent = () => routeCurrent() && canReadOriginal();
    const ownerOnly = agentTaskSourceIsInitiatorOnly(source);
    check();
    if (ownerOnly && !subjectId) throw Error('AI_SCOPE_CHANGED');
    if (!canReadOriginal()) throw Error('AI_ACCESS_DENIED');
    const request: AiTaskMetadataQueryDraft = { taskIds: [task.taskId], limit: 1, ...(ownerOnly ? { initiatorId: subjectId } : {}) };
    const started = performance.now();
    const result = await source.list(request, signal, originalCurrent);
    if (!originalCurrent()) throw Error('AI_SCOPE_CHANGED');
    if (!isAiTaskMetadataPage(result, request) || result.nextCursor !== null) throw Error('AI_RESOURCE_UNAVAILABLE');
    if (!result.items.length) throw Error('AI_ACCESS_DENIED');
    if (!sameTask(result.items[0])) throw Error('AI_REVISION_CONFLICT');
    const { until } = bindAiTaskMetadataWindow(result, started, AGENT_TASK_METADATA_READ_WINDOW_MS).records[0];
    if (!(until > performance.now())) throw Error('AI_SCOPE_CHANGED');
    return () => {
      if (!originalCurrent() || !(until > performance.now())) throw Error('AI_SCOPE_CHANGED');
      return `${original.path}?taskId=${encodeURIComponent(task.taskId)}`;
    };
  };
  check();
  if (target === 'original_record' || source.originalRecordOnly
    || canReadOriginal() && !agentTaskHasCurrentConversation(source, task, presets, isCapabilityCurrent)) return readOriginal();
  let raw: unknown;
  try { raw = await source.workspace(task.taskId, signal, routeCurrent); }
  catch (error) {
    // An explicit denial may arrive while this row is being refreshed. Its
    // caller can retire the source if the request's own scope is still current.
    if (!signal.aborted && isAgentTaskAccessDenied(error)) throw error;
    check();
    if (!canRecheckTaskWithoutWorkspace(error) || !canReadOriginal()) throw error;
    return readOriginal();
  }
  check();
  const reference = CoreAiTaskWorkspaceReferenceSchema.safeParse(raw);
  if (!reference.success) {
    // The unknown envelope supplies no locator. The separately registered
    // reader may still authorize the exact Task originally selected.
    if (canReadOriginal()) return readOriginal();
    throw Error('AI_RESOURCE_UNAVAILABLE');
  }
  if (!sameTask(reference.data)) throw Error('AI_REVISION_CONFLICT');
  // A valid workspace reference may no longer have a hosted conversation.
  // The independent original page still needs its own exact Task read.
  if (original && !agentTaskConversationPath(source, reference.data, presets, isCapabilityCurrent)) return readOriginal();
  return () => {
    check();
    const conversation = agentTaskConversationPath(source, reference.data, presets, isCapabilityCurrent);
    if (conversation) return conversation;
    // Losing the conversation after resolution requires another explicit
    // read; this callback cannot authorize an unread original destination.
    if (original) throw Error('AI_SCOPE_CHANGED');
    return `${page.path}?taskId=${encodeURIComponent(task.taskId)}`;
  };
}

type AgentTaskReturnDestination = { path: string; state?: object };

function originalReturnPath(source: PlatformAgentTaskSource, path: string, taskId: string, presentation: object) {
  const query = new URLSearchParams({ taskId }), keys = new Set(['taskid']);
  const pairs = source.taskRecordReturnQuery?.(presentation, taskId);
  if (pairs !== undefined) {
    // A broken exact mapping must not navigate to the default Task result.
    if (!Array.isArray(pairs) || !pairs.length || pairs.length > 6) throw Error('AI_RESOURCE_UNAVAILABLE');
    for (const pair of pairs) {
      if (!Array.isArray(pair) || pair.length !== 2) throw Error('AI_RESOURCE_UNAVAILABLE');
      const [key, value] = pair;
      if (typeof key !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,63}$(?![\s\S])/u.test(key) || keys.has(key.toLowerCase())
        || typeof value !== 'string' || value.length > 2048 || /[\u0000-\u001f\u007f]/u.test(value)) throw Error('AI_RESOURCE_UNAVAILABLE');
      keys.add(key.toLowerCase()); query.append(key, value);
    }
  }
  return `${path}?${query}`;
}

/** Resolve optional presentation for a registered original read page. This
 * only chooses a locator; it does not authorize the Task. */
export function resolveAgentTaskReturnView(source: PlatformAgentTaskSource, taskId: string, state: unknown,
  pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>, canReadPage: (page: CoreRegisteredPage<unknown>) => boolean) {
  if (!source.taskListReturnState || !CoreAiTaskWorkspaceReferenceSchema.shape.taskId.safeParse(taskId).success) return;
  const registered = pages.get(corePageKey(source.coreId, source.pageId));
  const original = registered && coreOriginalReadPage(pages, registered);
  if (!original || original.path.includes(':') || !canReadPage(original)) return;
  const presentation = source.taskListReturnState(state, taskId);
  if (presentation !== undefined) {
    if (!presentation || typeof presentation !== 'object' || Array.isArray(presentation)) throw Error('AI_RESOURCE_UNAVAILABLE');
    const basePath = `${original.path}?taskId=${encodeURIComponent(taskId)}`;
    return { basePath, path: originalReturnPath(source, original.path, taskId, presentation), state: presentation };
  }
}

/** A return can leave the GUI only after current authority has established
 * the destination or refused the original Task. A missing transport route
 * cannot establish either; keep its diagnostic attached for explicit retry. */
function guiReturnFailure(source: PlatformAgentTaskSource, error: unknown) {
  const result = agentTaskSourceReadFailure(source, error);
  if (result === 'denied') return new Error('AI_ACCESS_DENIED', { cause: error });
  if (result === 'not_configured') return error;
  const fault = error as { message?: unknown; response?: { status?: number } } | null;
  if (fault?.response?.status === 404 || fault?.response?.status === 410 || fault?.message === 'AI_RESOURCE_UNAVAILABLE')
    return new Error('AI_TASK_RETURN_UNVERIFIED', { cause: error });
  return error;
}

/** A saved original view goes through its own Task read even when a
 * conversation is available. Recheck the presentation before navigation so
 * an expired cursor or a withdrawn original page cannot travel with it. */
export async function resolveAgentTaskGuiReturn(source: PlatformAgentTaskSource, taskId: string, state: unknown,
  options: Omit<TaskOpenOptions, 'target'> & { conversationHost?: Parameters<typeof agentTaskConversationPresets>[0] }):
  Promise<() => AgentTaskReturnDestination> {
  const { conversationHost, presets, ...read } = options;
  const { pages, canReadPage, current, signal } = read;
  const deadline = performance.now() + AGENT_TASK_METADATA_READ_WINDOW_MS;
  const inTime = () => deadline > performance.now();
  const check = () => {
    if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED');
    if (!inTime()) throw Error('AI_TASK_RETURN_UNVERIFIED');
  };
  const reject = (error: unknown): never => {
    check();
    throw guiReturnFailure(source, error);
  };
  check();
  try {
    const retained = resolveAgentTaskReturnView(source, taskId, state, pages, canReadPage);
    const destination = await resolveAgentTaskDestination(source, { taskId }, {
      ...read, presets: conversationHost ? agentTaskConversationPresets(conversationHost, presets) : [],
      target: retained ? 'original_record' : undefined, current: () => inTime() && current(),
    });
    check();
    return () => {
      check();
      try {
        const view = resolveAgentTaskReturnView(source, taskId, state, pages, canReadPage);
        const path = destination();
        check();
        if (!retained && !view) return { path };
        if (!retained || !view || view.basePath !== path || view.path !== retained.path) throw Error('AI_REVISION_CONFLICT');
        return { path: view.path, state: view.state };
      } catch (error) { return reject(error); }
    };
  } catch (error) { return reject(error); }
}

export type AgentRecentTaskLocator = { taskId: string; openedAt: string };
export class InvalidAgentRecentTaskLocators extends Error {
  constructor() { super('最近任务定位无法读取'); }
}
export const isAgentRecentTaskId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![\s\S])/u.test(value);
/** Only locators persist. Titles/status/body are reread using current authority. */
export function readAgentRecentTasks(storage: Storage | undefined, key: string): AgentRecentTaskLocator[] {
  const raw = storage?.getItem(key);
  if (raw == null) return [];
  if (raw.length > 8192) throw new InvalidAgentRecentTaskLocators();
  let values: unknown;
  try { values = JSON.parse(raw); } catch { throw new InvalidAgentRecentTaskLocators(); }
  if (!Array.isArray(values) || values.length > 20 || new Set(values.map(row => row?.taskId)).size !== values.length
    || values.some(row => !row || Object.keys(row).sort().join(',') !== 'openedAt,taskId'
      || !isAgentRecentTaskId(row.taskId)
      || typeof row.openedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/u.test(row.openedAt)
      || row.openedAt.length > 40 || !Number.isFinite(Date.parse(row.openedAt))
      || new Date(row.openedAt).toISOString() !== row.openedAt)) throw new InvalidAgentRecentTaskLocators();
  return values;
}
