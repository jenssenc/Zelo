/** Hand-edited conditions applied to a freshly authorized original quote. */
import type { AiSceneQuoteCandidate, AiSceneQuotePreparationDraft } from '@rental-os/shared';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';

type QuoteItem = NonNullable<AiSceneQuoteCandidate['items']>[number];
type ItemDraft = { originalIndex?: number; values: Partial<QuoteItem> };
export type QuoteItemListEdit = { kind: 'append' | 'replace' } | { kind: 'remove'; index: number };
export type QuoteConditionDraft = {
  fields: Partial<Omit<AiSceneQuoteCandidate, 'items' | 'selectionRevision'>>;
  items: ItemDraft[] | null;
};

const conditionFields = ['customerType', 'customerId', 'customerName', 'bookingIdentity', 'deliveryAddressId', 'start', 'end',
  'fulfillmentMode', 'locationName', 'returnLocationName', 'locationId', 'returnLocationId'] as const;
const itemFields = ['productName', 'itemGroupId', 'quantity', 'pricingUnit', 'usageQuantity'] as const;

export function quoteNeedsOriginalOrderForm(candidate: AiSceneQuoteCandidate | null, preparation?: AiSceneQuotePreparationDraft | null) {
  if (candidate?.customerType === 'personal' && candidate.bookingIdentity?.bookingIdentity === 'enterprise_employee') return true;
  return !!preparation && 'reason' in preparation && (preparation.reason === 'pricing_group_booking_requires_original_flow'
    || preparation.reason === 'duplicate_product_lines_require_original_form');
}

function changedFields<T, K extends keyof T>(keys: readonly K[], previous: T, next: T): Partial<Pick<T, K>> {
  const changed: Partial<Pick<T, K>> = {};
  for (const key of keys) if (!displaySame(previous[key], next[key])) changed[key] = structuredClone(next[key]);
  return changed;
}

export function editQuoteConditionDraft(draft: QuoteConditionDraft | null, previous: AiSceneQuoteCandidate,
  next: AiSceneQuoteCandidate, listEdit?: QuoteItemListEdit): QuoteConditionDraft | null {
  const fields = { ...draft?.fields, ...changedFields(conditionFields, previous, next) };
  // A picker label belongs to its live read. Retain the selected locator and
  // clear the earlier description when that locator is different.
  if (next.customerId && previous.customerId !== next.customerId) fields.customerName = undefined;
  if (next.locationId && previous.locationId !== next.locationId) fields.locationName = undefined;
  if (next.returnLocationId && previous.returnLocationId !== next.returnLocationId) fields.returnLocationName = undefined;
  const before = previous.items ?? [], after = next.items ?? [];
  let items = draft?.items ?? null;
  if (listEdit || !displaySame(before, after)) {
    // Row identity follows the actual list control. Never copy untouched model
    // or Core values into the retained draft, including rows moved by removal.
    const rows = items ?? before.map((_, originalIndex) => ({ originalIndex, values: {} }));
    if (listEdit?.kind === 'replace') items = after.map(values => ({ values: { ...structuredClone(values),
      productName: values.itemGroupId ? undefined : values.productName } }));
    else if (listEdit?.kind === 'append' && after.length === rows.length + 1)
      items = [...rows, { values: structuredClone(after[rows.length]) }];
    else if (listEdit?.kind === 'remove' && after.length === rows.length - 1) items = rows.filter((_, index) => index !== listEdit.index);
    else if (before.length === after.length && rows.length === after.length) items = rows.map((item, index) => {
      const values = { ...item.values, ...changedFields(itemFields, before[index], after[index]) };
      if (after[index].itemGroupId && before[index].itemGroupId !== after[index].itemGroupId) values.productName = undefined;
      return { ...item, values };
    });
    else items = null;
  }
  return Object.keys(fields).length || items !== null ? { fields, items } : null;
}

export function applyQuoteConditionDraft(original: AiSceneQuoteCandidate, draft: QuoteConditionDraft): AiSceneQuoteCandidate {
  const candidate = { ...structuredClone(original), ...structuredClone(draft.fields), selectionRevision: undefined };
  if (draft.items === null) return candidate;
  candidate.items = draft.items.length ? draft.items.map(item => {
    const source = item.originalIndex === undefined ? undefined : original.items?.[item.originalIndex];
    const quantity = item.values.quantity ?? source?.quantity;
    if (quantity === undefined || item.originalIndex !== undefined && !source) throw Error('AI_REVISION_CONFLICT');
    return { ...source, ...structuredClone(item.values), quantity };
  }) : undefined;
  return candidate;
}
