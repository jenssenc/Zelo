import {
  RentalAssetStatus,
  type RentalAllocation,
  type RentalOrder,
} from "./contracts";
import { bufferedRentalPeriod } from "./occupancy";

export const ACTIVE_ASSIGNMENTS = [
  "pre_assigned",
  "locked",
  "allocated",
  "picked_up",
];
export const lockedAssignment = (a: RentalAllocation) =>
  ["locked", "allocated", "picked_up"].includes(a.status);
export interface AssignmentOccupancy {
  orderId: string;
  assetId: string;
  startAt: string;
  endAt: string;
  status: string;
  returnLocationId?: string;
  locationId?: string;
}
export function allocationConflict(
  order: RentalOrder,
  asset: { id: string; status: RentalAssetStatus; locationId: string },
  rows: AssignmentOccupancy[],
  clock = Date.now(),
): string | undefined {
  if (
    ![
      RentalAssetStatus.Available,
      RentalAssetStatus.Reserved,
      RentalAssetStatus.Rented,
    ].includes(asset.status)
  )
    return "资产停用、检查或维护中";
  const period = bufferedRentalPeriod(
    order.startAt,
    order.effectiveEndAt ?? order.endAt,
    order.ruleSnapshot,
  );
  const start = Date.parse(period.startAt),
    end = Date.parse(period.endAt);
  let previous: AssignmentOccupancy | undefined, next: AssignmentOccupancy | undefined;
  let previousEnd = -Infinity, nextStart = Infinity;
  let assigned = false, conflict = false;
  for (const row of rows) {
    if (row.assetId !== asset.id || row.orderId === order.id) continue;
    const from = Date.parse(row.startAt), to = Date.parse(row.endAt);
    const overlaps = from < end && to > start;
    // 管控冲突的提示优先，但地点衔接只能取原订单。同一时刻沿用首次出现的记录。
    if (row.status === "asset_control") {
      if (overlaps) return "租期或前后缓冲与未解除的人工管控冲突";
      continue;
    }
    assigned = true;
    if (overlaps) conflict = true;
    if (to <= start && to > previousEnd) {
      previousEnd = to;
      previous = row;
    }
    if (from >= end && from < nextStart) {
      nextStart = from;
      next = row;
    }
  }
  if (conflict) return "租期或前后缓冲与其他订单冲突";
  if (
    (previous?.returnLocationId ?? asset.locationId) !==
    order.fulfillmentLocationId
  )
    return "约定领取地点不可交付，须先处理调拨";
  if (
    next?.locationId &&
    next.locationId !== (order.returnLocationId ?? order.fulfillmentLocationId)
  )
    return "本单归还地点会影响后续订单交付，须先处理后单";
  if (
    asset.status === RentalAssetStatus.Rented &&
    (!previous ||
      previous.status !== "picked_up" ||
      previousEnd <= clock)
  )
    return "在租资产缺少可确认的前序归还排期";
  if (
    asset.status === RentalAssetStatus.Reserved &&
    !assigned &&
    !order.allocations.some(
      (a) => a.assetId === asset.id && ACTIVE_ASSIGNMENTS.includes(a.status),
    )
  )
    return "资产存在未释放的历史占用";
  return undefined;
}

export function allocationComplete(order: RentalOrder, lockedOnly = false) {
  return (
    order.reservations
      .filter((r) => r.status === "confirmed" || r.status === "fulfilled")
      .every((r) => {
        const amount = order.allocations
          .filter(
            (a) =>
              ACTIVE_ASSIGNMENTS.includes(a.status) &&
              (!lockedOnly || lockedAssignment(a)) &&
              (a.metadata?.reservationId
                ? a.metadata.reservationId === r.id
                : a.orderLineId === r.orderLineId &&
                  a.itemGroupId === r.itemGroupId),
          )
          .reduce((s, a) => s + a.quantity, 0);
        return amount === r.quantity - r.releasedQuantity;
      }) &&
    order.reservations.some(
      (r) =>
        r.quantity > r.releasedQuantity &&
        ["confirmed", "fulfilled"].includes(r.status),
    )
  );
}
