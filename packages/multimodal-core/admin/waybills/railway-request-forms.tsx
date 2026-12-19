/** 请车表单沿原字段、版本引用和已获权选择；只构造闭合命令，不猜车数、货物量或原单关系。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, Input, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { ActionButton, FormSection } from "@rental-os/platform-admin/ui";
import { ObserveRailRequest, RecordRailAllocation, RecordRailArrival, RecordRailLoading, RecordRailPlan, ReleaseRailRequest,
  RequestRailCancellation, RailwayRequestAction, RailwayRequestView, SubmitRailRequest } from "../../src/waybills/rail-requests/contracts";
import { TransportPage, TransportQuery, type TransportReference } from "../../src/transport-resources/contracts";
import { compare, decimal } from "../../src/billing/decimal";
import { WaybillDocumentsProjection, WaybillRecordSchema, type Waybill, type WaybillReceipt } from "../../src/waybills/contracts";
import type { z } from "zod";
import { Id } from "../../src/enterprise-contracts";
import { dateField, noteField, options, quantityField, textField, unitLabels, useWaybillsNavigation, waybillStates } from "./shared";
import { railwayCargoUnitLabels } from "./railway-request-facts";
import { RailwayTrackingList } from "./railway-tracking";

type View = z.infer<typeof RailwayRequestView>;
type Goods = View["goodsOptions"];

function assertRailwayGoodsRevision(rows: Goods, positionId: string, revision: unknown) {
  const matches = rows.filter(row => row.positionId === positionId);
  if (matches.length !== 1 || matches[0].revision !== revision)
    throw new Error("原实存版本已变化，请清除该位置后重新选择并核对数量");
}

/** 创建与到场更正都保留选择时的原位置修订；刷新不能把旧数量自动套到新实存。 */
export function railwayGoodsLines(rows: Goods, input: unknown) {
  const lines = RecordRailArrival.shape.lines.parse(input);
  for (const line of lines) assertRailwayGoodsRevision(rows, line.positionId, line.expectedRevision);
  return lines;
}

/** 保存及按号恢复共用：只有当前读回的原请车包含这笔办理，才能清除页面上的原收据并续办。 */
export function readRailwayRequestAfterReceipt(input: unknown, receipt: WaybillReceipt, scope: { tenantId: string; enterpriseId: string; bookingId: string }) {
  const view = RailwayRequestView.parse(input), { request } = view, original = receipt.records[0];
  if (!request || !RailwayRequestAction.safeParse(receipt.action).success || original?.kind !== "booking"
    || receipt.records.filter(record => record.kind === "booking").length !== 1 || original.id !== scope.bookingId || view.bookingId !== scope.bookingId
    || receipt.tenantId !== scope.tenantId || receipt.enterpriseId !== scope.enterpriseId || request.source.tenantId !== scope.tenantId
    || request.source.operatorEnterpriseId !== scope.enterpriseId || request.source.orderId !== view.orderId)
    throw new Error("原请车或办理收据范围不符");
  const matches = request.history.filter(record => record.operationId === receipt.operationId);
  if (view.revision < original.revision || view.revision === original.revision && view.bookingState !== original.state
    || matches.length !== 1 || matches[0].action !== receipt.action || matches[0].bookingRevision !== original.revision)
    throw new Error("当前请车尚未核到本次原办理，请保留原收据并重读");
  return view;
}

function RailwayGoodsPosition({ rows, disabled, index, id, value, onChange }: {
  rows: Goods; disabled: boolean; index: number; id?: string; value?: string; onChange?: (value: string) => void;
}) {
  const form = Form.useFormInstance();
  return <Select<string> id={id} value={value} allowClear disabled={disabled} options={rows
    .filter(row => !/^0(?:\.0+)?$/.test(row.available)).map(row => ({ value: row.positionId,
      label: `${row.title} · 原批次 ${row.batchId} · 修订 ${row.revision} · 可用 ${row.available} ${railwayCargoUnitLabels[row.unit]}` }))}
    onChange={next => {
      if (disabled) return;
      const selected = rows.find(row => row.positionId === next);
      if (next && (!selected || /^0(?:\.0+)?$/.test(selected.available))) return;
      const previousRevision = form.getFieldValue(["lines", index, "expectedRevision"]);
      onChange?.(next);
      form.setFieldValue(["lines", index, "expectedRevision"], selected?.revision);
      // 同位置换修订也须重新核量；选择时固定版本，保存时不重新赋当前版本。
      if (next !== value || previousRevision !== selected?.revision) form.setFieldValue(["lines", index, "quantity"], null);
    }} />;
}

export function RailwayGoodsFields({ rows, disabled }: { rows: Goods; disabled: boolean }) {
  const form = Form.useFormInstance();
  return <Form.List name="lines">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`到场货物 ${field.name + 1}`}>
    <Form.Item name={[field.name, "positionId"]} label="原起点实存" rules={[{ required: true }, { validator: async (_, value) => {
      if (value) assertRailwayGoodsRevision(rows, value, form.getFieldValue(["lines", field.name, "expectedRevision"]));
    } }]}>
      <RailwayGoodsPosition rows={rows} disabled={disabled} index={field.name} /></Form.Item>
    <Form.Item name={[field.name, "expectedRevision"]} hidden><Input /></Form.Item>
    {quantityField([field.name, "quantity"], "本次核对量", disabled)}<Button disabled={disabled} onClick={() => remove(field.name)}>移除此行</Button>
  </FormSection>)}<Button disabled={disabled || fields.length >= 100 || !rows.length} onClick={() => add({ positionId: undefined, quantity: null })}>添加原货物位置</Button></>}</Form.List>;
}
const wagonCount = (name: string, label: string, disabled: boolean) => <Form.Item name={name} label={label}
  normalize={value => value === "" || value === undefined ? undefined : Number(value)} rules={[{ required: true, type: "integer", min: 1, max: 10000 }]}>
  <Input type="number" min={1} max={10000} step={1} disabled={disabled} /></Form.Item>;

type RailSource = NonNullable<View["request"]>["source"];
const scheduleKey = (ref: TransportReference) => `${ref.id}:${ref.version}`;

/** 只筛原班期及其容量维度；真实批复量及当时可占用份额仍由原服务裁定。 */
export function readRailwayAllocationSchedules(input: unknown, source: RailSource, offset: number, limit: number, now = new Date()) {
  const page = TransportPage.parse(input), seen = new Set<string>();
  if (!Number.isSafeInteger(page.total) || page.rows.length !== Math.min(limit, Math.max(0, page.total - offset)))
    throw new Error("原铁路班期分页结果不完整");
  const choices = page.rows.flatMap(row => {
    const { data } = row;
    if (row.tenantId !== source.tenantId || row.enterpriseId !== source.operatorEnterpriseId || row.kind !== "schedule"
      || row.state !== "published" || row.publishedVersion !== row.revision || data.kind !== "schedule" || data.mode !== "rail"
      || data.from.id !== source.from.id || data.to.id !== source.to.id || seen.has(row.id)) throw new Error("铁路班期超出本申请读取范围");
    seen.add(row.id);
    const departure = Date.parse(data.departureAt), confirmedAt = row.source.confirmedAt ? Date.parse(row.source.confirmedAt) : NaN,
      units = data.capacities.filter(capacity => capacity.unit !== "wagon"), wagon = data.capacities.find(capacity => capacity.unit === "wagon");
    if (data.from.version !== source.from.version || data.to.version !== source.to.version
      || departure < Date.parse(source.departureFrom) || departure > Date.parse(source.departureUntil) || Date.parse(data.arrivalAt) > Date.parse(source.arrivalUntil)
      || data.movementState === "cancelled" || data.capacityBasis === "reported" || row.source.confirmation !== "confirmed" || !Number.isFinite(confirmedAt)
      || confirmedAt > now.getTime() || !wagon || wagon.confirmed === null || compare(decimal(wagon.confirmed), decimal("0")) <= 0 || !units.length
      || units.some(capacity => capacity.confirmed === null || compare(decimal(capacity.confirmed), decimal("0")) <= 0)
      || new Set(units.map(capacity => capacity.unit)).size !== units.length) return [];
    const ref = { id: row.id, version: row.revision };
    return [{ ref, value: scheduleKey(ref), label: `${row.title} · ${data.code} · 版本 ${row.revision}`, units: units.map(capacity => capacity.unit) }];
  });
  return { total: page.total, choices };
}

function RailwayAllocationSchedule({ enterpriseId, view, id, value, onChange, disabled }: {
  enterpriseId: string; view: View; id?: string; value?: TransportReference | null; onChange?: (value: TransportReference | null) => void; disabled: boolean;
}) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), form = Form.useFormInstance();
  const { can, navigate } = useWaybillsNavigation();
  const [search, setSearch] = useState(""), [offset, setOffset] = useState(0);
  const [chosen, setChosen] = useState<ReturnType<typeof readRailwayAllocationSchedules>["choices"][number]>();
  const source = view.request?.source, limit = 20, key = value ? scheduleKey(value) : undefined;
  const canRead = () => !!source && source.operatorEnterpriseId === enterpriseId && source.tenantId === session.data?.tenantId && session.isCurrent("multimodal");
  const query = useQuery({ queryKey: [...queryKey, "railway-allocation-schedules", enterpriseId, view.bookingId, view.revision, search, offset], enabled: canRead(),
    staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!source || !canRead()) throw new Error("当前没有本请车的班期读取权限");
      const params = TransportQuery.parse({ kind: "schedule", state: "published", mode: "rail", enterpriseId, fromNodeId: source.from.id,
        toNodeId: source.to.id, search, offset, limit, sort: "departure_asc" });
      const input = await request("/transport-resource-pages", { params, signal });
      if (!canRead()) throw new Error("本请车的班期读取权限已变化");
      return readRailwayAllocationSchedules(input, source, offset, limit);
  } });
  const page = canRead() && query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined;
  const current = canRead() && chosen?.value === key ? chosen : undefined;
  const choices = [...(page?.choices ?? []), ...(current && !page?.choices.some(choice => choice.value === key) ? [current] : [])];
  return <><Input value={search} disabled={disabled || !canRead()} placeholder="搜索原铁路班期" aria-label="搜索原铁路班期" maxLength={160} allowClear
    onChange={event => { setSearch(event.target.value); setOffset(0); }} />
    <Select id={id} aria-label="本企业原已核铁路班期" value={key} allowClear options={choices} disabled={disabled || !page}
      onChange={(next: string | undefined) => {
        if (disabled || !page || !canRead() || next === key) return;
        const choice = page.choices.find(row => row.value === next);
        if (next && !choice) return;
        setChosen(choice);
        form.setFieldValue("capacities", choice?.units.map(unit => ({ unit, quantity: null })) ?? []);
        onChange?.(choice?.ref ?? null);
      }} />
    <Button disabled={disabled || !page || !offset} onClick={() => setOffset(offset - limit)}>上一页</Button>
    <Button disabled={disabled || !page || offset + limit >= page.total || !TransportQuery.shape.offset.safeParse(offset + limit).success}
      onClick={() => setOffset(offset + limit)}>下一页</Button>
    {can("transport:read") && <>
      <Button disabled={disabled || !page} onClick={() => {
        if (!disabled && page && canRead() && can("transport:read")) navigate("transport-enterprise", { enterpriseId, kind: "schedule" });
      }}>本企业班期</Button>
      <ActionButton label="重读原班期" disabled={disabled || !canRead() || query.isFetching} onAction={async () => {
        if (disabled || !canRead() || !can("transport:read")) throw new Error("当前没有本请车的班期读取权限");
        const result = await query.refetch({ throwOnError: true });
        if (!canRead() || !can("transport:read")) throw new Error("本请车的班期读取权限已变化");
        return result;
      }} />
    </>}
    <QueryState loading={canRead() && (query.isPending || query.isFetching)} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {page && !page.choices.length && <p>本页无符合本请车区间和时限的已核班期。请核对本企业班期的原发布版本和确认份额，再返回重读；配车批复不代替班期确认。</p>}
    </QueryState></>;
}

/** 本请车的分派号只作定位；读回原运单并核当前关系后才供导航，实际装载仍另核。 */
export function readRailwayAssignedWaybill(input: unknown, view: View, enterpriseId: string, id: string) {
  const record = WaybillRecordSchema.parse(input), source = view.request?.source;
  if (record.kind !== "waybill" || record.value.id !== id || !source) throw new Error("原请车运单不存在或关系不符");
  const bill = record.value, assignments = view.request!.assignments.filter(value => value.waybillId === bill.id && value.state === "allocated");
  if (source.operatorEnterpriseId !== enterpriseId || bill.tenantId !== source.tenantId || bill.enterpriseId !== source.enterpriseId
    || bill.orderId !== source.orderId || view.orderId !== source.orderId || bill.operatorEnterpriseId !== enterpriseId || bill.railwayBookingId !== view.bookingId
    || bill.planId !== source.planId || bill.segmentId !== source.segmentId || bill.flowId !== source.flowId || bill.mode !== "rail"
    || !["planned", "loaded", "departed", "arrived", "handover", "completed"].includes(bill.state) || assignments.length !== 1
    || assignments[0].tripId !== bill.tripId || bill.revision < assignments[0].waybillRevision
    || view.request!.allocations.filter(value => value.operationId === assignments[0].allocationOperationId).length !== 1)
    throw new Error("须沿本请车仍有效的原批复、运输段及分派运单办理");
  return bill;
}

export function readRailwayLoadingWaybill(input: unknown, view: View, enterpriseId: string, id: string) {
  const bill = readRailwayAssignedWaybill(input, view, enterpriseId, id);
  if (!bill.loadedAt || bill.state === "planned")
    throw new Error("须选择本次原请车下仍有有效配载关系的已实装运单");
  return bill;
}

/** 从原请车准备票据时重新读取当前关系；页面传入的号只定位，不授予关联或票面数量。 */
export async function readRailwayDocumentSource(request: ReturnType<typeof useCoreRequest>["request"],
  scope: { tenantId: string; enterpriseId: string; bookingId: string; waybillId: string }, isCurrent: () => boolean, signal?: AbortSignal) {
  const enterpriseId = Id.parse(scope.enterpriseId), bookingId = Id.parse(scope.bookingId), waybillId = Id.parse(scope.waybillId);
  if (!isCurrent()) throw new Error("当前没有原请车货票读取权限");
  const view = RailwayRequestView.parse(await request(`/enterprises/${enterpriseId}/railway-requests/${bookingId}`, { signal }));
  if (!isCurrent()) throw new Error("原请车读取权限已变化");
  if (view.bookingId !== bookingId || !view.request || view.request.source.tenantId !== scope.tenantId
    || view.request.source.operatorEnterpriseId !== enterpriseId || view.request.source.orderId !== view.orderId)
    throw new Error("原请车与当前企业或合同不符");
  const input = await request(`/enterprises/${enterpriseId}/transport-execution/waybill/${waybillId}`, { signal });
  if (!isCurrent()) throw new Error("原运单读取权限已变化");
  const bill = readRailwayLoadingWaybill(input, view, enterpriseId, waybillId);
  return { view, bill, fingerprint: JSON.stringify([scope.tenantId, enterpriseId, bookingId, view.revision, bill.id, bill.revision]) };
}

/** 只读回本单原趟次供导航；货票核对或车皮关系不表示整趟已满足发运条件。 */
export async function readRailwayTripForContinuation(request: ReturnType<typeof useCoreRequest>["request"], view: View,
  enterpriseId: string, selected: Waybill, isCurrent: () => boolean) {
  const assertCurrent = () => { if (!isCurrent()) throw new Error("当前请车、运单选择或读取权限已变化"); };
  assertCurrent();
  const input = await request(`/enterprises/${enterpriseId}/transport-execution/waybill/${encodeURIComponent(selected.id)}`);
  assertCurrent();
  const bill = readRailwayAssignedWaybill(input, view, enterpriseId, selected.id);
  if (bill.revision !== selected.revision || bill.tripId !== selected.tripId || !bill.tripId)
    throw new Error("本单原版本或趟次已变化，请重读原运单后继续");
  const tripInput = await request(`/enterprises/${enterpriseId}/transport-execution/trip/${encodeURIComponent(bill.tripId)}`);
  assertCurrent();
  const record = WaybillRecordSchema.parse(tripInput), source = view.request!.source,
    assignment = view.request!.assignments.find(value => value.waybillId === bill.id && value.state === "allocated")!,
    allocation = view.request!.allocations.find(value => value.operationId === assignment.allocationOperationId)!;
  if (record.kind !== "trip" || record.value.id !== bill.tripId || record.value.tenantId !== source.tenantId
    || record.value.enterpriseId !== enterpriseId || record.value.revision < assignment.tripRevision
    || !["scheduled", "departed", "arrived", "completed"].includes(record.value.state))
    throw new Error("原趟次不存在、已变化或不属于本企业");
  const trip = record.value;
  if (!allocation || trip.assignment.mode !== "rail")
    throw new Error("原趟次或本请车批复缺少准确关系");
  const railAssignment = trip.assignment;
  if (railAssignment.schedule.id !== allocation.schedule.id || railAssignment.schedule.version !== allocation.schedule.version
    || trip.from.id !== source.from.id || trip.from.version !== source.from.version
    || trip.to.id !== source.to.id || trip.to.version !== source.to.version
    || assignment.wagons.some(wagon => !railAssignment.wagons.some(value => value.id === wagon.id && value.version === wagon.version)))
    throw new Error("原趟次与本请车批复、节点或本单车皮关系不符");
  return trip;
}

type RailwayLoadingTicketRow = z.infer<typeof WaybillDocumentsProjection>["rows"][number];
export type RailwayLoadingTicketState = { rows: RailwayLoadingTicketRow[]; incomplete: RailwayLoadingTicketRow[] };

function coversLoadedCargo(row: RailwayLoadingTicketRow, bill: Pick<Waybill, "cargo">) {
  const allocation = row.allocations[0];
  if (!allocation || allocation.cargo.length !== bill.cargo.length) return false;
  const seen = new Set<string>();
  for (const line of bill.cargo) {
    const key = `${line.lineId}:${line.unit}`;
    const matches = allocation.cargo.filter(value => value.lineId === line.lineId && value.unit === line.unit);
    if (matches.length !== 1 || seen.has(key) || compare(decimal(matches[0].quantity), decimal(line.quantity)) !== 0) return false;
    seen.add(key);
  }
  return allocation.cargo.every(line => seen.has(`${line.lineId}:${line.unit}`));
}

/** 只列逐行完整覆盖本次实装的铁路货票；部分票据保留为待补依据，不能伪装成可核对结果。 */
export function readRailwayLoadingTicketState(input: unknown, bill: Pick<Waybill, "id" | "tenantId" | "operatorEnterpriseId" | "cargo">): RailwayLoadingTicketState {
  const projection = WaybillDocumentsProjection.parse(input), seen = new Set<string>();
  if (projection.waybillId !== bill.id) throw new Error("原单据结果不属于所选运单");
  const rows = projection.rows.filter(row => {
    if (row.tenantId !== bill.tenantId || row.operatorEnterpriseId !== bill.operatorEnterpriseId || seen.has(row.id)
      || row.allocations.length !== 1 || row.allocations[0].waybillId !== bill.id) throw new Error("本运单的原单据关系不符");
    seen.add(row.id);
    return row.mode === "rail" && row.documentType === "rail_original";
  });
  return { rows: rows.filter(row => coversLoadedCargo(row, bill)), incomplete: rows.filter(row => !coversLoadedCargo(row, bill)) };
}

export function readRailwayLoadingTickets(input: unknown, bill: Pick<Waybill, "id" | "tenantId" | "operatorEnterpriseId" | "cargo">) {
  return readRailwayLoadingTicketState(input, bill).rows;
}

/** 只列上一笔同一实装的已知候选；是否为同一唯一未撤销装载，由原服务核实际装载号。 */
export function railwayLoadingCorrectionChoice(view: View, bill: Pick<Waybill, "id" | "tripId" | "loadedAt" | "revision">) {
  if (!bill.tripId || !bill.loadedAt) return;
  const request = view.request, assignment = request?.assignments.find(value => value.state === "allocated" && value.waybillId === bill.id);
  const previous = request?.loadings.filter(value => value.waybillId === bill.id).at(-1);
  if (!request || !assignment || !previous || previous.allocationOperationId !== assignment.allocationOperationId
    || previous.load.tripId !== bill.tripId || previous.load.tripId !== assignment.tripId || previous.load.tripRevision !== assignment.tripRevision
    || previous.load.occurredAt !== bill.loadedAt || previous.load.waybillRevision > bill.revision
    || !request.history.some(row => row.operationId === previous.operationId && row.action === "record_rail_loading" && row.bookingRevision <= view.revision)) return;
  return previous;
}

function LoadingFields({ enterpriseId, view, disabled }: { enterpriseId: string; view: View; disabled: boolean }) {
  const form = Form.useFormInstance(), id = Form.useWatch("waybillId", form) as string | undefined, { request, queryKey } = useCoreRequest(), session = useCoreSession();
  const correctionId = Form.useWatch("correctsOperationId", form) as string | null | undefined;
  const documentId = Form.useWatch("documentId", form) as string | undefined, { can, navigate } = useWaybillsNavigation();
  const source = view.request?.source;
  const canRead = () => !!source && source.operatorEnterpriseId === enterpriseId && source.tenantId === session.data?.tenantId && session.isCurrent("multimodal");
  const query = useQuery({ queryKey: [...queryKey, "railway-loading-waybill", enterpriseId, view.bookingId, view.revision, id], enabled: Boolean(id) && canRead(),
    staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!id || !canRead()) throw new Error("当前没有本次原运单读取权限");
      const input = await request(`/enterprises/${enterpriseId}/transport-execution/waybill/${encodeURIComponent(id)}`, { signal });
      if (!canRead()) throw new Error("原运单读取权限已变化");
      return readRailwayAssignedWaybill(input, view, enterpriseId, id);
  } });
  const assigned = query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData && canRead() && query.data?.id === id ? query.data : undefined;
  const selected = assigned?.loadedAt && assigned.state !== "planned" ? assigned : undefined;
  const waybillOptions = canRead() ? [...new Set(view.request!.assignments.filter(value => value.state === "allocated")
    .map(value => value.waybillId))].map(value => ({ value, label: assigned?.id === value ? `${assigned.number} · ${waybillStates[assigned.state]}` : `本请车分派运单 · ${value}` })) : [];
  const revision = selected?.revision, fieldsDisabled = disabled || !selected;
  const correction = selected && railwayLoadingCorrectionChoice(view, selected);
  const tickets = useQuery({ queryKey: [...queryKey, "railway-loading-tickets", enterpriseId, view.bookingId, view.revision, selected?.id, revision],
    enabled: Boolean(selected), staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!selected || !canRead()) throw new Error("当前无法读取本运单原货票");
      const input = await request(`/enterprises/${enterpriseId}/waybills/${encodeURIComponent(selected.id)}/documents`, { signal });
      if (!canRead()) throw new Error("原货票读取权限已变化");
      return readRailwayLoadingTicketState(input, selected);
  } });
  const ticketState = selected && tickets.isSuccess && tickets.fetchStatus === "idle" && !tickets.isPlaceholderData && canRead() ? tickets.data : undefined;
  const ticketRows = ticketState?.rows;
  const selectedTicket = ticketRows?.find(ticket => ticket.id === documentId);
  const canOpenWaybill = () => !disabled && !!assigned && canRead() && can("waybills:read") && form.getFieldValue("waybillId") === assigned.id;
  const canContinue = () => !fieldsDisabled && canRead() && can("waybills:read") && form.getFieldValue("waybillId") === selected?.id;
  const continuation = useRef({ active: true, assigned, view, request, canOpenWaybill });
  continuation.current = { ...continuation.current, assigned, view, request, canOpenWaybill };
  useEffect(() => { continuation.current.active = true; return () => { continuation.current.active = false; }; }, []);
  const loadingBasis = useRef<string | undefined>(undefined);
  const basis = assigned ? JSON.stringify([queryKey, enterpriseId, view.bookingId, view.revision, assigned.id,
    assigned.revision, assigned.state, assigned.tripId, assigned.loadedAt]) : undefined;
  useEffect(() => {
    // 重读中保留上次已核版本；只有同一依据可以续用输入，不能将旧凭据转到新修订。
    if (basis) {
      if (loadingBasis.current && loadingBasis.current !== basis)
        form.setFieldsValue({ documentId: undefined, correctsOperationId: null, occurredAt: null, reportedWagons: undefined, evidence: undefined });
      loadingBasis.current = basis;
    }
    form.setFieldValue("expectedWaybillRevision", revision);
  }, [form, basis, revision]);
  return <><Form.Item name="waybillId" label="本请车分派运单" extra="选择本请车原分派号，读回当前状态后继续；已分派不代表已实装。"
    rules={[{ required: true }, { validator: async (_, value) => {
      if (value && (!selected || value !== selected.id)) throw new Error("请先读取本运单的实际装载结果，再核对铁路货票");
    } }]}><Select allowClear showSearch={{ optionFilterProp: "label" }} options={waybillOptions} disabled={disabled || !canRead()}
    onChange={next => {
      if ((next ?? null) === (id ?? null)) return;
      form.setFieldsValue({ expectedWaybillRevision: undefined, documentId: undefined, correctsOperationId: null,
        ...(id ? { occurredAt: null, reportedWagons: undefined, evidence: undefined } : {}) });
    }} /></Form.Item>
    {id && <QueryState loading={canRead() && (query.isPending || query.isFetching)} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
    {assigned && !selected && <Alert type="info" title={`${assigned.number} · ${waybillStates[assigned.state]}`}
      description="本运单尚未取得实际装载结果。请进入原运单按真实作业办理，返回后重读；货票核对保持不可提交。" />}
    {!disabled && canRead() && can("waybills:read") && <>
      {assigned && <Button onClick={() => { if (canOpenWaybill())
        navigate("waybills-detail", { enterpriseId, kind: "waybill", recordId: assigned.id }); }}>打开原运单办理</Button>}
      {assigned?.tripId && <ActionButton label="查看原趟次发到" onAction={async () => {
        const isCurrent = () => continuation.current.active && continuation.current.assigned === assigned && continuation.current.view === view
          && continuation.current.request === request && continuation.current.canOpenWaybill();
        const trip = await readRailwayTripForContinuation(request, view, enterpriseId, assigned, isCurrent);
        if (!isCurrent()) throw new Error("原趟次读取期间选择或权限已变化");
        navigate("waybills-detail", { enterpriseId, kind: "trip", recordId: trip.id });
      }} />}
      {id && <ActionButton label="重读原运单" disabled={query.isFetching} onAction={async () => {
        if (disabled || !canRead() || !can("waybills:read") || form.getFieldValue("waybillId") !== id) throw new Error("当前没有本请车原运单读取权限");
        await query.refetch({ throwOnError: true });
      }} />}
    </>}
    {assigned && <RailwayTrackingList key={`${view.bookingId}:${view.revision}:${assigned.id}:${assigned.revision}`}
      enterpriseId={enterpriseId} waybill={assigned} disabled={disabled} isCurrent={canOpenWaybill} readCurrentWaybill={async signal => {
        const isCurrent = () => continuation.current.active && continuation.current.assigned === assigned && continuation.current.view === view
          && continuation.current.request === request && continuation.current.canOpenWaybill();
        if (!isCurrent()) throw new Error("本请车原运单选择或读取权限已变化");
        const input = await request(`/enterprises/${enterpriseId}/transport-execution/waybill/${encodeURIComponent(assigned.id)}`, { signal });
        if (!isCurrent()) throw new Error("原运单读取期间选择或权限已变化");
        return readRailwayAssignedWaybill(input, view, enterpriseId, assigned.id);
      }} />}
    <Form.Item hidden name="expectedWaybillRevision" rules={[{ required: true }]}><Input /></Form.Item>
    {dateField(["occurredAt"], "实际装车核对时间", fieldsDisabled)}{wagonCount("reportedWagons", "原凭证实际装车数", fieldsDisabled)}
    <Form.Item name="correctsOperationId" label="更正上一笔原核对（首次可空）" normalize={value => value ?? null}
      extra={correction ? "同次实装的后继核对请选择上一笔；卸回后重新实装按本次核对。" : undefined} rules={[{ validator: async (_, value) => {
        if (value && correction?.operationId !== value) throw new Error("原核对已变化，请清除旧选择后重新核对");
        if (correction && !value) throw new Error("同次实装的后继核对须引用上一笔原操作");
      } }]}><Select disabled={fieldsDisabled || !correction && !correctionId} allowClear options={correction ? [{ value: correction.operationId,
        label: `${correction.occurredAt} · ${correction.document.number} · 原报告 ${correction.reportedWagons}辆` }] : []} /></Form.Item>
    {selected && <QueryState loading={tickets.isPending || tickets.isFetching} error={tickets.error}
      onRetry={() => tickets.refetch({ throwOnError: true })}>{null}</QueryState>}
    {ticketState && ticketState.incomplete.length > 0 && <Alert type="warning" title="已有货票但未完整覆盖本次实装货物"
      description={`已读取 ${ticketState.incomplete.length} 张铁路货票；逐行数量、单位或货物行与本次实装不完整，不能用于核对。请按真实票据补录或更正后重读。`} />}
    <Form.Item name="documentId" label="原铁路货票" extra={ticketState && ticketRows?.length === 0 ? ticketState.incomplete.length > 0
      ? "当前货票均未完整覆盖本次实装量，不能提交核对。请补录完整铁路货票。"
      : `本运单尚无已登记货票。沿运单 ${selected?.number} 登记铁路货票，按票据填写分配数量；返回本请车后重读原货票。` : undefined}
      rules={[{ required: true }, { validator: async (_, value) => {
        if (value && !ticketRows?.some(ticket => ticket.id === value)) throw new Error("请重新读取并选择本运单的原铁路货票");
      } }]}><Select allowClear showSearch={{ optionFilterProp: "label" }} disabled={fieldsDisabled || !ticketRows?.length}
        options={ticketRows?.map(ticket => ({ value: ticket.id, label: `${ticket.number} · ${ticket.issuer}` })) ?? []} /></Form.Item>
    {!fieldsDisabled && can("waybills:read") && <>
      {ticketRows?.length === 0 && can("waybills:execute") && <Button onClick={() => {
        if (canContinue() && can("waybills:execute")) navigate("railway-document-create", { enterpriseId, bookingId: view.bookingId, waybillId: selected!.id });
      }}>登记承运原单</Button>}
      {selectedTicket && <Button onClick={() => { if (canContinue() && form.getFieldValue("documentId") === selectedTicket.id)
        navigate("waybills-detail", { enterpriseId, kind: "document", recordId: selectedTicket.id }); }}>查看所选原货票</Button>}
      <ActionButton label="重读原货票" disabled={tickets.isFetching} onAction={async () => {
        if (!canContinue()) throw new Error("当前没有本运单原货票读取权限");
        await tickets.refetch({ throwOnError: true });
      }} />
    </>}</>;
}
export function RailwayActionFields({ enterpriseId, view, action, disabled }: { enterpriseId: string; view: View; action: RailwayRequestAction; disabled: boolean }) {
  const form = Form.useFormInstance();
  return <><FormSection title="本次办理依据">{noteField(["evidence"], "原凭证及核对依据", disabled)}</FormSection>
    {action === "record_rail_arrival" && <FormSection title="到场更正">{dateField(["occurredAt"], "原实货到场时间", disabled)}<RailwayGoodsFields rows={view.goodsOptions} disabled={disabled} /></FormSection>}
    {action === "record_rail_plan" && <FormSection title="原企业内部请车计划">{textField(["number"], "内部计划号", 160, disabled)}{dateField(["plannedAt"], "内部计划时间", disabled)}
      {textField(["wagonType"], "申请车种", 160, disabled)}{wagonCount("requestedWagons", "申请车数", disabled)}{textField(["loadingTrack"], "装车专用线", 160, disabled)}
      {textField(["loadingLocation"], "装车货位", 160, disabled)}{dateField(["loadingFrom"], "计划装车窗口开始", disabled)}{dateField(["loadingUntil"], "计划装车窗口截止", disabled)}</FormSection>}
    {action === "submit_rail_request" && <FormSection title="原95306提报">{textField(["provider"], "提报来源", 160, true)}{textField(["reference"], "真实95306申请号", 160, disabled)}{dateField(["submittedAt"], "原实际提报时间", disabled)}</FormSection>}
    {action === "observe_rail_request" && <FormSection title="原外部结果">{textField(["provider"], "原来源", 160, true)}{textField(["reference"], "原申请号", 160, true)}
      <Form.Item name="status" label="原明确结果" rules={[{ required: true }]}><Select disabled={disabled} options={options({ pending: "处理中", unknown: "结果未知", approved: "批复已到，另录准确配车", rejected: "明确拒绝", cancelled: "明确取消" })} /></Form.Item>
      {dateField(["occurredAt"], "原结果发生时间", disabled)}</FormSection>}
    {action === "record_rail_allocation" && <><FormSection title="本批真实配车">{textField(["provider"], "原来源", 160, true)}{textField(["reference"], "原申请号", 160, true)}
      {textField(["allocationReference"], "本批批复号", 160, disabled)}{dateField(["confirmedAt"], "原配车确认时间", disabled)}{textField(["wagonType"], "本批确认车种", 160, disabled)}
      {wagonCount("confirmedWagons", "本批确认车数", disabled)}{textField(["loadingTrack"], "装车专用线", 160, disabled)}{textField(["loadingLocation"], "装车货位", 160, disabled)}
      <Form.Item name="schedule" label="本企业原已核铁路班期" rules={[{ required: true }]}><RailwayAllocationSchedule key={`${enterpriseId}:${view.bookingId}:${view.revision}`}
        enterpriseId={enterpriseId} view={view} disabled={disabled} /></Form.Item></FormSection>
      <FormSection title="本批原确认货物份额" description="选择班期后按其原容量单位填写实际批复量，车数另列。"><Form.List name="capacities">{fields => <>{fields.map(field => {
        const unit = form.getFieldValue(["capacities", field.name, "unit"]) as keyof typeof unitLabels;
        return <FormSection key={field.key} title={`原份额 ${field.name + 1}`}>
          <Form.Item name={[field.name, "unit"]} hidden><Input /></Form.Item>
          {quantityField([field.name, "quantity"], `本批确认量（${unitLabels[unit]}）`, disabled)}
        </FormSection>;
      })}</>}</Form.List></FormSection></>}
    {action === "record_rail_loading" && <FormSection title="实际装车与货票核对"><LoadingFields enterpriseId={enterpriseId} view={view} disabled={disabled} /></FormSection>}
    {action === "request_rail_cancellation" && <FormSection title="原取消请求">{dateField(["occurredAt"], "实际请求取消时间", disabled)}</FormSection>}
  </>;
}
export function railwayCommand(action: RailwayRequestAction, view: View, values: Record<string, unknown>, operationId: string): Record<string, unknown> {
  const base = { operationId, expectedRevision: view.revision, evidence: values.evidence };
  if (action === "record_rail_arrival") return RecordRailArrival.parse({ ...base, occurredAt: values.occurredAt, lines: railwayGoodsLines(view.goodsOptions, values.lines) });
  if (action === "record_rail_plan") return RecordRailPlan.parse({ ...base, number: values.number, plannedAt: values.plannedAt, wagonType: values.wagonType, requestedWagons: values.requestedWagons,
    loadingTrack: values.loadingTrack, loadingLocation: values.loadingLocation, loadingFrom: values.loadingFrom, loadingUntil: values.loadingUntil });
  if (action === "submit_rail_request") return SubmitRailRequest.parse({ ...base, provider: values.provider, reference: values.reference, submittedAt: values.submittedAt });
  if (action === "observe_rail_request") return ObserveRailRequest.parse({ ...base, provider: values.provider, reference: values.reference, status: values.status, occurredAt: values.occurredAt });
  if (action === "record_rail_allocation") return RecordRailAllocation.parse({ ...base, provider: values.provider, reference: values.reference, allocationReference: values.allocationReference,
    confirmedAt: values.confirmedAt, wagonType: values.wagonType, confirmedWagons: values.confirmedWagons, loadingTrack: values.loadingTrack, loadingLocation: values.loadingLocation,
    schedule: values.schedule, capacities: values.capacities });
  if (action === "record_rail_loading") return RecordRailLoading.parse({ ...base, waybillId: values.waybillId, expectedWaybillRevision: values.expectedWaybillRevision,
    occurredAt: values.occurredAt, reportedWagons: values.reportedWagons, documentId: values.documentId, correctsOperationId: values.correctsOperationId ?? null });
  if (action === "request_rail_cancellation") return RequestRailCancellation.parse({ ...base, occurredAt: values.occurredAt });
  if (action === "release_rail_request") return ReleaseRailRequest.parse(base);
  throw new Error("请从原铁路执行任务建立请车记录");
}
