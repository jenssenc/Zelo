/** Owns bounded inventory-object snapshots and content equality, not allocation,
 * pricing or authority. Callers retain the original workspace mutex and Core
 * inventory algorithm; missing legacy evidence never falls back to today's kit. */
import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { RentalInventoryMode, type RentalQuoteInventoryBasis, type RentalQuoteRequest } from './contracts';
import type { RentalItemGroupPage, RentalItemGroupPageQuery } from './configuration-basis';

/** Current bounded inventory-object reader; the caller owns its transaction and authority. */
export interface RentalQuoteInventoryReader<TTransaction = unknown> {
  listItemGroupsPage?(tenantId: string, workspaceId: string, query: Pick<RentalItemGroupPageQuery, 'limit' | 'itemGroupId'>,
    transaction?: TTransaction): PromiseLike<RentalItemGroupPage>;
  readInventoryGroups?(tenantId: string, workspaceId: string, ids: readonly string[], transaction?: TTransaction): PromiseLike<RentalItemGroupPage>;
}

const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const component = z.object({ itemGroupId: id, itemGroupCode: z.string().min(1).max(191),
  itemGroupName: z.string().min(1).max(191), quantity: z.number().int().positive().safe(),
  optional: z.boolean(), substitutionGroup: z.string().min(1).max(191).optional() }).strict();
const group = z.object({ id, tenantId: id, categoryCode: z.string().min(1), code: z.string().min(1).max(191),
  name: z.string().min(1).max(191), inventoryMode: z.nativeEnum(RentalInventoryMode), unit: z.string().min(1).max(191),
  status: z.enum(['enabled', 'disabled']), bundleComponents: z.array(component).max(256) }).strict();
const basis = z.object({ version: z.literal('rental-quote-inventory-1'), tenantId: id, workspaceId: id,
  groups: z.array(group).min(1).max(100) }).strict();
const compareId = (a: { id: string }, b: { id: string }) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const normalize = (value: RentalQuoteInventoryBasis) => ({ ...value,
  groups: value.groups.map(row => ({ ...row, bundleComponents: row.bundleComponents.map(part => ({
    itemGroupId: part.itemGroupId, itemGroupCode: part.itemGroupCode, itemGroupName: part.itemGroupName,
    quantity: part.quantity, optional: Boolean(part.optional),
    ...(part.substitutionGroup ? { substitutionGroup: part.substitutionGroup } : {})
  })).sort((a, b) => compareId({ id: a.itemGroupId }, { id: b.itemGroupId })) })).sort(compareId) });

export function inventoryBasisGroups(value: unknown, tenantId: string, workspaceId: string,
  lines: RentalQuoteRequest['lines']): RentalQuoteInventoryBasis['groups'] {
  const parsed = basis.safeParse(value);
  if (!parsed.success || parsed.data.tenantId !== tenantId || parsed.data.workspaceId !== workspaceId
    || !lines.length || lines.length > 100) throw new ConflictException('报价库存对象依据缺失或无效，请重新准备并确认');
  const rows = parsed.data.groups;
  const byId = new Map(rows.map(row => [row.id, row]));
  if (byId.size !== rows.length || rows.some(row => row.tenantId !== tenantId))
    throw new ConflictException('报价库存对象归属无效');
  const needed = new Set(lines.map(row => row.itemGroupId));
  for (const rootId of [...needed]) {
    const root = rootId && byId.get(rootId);
    if (!root) throw new ConflictException('报价库存对象不完整');
    if (root.inventoryMode !== RentalInventoryMode.Bundle && root.bundleComponents.length)
      throw new ConflictException('非套装对象存在非法组成');
    if (new Set(root.bundleComponents.map(row => row.itemGroupId)).size !== root.bundleComponents.length)
      throw new ConflictException('报价套装组成重复');
    for (const part of root.bundleComponents) {
      const target = byId.get(part.itemGroupId);
      if (!target || target.inventoryMode === RentalInventoryMode.Bundle || target.bundleComponents.length
        || target.code !== part.itemGroupCode || target.name !== part.itemGroupName)
        throw new ConflictException('报价组成缺失、嵌套或对象不一致');
      needed.add(target.id);
    }
  }
  if (needed.size !== rows.length) throw new ConflictException('报价库存依据含无关对象');
  return normalize(parsed.data as RentalQuoteInventoryBasis).groups;
}

/** 只读取明确请求的商品和由它们发现的组成。报价还须冻结可替换项，库存仅扣必选项。 */
export async function readInventoryDependencies<TTransaction>(store: RentalQuoteInventoryReader<TTransaction>,
  tenantId: string, workspaceId: string, roots: readonly string[], tx: TTransaction | undefined,
  purpose: 'quote' | 'availability', current?: () => void): Promise<RentalItemGroupPage['rows']> {
  if (!store.listItemGroupsPage) throw new ServiceUnavailableException('库存对象持久化读取不可用');
  const missing = () => purpose === 'quote' ? new ConflictException('报价库存对象来源缺失或无效')
    : new NotFoundException('商品库存配置缺失或来源无效');
  const seen = new Set(roots);
  const pending = [...seen];
  const groups: RentalItemGroupPage['rows'] = [];
  while (groups.length < pending.length) {
    if (pending.length > 100) {
      if (purpose === 'quote') throw new ConflictException('报价套装对象超出读取上限');
      throw new ServiceUnavailableException('套装库存依赖超出只读上限');
    }
    const batch = store.readInventoryGroups ? pending.slice(groups.length) : [pending[groups.length]];
    if (batch.some(value => !id.safeParse(value).success)) throw missing();
    current?.();
    const page = batch.length > 1 && store.readInventoryGroups
      ? await store.readInventoryGroups(tenantId, workspaceId, [...batch], tx)
      : await store.listItemGroupsPage(tenantId, workspaceId, { itemGroupId: batch[0], limit: 1 }, tx);
    current?.();
    if (page.source !== 'persisted_workspace_configuration' || page.truncated || page.rows.length !== batch.length) throw missing();
    const byId = new Map(page.rows.map(row => [row.id, row]));
    for (const groupId of batch) {
      const row = byId.get(groupId);
      if (!row || row.tenantId !== tenantId) throw missing();
      groups.push(structuredClone(row));
      if (row.inventoryMode !== RentalInventoryMode.Bundle) continue;
      for (const component of row.bundleComponents) {
        if (purpose === 'availability' && component.optional) continue;
        if (purpose === 'availability' && (!Number.isSafeInteger(component.quantity) || component.quantity <= 0))
          throw new ConflictException('套装库存组成无效');
        if (!seen.has(component.itemGroupId)) {
          seen.add(component.itemGroupId);
          pending.push(component.itemGroupId);
        }
      }
    }
  }
  return groups;
}

export async function readRentalInventoryBasis<TTransaction>(store: RentalQuoteInventoryReader<TTransaction>,
  tenantId: string, workspaceId: string, lines: RentalQuoteRequest['lines'], tx?: TTransaction): Promise<RentalQuoteInventoryBasis> {
  if (!store.listItemGroupsPage) throw new ServiceUnavailableException('库存对象持久化读取不可用');
  if (!lines.length || lines.length > 100) throw new ConflictException('报价库存明细超出上限');
  const roots = lines.map(line => {
    if (!line.itemGroupId) throw new ConflictException('报价库存对象来源缺失或无效');
    return line.itemGroupId;
  });
  const rows = await readInventoryDependencies(store, tenantId, workspaceId, roots, tx, 'quote');
  const groups = rows.map(row => ({ id: row.id, tenantId: row.tenantId, categoryCode: row.categoryCode, code: row.code, name: row.name,
    inventoryMode: row.inventoryMode, unit: row.unit, status: row.status,
    bundleComponents: row.bundleComponents.map(part => ({ ...part, optional: Boolean(part.optional) })) }));
  const result: RentalQuoteInventoryBasis = { version: 'rental-quote-inventory-1', tenantId, workspaceId, groups };
  result.groups = inventoryBasisGroups(result, tenantId, workspaceId, lines);
  return result;
}

/** The price/Hook context and inventory snapshot must describe the same objects.
 * This compares a fresh preparation context; it never backfills an old quote. */
export function assertInventoryBasisContext(value: RentalQuoteInventoryBasis, lines: RentalQuoteRequest['lines'],
  rows: RentalQuoteInventoryBasis['groups']) {
  const ids = new Set(value.groups.map(row => row.id));
  const groups = rows.filter(row => ids.has(row.id)).map(row => ({ id: row.id, tenantId: row.tenantId,
    categoryCode: row.categoryCode, code: row.code, name: row.name, inventoryMode: row.inventoryMode, unit: row.unit,
    status: row.status, bundleComponents: row.bundleComponents.map(part => ({ ...part, optional: Boolean(part.optional) })) }));
  const context = inventoryBasisGroups({ ...value, groups }, value.tenantId, value.workspaceId, lines);
  if (!isDeepStrictEqual(value.groups, context)) throw new ConflictException('报价准备期间库存对象已变化，请重新准备');
}

/** Must run under the same workspace lock used by item-group writers. */
export async function assertRentalInventoryBasis<TTransaction>(store: RentalQuoteInventoryReader<TTransaction>,
  tenantId: string, workspaceId: string, lines: RentalQuoteRequest['lines'], value: unknown, tx: TTransaction) {
  const original = inventoryBasisGroups(value, tenantId, workspaceId, lines);
  const current = await readRentalInventoryBasis(store, tenantId, workspaceId, lines, tx);
  if (!isDeepStrictEqual(original, current.groups)) throw new ConflictException('报价库存对象或套装组成已变化，请重新准备并确认');
}
