/** 只列公开的运输事实字段。无客户联系地址、采购计价、个人账号、任意证据URL或他企经营字段。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CarrierQueryResult, type CarrierBusinessOutcome } from "../carriers/contracts";
import { LOGISTICS_ORIGINAL_ROW_LIMIT, LogisticsBusinessResult, LogisticsPage, LogisticsOriginal, LogisticsOriginalQuery, type LogisticsField, type LogisticsRecord } from "./contracts";
import type { SourceRecord } from "./records";
import { contractFlowIds } from "../../transport-plans/project-rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { LogisticsFacts } from "./authority";
import { fail } from "../carriers/rules";
type Values = LogisticsRecord["values"];
export function projectBusinessResult(value: CarrierBusinessOutcome | null | undefined): LogisticsBusinessResult | null {
  if (!value) return null;
  return LogisticsBusinessResult.parse({ state: value.state, acceptedAt: value.acceptedAt, completedAt: value.completedAt, code: value.code, next: value.next });
}
export function projectLogisticsRecord(source: SourceRecord, fields: readonly LogisticsField[]): LogisticsRecord {
  const { record } = source, v = record.value;
  const values: Values = { state: "state" in v ? v.state : "recorded", updated_at: v.updatedAt };
  if ("orderId" in v) values.order_id = v.orderId;
  if ("projectId" in v) values.project_id = v.projectId;
  if ("projectScope" in v && v.projectScope) values.project_id = v.projectScope.projectId;
  if ("projectExecution" in v && v.projectExecution) { values.project_id = v.projectExecution.projectId; values.plan_version = v.projectExecution.planVersion; }
  if ("projectTransfer" in v && v.projectTransfer) values.project_id = v.projectTransfer.source.projectId;
  if ("number" in v) values.number = v.number;
  if ("planId" in v) values.plan_id = v.planId;
  if ("segmentId" in v) values.segment_id = v.segmentId;
  if ("flowId" in v) values.flow_id = v.flowId ?? null;
  if ("commissionId" in v) values.commission_id = v.commissionId ?? null;
  if ("commissionVersion" in v) values.commission_version = v.commissionVersion;
  if ("tripId" in v) values.trip_id = v.tripId;
  if ("waybillId" in v) values.waybill_id = v.waybillId;
  if ("stationId" in v) values.station_id = v.stationId;
  if ("lineId" in v) values.line_id = v.lineId;
  if ("quantity" in v) values.quantity = v.quantity;
  if ("unit" in v) values.unit = v.unit;
  if ("process" in v) values.process = v.process;
  if ("occurredAt" in v) values.occurred_at = v.occurredAt;
  if ("receivedAt" in v) values.received_at = v.receivedAt;
  if ("from" in v && typeof v.from === "string") values.from_at = v.from;
  if ("until" in v) values.until_at = v.until;
  if ("departedAt" in v) values.departed_at = v.departedAt;
  if ("arrivedAt" in v) values.arrived_at = v.arrivedAt;
  if (source.family === "waybills") {
    const r = source.record;
    if (r.kind === "trip") {
      const trip = r.value; values.trip_id = trip.id; values.mode = trip.assignment.mode;
      values.from_at = trip.loadFrom; values.until_at = trip.releaseUntil; values.departure_at = trip.departureAt; values.arrival_at = trip.arrivalAt;
      values.departed_at = trip.actualDepartureAt; values.arrived_at = trip.actualArrivalAt; values.observed_at = trip.observedAt;
    } else if (r.kind === "capacity") {
      const capacity = r.value; values.source_id = capacity.target.id; values.source_revision = capacity.target.version;
      values.booking_id = capacity.bookingId; values.released_at = capacity.releasedAt;
    } else if (r.kind === "booking") {
      const booking = r.value, schedule = booking.offer?.schedule ?? booking.requestedSchedule, observed = booking.observations.at(-1);
      // 铁路请车可先有实货与内部计划，尚无真实班期时保留缺值。
      values.booking_id = booking.id; values.waybill_id = booking.linkedWaybillId; values.mode = schedule?.mode ?? null;
      values.source_id = schedule?.reference.id ?? null; values.source_revision = schedule?.reference.version ?? null;
      values.departure_at = schedule?.departureAt ?? null; values.arrival_at = schedule?.arrivalAt ?? null;
      values.offer_version = booking.offer?.version ?? null; values.accepted_offer_version = booking.acceptedOfferVersion;
      values.offered_at = booking.offer?.offeredAt ?? null; values.offer_valid_until = booking.offer?.validUntil ?? null;
      values.customer_decision = booking.customerDecision?.decision ?? null; values.customer_decided_at = booking.customerDecision?.decidedAt ?? null;
      values.external_status = observed?.status ?? null; values.external_reference = observed?.reference ?? null; values.provider = observed?.provider ?? null;
      values.occurred_at = observed?.occurredAt ?? null; values.recorded_at = observed?.recordedAt ?? null;
    } else if (r.kind === "document") {
      values.mode = r.value.mode; values.document_type = r.value.documentType; values.issued_at = r.value.issuedAt; values.parent_document_id = r.value.parentDocumentId;
    }
  }
  if (record.kind === "plan" && "version" in v) values.plan_version = v.version;
  if (source.family === "plans" && source.record.kind === "commission") { values.commission_id = v.id; values.commission_version = source.record.value.version; }
  if (source.family === "plans" && source.record.kind === "movement" || source.family === "project_plans" && source.record.kind === "movement") {
    values.source_id = source.record.value.source.id; values.source_revision = source.record.value.source.revision;
  }
  if (source.family === "containers" && source.record.kind === "binding") {
    const b = source.record.value; values.number = b.identifier; values.source_id = b.containerId; values.source_revision = b.containerRevision;
    values.from_at = b.packedAt; values.until_at = b.unpackedAt;
  }
  if (source.family === "containers" && source.record.kind === "tracking") {
    const p = source.record.value; values.provider = p.provider; values.event_id = p.originalEventId; values.quality = p.quality; values.source_method = p.sourceMethod;
    values.source_id = p.target.id; values.source_revision = p.targetRevision;
    values.latitude = p.coordinates?.latitude ?? null; values.longitude = p.coordinates?.longitude ?? null; values.coordinate_system = p.coordinates?.system ?? null;
  }
  return { type: `${source.family}.${record.kind}`, id: v.id, revision: v.revision, values: Object.fromEntries(fields.filter(field => Object.hasOwn(values, field)).map(field => [field, values[field]])) };
}
/** 原query结果只有标量值；window是具名保留schema的JSON元数据行，不冒充运输对象或另一操作收据。 */
export function encodeLogisticsPage(input: LogisticsPage) {
  const page = LogisticsPage.parse(input);
  if (!page.window.complete || page.window.total === null) return fail("state_conflict", page.window.reason === "booking_source_unavailable"
    ? "铁路请车原版本、范围或收据尚未核齐，不能发布完整服务页"
    : "原运输窗口超过有界来源，请缩小时间或指定原对象；本次不能发布完整服务页");
  return CarrierQueryResult.parse({ records: [{ type: "logistics.window", id: page.window.anchor.id, revision: page.window.anchor.revision,
    values: { window: JSON.stringify(page.window) } }, ...page.rows], cutoffAt: page.window.cutoffAt, scopeDigest: page.window.scopeDigest,
    total: page.window.total ?? page.rows.length, cursor: page.window.nextCursor });
}
export function encodeLogisticsOriginal(input: LogisticsOriginal, anchor: { id: string; revision: number }, cutoffAt: string, scopeDigest: string) {
  const { rows, ...meta } = LogisticsOriginal.parse(input);
  return CarrierQueryResult.parse({ records: [{ type: "logistics.result", id: anchor.id, revision: anchor.revision, values: { result: JSON.stringify(meta) } }, ...rows],
    cutoffAt, scopeDigest, total: input.total, cursor: input.nextOffset === null ? null : String(input.nextOffset) });
}
const originalPageQuery = LogisticsOriginalQuery.pick({ offset: true, limit: true }),
  originalRowsPage = LogisticsOriginal.pick({ rows: true, total: true, nextOffset: true });
/** 调用方须先核完整原对象及字段；仅按完整投影行分页，不裁剪原收据或赋予关闭权。 */
export function pageLogisticsRows(rows: readonly LogisticsRecord[], input: Pick<LogisticsOriginalQuery, "offset" | "limit">) {
  const { offset, limit } = originalPageQuery.parse(input), total = rows.length;
  if (total > LOGISTICS_ORIGINAL_ROW_LIMIT) return fail("state_conflict", "原结果投影超过有界来源，不能发布完整原结果页");
  return originalRowsPage.parse({ rows: rows.slice(offset, offset + limit), total,
    nextOffset: offset + limit < total ? offset + limit : null });
}
export const recordDigest = (value: SourceRecord) => requestFingerprint(value);
/** 数量按原行输出，不聚合、不改精度；每行仍携同一真实源ID/修订，类型与行号区分明细。 */
export async function projectLogisticsRows<Native extends CarrierSourceNative>(source: SourceRecord, fields: readonly LogisticsField[], facts: LogisticsFacts<Native>): Promise<LogisticsRecord[]> {
  const primary = projectLogisticsRecord(source, fields), rows = [primary];
  const add = (suffix: string, values: Values) => rows.push({ ...primary, type: `${primary.type}.${suffix}`, values: { ...primary.values,
    ...Object.fromEntries(Object.entries(values).filter(([field]) => fields.includes(field as LogisticsField))) } });
  const quantities = fields.some(field => ["quantity", "line_id", "flow_id", "unit"].includes(field)), observations = fields.some(field =>
    ["external_status", "external_reference", "provider", "occurred_at", "recorded_at"].includes(field));
  const bookingSchedule = source.family === "waybills" && source.record.kind === "booking" && fields.some(field =>
    ["mode", "source_id", "source_revision", "departure_at", "arrival_at"].includes(field));
  const documentWaybills = source.family === "waybills" && source.record.kind === "document" && fields.includes("waybill_id");
  if (!quantities && !(source.family === "waybills" && source.record.kind === "booking" && observations) && !bookingSchedule && !documentWaybills) return rows;
  if (source.family === "waybills" && source.record.kind === "booking") {
    const booking = source.record.value, requestedSchedule: Values = { mode: booking.requestedSchedule?.mode ?? null,
      source_id: booking.requestedSchedule?.reference.id ?? null, source_revision: booking.requestedSchedule?.reference.version ?? null,
      departure_at: booking.requestedSchedule?.departureAt ?? null, arrival_at: booking.requestedSchedule?.arrivalAt ?? null };
    if (quantities) {
      for (const line of booking.requested) add("requested", { ...requestedSchedule, quantity: line.quantity, unit: line.unit });
      for (const line of booking.offer?.capacities ?? []) add("offered", { quantity: line.quantity, unit: line.unit });
    } else if (bookingSchedule) add("requested", requestedSchedule);
    if (observations) for (const observation of booking.observations) add("observation", { external_status: observation.status, external_reference: observation.reference,
      provider: observation.provider, occurred_at: observation.occurredAt, recorded_at: observation.recordedAt });
  } else if (source.family === "waybills" && source.record.kind === "document") {
    for (const allocation of source.record.value.allocations) {
      // 单独获权运单号也须保留原分配；未获权货量时不按货物行重复输出运单号。
      if (quantities) for (const line of allocation.cargo) add("allocation", { waybill_id: allocation.waybillId, line_id: line.lineId, quantity: line.quantity, unit: line.unit });
      else add("allocation", { waybill_id: allocation.waybillId });
    }
  } else if (source.family === "plans" && source.record.kind === "commission" || source.family === "waybills" && source.record.kind === "waybill") {
    for (const line of source.record.value.cargo) add("cargo", { line_id: line.lineId, quantity: line.quantity, unit: line.unit });
  } else if ((source.family === "plans" || source.family === "project_plans") && source.record.kind === "plan") {
    // 同一段可有多份委托；其完整计划货量不是某一受托方货量，受托数量只读原委托/运单行。
    if (facts.commission) return rows;
    const plan = source.record.value, allowed = source.family === "project_plans" && source.record.kind === "plan" ? contractFlowIds(source.record.value, facts.order.id) : plan.flows.map(flow => flow.id);
    for (const flow of plan.flows.filter(flow => allowed.includes(flow.id) && (!facts.commission || flow.segmentId === facts.commission.segmentId)))
      for (const line of flow.cargo) add("cargo", { flow_id: flow.id, segment_id: flow.segmentId, line_id: line.lineId, quantity: line.quantity, unit: line.unit });
  } else if ((source.family === "plans" || source.family === "project_plans") && source.record.kind === "movement") {
    for (const direction of ["from", "to"] as const) for (const line of source.record.value[direction])
      add(direction, { source_id: line.positionId, line_id: line.lineId, quantity: line.quantity, unit: line.unit });
  } else if (source.family === "containers" && source.record.kind === "binding") {
    for (const line of source.record.value.cargo) add("cargo", { source_id: line.positionId, line_id: line.lineId, quantity: line.quantity, unit: line.unit });
  } else if (source.family === "handovers" && source.record.kind === "task") {
    for (const line of source.record.value.lines) add("scheduled", { source_id: line.positionId, quantity: line.quantity, unit: source.record.value.unit });
    for (const line of source.record.value.completed) add("actual", { source_id: line.positionId, quantity: line.quantity, unit: source.record.value.unit });
  } else if (source.family === "handovers" && source.record.kind === "handover") {
    const handover = source.record.value;
    for (const line of handover.lines) {
      const position = handover.projectTransfer ? await facts.source.plans.projects.version("position", line.positionId, line.expectedRevision)
        : await facts.source.plans.version("position", line.positionId, line.expectedRevision);
      if (!position || position.tenantId !== facts.order.tenantId) throw new Error("交接原数量行缺少准确单位来源");
      add("offered", { source_id: line.positionId, source_revision: line.expectedRevision, line_id: position.lineId, quantity: line.quantity, unit: position.unit });
      const accepted = handover.accepted.find(value => value.positionId === line.positionId);
      if (accepted) add("accepted", { source_id: line.positionId, source_revision: line.expectedRevision, line_id: position.lineId, quantity: accepted.acceptedQuantity, unit: position.unit });
    }
  } else if (source.family === "handovers" && source.record.kind === "stay") {
    for (const line of source.record.value.reservedCapacity) add("reserved", { quantity: line.quantity, unit: line.unit });
    for (const line of source.record.value.occupiedCapacity) add("occupied", { quantity: line.quantity, unit: line.unit });
  }
  return rows;
}
