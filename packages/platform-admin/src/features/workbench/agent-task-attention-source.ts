/** Identify the host's original attention readers. Registration by itself
 * does not grant current task, approval or work-item access. */
import { CorePageDescriptorSchema, CoreScopeReferenceSchema, coreOriginalReadPage, corePageKey,
  type CoreRegisteredPage, type CoreScopeReference } from '@rental-os/core-contracts';
import { AI_TASK_ATTENTION_KINDS, AI_TASK_ATTENTION_PAGE_SIZE, aiTaskAttentionOriginals, bindAiTaskPreviewWindow,
  isAiTaskAttentionPage, isAiTaskMetadataPage, isAiTaskMetadataQuery,
  type AiTaskAttentionItem, type AiTaskAttentionKind, type AiTaskAttentionOriginal, type AiTaskAttentionPage,
  type AiTaskAttentionQuery, type AiTaskAttentionSource } from '@rental-os/platform-contracts';
import { isTransientRefreshError } from '../../runtime/query-errors';
import { AGENT_TASK_METADATA_READ_WINDOW_MS, agentTaskSearchQuery, agentTaskSourceReadFailure,
  type AgentTaskAttentionFilter, type PlatformAgentTaskSource } from './agent-task-sources';

export const sameAttentionTask = (left: AiTaskAttentionItem['task'], right: AiTaskAttentionItem['task']) => left.taskId === right.taskId
  && left.revision === right.revision && left.status === right.status && left.sceneCode === right.sceneCode && left.sceneVersion === right.sceneVersion
  && left.createdAt === right.createdAt && left.updatedAt === right.updatedAt && left.cancelRequestedAt === right.cancelRequestedAt;

export type AgentAttentionSource = PlatformAgentTaskSource & AiTaskAttentionSource;
export const supportsAgentTaskAttention = (source: PlatformAgentTaskSource & Partial<AiTaskAttentionSource>): source is AgentAttentionSource =>
  typeof source.readAttention === 'function' && Array.isArray(source.attentionKinds) && source.attentionKinds.length > 0
  && source.attentionKinds.length <= AI_TASK_ATTENTION_KINDS.length && new Set(source.attentionKinds).size === source.attentionKinds.length
  && source.attentionKinds.every(kind => AI_TASK_ATTENTION_KINDS.includes(kind))
  && (source.approvalWhileRunning === undefined || source.approvalWhileRunning === true && source.attentionKinds.includes('approval'));

/** The same original change signal can retire any derived preview for this
 * source. A failed subscription does not interrupt its bounded reads. */
export function subscribeAgentTaskAttentionChanges(source: Pick<PlatformAgentTaskSource, 'subscribeAttentionChanges'>, listener: () => void) {
  let current = true;
  try {
    const unsubscribe = source.subscribeAttentionChanges?.(() => { if (current) listener(); });
    return () => {
      current = false;
      try { unsubscribe?.(); } catch { /* Normal read expiry still applies. */ }
    };
  } catch { current = false; /* Expiry, focus and explicit retry still recheck the source. */ }
}

export const agentTaskAttentionLabels: Record<AiTaskAttentionKind, [string, string]> = {
  input: ['查看需补充的资料', 'Review requested information'], approval: ['核对待确认方案', 'Review pending proposal'],
  exception: ['核对原步骤待定结果', 'Check the unresolved step result'], handoff: ['查看接管请求', 'Review handoff request'],
};

export type AgentTaskAttentionOriginalWindow = { original: AiTaskAttentionOriginal; until: number };
export type AgentTaskAttentionRecordWindow = { item: AiTaskAttentionItem; until: number; originals: AgentTaskAttentionOriginalWindow[] };
export type AgentTaskAttentionWindow = {
  readonly records: readonly AgentTaskAttentionRecordWindow[];
  readonly until: number;
  readonly incomplete: boolean;
  readonly next?: { cursor: string; until: number };
  readonly previewLimited?: boolean;
};

export const isUnexpiredAgentTaskAttention = (_original: AiTaskAttentionOriginal, until?: number) =>
  until !== undefined && until > performance.now();

export async function readAgentTaskAttention(source: AgentAttentionSource, query: AiTaskAttentionQuery, signal: AbortSignal,
  current: () => boolean, filter?: AgentTaskAttentionFilter): Promise<{ page: AiTaskAttentionPage; until: number; continuationUntil: number; records: AgentTaskAttentionRecordWindow[] }> {
  if (!current() || signal.aborted) throw Error('AI_SCOPE_CHANGED');
  const request = filter && agentTaskSearchQuery(source, { ...filter, ...(query.cursor ? { cursor: query.cursor } : {}) });
  if (request && (query.taskId !== undefined || typeof source.readFilteredAttention !== 'function' || !isAiTaskMetadataQuery(request)))
    throw Error('AI_INVALID_INPUT');
  const started = performance.now();
  const page = request ? await source.readFilteredAttention!(request, signal, current) : await source.readAttention(query, signal, current);
  if (!current() || signal.aborted) throw Error('AI_SCOPE_CHANGED');
  if (!isAiTaskAttentionPage(page, query, source.attentionKinds, source)) throw Error('AI_RESOURCE_UNAVAILABLE');
  // Validate returned task metadata against the applied filters. A pending
  // projection's continuation belongs to the full Task candidate page, not
  // the last returned work item. Its own contract checked that window above.
  if (request && !isAiTaskMetadataPage({ items: page.items.map(item => item.task), nextCursor: null },
    { ...request, limit: AI_TASK_ATTENTION_PAGE_SIZE }))
    throw Error('AI_RESOURCE_UNAVAILABLE');
  const observed = bindAiTaskPreviewWindow(page, started, AGENT_TASK_METADATA_READ_WINDOW_MS);
  if (observed.until <= performance.now()) throw Error('AI_RESOURCE_UNAVAILABLE');
  // The absolute original deadline is server-authored. Bind it to the same
  // monotonic read window as metadata instead of trusting the browser wall
  // clock, which may be ahead or behind the service clock.
  const serverCheckedAt = page.readValidity ? Date.parse(page.readValidity.checkedAt) : undefined;
  if (serverCheckedAt !== undefined && !Number.isFinite(serverCheckedAt)) throw Error('AI_RESOURCE_UNAVAILABLE');
  const missingExpiryClock = serverCheckedAt === undefined
    && page.items.some(item => aiTaskAttentionOriginals(item).some(original => original.expiresAt !== null));
  const checkedPage = missingExpiryClock && !page.incomplete ? { ...page, incomplete: true } : page;
  return { page: checkedPage, until: observed.until, continuationUntil: observed.continuationUntil,
    records: observed.records.map(({ item, until }) => ({ item, until,
      originals: aiTaskAttentionOriginals(item).map(original => ({ original, until: original.expiresAt === null ? until
        : serverCheckedAt === undefined ? started
          : Math.min(until, started + Math.max(0, Math.min(AGENT_TASK_METADATA_READ_WINDOW_MS,
            Date.parse(original.expiresAt) - serverCheckedAt))) })) })) };
}

const previewPageLimit = 3, previewRowLimit = 3;
const hasLiveOriginal = (record: AgentTaskAttentionRecordWindow, now: number) => record.until > now
  && record.originals.some(original => original.until > now);

function canKeepPreviewPrefix(source: AgentAttentionSource, error: unknown) {
  const fault = error as { name?: string; code?: string; message?: string; response?: { status?: number; data?: { code?: string } } } | null;
  const status = fault?.response?.status;
  return agentTaskSourceReadFailure(source, error) === 'failed' && fault?.name !== 'AbortError'
    && (status === undefined || status === 408 || status >= 500)
    && ![fault?.response?.data?.code, fault?.code, fault?.message].some(code => code === 'AI_SCOPE_CHANGED'
      || code === 'AI_REVISION_CONFLICT' || code === 'AI_INVALID_INPUT' || code === 'ERR_CANCELED')
    && isTransientRefreshError(error);
}

/** A source page can be empty while its original Task cursor still leads to
 * valid items. Read a bounded prefix using only the source's current cursors. */
export async function readAgentTaskAttentionPreview(source: AgentAttentionSource, signal: AbortSignal,
  current: () => boolean): Promise<AgentTaskAttentionWindow> {
  const check = () => { if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED'); };
  let until = performance.now() + AGENT_TASK_METADATA_READ_WINDOW_MS, incomplete = false;
  let next: AgentTaskAttentionWindow['next'];
  const records: AgentTaskAttentionRecordWindow[] = [], seenTasks = new Set<string>(), seenCursors = new Set<string>();
  for (let index = 0; index < previewPageLimit; index++) {
    check();
    const anchor = next, started = performance.now();
    if (anchor && anchor.until <= started) { incomplete = true; break; }
    const pageUntil = Math.min(until, anchor?.until ?? Infinity);
    if (pageUntil <= started) throw Error('AI_RESOURCE_UNAVAILABLE');
    const pageCurrent = () => !signal.aborted && current() && pageUntil > performance.now();
    let read: Awaited<ReturnType<typeof readAgentTaskAttention>>;
    try { read = await readAgentTaskAttention(source, anchor ? { cursor: anchor.cursor } : {}, signal, pageCurrent); }
    catch (error) {
      check();
      const now = performance.now();
      // An explicit denial, missing source, lost cursor or rate limit cannot retain a prefix.
      if (!anchor || until <= now || !records.some(record => hasLiveOriginal(record, now)) || !canKeepPreviewPrefix(source, error)) throw error;
      incomplete = true;
      break;
    }
    check();
    until = Math.min(pageUntil, read.until);
    incomplete ||= read.page.incomplete;
    for (const record of read.records) {
      const id = record.item.task.taskId;
      if (seenTasks.has(id)) throw Error('AI_REVISION_CONFLICT');
      seenTasks.add(id);
      records.push(record);
    }
    const cursor = read.page.nextCursor;
    if (cursor && seenCursors.has(cursor)) throw Error('AI_REVISION_CONFLICT');
    if (cursor) seenCursors.add(cursor);
    next = cursor ? { cursor, until: read.continuationUntil } : undefined;
    const now = performance.now();
    if (!next || records.filter(record => hasLiveOriginal(record, now)).length >= previewRowLimit) break;
  }
  check();
  const now = performance.now();
  if (until <= now) throw Error('AI_RESOURCE_UNAVAILABLE');
  const visible = records.filter(record => hasLiveOriginal(record, now));
  return { records: visible.slice(0, previewRowLimit), until, incomplete: incomplete || visible.length !== records.length,
    previewLimited: next !== undefined || visible.length > previewRowLimit };
}

/** Exact locators only reach an explicitly registered original read page. */
export function agentTaskAttentionPage<T>(source: AgentAttentionSource, pages: ReadonlyMap<string, CoreRegisteredPage<T>>) {
  const registered = pages.get(corePageKey(source.coreId, source.pageId));
  const target = registered && coreOriginalReadPage(pages, registered);
  return target && !target.path.includes(':') ? target : undefined;
}

export const AGENT_TASK_ATTENTION_PARAM = 'originalTaskAttention';
const isObjectId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![\s\S])/u.test(value);
const isRevision = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 4294967295;
export interface AgentTaskAttentionLocator {
  scope: CoreScopeReference;
  sourceId: string;
  taskId: string;
  taskRevision: number;
  original: Pick<AiTaskAttentionOriginal, 'kind' | 'id' | 'revision'>;
}

export function agentTaskAttentionPath(page: CoreRegisteredPage<unknown>, source: AgentAttentionSource, scope: CoreScopeReference,
  task: AiTaskAttentionItem['task'], original: AiTaskAttentionOriginal): string {
  const value = JSON.stringify([scope.coreId, scope.tenantId, scope.container ?? null, source.id, task.taskId, task.revision,
    original.kind, original.id, original.revision]);
  return `${page.path}?${new URLSearchParams([[AGENT_TASK_ATTENTION_PARAM, value]])}`;
}

/** The address is a lookup hint. Even a well-formed locator is reread using
 * the current source, subject and scope before any original item is shown. */
export function parseAgentTaskAttentionLocator(search: URLSearchParams): AgentTaskAttentionLocator | undefined {
  const value = search.get(AGENT_TASK_ATTENTION_PARAM);
  if (search.size !== 1 || !value || value.length > 4096) return;
  let fields: unknown;
  try { fields = JSON.parse(value); } catch { return; }
  if (!Array.isArray(fields) || fields.length !== 9) return;
  const [coreId, tenantId, container, sourceId, taskId, taskRevision, rawKind, id, revision]: readonly unknown[] = fields;
  const kind = AI_TASK_ATTENTION_KINDS.find(candidate => candidate === rawKind);
  const scope = CoreScopeReferenceSchema.safeParse({ coreId, tenantId, ...(container === null ? {} : { container }) });
  if (!scope.success || typeof sourceId !== 'string' || !CorePageDescriptorSchema.shape.id.safeParse(sourceId).success
    || !isObjectId(taskId) || !isRevision(taskRevision) || !kind || !isObjectId(id) || !isRevision(revision)) return;
  return { scope: scope.data, sourceId, taskId, taskRevision, original: { kind, id, revision } };
}
