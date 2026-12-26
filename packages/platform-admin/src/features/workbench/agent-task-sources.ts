/** Original task reads. Optional continuous-goal controls require a separate
 * authorized source and cannot create or approve a task. */
import type { AgentContinuousMandateItem, AgentContinuousMandatesSource } from '../delegations/mandate-types';
import { CorePageDescriptorSchema, CorePageTextSchema, CoreScopeReferenceSchema, coreOriginalReadPage, corePageKey, matchesCoreScope, resolveCorePageLocation,
  type CoreManifest, type CorePageText, type CoreRegisteredPage, type CoreScopeReference } from '@rental-os/core-contracts';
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

type AgentTaskDeliveryLocation = Readonly<{ taskId: string; kind: Exclude<AiTaskDeliveryKind, 'unresolved'>;
  committedAt?: string;
  query: readonly (readonly [string, string])[] }>;
type AgentTaskDeliveryNavigation = {
  /** Start at the first original page. Preview truncation never issues a cursor. */
  readPage?(query: Readonly<{ sceneCode?: string; cursor?: string }>, signal: AbortSignal, current: () => boolean):
    Promise<Awaited<ReturnType<AgentTaskDeliveryNavigation['readPreview']>> & { nextCursor: string | null }>;
  readScenePreview?(sceneCode: string, signal: AbortSignal, current: () => boolean): ReturnType<AgentTaskDeliveryNavigation['readPreview']>;
  /** Location IDs from the same verified observations as the closed preview. No bodies, routes or permissions. */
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
  mandates?: AgentContinuousMandatesSource;
  sceneLabels?: Readonly<Record<string, CorePageText>>;
  /** 查询技能可以定位原任务；此绑定只用于岗位筛选，不启用会话或执行。 */
  taskBinding?: Readonly<{ presetId: string; templateVersion: string; scene: { code: string; version: string } }>;
  /** Set only when the original list accepts bounded exact scene matches as part of its search. */
  registeredSceneSearch?: true;
  /** 明确原读口实际覆盖的关系；未声明沿原兼容的本人发起范围，不能当作所有参与任务。 */
  relations?: readonly ('initiator' | 'assignee' | 'participant' | 'supervisor')[];
  /** Both reads retain the original server's subject, scope and object guards;
   * neither a visible source nor a successful read grants creation/execution. */
  list(query: AiTaskMetadataQueryDraft, signal: AbortSignal, current: () => boolean): Promise<AiTaskMetadataPageDraft>;
  workspace(taskId: string, signal: AbortSignal, current: () => boolean): Promise<CoreAiTaskWorkspaceReference>;
  /** Optional change hint from the same original source and current scope.
   * Readers discard their observation and still reauthorize through readAttention. */
  subscribeAttentionChanges?(changed: () => void): () => void;
  /** Apply the original Task filters before the source's pending-item cursor.
   * Exact work-item opens still use readAttention with the original Task ID. */
  readFilteredAttention?(query: AgentTaskAttentionCollectionQuery, signal: AbortSignal, current: () => boolean): Promise<AiTaskAttentionPage>;
  /** Validate this source's optional list presentation for an exact original Task return. */
  taskListReturnState?(state: unknown, taskId: string): object | undefined;
  /** Encode the validated return state's exact original result/item selection.
   * The platform still owns the registered path and Task ID. */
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

/** Default landing and task lists must verify the same pair of registered
 * pages. A separate original reader cannot switch the business container. */
export function agentTaskSourceContainerKey(source: PlatformAgentTaskSource, scope: CoreManifest['scope'] | undefined,
  { pages, getCoreContainer }: Pick<PlatformAdminApplicationOptions, 'pages' | 'getCoreContainer'>): string | null {
  const page = pages?.get(corePageKey(source.coreId, source.pageId));
  if (!page || !pages || !scope) return null;
  const keyFor = (id: string) => agentTaskContainerKeyForCore(scope, getCoreContainer?.(source.coreId, id));
  const key = keyFor(source.pageId), original = coreOriginalReadPage(pages, page);
  return original && original !== page && keyFor(original.definition.id) !== key ? null : key;
}

export function validateAgentTaskSources(sources: readonly PlatformAgentTaskSource[], pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>) {
  if (sources.length > 32) throw new Error('Agent任务最多登记32个原读取来源');
  const seen = new Set<string>();
  for (const source of sources) {
    const key = corePageKey(source.coreId, source.id), page = pages.get(corePageKey(source.coreId, source.pageId));
    const target = source.mandates?.readWatch?.targetPage;
    if (target && (!source.mandates?.readMandate || !CorePageDescriptorSchema.shape.id.safeParse(target.pageId).success
      || !target.objectType || !/^[a-z][a-zA-Z0-9]*$/u.test(target.parameter))) throw new Error('委托对象须登记原读取接口、对象类型和页面参数');
    if (seen.has(key) || !page || page.path.includes(':') || page.definition.purpose === 'configuration'
      || !CorePageDescriptorSchema.shape.id.safeParse(source.id).success || !CorePageTextSchema.safeParse(source.label).success
      || typeof source.list !== 'function' || typeof source.workspace !== 'function'
      || source.mandates !== undefined && (!source.mandates || !agentTaskSourceIsMine(source)
        || typeof source.mandates.list !== 'function' || typeof source.mandates.transition !== 'function'
        || typeof source.mandates.reconcileOperation !== 'function'
        || source.mandates.readMandate !== undefined && typeof source.mandates.readMandate !== 'function'
        || source.mandates.readWakeup !== undefined && typeof source.mandates.readWakeup !== 'function'
        || source.mandates.readWatch !== undefined && (source.mandates.readWatch.preset?.coreId !== source.coreId
          || !source.mandates.readWatch.preset.presetId || !source.mandates.readWatch.preset.templateVersion
          || typeof source.mandates.readWatch.targets !== 'function' || !source.mandates.readWatch.triggers?.length)
        || source.mandates.create !== undefined && (typeof source.mandates.create !== 'function'
          || typeof source.mandates.reconcileCreation !== 'function'))
      || source.subscribeAttentionChanges !== undefined && typeof source.subscribeAttentionChanges !== 'function'
      || source.readFilteredAttention !== undefined && (typeof source.readFilteredAttention !== 'function'
        || typeof (source as { readAttention?: unknown }).readAttention !== 'function')
      || source.taskListReturnState !== undefined && typeof source.taskListReturnState !== 'function'
      || source.taskRecordReturnQuery !== undefined && (typeof source.taskRecordReturnQuery !== 'function'
        || typeof source.taskListReturnState !== 'function')
      || source.taskAttentionManagementQuery !== undefined && typeof source.taskAttentionManagementQuery !== 'function'
      || source.taskAttentionRecordQuery !== undefined && typeof source.taskAttentionRecordQuery !== 'function'
      || source.deliveryNavigation !== undefined && (!source.deliveryNavigation || typeof source.deliveryNavigation.readPreview !== 'function'
        || source.deliveryNavigation.readPage !== undefined && typeof source.deliveryNavigation.readPage !== 'function'
        || source.deliveryNavigation.readScenePreview !== undefined && typeof source.deliveryNavigation.readScenePreview !== 'function'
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

/** A historical mandate never grants admission to a business page. Match the original
 * preset, object and current container before resolving the registered path. */
export function mandateTargetPage(source: AgentContinuousMandatesSource, mandate: AgentContinuousMandateItem['mandate'],
  options: Pick<PlatformAdminApplicationOptions, 'pages' | 'getCoreContainer'>, scope: CoreManifest['scope'] | undefined,
  canAccess: (coreId: string, permissions: readonly { resource: string; action: string }[]) => boolean) {
  const { target, presetRef } = mandate, { pages } = options, watch = source.readWatch;
  if (!pages || !source.readMandate || !watch?.targetPage || !target || !target.revision
    || target.tenantId !== mandate.tenantId || target.coreId !== presetRef.coreId || target.objectType !== watch.targetPage.objectType
    || presetRef.coreId !== watch.preset.coreId || presetRef.presetId !== watch.preset.presetId
    || presetRef.templateVersion !== watch.preset.templateVersion) return;
  const { coreId, container } = target, { pageId, parameter } = watch.targetPage;
  const page = pages.get(corePageKey(coreId, pageId));
  if (!page || page.coreId !== coreId || page.definition.purpose || !canAccess(coreId, page.definition.permissions)) return;
  const key = agentTaskContainerKeyForCore(scope, container);
  if (key === null || (mandate.scope.kind === 'tenant' ? !!container : mandate.scope.coreId !== coreId
    || container?.id !== mandate.scope.containerId || container.type !== mandate.scope.containerType)) return;
  try {
    if (agentTaskContainerKeyForCore(scope, options.getCoreContainer?.(coreId, pageId)) !== key) return;
    const path = resolveCorePageLocation(pages, { coreId, pageId, params: { [parameter]: target.objectId } });
    return { page, path };
  } catch { return; }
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

/** A preset directory cannot supply the missing consumer for an original turn. */
export function agentTaskConversationPresets(options: Pick<PlatformAdminApplicationOptions, 'agentWorkspace' | 'agentWorkspaceChat' | 'agentPage'>,
  presets: readonly AgentCapabilityPreset[]): readonly AgentCapabilityPreset[] {
  return options.agentWorkspace && options.agentWorkspaceChat && !options.agentPage ? presets : [];
}

function agentTaskConversationPath(source: PlatformAgentTaskSource, reference: CoreAiTaskWorkspaceReference,
  presets: readonly AgentCapabilityPreset[], isCapabilityCurrent: (preset: AgentCapabilityPreset) => boolean) {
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
  const target = original && original !== page && canOpenTaskManagement?.(page) ? page : original ?? page;
  return `${target.path}?taskId=${encodeURIComponent(reference.taskId)}`;
}

type TaskIdentity = Pick<AiTaskMetadataPageDraft['items'][number], 'taskId' | 'sceneCode' | 'sceneVersion'>;
type TaskScene = Partial<Pick<TaskIdentity, 'sceneCode' | 'sceneVersion'>>;

/** Only a still-current hosted preset could consume an original turn. Its
 * presence here is a reason to ask for that turn, never a match or a grant. */
export function agentTaskHasCurrentConversation(source: PlatformAgentTaskSource, task: TaskScene,
  presets: readonly AgentCapabilityPreset[], isCapabilityCurrent: (preset: AgentCapabilityPreset) => boolean) {
  return presets.some(preset => {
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
  return [401, 403].includes(failure?.response?.status ?? 0)
    || [failure?.code, failure?.message, failure?.response?.data?.code].includes('AI_ACCESS_DENIED');
}

function canRecheckTaskWithoutWorkspace(error: unknown) {
  const failure = error as { name?: unknown; code?: unknown; message?: unknown; response?: { status?: number; data?: { code?: unknown } } } | null;
  const status = failure?.response?.status, codes = [failure?.code, failure?.message, failure?.response?.data?.code];
  if (status === 429 || status === 401 || status === 403 || status === 404 || status === 410 || failure?.name === 'AbortError'
    || codes.some(code => code === 'AI_ACCESS_DENIED' || code === 'AI_SCOPE_CHANGED' || code === 'ERR_CANCELED')) return false;
  return codes.includes('AI_STORAGE_UNAVAILABLE') || codes.includes('AI_REVISION_CONFLICT') || isTransientRefreshError(error);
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
  const sameTask = (value: TaskIdentity) => value.taskId === task.taskId
    && (task.sceneCode === undefined || value.sceneCode === task.sceneCode)
    && (task.sceneVersion === undefined || value.sceneVersion === task.sceneVersion);
  const readOriginal = async () => {
    if (!original || original.path.includes(':')) throw Error('AI_RESOURCE_UNAVAILABLE');
    const originalCurrent = () => routeCurrent() && canReadPage(original);
    const ownerOnly = agentTaskSourceIsInitiatorOnly(source);
    if (!originalCurrent() || ownerOnly && !subjectId) throw Error('AI_SCOPE_CHANGED');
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
  if (target === 'original_record') return readOriginal();
  if (original && !original.path.includes(':') && canReadPage(original)
    && !agentTaskHasCurrentConversation(source, task, presets, isCapabilityCurrent)) return readOriginal();
  let raw: unknown;
  try { raw = await source.workspace(task.taskId, signal, routeCurrent); }
  catch (error) {
    // An explicit denial may arrive while this row is being refreshed. Its
    // caller can retire the source if the request's own scope is still current.
    if (!signal.aborted && isAgentTaskAccessDenied(error)) throw error;
    check();
    if (!original || original.path.includes(':') || !canRecheckTaskWithoutWorkspace(error) || !canReadPage(original)) throw error;
    return readOriginal();
  }
  check();
  const reference = CoreAiTaskWorkspaceReferenceSchema.safeParse(raw);
  if (!reference.success || !sameTask(reference.data)) throw Error('AI_RESOURCE_UNAVAILABLE');
  return () => {
    check();
    const conversation = agentTaskConversationPath(source, reference.data, presets, isCapabilityCurrent);
    if (conversation) return conversation;
    // Even a successful workspace lookup supplies a locator, not permission
    // to open a linked original page once the destination is used.
    if (original && (original.path.includes(':') || !canReadPage(original))) throw Error('AI_ACCESS_DENIED');
    return `${(original ?? page).path}?taskId=${encodeURIComponent(task.taskId)}`;
  };
}

type AgentTaskReturnDestination = { path: string; state?: object };

function originalReturnPath(source: PlatformAgentTaskSource, path: string, taskId: string, presentation: object) {
  const query = new URLSearchParams({ taskId }), keys = new Set(['taskid']);
  try {
    const pairs = source.taskRecordReturnQuery?.(presentation, taskId);
    if (pairs !== undefined) {
      if (!Array.isArray(pairs) || pairs.length > 6) return;
      for (const pair of pairs) {
        if (!Array.isArray(pair) || pair.length !== 2) return;
        const [key, value] = pair;
        if (typeof key !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,63}$(?![\s\S])/u.test(key) || keys.has(key.toLowerCase())
          || typeof value !== 'string' || value.length > 2048 || /[\u0000-\u001f\u007f]/u.test(value)) return;
        keys.add(key.toLowerCase()); query.append(key, value);
      }
    }
    return `${path}?${query}`;
  } catch { /* The destination can still interpret the validated browser state. */ }
}

/** Resolve optional presentation for a registered original read page. This
 * only chooses a locator; it does not authorize the Task. */
export function resolveAgentTaskReturnView(source: PlatformAgentTaskSource, taskId: string, state: unknown,
  pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>, canReadPage: (page: CoreRegisteredPage<unknown>) => boolean) {
  if (!source.taskListReturnState || !CoreAiTaskWorkspaceReferenceSchema.shape.taskId.safeParse(taskId).success) return;
  const registered = pages.get(corePageKey(source.coreId, source.pageId));
  const original = registered && coreOriginalReadPage(pages, registered);
  if (!original || original.path.includes(':') || !canReadPage(original)) return;
  try {
    const presentation = source.taskListReturnState(state, taskId);
    if (presentation) {
      const basePath = `${original.path}?taskId=${encodeURIComponent(taskId)}`;
      return { basePath, path: originalReturnPath(source, original.path, taskId, presentation) ?? basePath, state: presentation };
    }
  } catch { /* The original Task can still open without saved list filters. */ }
}

/** A saved original view goes through its own Task read even when a
 * conversation is available. Recheck the presentation before navigation so
 * an expired cursor or a withdrawn original page cannot travel with it. */
export async function resolveAgentTaskGuiReturn(source: PlatformAgentTaskSource, taskId: string, state: unknown,
  options: Omit<TaskOpenOptions, 'target'> & { conversationHost?: Parameters<typeof agentTaskConversationPresets>[0] }):
  Promise<() => AgentTaskReturnDestination> {
  const { conversationHost, presets, ...read } = options;
  const { pages, canReadPage, current, signal } = read;
  if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED');
  const retained = resolveAgentTaskReturnView(source, taskId, state, pages, canReadPage);
  const destination = await resolveAgentTaskDestination(source, { taskId }, {
    ...read, presets: conversationHost ? agentTaskConversationPresets(conversationHost, presets) : [],
    target: retained ? 'original_record' : undefined,
  });
  return () => {
    const view = retained && resolveAgentTaskReturnView(source, taskId, state, pages, canReadPage);
    const path = destination();
    if (!retained) return { path };
    if (!view || view.basePath !== path || view.path !== retained.path) throw Error('AI_REVISION_CONFLICT');
    return { path: view.path, state: view.state };
  };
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
