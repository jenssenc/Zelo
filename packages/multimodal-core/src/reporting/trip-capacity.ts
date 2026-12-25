/** 已结束趟次按原发运清单核载，按结束收据回读释放前的实配占用。同趟实体和班期不相加。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import type { financeContext } from "../finance-sources";
import { assertOperationsObject } from "../operations-sources";
import { quantity, sumQuantity } from "../transport-plans/rules";
import { RESOURCE_MODES } from "../transport-resources/contracts";
import { occupiedTripTeu } from "../waybills/box-capacity";
import type { CapacityReservation, Trip, Waybill, WaybillReceipt } from "../waybills/contracts";
import { cargoCapacityTargets } from "../waybills/rules";
import { ReportingId, type ReportReference } from "./contracts";
import { knownBy, reportReference, reportingConflict } from "./rules";
import type { ReportingDataset } from "./sources";
import type { ReportServices } from "./transport-facts";

type Context = ReturnType<typeof financeContext>;
type Pair = { departure?: WaybillReceipt; finish?: WaybillReceipt };

export async function tripReceiptsIn(context: Context, enterpriseId: string, ids: string[]) {
  const grouped = new Map<string, Pair>();
  if (!ids.length) return grouped;
  const receipts = await context.store.waybills.tripReceipts?.(enterpriseId, ids) ?? [];
  for (const receipt of receipts) {
    const first = receipt.records[0];
    if (receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== enterpriseId || receipt.requesterUserId !== null
      || first?.kind !== "trip" || !ids.includes(first.id)) throw new MultimodalError("denied", "原趟次收据不属于本次承运范围");
    const key = receipt.action === "depart_trip" ? "departure" : "finish";
    const pair = grouped.get(first.id) ?? {};
    if (pair[key] || !["depart_trip", "finish_trip"].includes(receipt.action)
      || first.state !== (key === "departure" ? "departed" : "completed")
      || new Set(receipt.records.map(row => row.id)).size !== receipt.records.length)
      return reportingConflict("趟次发运或结束收据重复、状态不一致");
    pair[key] = receipt;
    grouped.set(first.id, pair);
  }
  return grouped;
}

/** 仅取结束动作本身释放的记录，排除发运前已经撤配或卸回的货物。 */
async function cargoOccupancy(context: Context, departed: Trip, finish: WaybillReceipt, onboard: Set<string>) {
  const occupied: CapacityReservation[] = [];
  for (const ref of finish.records) {
    if (ref.kind !== "capacity") continue;
    const row = await context.store.waybills.version("capacity", ref.id, ref.revision - 1);
    if (!row || row.id !== ref.id || row.revision !== ref.revision - 1 || ref.state !== "released"
      || row.tenantId !== departed.tenantId || row.enterpriseId !== departed.enterpriseId) return reportingConflict("缺少本企业释放前的准确容量版本");
    if (row.unit === "wagon" && !row.tripId && row.railwayAllocationOperationId) continue;
    if (row.state !== "occupied" || row.tripId !== departed.id || !knownBy(row.updatedAt, departed.updatedAt))
      return reportingConflict("释放前容量与原发运时点或趟次不符");
    if (row.unit === "exclusive") continue;
    const ids = row.boxShares?.flatMap(share => share.waybillIds) ?? (row.waybillId ? [row.waybillId] : []);
    if (!ids.length || ids.some(id => !onboard.has(id))) return reportingConflict("原容量占用缺少发运运单");
    occupied.push(row);
  }
  return occupied;
}

/** 空载必须有整趟原发运收据、零运单且没有货物占用。 */
export async function completedTripIn(context: Context, trip: Trip, receipts: Pair | undefined, timeZone: string, bills?: readonly Waybill[]) {
  const { departure, finish } = receipts ?? {};
  if (!departure || !finish) return;
  const departed = await context.store.waybills.version("trip", trip.id, departure.records[0].revision);
  if (!departed || departed.id !== trip.id || departed.revision !== departure.records[0].revision
    || departed.tenantId !== trip.tenantId || departed.enterpriseId !== trip.enterpriseId
    || departed.state !== "departed" || !departed.actualDepartureAt || departed.actualDepartureAt !== trip.actualDepartureAt
    || departed.revision >= trip.revision || finish.records[0].revision !== trip.revision || trip.state !== "completed"
    || !knownBy(departed.updatedAt, trip.updatedAt) || requestFingerprint(departed.assignment) !== requestFingerprint(trip.assignment))
    return reportingConflict("原发运、结束修订与本趟实际安排不符");
  const manifest = departure.records.filter(row => row.kind === "waybill");
  const onboard = new Set(manifest.map(row => row.id));
  if (manifest.some(row => row.state !== "departed") || bills && (bills.length !== onboard.size || bills.some(bill => !onboard.has(bill.id)
    || bill.departedAt !== departed.actualDepartureAt))) return reportingConflict("原发运清单与本趟实际运单不一致");
  const occupied = await cargoOccupancy(context, departed, finish, onboard);
  const teu = occupiedTripTeu(departed, occupied);
  const rows: ReportingDataset["capacities"] = [];
  const window = { from: departed.loadFrom, until: departed.releaseUntil, timeZone };
  for (const target of cargoCapacityTargets(departed)) {
    const resource = await context.store.transportResources.version(target);
    if (!resource || resource.id !== target.id || resource.revision !== target.version || resource.tenantId !== trip.tenantId
      || resource.enterpriseId !== trip.enterpriseId || resource.state !== "published" || resource.data.kind !== "resource"
      || RESOURCE_MODES[resource.data.resourceType] !== departed.assignment.mode || resource.data.operatorPartyId !== departed.actualCarrierPartyId)
      return reportingConflict("原发运缺少准确的承载资源和承运方版本");
    const { data, source } = resource;
    // 发运服务逐件复核停用与安全。仅对当次获准发运且确认覆盖整窗的实体取原确认能力。
    const confirmed = source.confirmation === "confirmed" && source.confirmedAt && knownBy(source.confirmedAt, departed.updatedAt)
      && data.controlBasis !== "reported" && knownBy(data.availableFrom, window.from) && knownBy(window.until, data.availableUntil);
    const uses = occupied.filter(row => row.target.id === resource.id);
    if (uses.some(row => row.target.version !== target.version || !data.capacities.some(dim => dim.unit === row.unit)))
      return reportingConflict("占用与本趟资源版本或原单位不符");
    for (const dimension of data.capacities) {
      if (dimension.unit === "wagon") continue;
      const records = uses.filter(row => row.unit === dimension.unit);
      let amount: string | null = onboard.size ? null : "0";
      if (records.length && (dimension.unit !== "teu" || teu != null)) amount = quantity(sumQuantity(records, row => row.quantity));
      rows.push({ reference: reportReference(trip.enterpriseId, "capacity", [trip.id, resource.id, dimension.unit].join(":"), trip.revision),
        resourceId: resource.id, mode: departed.assignment.mode, unit: dimension.unit, window,
        confirmedSupply: confirmed ? dimension.confirmed : null, unavailable: confirmed ? "0" : null, confirmedOccupied: amount });
    }
  }
  return { rows, empty: onboard.size === 0, occupied, teu };
}

export async function capacityReferenceIn(context: Context, services: ReportServices, reference: ReportReference) {
  const [id] = reference.id.split(":"), enterpriseId = reference.enterpriseId;
  if (!ReportingId.safeParse(id).success) return;
  const trip = await context.store.waybills.get("trip", id);
  if (!trip || trip.tenantId !== context.access.tenantId || trip.enterpriseId !== enterpriseId || trip.state !== "completed"
    || String(trip.revision) !== reference.version) return;
  if (context.access.operationsRead) assertOperationsObject(context.access, enterpriseId, trip);
  else await services.waybills.assertReadIn(context, enterpriseId, { kind: "trip", value: trip });
  const receipts = await tripReceiptsIn(context, enterpriseId, [id]);
  const result = await completedTripIn(context, trip, receipts.get(id), "UTC");
  const fact = result?.rows.find(row => row.reference.id === reference.id);
  if (!result || !fact) return;
  const uses = result.occupied.filter(row => row.target.id === fact.resourceId && row.unit === fact.unit);
  return { tenantId: trip.tenantId, enterpriseId, reference, sourceVersion: reference.version,
    fields: [{ label: "原趟次", value: trip.number }, { label: "实际发运", value: trip.actualDepartureAt },
      { label: "承载资源", value: fact.resourceId }, { label: "单位", value: fact.unit },
      { label: "占用开始", value: fact.window.from }, { label: "计划释放", value: fact.window.until },
      { label: "确认供给", value: fact.confirmedSupply }, { label: "发运占用", value: fact.confirmedOccupied },
      ...uses.map(row => ({ label: "占用 " + row.id + " 修订 " + row.revision, value: row.quantity }))], attachments: [] };
}
