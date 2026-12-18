/** 读取原领域schema与准确版本，不引入运输计算或状态更新。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { sqltag as sql } from "@prisma/client/runtime/library";
import { PlanRecordSchema } from "../../transport-plans/contracts";
import { ProjectPlanRecordSchema } from "../../transport-plans/project-contracts";
import { TripSchema, WaybillRecordKind, WaybillRecordSchema, WaybillSchema, type Waybill, type WaybillRecord, type WaybillRecordOf } from "../../waybills/contracts";
import { BookingSchema } from "../../waybills/booking-contracts";
import { HandoverRecordSchema } from "../../handovers/contracts";
import { ContainerRecordSchema } from "../../handovers/containers/contracts";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { LogisticsRepositories } from "./ports";
import { railwayBookingResultRelationsIn, type RailwayReadFacts, type WaybillResultRelations } from "./railway-result-relations";
export const SourceRecord = z.discriminatedUnion("family", [
  z.object({ family: z.literal("plans"), record: PlanRecordSchema }), z.object({ family: z.literal("project_plans"), record: ProjectPlanRecordSchema }),
  z.object({ family: z.literal("waybills"), record: WaybillRecordSchema }), z.object({ family: z.literal("handovers"), record: HandoverRecordSchema }),
  z.object({ family: z.literal("containers"), record: ContainerRecordSchema })]);
export type SourceRecord = z.infer<typeof SourceRecord>;
export type WaybillResultKind = Exclude<WaybillRecordKind, "waybill">;
export type WaybillResultRecord = { family: "waybills"; record: Exclude<WaybillRecord, { kind: "waybill" }> };
export type WaybillResultEvidence = { status: "available"; record: WaybillResultRecord }
  | { status: "pending_authority"; reason: "missing_original_version" | "missing_result_relations" };
async function persistedRecordIn<Native extends CarrierSourceNative>(source: LogisticsRepositories<Native>, family: SourceRecord["family"], kind: string, id: string, revision: number): Promise<SourceRecord | undefined> {
  // 原枚举parse先于仓储调用；不会将外部kind用于表名或SQL。
  const schemas = { plans: PlanRecordSchema, project_plans: ProjectPlanRecordSchema, waybills: WaybillRecordSchema, handovers: HandoverRecordSchema, containers: ContainerRecordSchema };
  const option = schemas[family].options.find(value => value.shape.kind.value === kind);
  if (!option) return undefined;
  let value: unknown;
  if (family === "plans") value = await source.plans.version(kind as "plan", id, revision);
  else if (family === "project_plans") value = await source.plans.projects.version(kind as "plan", id, revision);
  else if (family === "waybills") value = await source.waybills.version(WaybillRecordKind.parse(kind), id, revision);
  else if (family === "handovers") value = await source.handovers.version(kind as "handover", id, revision);
  else value = await source.containers.version(kind as "binding", id, revision);
  if (!value) return undefined;
  const record = SourceRecord.parse({ family, record: { kind, value } }), saved = record.record.value;
  if (saved.tenantId !== source.tenantId || saved.id !== id || saved.revision !== revision) return fail("state_conflict", "原版本租户、对象或修订与请求不符");
  return record;
}
export async function originalRecordIn<Native extends CarrierSourceNative>(source: LogisticsRepositories<Native>, family: SourceRecord["family"], kind: string, id: string, revision: number, facts?: RailwayReadFacts<Native>): Promise<SourceRecord | undefined> {
  const record = await persistedRecordIn(source, family, kind, id, revision);
  if (!record) return undefined;
  // 无合同字段的原结果须先有完整关联来源，缺源让消费者保持unavailable/待核，不能当作范围外空结果。
  if (record.family === "waybills" && record.record.kind !== "waybill" && !await waybillResultRelationsIn(source, record.record, facts)) return undefined;
  return record;
}
/** 只返回完整原版本及关联证明；缺源不释放原对象，供关闭前置区分待核与范围拒绝。 */
export async function waybillResultEvidenceIn<Native extends CarrierSourceNative>(source: LogisticsRepositories<Native>, input: { kind: WaybillResultKind; id: string; revision: number }, facts?: RailwayReadFacts<Native>): Promise<WaybillResultEvidence> {
  const kind = WaybillRecordKind.parse(input.kind);
  if (kind === "waybill") return fail("denied", "此参加者只核趟次、容量、预订及承运单证原结果");
  const original = await persistedRecordIn(source, "waybills", kind, input.id, input.revision);
  if (!original) return { status: "pending_authority", reason: "missing_original_version" };
  if (original.family !== "waybills" || original.record.kind === "waybill") return fail("state_conflict", "承运原结果领域或类型不符");
  if (!await waybillResultRelationsIn(source, original.record, facts)) return { status: "pending_authority", reason: "missing_result_relations" };
  return { status: "available", record: { family: "waybills", record: original.record } };
}
export async function assertOriginalRecordIn<Native extends CarrierSourceNative>(source: LogisticsRepositories<Native>, record: SourceRecord, facts?: RailwayReadFacts<Native>) {
  const value = record.record.value, original = await originalRecordIn(source, record.family, record.record.kind, value.id, value.revision, facts);
  if (!original || requestFingerprint(original) !== requestFingerprint(record)) fail("state_conflict", "来源记录与原仓储准确版本不符");
}

const relationLimit = 1000;
type VersionRow = { id: string; kind: string; revision: number | bigint; body: unknown };
async function waybillResultReceiptIn<Native extends CarrierSourceNative>(source: LogisticsRepositories<Native>, record: WaybillRecord) {
  const value = record.value, rows = await source.native.$queryRaw<Array<{ operationId: string }>>(sql`SELECT operation_id AS "operationId" FROM "multimodal_operations"
    WHERE tenant_id=${source.tenantId} AND waybill_result IS NOT NULL
      AND ((waybill_result #> '{records}') @> CAST(jsonb_build_object('kind', CAST(${record.kind} AS TEXT), 'id', CAST(${value.id} AS TEXT), 'revision', CAST(${value.revision} AS TEXT)) AS JSONB))
    ORDER BY operation_id LIMIT 2`);
  if (rows.length !== 1) return undefined;
  const original = await source.waybills.operation(rows[0].operationId);
  if (original.status !== "recorded") return undefined;
  const receipt = original.receipt, owner = "operatorEnterpriseId" in value ? value.operatorEnterpriseId : value.enterpriseId;
  const references = receipt.records.filter(reference => reference.kind === record.kind && reference.id === value.id && reference.revision === value.revision);
  // 原stamp与saveReceipt来自同一access.userId；当前读取人可以不同，原版本的办理人不能被替换。
  if (receipt.tenantId !== source.tenantId || receipt.operationId !== rows[0].operationId || receipt.enterpriseId !== owner || !receipt.actorId || receipt.actorId !== value.updatedBy
    || !/^[a-f0-9]{64}$/.test(receipt.fingerprint) || references.length !== 1 || references[0].state !== value.state) return undefined;
  return receipt;
}
async function waybillSnapshotIn<Native extends CarrierSourceNative, Kind extends WaybillRecordKind>(source: LogisticsRepositories<Native>, kind: Kind, row: VersionRow): Promise<WaybillRecordOf<Kind> | undefined> {
  const record = WaybillRecordSchema.parse(row.body), revision = Number(row.revision);
  if (row.kind !== kind || record.kind !== kind || record.value.id !== row.id || record.value.revision !== revision || record.value.tenantId !== source.tenantId)
    return fail("state_conflict", "承运结果关联的原版本索引不符");
  const saved = await source.waybills.version(kind, row.id, revision);
  if (!saved) return undefined;
  if (requestFingerprint(saved) !== requestFingerprint(record.value)) return fail("state_conflict", "承运结果关联与原仓储版本不符");
  return saved;
}
async function waybillVersionAtIn<Native extends CarrierSourceNative, Kind extends WaybillRecordKind>(source: LogisticsRepositories<Native>, kind: Kind, id: string, at: string) {
  const rows = await source.native.$queryRaw<VersionRow[]>(sql`SELECT id,kind,revision,body FROM "multimodal_waybill_versions"
    WHERE tenant_id=${source.tenantId} AND kind=${kind} AND id=${id} AND COALESCE((body #>> '{value,updatedAt}'), jsonb_typeof((body #> '{value,updatedAt}')))<=${at}
    ORDER BY revision DESC LIMIT 1`);
  const value = rows[0] ? await waybillSnapshotIn(source, kind, rows[0]) : undefined;
  if (value && (value.id !== id || Date.parse(value.updatedAt) > Date.parse(at))) return fail("state_conflict", "承运结果关联晚于原版本时间或对象号不符");
  // 不同操作可能落在同一毫秒；没有准确收据引用时不能证明先后，也不能回退更早版本代替。
  if (value && Date.parse(value.updatedAt) === Date.parse(at)) return undefined;
  return value;
}
async function currentWaybillIn<Native extends CarrierSourceNative>(source: LogisticsRepositories<Native>, id: string) {
  const raw = await source.waybills.get("waybill", id);
  if (!raw) return undefined;
  const value = WaybillSchema.parse(raw), saved = await source.waybills.version("waybill", id, value.revision);
  if (!saved) return undefined;
  if (value.id !== id || value.tenantId !== source.tenantId || requestFingerprint(saved) !== requestFingerprint(value))
    return fail("state_conflict", "承运结果关联的当前运单或准确版本不符");
  return value;
}
/** 没有直接合同字段的四类原结果，只用原关系和完整成员集证明可投影；不生成或改变业务结果。 */
export async function waybillResultRelationsIn<Native extends CarrierSourceNative>(source: LogisticsRepositories<Native>, input: WaybillRecord, facts?: RailwayReadFacts<Native>): Promise<WaybillResultRelations | undefined> {
  const record = WaybillRecordSchema.parse(input), value = record.value, historical: Waybill[] = [], current: Waybill[] = [];
  if (record.kind === "waybill") return undefined;
  if (value.tenantId !== source.tenantId) return fail("denied", "承运结果关联不属于本租户");
  if (record.kind === "booking" && record.value.railwayRequest)
    return railwayBookingResultRelationsIn(source, record.value, record => waybillResultReceiptIn(source, record), facts);
  const receipt = await waybillResultReceiptIn(source, record);
  if (!receipt) return undefined;
  if (record.kind === "capacity" && record.value.waybillId === null && record.value.bookingId) {
    const capacity = record.value, refs = receipt.records.filter(ref => ref.kind === "booking" && ref.id === capacity.bookingId);
    const raw = refs.length === 1 ? await source.waybills.version("booking", refs[0].id, refs[0].revision) : undefined;
    if (raw?.railwayRequest) {
      const booking = BookingSchema.parse(raw), allocation = booking.railwayRequest!.allocations.find(value => value.operationId === capacity.railwayAllocationOperationId);
      if (booking.tenantId !== source.tenantId || booking.enterpriseId !== capacity.enterpriseId || booking.state !== refs[0].state
        || !booking.capacityReservationIds.includes(capacity.id) || !allocation || !allocation.capacityReservationIds.includes(capacity.id)
        || requestFingerprint(capacity.target) !== requestFingerprint(allocation.schedule) || !allocation.capacities.some(value => value.unit === capacity.unit)) return undefined;
      return railwayBookingResultRelationsIn(source, booking, record => waybillResultReceiptIn(source, record), facts);
    }
  }
  const references = receipt.records.filter(reference => reference.kind === "waybill"), originalBills = new Map<string, Waybill>();
  if (references.length > relationLimit || new Set(references.map(reference => reference.id)).size !== references.length) return undefined;
  for (const reference of references) {
    const raw = await source.waybills.version("waybill", reference.id, reference.revision);
    if (!raw) return undefined;
    const bill = WaybillSchema.parse(raw);
    if (bill.tenantId !== source.tenantId || bill.id !== reference.id || bill.revision !== reference.revision || bill.state !== reference.state || bill.updatedBy !== receipt.actorId) return undefined;
    originalBills.set(bill.id, bill);
  }
  const restored = ["unload_waybill", "cancel_waybill", "delete_draft"].includes(receipt.action) && references.length === 1;
  const restoredBillIn = async (booking: WaybillRecordOf<"booking">) => {
    if (!restored || booking.state !== "confirmed" || booking.linkedWaybillId !== null || booking.revision <= 1) return undefined;
    const raw = await source.waybills.version("booking", booking.id, booking.revision - 1);
    if (!raw) return undefined;
    const previous = BookingSchema.parse(raw), bill = originalBills.get(references[0].id);
    return bill && previous.tenantId === source.tenantId && previous.id === booking.id && previous.revision === booking.revision - 1
      && previous.enterpriseId === booking.enterpriseId && previous.requesterUserId === booking.requesterUserId
      && previous.state === "allocated" && previous.linkedWaybillId === bill.id ? bill : undefined;
  };
  let at = value.updatedAt;
  let ids: string[] = [], tripId: string | null = null;
  if (record.kind === "trip") tripId = record.value.id;
  else if (record.kind === "capacity") {
    const capacity = record.value;
    if (capacity.waybillId) ids = [capacity.waybillId];
    else if (capacity.bookingId) {
      if (restored) {
        const refs = receipt.records.filter(reference => reference.kind === "booking" && reference.id === capacity.bookingId);
        if (refs.length !== 1) return undefined;
        const raw = await source.waybills.version("booking", refs[0].id, refs[0].revision);
        if (!raw) return undefined;
        const booking = BookingSchema.parse(raw), bill = await restoredBillIn(booking);
        if (!bill || booking.tenantId !== source.tenantId || booking.id !== capacity.bookingId || booking.revision !== refs[0].revision
          || booking.state !== refs[0].state || booking.updatedBy !== receipt.actorId || booking.enterpriseId !== capacity.enterpriseId || !booking.capacityReservationIds.includes(capacity.id)) return undefined;
        ids = [bill.id];
      }
      else {
        const booking = await waybillVersionAtIn(source, "booking", capacity.bookingId, at);
        if (!booking?.linkedWaybillId || booking.enterpriseId !== capacity.enterpriseId) return undefined;
        ids = [booking.linkedWaybillId];
      }
    } else tripId = capacity.tripId;
  } else if (record.kind === "booking") {
    if (record.value.linkedWaybillId) ids = [record.value.linkedWaybillId];
    else {
      const bill = await restoredBillIn(record.value);
      if (!bill) return undefined;
      ids = [bill.id];
    }
  } else {
    const document = record.value;
    // 历史schema允许父号为空；航空分单缺父号仍缺正式依据，不能仅凭分配运单释放。
    if (document.documentType === "air_house" && document.parentDocumentId === null) return undefined;
    if (document.enterpriseId !== document.operatorEnterpriseId) return undefined;
    ids = document.allocations.map(allocation => allocation.waybillId);
    if (new Set(ids).size !== ids.length) return undefined;
    if (document.parentDocumentId) {
      const parent = await waybillVersionAtIn(source, "document", document.parentDocumentId, at);
      if (!parent || document.documentType !== "air_house" || parent.documentType !== "air_master" || parent.parentDocumentId !== null
        || document.mode !== "air" || parent.mode !== document.mode || parent.enterpriseId !== document.enterpriseId || parent.operatorEnterpriseId !== document.operatorEnterpriseId
        || ids.some(id => !parent.allocations.some(allocation => allocation.waybillId === id))) return undefined;
      if (!await waybillResultReceiptIn(source, { kind: "document", value: parent })) return undefined;
      ids.push(...parent.allocations.map(allocation => allocation.waybillId));
    }
  }
  if (tripId) {
    const terminalHistory = originalBills.size === 0;
    if ([...originalBills.values()].some(bill => bill.tripId !== tripId)) return undefined;
    if (terminalHistory) {
      // 原结束/取消不改运单，收据只列趟次及释放容量；范围须由该准确终态和完整历史成员证明。
      if (!["finish_trip", "cancel_trip"].includes(receipt.action)) return undefined;
      const refs = receipt.records.filter(reference => reference.kind === "trip" && reference.id === tripId);
      if (refs.length !== 1 || record.kind === "capacity" && (record.value.state !== "released" || record.value.releasedAt === null)) return undefined;
      const raw = record.kind === "trip" ? record.value : await source.waybills.version("trip", tripId, refs[0].revision);
      if (!raw) return undefined;
      const trip = TripSchema.parse(raw), state = receipt.action === "finish_trip" ? "completed" : "cancelled";
      if (trip.tenantId !== source.tenantId || trip.id !== tripId || trip.revision !== refs[0].revision || trip.enterpriseId !== receipt.enterpriseId
        || trip.state !== state || refs[0].state !== state || Date.parse(trip.updatedAt) < Date.parse(at)) return undefined;
      if (record.kind !== "trip" && (await waybillResultReceiptIn(source, { kind: "trip", value: trip }))?.operationId !== receipt.operationId) return undefined;
      at = trip.updatedAt;
    }
    // 终态补查保留曾关联后移出的候选；同毫秒移出也须待核，不能被最新成员条件过滤后放行。
    const membership = terminalHistory ? sql`EXISTS (SELECT 1 FROM "multimodal_waybill_versions" linked
      WHERE linked.tenant_id=v.tenant_id AND linked.kind=v.kind AND linked.id=v.id
        AND COALESCE((linked.body #>> '{value,tripId}'), jsonb_typeof((linked.body #> '{value,tripId}')))=${tripId}
        AND COALESCE((linked.body #>> '{value,updatedAt}'), jsonb_typeof((linked.body #> '{value,updatedAt}')))<=${at})`
      : sql`COALESCE((v.body #>> '{value,tripId}'), jsonb_typeof((v.body #> '{value,tripId}')))=${tripId}`;
    const rows = await source.native.$queryRaw<VersionRow[]>(sql`SELECT v.id,v.kind,v.revision,v.body FROM "multimodal_waybill_versions" v
      WHERE v.tenant_id=${source.tenantId} AND v.kind='waybill' AND ${membership}
        AND COALESCE((v.body #>> '{value,updatedAt}'), jsonb_typeof((v.body #> '{value,updatedAt}')))<=${at}
        AND NOT EXISTS (SELECT 1 FROM "multimodal_waybill_versions" newer WHERE newer.tenant_id=v.tenant_id AND newer.kind=v.kind AND newer.id=v.id
          AND newer.revision>v.revision AND COALESCE((newer.body #>> '{value,updatedAt}'), jsonb_typeof((newer.body #> '{value,updatedAt}')))<=${at})
      ORDER BY v.id LIMIT ${relationLimit + 1}`);
    if (rows.length > relationLimit || new Set(rows.map(row => row.id)).size !== rows.length) return undefined;
    for (const row of rows) {
      const bill = originalBills.get(row.id) ?? await waybillSnapshotIn(source, "waybill", row);
      if (!bill) return undefined;
      if (terminalHistory) {
        if (Date.parse(bill.updatedAt) >= Date.parse(at)) return undefined;
        if (bill.tripId !== tripId) continue;
        if (!["completed", "cancelled", "deleted"].includes(bill.state)) return undefined;
      }
      // 同收据的准确运单引用可以同毫秒；仅靠时间补查的其他成员必须严格早于该原结果。
      if (bill.tripId !== tripId || !originalBills.has(row.id) && Date.parse(bill.updatedAt) >= Date.parse(at)) return undefined;
      historical.push(bill);
    }
    for (const bill of originalBills.values()) if (!historical.some(value => value.id === bill.id)) historical.push(bill);
    if (!historical.length || historical.length > relationLimit) return undefined;
    // 以当前索引保留全部成员（含缺版本者）；取上限+1，缺源或超限均待核，不能过滤后放行。
    const members = await source.native.$queryRaw<VersionRow[]>(sql`SELECT c.id,c.kind,c.revision,v.body FROM "multimodal_waybill_records" c
      LEFT JOIN "multimodal_waybill_versions" v ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.kind=c.kind AND v.revision=c.revision
      WHERE c.tenant_id=${source.tenantId} AND c.kind='waybill' AND c.trip_id=${tripId} ORDER BY c.id LIMIT ${relationLimit + 1}`);
    if (members.length > relationLimit || new Set(members.map(member => member.id)).size !== members.length || members.some(member => member.body === null)) return undefined;
    for (const row of members) {
      const member = await waybillSnapshotIn(source, "waybill", row), bill = await currentWaybillIn(source, row.id);
      if (!member || !bill || bill.tripId !== tripId || requestFingerprint(bill) !== requestFingerprint(member)) return undefined;
      current.push(bill);
    }
    ids = historical.map(bill => bill.id);
  } else {
    ids = [...new Set(ids)];
    if (!ids.length || ids.length > relationLimit) return undefined;
    for (const id of ids) {
      const bill = originalBills.get(id) ?? await waybillVersionAtIn(source, "waybill", id, at);
      if (!bill) return undefined;
      historical.push(bill);
    }
  }
  for (const bill of historical) {
    const now = await currentWaybillIn(source, bill.id);
    if (!now || now.revision < bill.revision || now.orderId !== bill.orderId || now.operatorEnterpriseId !== bill.operatorEnterpriseId) return undefined;
    current.push(now);
  }
  const owner = record.kind === "document" ? record.value.operatorEnterpriseId : value.enterpriseId, orderId = historical[0].orderId;
  // 共享对象不可按单条相符运单裁剪。历史和当前成员有另一合同，整条综合结果继续待核。
  if ([...historical, ...current].some(bill => bill.orderId !== orderId || bill.operatorEnterpriseId !== owner)) return undefined;
  if (record.kind === "document" && record.value.allocations.some(allocation => {
    const bill = historical.find(bill => bill.id === allocation.waybillId);
    return !bill || bill.mode !== record.value.mode || allocation.cargo.some(line => !bill.cargo.some(cargo => cargo.lineId === line.lineId && cargo.unit === line.unit));
  })) return undefined;
  return { historical, current: [...new Map(current.map(bill => [bill.id, bill])).values()] };
}
