/** Identify the host's original attention readers. Registration by itself
 * does not grant current task, approval or work-item access. */
import { CorePageDescriptorSchema, CoreScopeReferenceSchema, coreOriginalReadPage, corePageKey,
  type CoreRegisteredPage, type CoreScopeReference } from '@rental-os/core-contracts';
import { AI_TASK_ATTENTION_KINDS, AI_TASK_ATTENTION_PAGE_SIZE, aiTaskAttentionOriginals, bindAiTaskPreviewWindow,
  isAiTaskAttentionPage, isAiTaskMetadataPage, isAiTaskMetadataQuery,
  type AiTaskAttentionItem, type AiTaskAttentionKind, type AiTaskAttentionOriginal, type AiTaskAttentionPage,
  type AiTaskAttentionQuery, type AiTaskAttentionSource } from '@rental-os/platform-contracts';
import { AGENT_TASK_METADATA_READ_WINDOW_MS, agentTaskSearchQuery, type AgentTaskAttentionFilter, type PlatformAgentTaskSource } from './agent-task-sources';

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
  analysis_review: ['核对专业分析，决定是否汇总', 'Review specialist findings before summarizing'],
  input: ['查看需补充的资料', 'Review requested information'], approval: ['核对待确认方案', 'Review pending proposal'],
  execution: ['核对已批准的待执行事项', 'Review approved action before execution'],
  exception: ['核对原步骤待定结果', 'Check the unresolved step result'], handoff: ['查看人工接管事项', 'Review manual handoff'],
};

export type AgentTaskAttentionOriginalWindow = { original: AiTaskAttentionOriginal; until: number };
export type AgentTaskAttentionRecordWindow = { item: AiTaskAttentionItem; until: number; originals: AgentTaskAttentionOriginalWindow[] };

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
