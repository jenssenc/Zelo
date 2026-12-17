/** Browser presentation for the two original human-receipt lists. Only opaque
 * cursors are retained; the original Task and receipt readers still authorize
 * every restored page. This never stores bodies or an operation replay key. */
import { AI_TASK_STORED_RECEIPT_PAGE } from '@rental-os/shared';
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS } from '@rental-os/platform-admin/core';

export type OriginalReceiptPageView = typeof AI_TASK_STORED_RECEIPT_PAGE.decisions | typeof AI_TASK_STORED_RECEIPT_PAGE.answers;
export type OriginalReceiptPageAnchor = Readonly<{ cursor: string; until: number }>;
export type OriginalReceiptPagePosition = Readonly<{
  anchor?: OriginalReceiptPageAnchor;
  previous: readonly (OriginalReceiptPageAnchor | undefined)[];
  restarted: boolean;
}>;
const field = 'rentalOriginalReceiptPages';
const version = 'original-receipt-pages-1';
export const ORIGINAL_RECEIPT_PAGE_HISTORY_LIMIT = 24;
const identifier = (value: unknown): value is string => typeof value === 'string'
  && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,35}$(?![\s\S])/u.test(value);
const isView = (value: unknown): value is OriginalReceiptPageView => value === AI_TASK_STORED_RECEIPT_PAGE.decisions
  || value === AI_TASK_STORED_RECEIPT_PAGE.answers;
const object = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const firstPage = (): OriginalReceiptPagePosition => ({ previous: [], restarted: true });

function readPosition(value: unknown): OriginalReceiptPagePosition {
  const raw = object(value), now = performance.now();
  if (!raw || typeof raw.restarted !== 'boolean' || !Array.isArray(raw.previous) || raw.previous.length > ORIGINAL_RECEIPT_PAGE_HISTORY_LIMIT)
    return firstPage();
  const seen = new Set<string>();
  const readAnchor = (value: unknown): OriginalReceiptPageAnchor | undefined => {
    const anchor = object(value);
    if (!anchor || typeof anchor.cursor !== 'string' || !/^[A-Za-z0-9_-]+$/u.test(anchor.cursor)
      || anchor.cursor.length > AI_TASK_STORED_RECEIPT_PAGE.cursorMax || seen.has(anchor.cursor)
      || typeof anchor.until !== 'number' || !Number.isFinite(anchor.until) || anchor.until < 0
      || anchor.until > now + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS) return;
    seen.add(anchor.cursor);
    return { cursor: anchor.cursor, until: anchor.until };
  };
  const anchor = raw.anchor === undefined ? undefined : readAnchor(raw.anchor);
  if (raw.anchor !== undefined && (!anchor || anchor.until <= now) || !anchor && raw.previous.length) return firstPage();
  const previous: (OriginalReceiptPageAnchor | undefined)[] = [];
  for (const [index, value] of raw.previous.entries()) {
    if ((value === undefined || value === null) && index === 0) previous.push(undefined);
    else {
      const item = readAnchor(value);
      if (!item) return firstPage();
      previous.push(item);
    }
  }
  return { ...(anchor && { anchor }), previous, restarted: raw.restarted };
}

export function readOriginalReceiptPages(state: unknown, scope: string | undefined, taskId: string) {
  const pages = new Map<OriginalReceiptPageView, OriginalReceiptPagePosition>();
  const saved = object(object(state)?.[field]);
  if (!scope || !identifier(taskId) || !saved || saved.version !== version || saved.scope !== scope || saved.taskId !== taskId
    || saved.timeOrigin !== performance.timeOrigin || !Array.isArray(saved.pages) || saved.pages.length > 2) return pages;
  for (const value of saved.pages) {
    const page = object(value);
    if (!page || !isView(page.view) || pages.has(page.view)) return new Map<OriginalReceiptPageView, OriginalReceiptPagePosition>();
    pages.set(page.view, readPosition(page.position));
  }
  return pages;
}

export function originalReceiptPagesState(scope: string | undefined, taskId: string,
  positions: ReadonlyMap<OriginalReceiptPageView, OriginalReceiptPagePosition>): Record<string, unknown> | undefined {
  if (!scope || !identifier(taskId) || !positions.size || positions.size > 2) return;
  const pages = [...positions].flatMap(([view, position]) => isView(view) ? [{ view, position: readPosition(position) }] : []);
  return pages.length ? { [field]: { version, scope, taskId, timeOrigin: performance.timeOrigin, pages } } : undefined;
}

/** Exact Task navigation can carry this presentation without implying that
 * any receipt remains readable. A list without Task focus drops these pages. */
export function originalReceiptPagesReturnState(state: unknown, scope: string | undefined, taskId: string) {
  return originalReceiptPagesState(scope, taskId, readOriginalReceiptPages(state, scope, taskId));
}
