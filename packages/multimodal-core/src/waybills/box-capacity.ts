/** 同趟同承载资源的物理箱位只存一次。原订舱仍独立承诺，撤配不能把其他运单的在用箱位释放。 */
import { add, compare, decimal, subtract } from "../billing/decimal";
import { planConflict, positive, quantity, sumQuantity } from "../transport-plans/rules";
import type { TransportReference } from "../transport-resources/contracts";
import { boxCapacitySourcesIn, sameCapacityReference } from "./box-capacity-source";
import type { BoxCapacityShare, BoxPlacement, CapacityReservation, CapacityUse, Trip, Waybill, WaybillRecord } from "./contracts";
import type { WaybillsWorkflow } from "./context";
import type { WaybillsContext } from "./ports";
import { cargoCapacityTargets, overlaps, tripTargets } from "./rules";

type SharedRow = CapacityReservation & { boxShares: BoxCapacityShare[] };
type Draft = { previous?: CapacityReservation; target: TransportReference; bookingId: string | null; waybillId: string | null;
  shares: BoxCapacityShare[]; occupied: boolean };
type Allocation = { quantity: string; increment: string; drafts: Draft[] };
export interface DirectMeasuredBox { container: TransportReference; quantity: string; grossKg: string; volumeM3: string | null }
export type DirectPlacedBox = DirectMeasuredBox & { carrier: TransportReference };
const sumBoxes = (shares: readonly Pick<BoxCapacityShare, "quantity">[]) => sumQuantity(shares, share => share.quantity);
const draftOf = (row: SharedRow, shares: BoxCapacityShare[]): Draft => ({ previous: row, target: row.target, bookingId: row.bookingId,
  waybillId: row.waybillId, shares, occupied: row.state === "occupied" });

function checkSharedRows(rows: readonly CapacityReservation[], trip: Trip): SharedRow[] {
  const seenAtTarget = new Set<string>(), physical = new Map<string, BoxCapacityShare>(), targets = tripTargets(trip),
    carriers = cargoCapacityTargets(trip),
    schedule = "schedule" in trip.assignment ? trip.assignment.schedule : undefined;
  return rows.filter(row => row.unit === "teu" && row.state !== "released" && row.tripId === trip.id).map(row => {
    if (row.tenantId !== trip.tenantId || row.enterpriseId !== trip.enterpriseId || !row.boxShares?.length
      || !targets.some(target => sameCapacityReference(target, row.target)) || (row.bookingId === null) !== (row.waybillId === null)
      || row.bookingId && (!schedule || !sameCapacityReference(row.target, schedule)) || compare(sumBoxes(row.boxShares), decimal(row.quantity)) !== 0)
      return planConflict("原箱位占用缺少趟次或准确实体箱份额");
    for (const share of row.boxShares) {
      const key = `${row.target.id}:${share.container.id}`, previous = physical.get(share.container.id);
      if (seenAtTarget.has(key) || new Set(share.waybillIds).size !== share.waybillIds.length
        || !carriers.some(carrier => sameCapacityReference(carrier, share.carrier))
        || (!schedule || !sameCapacityReference(row.target, schedule)) && !sameCapacityReference(row.target, share.carrier)
        || row.waybillId && !share.waybillIds.includes(row.waybillId)
        || previous && (!sameCapacityReference(previous.carrier, share.carrier) || !sameCapacityReference(previous.container, share.container)
          || compare(decimal(previous.quantity), decimal(share.quantity)) !== 0)) planConflict("原箱位在本趟出现互相矛盾的占用");
      positive(share.quantity, "TEU"); seenAtTarget.add(key); physical.set(share.container.id, share);
    }
    return row as SharedRow;
  });
}

/** 同箱可以同时出现在班期与承载资源上，且有多张运单。先核对份额一致，再按实体箱计一次。 */
export function occupiedTripTeu(trip: Trip, rows: readonly CapacityReservation[]) {
  const boxes = rows.filter(row => row.unit === "teu" && row.tripId === trip.id && row.state === "occupied");
  if (!boxes.length) return undefined;
  if (boxes.some(row => !row.boxShares?.length)) return null;
  const distinct = new Map<string, BoxCapacityShare>();
  for (const row of checkSharedRows(boxes, trip)) {
    for (const share of row.boxShares) distinct.set(share.container.id, share);
  }
  return quantity(sumBoxes([...distinct.values()]));
}

export function placeDirectBoxes(trip: Trip, uses: readonly CapacityUse[], measurements: readonly DirectMeasuredBox[], placements?: readonly BoxPlacement[]): DirectPlacedBox[] {
  const carriers = cargoCapacityTargets(trip, uses);
  if (!measurements.length || !uses.some(use => use.unit === "teu") || !carriers.length || !placements && carriers.length !== 1)
    return planConflict("整箱直转须明确本趟实际承载资源及其已确认箱位");
  const assigned = new Map((placements ?? measurements.map(row => ({ containerId: row.container.id, carrier: carriers[0] }))).map(row => [row.containerId, row.carrier]));
  if (assigned.size !== measurements.length || placements && assigned.size !== placements.length) planConflict("须对每只整箱指定且只指定一项本趟承载资源");
  return measurements.map(row => {
    const carrier = assigned.get(row.container.id);
    if (!carrier || !carriers.some(value => sameCapacityReference(value, carrier))) return planConflict("原实箱承载资源不属于本趟准确配置");
    return { ...row, carrier };
  });
}

export async function prepareBoxAllocationIn(context: WaybillsContext, waybill: Waybill, trip: Trip, uses: readonly CapacityUse[],
  existing: readonly CapacityReservation[], booked: readonly CapacityReservation[], placements: readonly BoxPlacement[] | undefined, at: string,
  directBoxes?: readonly DirectPlacedBox[]) {
  const byTarget = new Map<string, Allocation>(), teu = uses.filter(use => use.unit === "teu");
  if (!teu.length) {
    if (placements?.length) planConflict("只有配置TEU容量的配载才能登记此箱位分配");
    return byTarget;
  }
  // 直转的每只箱由同 Native 已签交出及实收原件提供；普通节点预留仍沿原箱位来源。
  const sources = directBoxes ?? await boxCapacitySourcesIn(context, waybill, trip, at), carriers = cargoCapacityTargets(trip, uses),
    schedule = "schedule" in trip.assignment ? trip.assignment.schedule : undefined;
  if (!carriers.length || !placements && carriers.length !== 1) planConflict("涉及多项实际承载资源时，须逐箱指定本趟原承载资源");
  const assigned = new Map((placements ?? sources.map(row => ({ containerId: row.container.id, carrier: carriers[0] })))
    .map(row => [row.containerId, row.carrier]));
  if (assigned.size !== sources.length || placements && assigned.size !== placements.length) planConflict("须对每只实箱指定且只指定一项本趟承载资源");
  const scheduleUsesTeu = teu.some(use => schedule && sameCapacityReference(use.target, schedule));
  const shares = sources.map(source => {
    const carrier = assigned.get(source.container.id);
    if (!carrier || !carriers.some(value => sameCapacityReference(value, carrier))
      || !scheduleUsesTeu && !teu.some(use => sameCapacityReference(use.target, carrier))) return planConflict("原箱须落到本趟准确承载资源并有已确认的箱位维度");
    return { container: source.container, quantity: source.quantity, carrier, waybillIds: [waybill.id] };
  });
  const held = checkSharedRows(existing, trip);
  for (const row of held) for (const previous of row.boxShares) {
    const current = shares.find(value => value.container.id === previous.container.id);
    if (current && (directBoxes || !sameCapacityReference(current.carrier, previous.carrier) || !sameCapacityReference(current.container, previous.container)
      || compare(decimal(current.quantity), decimal(previous.quantity)) !== 0 || previous.waybillIds.includes(waybill.id)))
      planConflict("同一箱不能在本趟变更原承载位置或重复登记同票占用");
  }

  for (const use of teu) {
    if (byTarget.has(use.target.id)) planConflict("同一资源不能重复分配箱位");
    const actual = schedule && sameCapacityReference(use.target, schedule) ? shares : shares.filter(share => sameCapacityReference(share.carrier, use.target));
    if (!actual.length) planConflict("该TEU分配没有对应的实际原箱");
    const targetRows = held.filter(row => row.target.id === use.target.id), originals = booked.filter(row => row.target.id === use.target.id && row.unit === "teu");
    if (targetRows.some(row => row.target.version !== use.target.version) || originals.length > 1) planConflict("原已占箱位与分配资源版本不符");
    const original = originals[0], drafts: Draft[] = [], changed = new Map<string, Draft>();
    if (original && (original.boxShares || !original.bookingId || original.tripId || original.waybillId || original.state !== "reserved"))
      planConflict("原订舱箱位已经转配或缺少原确认关系");
    const unbooked = targetRows.filter(row => !row.bookingId);
    if (unbooked.length > 1) planConflict("本趟有重复的独立箱位占用");
    const uncovered: BoxCapacityShare[] = [], moved: BoxCapacityShare[] = [];
    let originalOccupied = false;
    for (const share of actual) {
      const row = targetRows.find(value => value.boxShares.some(box => box.container.id === share.container.id));
      if (!row) { uncovered.push(share); continue; }
      if (original && row.bookingId) planConflict("同一实体箱已绑定另一份原确认订舱，须先核实各自承诺后再转配");
      const previous = row.boxShares.find(value => value.container.id === share.container.id)!;
      const next = { ...share, waybillIds: [...previous.waybillIds, waybill.id].sort() };
      let draft = changed.get(row.id);
      if (!draft) { draft = draftOf(row, row.boxShares); changed.set(row.id, draft); }
      if (original) {
        moved.push(next); originalOccupied ||= row.state === "occupied";
        draft.shares = draft.shares.filter(value => value.container.id !== share.container.id);
      } else draft.shares = draft.shares.map(value => value.container.id === share.container.id ? next : value);
    }
    if (original) {
      drafts.push({ previous: original, target: use.target, bookingId: original.bookingId, waybillId: waybill.id,
        shares: [...uncovered, ...moved], occupied: originalOccupied });
    } else if (uncovered.length) {
      const row = unbooked[0];
      if (row) {
        const draft = changed.get(row.id) ?? draftOf(row, row.boxShares);
        draft.shares = [...draft.shares, ...uncovered]; changed.set(row.id, draft);
      } else drafts.push({ target: use.target, bookingId: null, waybillId: null, shares: uncovered, occupied: false });
    }
    // 原订舱行已从普通容量基数排除。搬入已有箱位时，只加两者差额；同箱后续成员不加量。
    const total = sumBoxes(actual), increment = original ? subtract(total, sumBoxes(moved)) : sumBoxes(uncovered);
    byTarget.set(use.target.id, { quantity: quantity(total), increment: quantity(increment), drafts: [...changed.values(), ...drafts] });
  }
  return byTarget;
}

export async function saveBoxDraftsIn(workflow: WaybillsWorkflow, context: WaybillsContext, trip: Trip, drafts: readonly Draft[], evidence: string): Promise<WaybillRecord[]> {
  const records: WaybillRecord[] = [];
  const patched = drafts.flatMap(draft => draft.previous ? [draft.previous.id] : []);
  if (new Set(patched).size !== patched.length) planConflict("同一原箱位记录不能在一次动作中修改两次");
  for (const draft of drafts) {
    const previous = draft.previous;
    const value: CapacityReservation = draft.shares.length
      ? { ...workflow.stamp(context, trip.enterpriseId, previous), target: draft.target, tripId: trip.id, unit: "teu", bookingId: draft.bookingId,
        waybillId: draft.waybillId, state: draft.occupied ? "occupied" : "reserved", from: previous?.from ?? trip.loadFrom,
        until: previous?.until ?? trip.releaseUntil, releasedAt: null, evidence, quantity: quantity(sumBoxes(draft.shares)),
        boxShares: [...draft.shares].sort((a, b) => a.container.id.localeCompare(b.container.id)) }
      : { ...previous!, ...workflow.stamp(context, trip.enterpriseId, previous), state: "released", releasedAt: workflow.clock().toISOString(), evidence };
    const record = { kind: "capacity", value } as const;
    await context.store.waybills.save(record, previous?.revision ?? 0);
    records.push(record);
  }
  return records;
}

export async function assertBoxLoadIn(context: WaybillsContext, waybill: Waybill, trip: Trip, at: string) {
  if (!waybill.boxCapacityTargets) return; // 未配置TEU的原箱货仍走原装载门槛。
  const own = (await context.store.waybills.capacities({ tripId: trip.id, waybillId: waybill.id })).filter(row => row.state !== "released" && row.unit === "teu");
  assertBoxCapacityTargets(own, waybill.id, waybill.boxCapacityTargets);
  const rows = checkSharedRows(own, trip), sources = await boxCapacitySourcesIn(context, waybill, trip, at),
    shares = rows.flatMap(row => row.boxShares.filter(value => value.waybillIds.includes(waybill.id)));
  if (sources.some(source => !shares.some(share => sameCapacityReference(share.container, source.container)))
    || shares.some(share => !sources.some(source => sameCapacityReference(source.container, share.container)
      && compare(decimal(source.quantity), decimal(share.quantity)) === 0))) planConflict("当前原箱及实际TEU与本运单已预留箱位不符");
}

export function assertBoxCapacityTargets(rows: readonly CapacityReservation[], waybillId: string, targets: readonly TransportReference[]) {
  const actual = rows.filter(row => row.state !== "released" && row.boxShares?.some(share => share.waybillIds.includes(waybillId)));
  if (new Set(actual.map(row => row.target.id)).size !== targets.length || targets.some(target => !actual.some(row => sameCapacityReference(row.target, target)))
    || actual.some(row => !targets.some(target => sameCapacityReference(row.target, target)))) planConflict("本运单缺少原配载的准确在用箱位份额");
}

export async function changeBoxSharesIn(workflow: WaybillsWorkflow, context: WaybillsContext, waybillId: string, raw: readonly CapacityReservation[],
  action: "occupied" | "released", evidence: string, restoreOperationId?: string): Promise<{ records: WaybillRecord[]; restore: Set<string> }> {
  const rows = raw.filter(row => row.boxShares && row.state !== "released" && row.boxShares.some(share => share.waybillIds.includes(waybillId))),
    restore = new Set<string>();
  if (!rows.length) return { records: [], restore };
  const tripId = rows[0].tripId, trip = tripId && await context.store.waybills.get("trip", tripId);
  if (!trip || trip.state !== "scheduled" || rows.some(row => row.tripId !== trip.id)) return planConflict("本次箱位动作须沿准确的未发运趟次");
  await context.store.waybills.lockResources(rows.map(row => row.target.id));
  const members = await context.store.waybills.waybills({ tripId: trip.id }), drafts: Draft[] = [];
  const occupied = (shares: readonly BoxCapacityShare[]) => shares.some(share => share.waybillIds.some(id => members.some(bill => bill.id === id && bill.state === "loaded")));
  for (const row of checkSharedRows(rows, trip)) {
    if (action === "occupied") {
      if (row.state !== "occupied") drafts.push({ ...draftOf(row, row.boxShares), occupied: true });
      continue;
    }
    const remaining = row.boxShares.map(share => ({ ...share, waybillIds: share.waybillIds.filter(id => id !== waybillId) })).filter(share => share.waybillIds.length > 0);
    if (!row.bookingId || row.waybillId !== waybillId) {
      drafts.push({ ...draftOf(row, remaining), occupied: occupied(remaining) }); continue;
    }
    if (!restoreOperationId) planConflict("原订舱箱位须沿本次撤配原号恢复");
    restore.add(row.id);
    if (!remaining.length) continue;
    // 已确认订舱恢复为独立承诺；其他实箱仍占本趟，不可免费挪用原客户额度或超卖。
    const all = await context.store.waybills.capacities({ targetIds: [row.target.id] }), current = await context.store.transportResources.get(row.target.id),
      version = await context.store.transportResources.version(row.target), data = version?.data,
      ceiling = data?.kind === "schedule" && data.capacities.find(value => value.unit === "teu")?.confirmed;
    if (!current || !version || current.tenantId !== trip.tenantId || current.enterpriseId !== trip.enterpriseId
      || current.publishedVersion !== row.target.version || version.state !== "published" || !ceiling
      || compare(add(sumQuantity(all.filter(value => value.unit === "teu" && overlaps(value, row.from, row.until)), value => value.quantity), sumBoxes(remaining)), decimal(ceiling)) > 0)
      planConflict("原订舱需原号恢复，但同箱仍有其他运单且无独立剩余箱位；请先处理同箱占用");
    const available = checkSharedRows(all, trip).filter(value => value.id !== row.id && !value.bookingId);
    if (available.length > 1) planConflict("本趟存在重复的剩余箱位占用");
    const previous = available[0], shares = [...(previous?.boxShares ?? []), ...remaining];
    drafts.push({ previous, target: row.target, bookingId: null, waybillId: null, shares, occupied: occupied(shares) });
  }
  return { records: await saveBoxDraftsIn(workflow, context, trip, drafts, evidence), restore };
}
