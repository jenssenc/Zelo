/** Browser presentation for the original Tickets history page. This state
 * carries filters and opaque observed cursors; the original reader still owns access. */
import { isAiTaskMetadataQuery, type AiTaskMetadataQueryDraft, type AiTaskMetadataWindow } from '@rental-os/platform-contracts';
import { ORIGINAL_TASK_METADATA_READ_WINDOW_MS } from '@rental-os/platform-admin/core';
import { TICKETS_AI_TASK_HTTP, TicketsTaskReceiptReferenceSchema, type TicketsTaskReceiptReference } from '@rental-os/example-tickets-core/ai-http';
import type { PlatformAgentTaskSource } from '@rental-os/platform-admin/application';
import type { AdminRuntime } from '@rental-os/platform-admin/runtime';

export type TicketsHistoryFilters = Pick<AiTaskMetadataQueryDraft, 'query' | 'status' | 'createdFrom' | 'createdBefore'>;
export type TicketsHistoryAnchor = NonNullable<AiTaskMetadataWindow['next']>;
export type TicketsOriginalAttentionFocus = Readonly<{ tenantId: string; subjectId: string; taskId: string;
  taskRevision: number; kind: 'approval' | 'exception'; id: string; revision: number }>;
export type TicketsOriginalReceiptFocus = TicketsTaskReceiptReference & Readonly<{ tenantId: string; subjectId: string }>;
export type TicketsHistoryView = { filters: TicketsHistoryFilters; anchors: readonly TicketsHistoryAnchor[]; restarted: boolean;
  attention?: TicketsOriginalAttentionFocus; receipt?: TicketsOriginalReceiptFocus; invalidFocus?: true };
type TicketsHistoryScope = Readonly<{ key: string; tenantId: string; subjectId: string }>;

const stateKey = 'zeloTicketsTaskHistory';
const attentionKey = 'originalTicketsItem';
const receiptKey = 'originalTicketsReceipt';
const maxAnchors = 24;
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const identityPart = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![\s\S])/u.test(value);
const revisionNumber = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 4294967295;
const encodeAttention = ({ tenantId, subjectId, taskId, taskRevision, kind, id, revision }: TicketsOriginalAttentionFocus) =>
  JSON.stringify([tenantId, subjectId, taskId, taskRevision, kind, id, revision]);
const encodeReceipt = ({ tenantId, subjectId, taskId, runId, stepId, operationId, receiptRevision }: TicketsOriginalReceiptFocus) =>
  JSON.stringify([tenantId, subjectId, taskId, runId, stepId, operationId, receiptRevision]);

function decodeAttention(value: unknown, taskId: string): TicketsOriginalAttentionFocus | undefined {
  if (typeof value !== 'string' || !value || value.length > 2048) return;
  let fields: unknown;
  try { fields = JSON.parse(value); } catch { return; }
  if (!Array.isArray(fields) || fields.length !== 7) return;
  const [tenantId, subjectId, boundTaskId, taskRevision, kind, id, revision]: readonly unknown[] = fields;
  if (boundTaskId !== taskId || !identityPart(tenantId) || !identityPart(subjectId) || !revisionNumber(taskRevision)
    || (kind !== 'approval' && kind !== 'exception') || !revisionNumber(revision) || kind === 'approval' && revision !== 1) return;
  const object = TICKETS_AI_TASK_HTTP.result.body.safeParse({ taskId: id });
  if (!object.success) return;
  return { tenantId, subjectId, taskId, taskRevision, kind, id: object.data.taskId, revision };
}

export const ticketsTaskAttentionRecordQuery: NonNullable<PlatformAgentTaskSource['taskAttentionRecordQuery']> =
  ({ scope, subjectId, taskId, taskRevision, original: { kind, id, revision } }) => {
    if (kind !== 'approval' && kind !== 'exception') return;
    if (scope.coreId !== 'example-tickets' || scope.container) throw Error('AI_SCOPE_CHANGED');
    return [attentionKey, encodeAttention({ tenantId: scope.tenantId, subjectId, taskId, taskRevision, kind, id, revision })];
  };

export function readTicketsAttentionQuery(search: URLSearchParams, taskId?: string): TicketsOriginalAttentionFocus | undefined | null {
  if (!search.has(attentionKey)) return;
  if (!taskId || search.size !== 2 || search.get('taskId') !== taskId) return null;
  return decodeAttention(search.get(attentionKey), taskId) ?? null;
}

export const ticketsTaskReceiptQuery = (focus: TicketsOriginalReceiptFocus) => [receiptKey, encodeReceipt(focus)] as const;

function decodeReceipt(value: unknown, taskId: string): TicketsOriginalReceiptFocus | undefined {
  if (typeof value !== 'string' || !value || value.length > 2048) return;
  let fields: unknown;
  try { fields = JSON.parse(value); } catch { return; }
  if (!Array.isArray(fields) || fields.length !== 7) return;
  const [tenantId, subjectId, boundTaskId, runId, stepId, operationId, receiptRevision]: readonly unknown[] = fields;
  if (boundTaskId !== taskId || !identityPart(tenantId) || !identityPart(subjectId)) return;
  const parsed = TicketsTaskReceiptReferenceSchema.safeParse({ taskId, runId, stepId, operationId, receiptRevision });
  if (parsed.success) return { ...parsed.data, tenantId, subjectId };
}

export function readTicketsReceiptQuery(search: URLSearchParams, taskId?: string): TicketsOriginalReceiptFocus | undefined | null {
  if (!search.has(receiptKey)) return;
  if (!taskId || search.size !== 2 || search.get('taskId') !== taskId) return null;
  return decodeReceipt(search.get(receiptKey), taskId) ?? null;
}

export function ticketsHistoryScope(runtime: AdminRuntime): TicketsHistoryScope | undefined {
  const { tenant, user, sessionVerified } = runtime.getSession();
  if (sessionVerified && tenant?.tenantId && user?.id && !user.isSaasAdmin && !user.mustChangePassword)
    return { key: JSON.stringify([runtime.currentSessionEpoch(), tenant.tenantId, user.id]), tenantId: tenant.tenantId, subjectId: user.id };
}

export function readTicketsHistoryState(state: unknown, scope: TicketsHistoryScope | undefined, taskId?: string): TicketsHistoryView | undefined {
  const saved = record(record(state)?.[stateKey]);
  if (!scope || !saved || saved.scope !== scope.key || saved.taskId !== (taskId ?? null)) return;
  const hasAttention = Object.hasOwn(saved, 'attention'), hasReceipt = Object.hasOwn(saved, 'receipt');
  const attention = taskId && hasAttention && !hasReceipt ? decodeAttention(saved.attention, taskId) : undefined;
  const receipt = taskId && hasReceipt && !hasAttention ? decodeReceipt(saved.receipt, taskId) : undefined;
  const selected = attention ?? receipt;
  // A recognized exact choice can be corrupt without invalidating its Task
  // or list filters. Never drop it into the default result view.
  const invalidFocus = taskId && (Object.hasOwn(saved, 'invalidFocus') || (hasAttention || hasReceipt)
    && (!selected || selected.tenantId !== scope.tenantId || selected.subjectId !== scope.subjectId));
  const focus = invalidFocus ? { invalidFocus: true as const } : { attention, receipt };
  const filters = isAiTaskMetadataQuery(saved.filters)
    && Object.keys(saved.filters).every(key => ['query', 'status', 'createdFrom', 'createdBefore'].includes(key)) ? saved.filters : undefined;
  if (!filters && !selected && !invalidFocus) return;
  const restart: TicketsHistoryView = { filters: filters ?? {}, anchors: [], restarted: true, ...focus };
  if (!filters || !Array.isArray(saved.anchors) || saved.anchors.length > maxAnchors
    || saved.anchors.length && saved.timeOrigin !== performance.timeOrigin) return restart;
  const now = performance.now(), anchors: TicketsHistoryAnchor[] = [], seen = new Set<string>();
  for (const entry of saved.anchors) {
    const anchor = record(entry);
    if (!anchor || typeof anchor.cursor !== 'string' || !anchor.cursor || anchor.cursor.length > 512 || seen.has(anchor.cursor)
      || typeof anchor.until !== 'number' || !(anchor.until > 0 && anchor.until <= now + ORIGINAL_TASK_METADATA_READ_WINDOW_MS)) return restart;
    seen.add(anchor.cursor); anchors.push({ cursor: anchor.cursor, until: anchor.until });
  }
  if (anchors.length && anchors[anchors.length - 1].until <= now) return restart;
  return { filters, anchors, restarted: saved.restarted === true, ...focus };
}

export function ticketsHistoryWithoutFocus({ filters, anchors, restarted }: TicketsHistoryView): TicketsHistoryView {
  return { filters, anchors, restarted };
}

export function ticketsHistoryState(scope: TicketsHistoryScope | undefined, view: TicketsHistoryView, taskId?: string) {
  const keepAnchors = view.anchors.length <= maxAnchors;
  if (scope) return { [stateKey]: { scope: scope.key, taskId: taskId ?? null, timeOrigin: performance.timeOrigin, filters: view.filters,
    anchors: keepAnchors ? view.anchors : [], restarted: view.restarted || !keepAnchors,
    ...(taskId && view.invalidFocus ? { invalidFocus: true } : {}),
    ...(!view.invalidFocus && view.attention && !view.receipt && view.attention.taskId === taskId ? { attention: encodeAttention(view.attention) } : {}),
    ...(!view.invalidFocus && view.receipt && !view.attention && view.receipt.taskId === taskId ? { receipt: encodeReceipt(view.receipt) } : {}) } };
}

export function ticketsHistoryRecordQuery(view: TicketsHistoryView) {
  if (view.invalidFocus) return [[receiptKey, '']] as const;
  if (view.receipt && !view.attention) return [ticketsTaskReceiptQuery(view.receipt)] as const;
  if (view.attention && !view.receipt) return [[attentionKey, encodeAttention(view.attention)]] as const;
}
