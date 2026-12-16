/** 一次库存快照、一个地点和租期内复用容量。报价可反复尝试不同组合，锁后复核必须重新建立。 */
import { BadRequestException, NotFoundException } from "@nestjs/common";
import {
  RentalAssetStatus, RentalInventoryMode, type RentalAvailabilityLine, type RentalAvailabilityRequest,
  type RentalAvailabilityResult, type RentalQuoteInventoryBasis
} from "./contracts";
import type { RentalAvailabilitySnapshot } from "./mysql-core-facts";
import { peakReservedQuantity } from "./occupancy";

type Group = RentalQuoteInventoryBasis["groups"][number];
type Period = Pick<RentalAvailabilityRequest, "locationId" | "startAt" | "endAt">;

export function inventoryAvailability(groups: readonly Group[], snapshot: RentalAvailabilitySnapshot,
  { locationId, startAt, endAt }: Period) {
  const byId = new Map<string, Group>();
  for (const group of groups) if (!byId.has(group.id)) byId.set(group.id, group);
  const assetCounts = new Map<string, number>();
  const stocks = new Map<string, RentalAvailabilitySnapshot["stocks"][number]>();
  const reservations = new Map<string, RentalAvailabilitySnapshot["reservations"]>();
  let indexed = false;
  function indexLocation() {
    if (indexed) return;
    for (const asset of snapshot.assets) {
      if (asset.locationId !== locationId || asset.status === RentalAssetStatus.Maintenance || asset.status === RentalAssetStatus.Disabled) continue;
      assetCounts.set(asset.itemGroupId, (assetCounts.get(asset.itemGroupId) ?? 0) + 1);
    }
    for (const stock of snapshot.stocks) {
      if (stock.locationId === locationId && !stocks.has(stock.itemGroupId)) stocks.set(stock.itemGroupId, stock);
    }
    for (const row of snapshot.reservations) {
      if (row.locationId !== locationId) continue;
      const bucket = reservations.get(row.itemGroupId);
      if (bucket) bucket.push(row);
      else reservations.set(row.itemGroupId, [row]);
    }
    indexed = true;
  }

  function groupFor(id: string) {
    const group = byId.get(id);
    if (!group) throw new NotFoundException("标的分组不存在");
    return group;
  }

  const capacities = new Map<string, number>();
  const visiting = new Set<string>();
  function availableQuantity(id: string): number {
    const cached = capacities.get(id);
    if (cached !== undefined) return cached;
    const group = groupFor(id);
    if (group.status !== "enabled") return 0;
    const mode = group.inventoryMode;
    let available: number;
    if (mode === RentalInventoryMode.Serialized || mode === RentalInventoryMode.Quantity || mode === RentalInventoryMode.Consumable) {
      // 单型号只读取相关事实；一旦要评估另一个型号，再建立同地点的共享索引。
      if (capacities.size) indexLocation();
      const matches = (row: { itemGroupId: string; locationId: string }) => row.itemGroupId === id && row.locationId === locationId;
      let total: number;
      if (mode === RentalInventoryMode.Serialized) {
        total = indexed ? assetCounts.get(id) ?? 0 : snapshot.assets.filter(row => matches(row)
          && row.status !== RentalAssetStatus.Maintenance && row.status !== RentalAssetStatus.Disabled).length;
      } else {
        const stock = indexed ? stocks.get(id) : snapshot.stocks.find(matches);
        total = (stock?.onHandQuantity ?? 0) - (stock?.maintenanceQuantity ?? 0);
      }
      const rows = indexed ? reservations.get(id) ?? [] : snapshot.reservations.filter(matches);
      // 耗材在领取时消耗，跨租期也共用同一份库存。
      const reserved = mode === RentalInventoryMode.Consumable || !startAt || !endAt
        ? rows.reduce((sum, row) => sum + row.quantity, 0) : peakReservedQuantity(rows, startAt, endAt);
      available = Math.max(0, total - reserved);
    } else {
      if (visiting.has(id)) throw new BadRequestException("检测到套装组成循环");
      visiting.add(id);
      try {
        const parts = group.bundleComponents.filter(row => !row.optional);
        available = parts.length ? Math.min(...parts.map(row => Math.floor(availableQuantity(row.itemGroupId) / row.quantity))) : 0;
      } finally {
        visiting.delete(id);
      }
    }
    capacities.set(id, available);
    return available;
  }

  function check(requests: RentalAvailabilityRequest["lines"]): RentalAvailabilityResult {
    if (requests.length > 1) indexLocation();
    const demand = new Map<string, number>();
    const affected = new Map<string, RentalAvailabilityLine[]>();
    const lines = requests.map(({ itemGroupId, quantity }) => {
      if (!Number.isInteger(quantity) || quantity <= 0) throw new BadRequestException("租赁数量必须是正整数");
      const group = groupFor(itemGroupId);
      const available = availableQuantity(itemGroupId);
      const line: RentalAvailabilityLine = {
        itemGroupId, itemGroupCode: group.code, itemGroupName: group.name, inventoryMode: group.inventoryMode,
        requestedQuantity: quantity, availableQuantity: available, available: available >= quantity,
        reasons: available >= quantity ? [] : [`可用 ${available}，需求 ${quantity}`]
      };
      const sources = new Set([itemGroupId]);
      if (group.inventoryMode !== RentalInventoryMode.Bundle) demand.set(itemGroupId, (demand.get(itemGroupId) ?? 0) + quantity);
      for (const part of group.bundleComponents) {
        if (part.optional) continue;
        sources.add(part.itemGroupId);
        if (group.inventoryMode === RentalInventoryMode.Bundle) {
          demand.set(part.itemGroupId, (demand.get(part.itemGroupId) ?? 0) + part.quantity * quantity);
        }
      }
      for (const id of sources) {
        const entries = affected.get(id);
        if (entries) entries.push(line);
        else affected.set(id, [line]);
      }
      return line;
    });
    // 共享组成和单独租赁可能各自够用、合计不足，按原要求逐行解释。
    for (const [id, requested] of demand) {
      const available = availableQuantity(id);
      if (available < requested) {
        const reason = `${groupFor(id).name} 合并需求 ${requested}，可用 ${available}`;
        for (const line of affected.get(id) ?? []) {
          line.available = false;
          line.reasons.push(reason);
        }
      }
    }
    return { available: lines.every(line => line.available), locationId, startAt, endAt, lines };
  }

  return { availableQuantity, check };
}
