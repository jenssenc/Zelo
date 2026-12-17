/** 分派、装卸及发到沿原对象版本和公共确认；未知结果仅核原收据，实际发生时间不从页面猜测。 */
import { executionStatus, useDispatchAccess } from "./shared";
import { TransportAgentReference } from "../directory-shared";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, Input, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, ListFilterBar, ListFilterItem, RecordDetailLayout, Segmented } from "@rental-os/platform-admin/ui";
import { AssignWaybill, LoadWaybill, TripCapacityOptions, TripOccurrence, WaybillAction, WaybillCargoOptions, WaybillDocumentsProjection, WaybillRecordSchema, WaybillsPage, WaybillsQuery, type Trip, type Waybill, type WaybillReceipt, type WaybillRecord } from "../../src/waybills/contracts";
import { waybillKinds, transportUnit, dateField, destination, documentTypes, noteField, OccurrenceFields, options, permit, quantityField, textField, unitLabels, useWaybillOperation, useWaybillsNavigation, WaybillFacts, WaybillFeedback, WaybillRecordChoice, waybillStates } from "./shared";
import { BookingDetailPage } from "./bookings";
import { TransportQuantity } from "../../src/transport-resources/contracts";
import { RailwayRequestView } from "../../src/waybills/rail-requests/contracts";
import { quantity, sumQuantity } from "../../src/transport-plans/rules";
import { waybillCommissionOrigin } from "./commission-origin";
import { WaybillHandoverResults } from "./handover-results";

type Values = Record<string, unknown>;

/** 只展开本次原发到收据里的运单；发运随收据记录的容量保持原样。 */
export function tripWaybillReceiptResult(receipt: WaybillReceipt, trip: Pick<Trip, "id" | "tenantId" | "enterpriseId">) {
  if (receipt.tenantId !== trip.tenantId || receipt.enterpriseId !== trip.enterpriseId || receipt.requesterUserId !== null) return;
  const state = receipt.action === "depart_trip" ? "departed" : receipt.action === "arrive_trip" ? "arrived" : undefined;
  if (!state) return;
  const roots = receipt.records.filter(value => value.kind === "trip");
  if (roots.length !== 1 || roots[0].id !== trip.id || roots[0].state !== state) return;
  const waybills = receipt.records.filter(value => value.kind === "waybill"), seen = new Set<string>();
  for (const value of waybills) {
    if (value.state !== state || seen.has(value.id)) return;
    seen.add(value.id);
  }
  return { state, waybills };
}

/** 只按实际发运收据和当前趟次版本准备到达，不带入计划时间或发运凭据。 */
export function assertDepartureReceiptForArrival(current: WaybillRecord | undefined, trip: Trip, receipt: WaybillReceipt) {
  const result = tripWaybillReceiptResult(receipt, trip);
  const ref = result?.state === "departed" ? receipt.records.find(value => value.kind === "trip" && value.id === trip.id) : undefined;
  if (!ref || current?.kind !== "trip" || current.value.id !== trip.id || current.value.tenantId !== trip.tenantId
    || current.value.enterpriseId !== trip.enterpriseId || current.value.revision !== ref.revision || current.value.state !== "departed"
    || !current.value.actualDepartureAt || current.value.actualArrivalAt !== null)
    throw new Error("本次发运后的趟次已变化，请读取当前版本继续办理");
}

function waybillStageReceiptRef(receipt: WaybillReceipt, bill: Waybill, enterpriseId: string, action: "assign_waybill" | "load_waybill") {
  if (receipt.action !== action || receipt.requesterUserId !== null || receipt.tenantId !== bill.tenantId
    || receipt.enterpriseId !== enterpriseId || bill.operatorEnterpriseId !== enterpriseId) return;
  const waybills = receipt.records.filter(value => value.kind === "waybill"), state = action === "assign_waybill" ? "planned" : "loaded";
  if (waybills.length === 1 && waybills[0].id === bill.id && waybills[0].state === state) return waybills[0];
}

function blankWaybillLoadFields(bill: Waybill) {
  return { measurements: bill.cargo.map(line => ({ lineId: line.lineId,
    measurement: { gross: null, tare: null, net: null, weightUnit: "tonne", volumeM3: null, source: "", externalReference: "", evidence: "" } })) };
}

function loadQuantityField(name: (string | number)[], label: string, disabled: boolean, required: boolean) {
  if (!required) return quantityField(name, label, disabled);
  return <Form.Item name={name} label={label} normalize={value => value === "" || value === undefined ? null : value}
    rules={[{ required: true, message: `请填写${label}` }, { validator: async (_, value) => {
      if (value != null && value !== "" && !TransportQuantity.safeParse(value).success) throw new Error("填写非负实测数量，最多六位小数");
    } }]}>
    <Input disabled={disabled} inputMode="decimal" placeholder="填写实测值" />
  </Form.Item>;
}

/** 只用本次配载收据里的运单版本准备空计量表单；实际装载仍走原命令。 */
export function loadFieldsAfterAssignment(current: WaybillRecord | undefined, bill: Waybill, receipt: WaybillReceipt, enterpriseId: string) {
  const ref = waybillStageReceiptRef(receipt, bill, enterpriseId, "assign_waybill");
  if (!ref || current?.kind !== "waybill" || current.value.id !== ref.id || current.value.tenantId !== bill.tenantId
    || current.value.enterpriseId !== bill.enterpriseId || current.value.operatorEnterpriseId !== enterpriseId || current.value.orderId !== bill.orderId
    || current.value.revision !== ref.revision || current.value.state !== "planned" || !current.value.tripId || !current.value.assignedAt)
    throw new Error("本次配载后的运单已变化，请读取当前版本继续办理");
  return blankWaybillLoadFields(current.value);
}

async function readLoadedWaybillFromReceipt(request: ReturnType<typeof useCoreRequest>["request"], enterpriseId: string, bill: Waybill, receipt: WaybillReceipt) {
  const ref = waybillStageReceiptRef(receipt, bill, enterpriseId, "load_waybill");
  if (!ref) throw new Error("须先取得本运单的原装载收据");
  const path = `/enterprises/${enterpriseId}/transport-execution`;
  const current = WaybillRecordSchema.parse(await request(`${path}/waybill/${ref.id}`));
  if (current.kind !== "waybill" || current.value.id !== ref.id || current.value.tenantId !== bill.tenantId
    || current.value.enterpriseId !== bill.enterpriseId || current.value.operatorEnterpriseId !== enterpriseId || current.value.orderId !== bill.orderId
    || current.value.revision !== ref.revision || current.value.state !== "loaded" || !current.value.loadedAt || !current.value.tripId)
    throw new Error("本次装载后的运单已变化，请读取当前版本继续办理");
  return { waybill: current.value, tripId: current.value.tripId };
}

/** 装载收据固定运单版本；原趟次从该版本重新读取，发运仍由原趟次办理。 */
export async function readTripAfterWaybillLoad(request: ReturnType<typeof useCoreRequest>["request"], enterpriseId: string, bill: Waybill, receipt: WaybillReceipt) {
  const { waybill, tripId } = await readLoadedWaybillFromReceipt(request, enterpriseId, bill, receipt);
  const trip = WaybillRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-execution/trip/${tripId}`));
  if (trip.kind !== "trip" || trip.value.id !== tripId || trip.value.tenantId !== bill.tenantId
    || trip.value.enterpriseId !== enterpriseId || trip.value.assignment.mode !== waybill.mode || trip.value.state !== "scheduled")
    throw new Error("原趟次状态或依据已变化，请读取当前版本继续办理");
  return trip.value;
}

/** 用已保存的运单节点核对所选趟次。时限、容量和资源是否可用仍由原配载命令裁定。 */
export function readWaybillAssignmentTrip(input: unknown, bill: Waybill, enterpriseId: string, tripId: string) {
  const result = WaybillRecordSchema.parse(input), from = bill.sender.node, to = bill.receiver.node;
  if (bill.operatorEnterpriseId !== enterpriseId || bill.state !== "draft" || result.kind !== "trip" || result.value.id !== tripId
    || result.value.tenantId !== bill.tenantId || result.value.enterpriseId !== enterpriseId || result.value.state !== "scheduled")
    throw new Error("请选择本企业已预留资源的原趟次");
  const trip = result.value;
  if (!from || !to || trip.assignment.mode !== bill.mode || trip.from.id !== from.id || trip.from.version !== from.version
    || trip.to.id !== to.id || trip.to.version !== to.version) throw new Error("所选趟次的运输方式或起讫节点版本与本运单不符，请重新选择");
  return trip;
}

export function readWaybillAssignmentCapacity(input: unknown, trip: Trip) {
  const capacity = TripCapacityOptions.parse(input);
  if (capacity.tripId !== trip.id || capacity.revision !== trip.revision) throw new Error("趟次版本已变化，请重新核对所选趟次");
  return capacity;
}

type RailwayRequestForAssignment = ReturnType<typeof RailwayRequestView.parse>;

export function readRailwayRequestForAssignment(input: unknown, bill: Waybill, bookingId: string) {
  const view = RailwayRequestView.parse(input), request = view.request, source = request?.source;
  if (bill.railwayService !== "bulk_request" || view.bookingId !== bookingId || view.orderId !== bill.orderId || !request || !source
    || source.tenantId !== bill.tenantId || source.enterpriseId !== bill.enterpriseId || source.operatorEnterpriseId !== bill.operatorEnterpriseId
    || source.orderId !== bill.orderId || source.planId !== bill.planId || source.segmentId !== bill.segmentId || source.flowId !== bill.flowId)
    throw new Error("原铁路请车不属于本实际运单及配载来源");
  const execution = request.origin.execution;
  const matches = execution.kind === "commission"
    ? !bill.projectExecution && !bill.reverseExecution && execution.commissionId === bill.commissionId && execution.commissionVersion === bill.commissionVersion
    : execution.kind === "project"
      ? JSON.stringify(execution.reference) === JSON.stringify(bill.projectExecution)
      : JSON.stringify(execution.reference) === JSON.stringify(bill.reverseExecution);
  if (!matches) throw new Error("原铁路请车不属于本运单的委托或项目版本");
  return view;
}

/** 只定位本次实装对应的原请车，不判断货票已经核对或本单可发运。 */
export async function readRailwayAfterWaybillLoad(request: ReturnType<typeof useCoreRequest>["request"], enterpriseId: string, bill: Waybill, receipt: WaybillReceipt) {
  const { waybill, tripId } = await readLoadedWaybillFromReceipt(request, enterpriseId, bill, receipt);
  if (waybill.mode !== "rail" || waybill.railwayService !== "bulk_request" || !waybill.railwayBookingId)
    throw new Error("本次装载没有可核对的原铁路请车");
  const bookingId = waybill.railwayBookingId;
  const input = await request(`/enterprises/${enterpriseId}/railway-requests/${bookingId}`);
  const view = readRailwayRequestForAssignment(input, waybill, bookingId);
  const assignments = view.request?.assignments.filter(value => value.waybillId === waybill.id && value.state === "allocated") ?? [];
  if (assignments.length !== 1 || assignments[0].tripId !== tripId || assignments[0].waybillRevision >= waybill.revision
    || !view.request?.allocations.some(value => value.operationId === assignments[0].allocationOperationId))
    throw new Error("本运单的原铁路配车关系已变化，请先核对原办理记录");
  return view.bookingId;
}

/** 只列匹配原班期及装车窗口的批复；剩余车数和货物容量仍由原配载服务裁定。 */
export function railwayBatchesForTrip(view: RailwayRequestForAssignment | undefined, trip: Trip | undefined) {
  if (view?.bookingState !== "confirmed" || !view.request?.internalPlan || trip?.assignment.mode !== "rail" || trip.state !== "scheduled") return [];
  const { schedule } = trip.assignment, { loadingFrom, loadingUntil } = view.request.internalPlan;
  if (Date.parse(trip.loadFrom) < Date.parse(loadingFrom) || Date.parse(trip.loadFrom) > Date.parse(loadingUntil)) return [];
  return view.request.allocations.filter(value => value.schedule.id === schedule.id && value.schedule.version === schedule.version);
}

export function WaybillDetailPage() { const { params } = useWaybillsNavigation(); return params.kind === "booking" ? <BookingDetailPage key={`${params.enterpriseId}:${params.recordId}`} /> : <WaybillDetail key={`${params.enterpriseId}:${params.kind}:${params.recordId}`} />; }
type TripWaybillFilter = "all" | "planned";
export function readTripWaybillPage(input: unknown, trip: Pick<Trip, "id" | "tenantId" | "enterpriseId">, filter: TripWaybillFilter, offset: number, limit: number) {
  const page = WaybillsPage.parse(input), seen = new Set<string>();
  if (!Number.isSafeInteger(page.total) || page.rows.length !== Math.min(limit, Math.max(0, page.total - offset))) throw new Error("本趟运单分页结果不完整");
  const rows = page.rows.map(record => {
    if (record.kind !== "waybill" || record.value.tenantId !== trip.tenantId || record.value.operatorEnterpriseId !== trip.enterpriseId
      || record.value.tripId !== trip.id || record.value.state === "deleted" || filter === "planned" && record.value.state !== "planned" || seen.has(record.value.id))
      throw new Error("原运单不属于当前企业的本趟运输或筛选范围");
    seen.add(record.value.id);
    return record.value;
  });
  return { rows, total: page.total };
}

/** 按原趟次和状态分页；空的待装载列表不表示满足整趟发运条件。 */
function TripWaybills({ enterpriseId, trip, disabled }: { enterpriseId: string; trip: Trip; disabled: boolean }) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can, navigate } = useWaybillsNavigation();
  const client = useQueryClient(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const [selected, setSelected] = useState<TripWaybillFilter>(() => trip.state === "scheduled" ? "planned" : "all");
  const filter = trip.state === "scheduled" ? selected : "all";
  const canRead = () => session.data?.tenantId === trip.tenantId && session.isCurrent("multimodal") && trip.enterpriseId === enterpriseId && can("waybills:read");
  const readable = canRead();
  const key = [...queryKey, "trip-waybills", trip.tenantId, enterpriseId, trip.id, trip.revision, filter, offset, limit];
  const query = useQuery({ queryKey: key, enabled: readable, staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    if (!canRead()) throw new Error("当前没有本趟运单读取权限");
    const params = WaybillsQuery.parse({ kind: "waybill", tripId: trip.id, ...(filter === "planned" ? { state: filter } : {}), offset, limit });
    const input = await request(`/enterprises/${encodeURIComponent(enterpriseId)}/transport-execution`, { signal, params });
    if (!canRead()) throw new Error("本趟运单的读取权限已变化");
    return readTripWaybillPage(input, trip, filter, offset, limit);
  } });
  if (!readable) return null;
  const page = query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined;
  const open = (value: Waybill) => {
    const latest = client.getQueryState(key);
    if (disabled || !page || latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== page || !canRead()) return;
    navigate("waybills-detail", { enterpriseId, kind: "waybill", recordId: value.id });
  };
  return <ListSection title="本趟运单"><CoreList<Waybill> query={{ data: page, error: query.error, isPending: !page && !query.error,
    isFetching: query.isFetching, refetch: query.refetch }} queryKey={key} rowKey="id"
    controls={trip.state === "scheduled" && <ListFilterBar><ListFilterItem label="状态"><Segmented<TripWaybillFilter> value={filter}
      options={[{ value: "planned", label: "待装载" }, { value: "all", label: "全部运单" }]}
      onChange={next => { setSelected(next); setOffset(0); }} /></ListFilterItem></ListFilterBar>}
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }}
    columns={[{ title: "运单", key: "waybill", render: (_, value) => <DataTableText primary={value.number} secondary={value.orderNumber} /> },
      { title: "状态", key: "state", render: (_, value) => waybillStates[value.state] },
      { title: "操作", key: "actions", render: (_, value) => <Button disabled={disabled || !page} onClick={() => open(value)}>
        查看运单</Button> }]} /></ListSection>;
}

function WaybillDetail() {
  const { params, can, navigate } = useWaybillsNavigation(), { enterpriseId, recordId, sourceWaybillId, sourceCapacityId, sourceBookingId } = params, kind = sourceWaybillId ? "trip" : sourceBookingId ? "waybill" : params.kind, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const [selection, setSelection] = useState<{ action: string; revision: number }>(), action = selection?.action;
  const capacityBasis = useRef<string | undefined>(undefined), operation = useWaybillOperation(recordId, enterpriseId);
  const session = useCoreSession(), client = useQueryClient(), detailKey = [...queryKey, "waybill-detail", enterpriseId, kind, recordId];
  const query = useQuery({ queryKey: detailKey, refetchOnMount: kind === "waybill" || kind === "trip" ? "always" : true, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const record = WaybillRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-execution/${kind}/${recordId}`,
      { signal, ...(kind === "waybill" ? { params: { summary: "arrival" } } : {}) }));
    if (record.kind !== kind || record.value.id !== recordId) throw new Error("原运输对象不符"); return record;
  } });
  const { allowed, active, canPlan } = useDispatchAccess(enterpriseId);
  const record = query.data, value = record?.value, operator = value && ("operatorEnterpriseId" in value ? value.operatorEnterpriseId : value.enterpriseId) === enterpriseId;
  const currentSource = query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData
    && value?.tenantId === session.data?.tenantId && session.isCurrent("multimodal") && can("waybills:read");
  const revisionChanged = currentSource && selection !== undefined && selection.revision !== value?.revision;
  const documents = useQuery({ queryKey: [...queryKey, "waybill-documents", enterpriseId, recordId], enabled: kind === "waybill", queryFn: async ({ signal }) =>
    WaybillDocumentsProjection.parse(await request(`/enterprises/${enterpriseId}/waybills/${recordId}/documents`, { signal })) });
  const billForAssignment = action === "assign" && record?.kind === "waybill" && operator && record.value.state === "draft"
    && selection?.revision === record.value.revision ? record.value : undefined;
  const canReadAssignment = () => Boolean(billForAssignment && billForAssignment.tenantId === session.data?.tenantId
    && session.isCurrent("multimodal") && can("waybills:read") && can("waybills:manage"));
  const bulk = record?.kind === "waybill" && record.value.railwayService === "bulk_request", bookingId = Form.useWatch("bookingId", form) as string | undefined,
    allocationId = Form.useWatch("railwayAllocationOperationId", form) as string | undefined, selectedWagons = Form.useWatch("railWagonIds", form) as string[] | undefined;
  const railway = useQuery({ queryKey: [...queryKey, "waybill-railway-request", enterpriseId, recordId, billForAssignment?.revision, bookingId],
    enabled: bulk && Boolean(bookingId) && canReadAssignment(), staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!billForAssignment || !bookingId || !canReadAssignment()) throw new Error("当前没有本运单配载权限");
      const input = await request(`/enterprises/${enterpriseId}/railway-requests/${encodeURIComponent(bookingId)}`, { signal });
      if (!canReadAssignment()) throw new Error("当前配载权限已变化");
      return readRailwayRequestForAssignment(input, billForAssignment, bookingId);
  } });
  const selectedRailwayRequest = railway.isSuccess && railway.fetchStatus === "idle" && !railway.isPlaceholderData && railway.data?.bookingId === bookingId
    && canReadAssignment() ? railway.data : undefined;
  const cargo = useQuery({ queryKey: [...queryKey, "waybill-cargo-options", enterpriseId, recordId, bulk, bookingId, selectedRailwayRequest?.revision],
    enabled: canReadAssignment() && (!bulk || selectedRailwayRequest?.bookingState === "confirmed"),
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (bulk) {
        const originalRequest = selectedRailwayRequest?.request;
        if (!selectedRailwayRequest || !originalRequest || selectedRailwayRequest.bookingState !== "confirmed" || !billForAssignment || !canReadAssignment())
          throw new Error("须读取本运单当前已确认的原请车预留");
        return WaybillCargoOptions.parse({ waybillId: recordId, revision: billForAssignment.revision, rows: selectedRailwayRequest.goodsOptions.map(value => ({ positionId: value.positionId,
          revision: value.revision, batchId: value.batchId, lineId: value.lineId, title: value.title, unit: value.unit, available: value.available, node: originalRequest.source.from })) });
      }
      return WaybillCargoOptions.parse(await request(`/enterprises/${enterpriseId}/waybills/${recordId}/cargo-options`, { signal }));
    } });
  const tripId = Form.useWatch("tripId", form) as string | undefined;
  const assignmentTrip = useQuery({ queryKey: [...queryKey, "waybill-assignment-trip", enterpriseId, recordId, billForAssignment?.revision, tripId],
    enabled: Boolean(tripId) && canReadAssignment(), staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!billForAssignment || !tripId || !canReadAssignment()) throw new Error("当前没有本运单配载权限");
      const result = await request(`/enterprises/${enterpriseId}/transport-execution/trip/${encodeURIComponent(tripId)}`, { signal });
      if (!canReadAssignment()) throw new Error("当前配载权限已变化");
      return readWaybillAssignmentTrip(result, billForAssignment, enterpriseId, tripId);
  } });
  const selectedTrip = assignmentTrip.isSuccess && assignmentTrip.fetchStatus === "idle" && !assignmentTrip.isPlaceholderData
    && assignmentTrip.data?.id === tripId && canReadAssignment() ? assignmentTrip.data : undefined;
  const capacityKey = [...queryKey, "waybill-capacity-options", enterpriseId, tripId, selectedTrip?.revision];
  const capacities = useQuery({ queryKey: capacityKey,
    enabled: Boolean(selectedTrip), staleTime: 0, refetchOnMount: "always", retry: false, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!selectedTrip || !canReadAssignment()) throw new Error("请先核对本运单的原趟次");
      const input = await request(`/enterprises/${enterpriseId}/trips/${selectedTrip.id}/capacity-options`, { signal });
      if (!canReadAssignment()) throw new Error("当前配载权限已变化");
      return readWaybillAssignmentCapacity(input, selectedTrip);
  } });
  const selectedCapacity = selectedTrip && capacities.isSuccess && capacities.fetchStatus === "idle" && !capacities.isPlaceholderData
    && capacities.data?.tripId === selectedTrip.id && capacities.data.revision === selectedTrip.revision ? capacities.data : undefined;
  const railAssignment = selectedTrip?.assignment.mode === "rail" ? selectedTrip.assignment : undefined;
  const railBatches = bulk ? railwayBatchesForTrip(selectedRailwayRequest, selectedTrip) : [];
  const selectedRailBatch = railBatches.find(value => value.operationId === allocationId);
  const chooseBoxWagons = Boolean(!bulk && railAssignment && selectedCapacity?.rows.some(row => row.dimensions.some(value => value.unit === "teu"))),
    chooseWagons = bulk || chooseBoxWagons, scheduleId = selectedTrip && "schedule" in selectedTrip.assignment ? selectedTrip.assignment.schedule.id : undefined,
    capacityRows = selectedCapacity?.rows.filter(row => !chooseWagons || row.target.id === scheduleId || selectedWagons?.includes(row.target.id)) ?? [],
    boxCarriers = capacityRows.filter(row => row.target.id !== scheduleId),
    needsBoxes = capacityRows.some(row => row.dimensions.some(dimension => dimension.unit === "teu")),
    declaredBoxIds = new Set(billForAssignment?.cargo.flatMap(line => line.containerIds)),
    boxes = cargo.data?.boxes, boxSourcesReady = Boolean(boxes && boxes.length && boxes.length === declaredBoxIds.size
      && new Set(boxes.map(box => box.container.id)).size === boxes.length && boxes.every(box => declaredBoxIds.has(box.container.id)));
  const nextCapacityBasis = selectedTrip && selectedCapacity && (!bulk || railAssignment && selectedRailBatch) && (!chooseBoxWagons || selectedWagons?.length)
    ? JSON.stringify([selectedTrip.id, selectedCapacity.revision, bulk
      ? [selectedRailwayRequest?.bookingId, selectedRailwayRequest?.revision, selectedRailBatch?.operationId, selectedWagons ?? []] : chooseBoxWagons ? selectedWagons : "all"]) : undefined;
  useEffect(() => {
    if (!selectedCapacity || !nextCapacityBasis || capacityBasis.current === nextCapacityBasis) return;
    form.setFieldValue("capacities", selectedCapacity.rows.filter(value => !chooseWagons || value.target.id === scheduleId || selectedWagons?.includes(value.target.id))
      .flatMap(value => value.dimensions.map(dimension => ({ target: value.target, unit: dimension.unit, quantity: null }))));
    form.setFieldValue("boxCarriers", {});
    capacityBasis.current = nextCapacityBasis;
  }, [selectedCapacity, nextCapacityBasis, chooseWagons, selectedWagons, scheduleId, form]);
  // 只在准备结束趟次时核对原运单。局部页可以证明有未完成项，最终放行仍由服务端逐单核实。
  const finishCheck = useQuery({ queryKey: [...queryKey, "finish-trip-waybills", enterpriseId, recordId, value?.revision],
    enabled: action === "finish" && record?.kind === "trip" && record.value.state === "arrived" && !operation.receipt,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const page = WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`,
        { params: { kind: "waybill", tripId: recordId, offset: 0, limit: 100 }, signal }));
      if (page.rows.length !== Math.min(100, page.total) || page.rows.some(row => row.kind !== "waybill" || row.value.tripId !== recordId))
        throw new Error("趟次关联运单不一致，请刷新后核对");
      return { more: page.total > page.rows.length, pending: page.rows.flatMap(row => row.kind === "waybill"
        && !["completed", "cancelled", "deleted"].includes(row.value.state) ? [row.value] : []) };
    } });
  const finishBlocked = action === "finish" && (!finishCheck.data || finishCheck.isFetching || Boolean(finishCheck.error) || finishCheck.data.pending.length > 0);
  const available: Record<string, string> = {};
  if (allowed && operator && record?.kind === "waybill") {
    if (record.value.state === "draft" && can("waybills:manage")) { Object.assign(available, { assign: "分派货物与趟次", cancel: "取消本运单" }); if (!record.value.railwayBookingId) available["delete-draft"] = "删除未使用草稿"; }
    if (record.value.state === "planned") { if (can("waybills:execute")) available.load = "确认实际装载"; if (can("waybills:manage")) available.cancel = bulk ? "取消本单并恢复原份额" : "取消并释放预留"; }
    if (record.value.state === "loaded" && !record.value.directLoad && can("waybills:execute")) available.unload = "未发货物卸回原节点";
  }
  if (allowed && operator && record?.kind === "trip") {
    if (record.value.state === "draft" && can("waybills:manage")) available.schedule = "确认资源预留";
    if (can("waybills:execute")) {
      if (["draft", "scheduled"].includes(record.value.state)) available.cancel = "取消未发趟次";
      if (record.value.state === "scheduled") available.depart = "登记实际发运";
      if (record.value.state === "departed") available.arrive = "登记实际到达";
      if (record.value.state === "arrived") available.finish = "结束趟次并释放资源";
    }
  }
  const permission = ["assign", "schedule", "delete-draft"].includes(action ?? "") || kind === "waybill" && action === "cancel" ? "waybills:manage" : "waybills:execute";
  const unavailable = !currentSource || operation.busy || operation.unknown || Boolean(operation.receipt) || !operation.ready;
  const editor = useCoreForm({ form, permissions: permit(permission), disabled: unavailable || revisionChanged, onSave: async () => {
    if (!record || !selection || !available[selection.action] || unavailable || !session.isCurrent("multimodal") || !can("waybills:read"))
      throw new Error("当前对象或动作不可办理");
    const latest = client.getQueryState<WaybillRecord>(detailKey);
    // 同一个表单不能在详情刷新后把旧实测或凭证提交到另一原版本。
    if (latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== record || record.value.revision !== selection.revision)
      throw new Error("原办理版本已变化或正在读取，请核对当前资料后重新选择动作");
    const action = selection.action, values = form.getFieldsValue(true),
      base = { operationId: crypto.randomUUID(), expectedRevision: selection.revision, evidence: values.evidence };
    const path = `/enterprises/${enterpriseId}/${kind === "waybill" ? "waybills" : "trips"}/${recordId}/${action}`;
    if (action === "assign") {
      if (!canReadAssignment() || !selectedTrip || values.tripId !== selectedTrip.id || !selectedCapacity || !nextCapacityBasis
        || capacityBasis.current !== nextCapacityBasis || !cargo.data || cargo.error || cargo.isFetching || cargo.data.revision !== record.value.revision)
        throw new Error("请核对本运单的货物、原趟次及同版本容量后分派");
      if (bulk && (!selectedRailwayRequest || values.bookingId !== selectedRailwayRequest.bookingId || !railAssignment || !selectedWagons?.length
        || !selectedRailBatch || values.railwayAllocationOperationId !== selectedRailBatch.operationId))
        throw new Error("请选择匹配本趟次班期和装车时段的原批复及本单实际车皮");
      let capacityValues = values.capacities;
      const assignmentBoxes = needsBoxes ? (boxes ?? []).map(box => {
        const choice = (values.boxCarriers as Record<string, string> | undefined)?.[box.container.id],
          carrier = boxCarriers.length === 1 ? boxCarriers[0] : boxCarriers.find(row => row.target.id === choice);
        if (!carrier) throw new Error("请为每只原箱选择本次实际承载资源");
        return { containerId: box.container.id, carrier: carrier.target, teu: box.teu };
      }) : undefined;
      if (assignmentBoxes) {
        if (!boxSourcesReady) throw new Error("本运单缺少完整的原箱TEU来源，请核对选箱和装箱记录");
        capacityValues = (values.capacities as Array<{ target: { id: string }; unit: string }>).map(use => {
          if (use.unit !== "teu") return use;
          const slots = assignmentBoxes.filter(box => use.target.id === scheduleId || box.carrier.id === use.target.id);
          if (!slots.length) throw new Error("本次占用的每项箱位分配都须对应实际原箱");
          return { ...use, quantity: quantity(sumQuantity(slots, box => box.teu)) };
        });
      }
      return operation.execute(path, AssignWaybill.parse({ ...base, tripId: selectedTrip.id, bookingId: values.bookingId ?? null, ...(bulk ? { railwayAllocationOperationId: values.railwayAllocationOperationId } : {}),
        expectedTripRevision: selectedTrip.revision, capacities: capacityValues,
        ...(assignmentBoxes && { boxPlacements: assignmentBoxes.map(({ teu: _teu, ...placement }) => placement) }),
        allocations: (values.allocations as Array<{ positionId: string; quantity: string }>).map(allocation => { const position = cargo.data!.rows.find(value => value.positionId === allocation.positionId);
          return { ...allocation, expectedRevision: position?.revision, lineId: position?.lineId }; }) }));
    }
    if (["load", "unload", "depart", "arrive"].includes(action)) {
      const occurrence = { ...values.occurrence as object, evidence: values.evidence };
      return operation.execute(path, action === "load" ? LoadWaybill.parse({ ...base, occurrence, measurements: values.measurements }) : TripOccurrence.parse({ ...base, occurrence }));
    }
    return operation.execute(path, WaybillAction.parse(base));
  } });
  const disabled = unavailable || revisionChanged || editor.busy;
  const sourceNavigationDisabled = disabled || editor.dirty || !currentSource;
  const tripResult = currentSource && operator && record?.kind === "trip" && operation.receipt && !operation.unknown
    ? tripWaybillReceiptResult(operation.receipt, record.value) : undefined;
  const receiptNavigationDisabled = editor.dirty || editor.busy || operation.busy || !operation.ready;
  const waybillResult = currentSource && record?.kind === "waybill" && operation.receipt && !operation.unknown
    ? { bill: record.value, receipt: operation.receipt } : undefined;
  const loadResult = waybillResult && waybillStageReceiptRef(waybillResult.receipt, waybillResult.bill, enterpriseId, "load_waybill");
  const railwayLoadResult = !!loadResult && waybillResult?.bill.railwayService === "bulk_request";
  const assignmentResult = waybillResult && waybillStageReceiptRef(waybillResult.receipt, waybillResult.bill, enterpriseId, "assign_waybill");
  const openRecordedWaybill = (id: string) => {
    if (!tripResult?.waybills.some(value => value.id === id) || receiptNavigationDisabled || !session.isCurrent("multimodal") || !can("waybills:read")) return;
    navigate("waybills-detail", { enterpriseId, kind: "waybill", recordId: id });
  };
  const back = sourceBookingId ? destination("waybills-detail", { enterpriseId, kind: "booking", recordId: sourceBookingId })
    : sourceCapacityId ? destination("waybills-detail", { enterpriseId, kind: "capacity", recordId: sourceCapacityId }) : sourceWaybillId
    ? destination("waybills-detail", { enterpriseId, kind: "waybill", recordId: sourceWaybillId })
    : destination("waybills-view", { enterpriseId, listView: kind });
  const title = record ? waybillKinds[record.kind] + "详情" : "运输执行办理";
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: sourceBookingId ? "返回原班期申请" : sourceCapacityId ? "返回资源占用" : sourceWaybillId ? "返回原运单" : record ? "返回" + waybillKinds[record.kind] + "列表" : "返回运单与调度", slot: "navigation", to: back }];
  if (record?.kind === "capacity" && !query.error && !query.isFetching && record.value.enterpriseId === enterpriseId) {
    const reference = (kind: "waybill" | "booking" | "trip", id: string | null) => {
      if (id) actions.push({ id: "source-" + kind, kind: "navigate", label: "查看关联" + waybillKinds[kind],
        permissions: permit("waybills:read"), to: destination("waybills-capacity-source", {
          enterpriseId, sourceCapacityId: record.value.id, kind, recordId: id
        }) });
    };
    reference("waybill", record.value.waybillId);
    reference("trip", record.value.tripId);
    reference("booking", record.value.bookingId);
  }
  if (record?.kind === "waybill") {
    if (operator && record.value.railwayBookingId && !railwayLoadResult) actions.push({ id: "railway-request", kind: "navigate", label: "原铁路请车与货票核对",
      permissions: permit("waybills:read"), disabled: sourceNavigationDisabled, to: destination("railway-request-detail", { enterpriseId, bookingId: record.value.railwayBookingId }) });
    if (record.value.enterpriseId === enterpriseId) actions.push({ id: "order", kind: "navigate", label: "关联合同", permissions: permit("orders:read"), to: destination("orders-detail", { enterpriseId, kind: "order", recordId: record.value.orderId }) },
      { id: "plan", kind: "navigate", label: "运输计划与货物", permissions: permit("plans:read"), to: record.value.projectExecution
        ? destination("transport-waybill-project", { enterpriseId, sourceWaybillId: record.value.id, projectId: record.value.projectExecution.projectId })
        : destination("transport-waybill-order", { enterpriseId, sourceWaybillId: record.value.id, orderId: record.value.orderId }) });
    const transfer = currentSource && record.value.state === "arrived" && record.arrivalRoute === "transfer";
    if (allowed && operator && transfer) actions.push({ id: "handover", kind: "navigate", label: "准备中转交接",
      disabled: sourceNavigationDisabled, permissions: [...permit("handovers:read"), ...permit("handovers:manage")],
      to: destination("handovers-prepare", { enterpriseId, kind: "handover", sourceId: record.value.id }) });
    const legacyBoxSource = !record.value.projectExecution && !record.value.reverseExecution && record.value.cargo.some(line => line.containerIds.length > 0),
      legacyBoxTarget = legacyBoxSource && record.value.cargo.every(line => line.containerType && line.containerIds.length);
    if (allowed && operator && (record.value.projectExecution || legacyBoxSource) && transfer)
      actions.push({ id: "direct-source", kind: "navigate", label: legacyBoxSource ? "准备整箱直接换装" : "准备直接过驳", disabled: sourceNavigationDisabled,
        permissions: [...permit("handovers:read"), ...permit("handovers:manage")], to: destination("direct-transfer-source", { enterpriseId, recordId }) });
    if (allowed && operator && (record.value.projectExecution || legacyBoxTarget) && record.value.state === "draft" && record.value.railwayService !== "bulk_request")
      actions.push({ id: "direct-load", kind: "navigate", label: legacyBoxTarget ? "核对待换装原箱" : "核对待收过驳", disabled: sourceNavigationDisabled,
        permissions: [...permit("handovers:read"), ...permit("handovers:confirm"), ...permit("waybills:manage"), ...permit("waybills:execute")],
        to: destination("direct-transfer-load", { enterpriseId, recordId }) });
    if (currentSource && canPlan && !record.value.reverseExecution && record.value.state === "arrived" && record.arrivalRoute === "destination") actions.push({ id: "delivery", kind: "navigate", label: "核对本批交付",
      disabled: sourceNavigationDisabled, permissions: [...permit("exceptions:read"), ...permit("exceptions:manage")],
      to: destination("exceptions-delivery-from-waybill", { enterpriseId, orderId: record.value.orderId,
        side: record.value.enterpriseId === enterpriseId ? "owner" : "supplier", waybillId: record.value.id }) });
    if (!["draft", "cancelled", "deleted"].includes(record.value.state)) actions.push({ id: "exceptions", kind: "navigate", label: "签收与异常记录",
      disabled: unavailable || editor.busy || editor.dirty, permissions: permit("exceptions:read"),
      to: destination("exceptions-order", { enterpriseId, orderId: record.value.orderId, side: record.value.enterpriseId === enterpriseId ? "owner" : "supplier" }) });
    if (allowed && operator && record.value.reverseExecution && record.value.state === "arrived") actions.push({ id: "reverse-return-handover", kind: "navigate", label: "最终退回交出",
      permissions: permit("exceptions:read"), to: destination("exceptions-reverse-return-handover", { enterpriseId, waybillId: recordId }) });
    const origin = waybillCommissionOrigin(record.value, enterpriseId, session.data?.tenantId);
    if (origin) actions.push({ id: "commission", kind: "navigate", label: "原分段委托", permissions: permit("plans:read"), disabled: sourceNavigationDisabled,
      to: destination(origin.pageId, origin.params) });
    if (operator && record.value.tripId) {
      if (!loadResult) actions.push({ id: "trip", kind: "navigate", label: "查看原趟次", permissions: permit("waybills:read"), disabled: sourceNavigationDisabled,
        to: destination("waybills-linked-trip", { enterpriseId, sourceWaybillId: record.value.id, recordId: record.value.tripId }) });
      if (allowed && ["loaded", "departed"].includes(record.value.state)) actions.push({ id: "event-draft", kind: "navigate", label: "准备整趟物流材料",
        disabled: unavailable || editor.busy || editor.dirty, permissions: permit("waybills:execute"), to: destination("transport-event-draft-create", {
          enterpriseId, waybillId: record.value.id, eventKind: record.value.state === "loaded" ? "depart" : "arrive"
        }) });
    }
  }
  if (allowed && operator && value?.state === "draft" && (kind === "waybill" || kind === "trip")) actions.push({ id: "edit", kind: "navigate", label: "编辑草稿", permissions: permit("waybills:manage"), to: destination("waybills-edit", { enterpriseId, kind, recordId, commissionId: record?.kind === "waybill" ? record.value.commissionId ?? "none" : "none" }) });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) {
    if (tripResult?.state === "departed" && record?.kind === "trip" && can("waybills:execute")) {
      const trip = record.value, receipt = operation.receipt;
      actions.push({ id: "departure-to-arrival", kind: "command", label: "按原发运准备到达登记", permissions: [...permit("waybills:read"), ...permit("waybills:execute")],
        disabled: receiptNavigationDisabled, execute: async () => {
          const canContinue = () => !receiptNavigationDisabled && session.isCurrent("multimodal") && can("waybills:read") && can("waybills:execute");
          if (!canContinue()) throw new Error("当前运输办理权限已变化");
          const current = await query.refetch({ throwOnError: true });
          if (!canContinue()) throw new Error("当前运输办理权限已变化");
          if (!current.data) throw new Error("未取得本次发运后的原趟次");
          assertDepartureReceiptForArrival(current.data, trip, receipt);
          operation.prepareNext(); form.resetFields(); capacityBasis.current = undefined;
          setSelection({ action: "arrive", revision: current.data.value.revision }); editor.markClean();
        } });
    }
    if (assignmentResult && waybillResult && can("waybills:execute")) {
      const { bill, receipt } = waybillResult;
      actions.push({ id: "assignment-to-load", kind: "command", label: "按原配载准备装载", permissions: [...permit("waybills:read"), ...permit("waybills:execute")],
        disabled: receiptNavigationDisabled, execute: async () => {
          const canContinue = () => !receiptNavigationDisabled && session.isCurrent("multimodal") && can("waybills:read") && can("waybills:execute");
          if (!canContinue()) throw new Error("当前运输办理权限已变化");
          const current = await query.refetch({ throwOnError: true });
          if (!canContinue()) throw new Error("当前运输办理权限已变化");
          if (!current.data) throw new Error("未取得本次配载后的原运单");
          const fields = loadFieldsAfterAssignment(current.data, bill, receipt, enterpriseId);
          operation.prepareNext(); form.resetFields(); capacityBasis.current = undefined;
          form.setFieldsValue(fields); setSelection({ action: "load", revision: current.data.value.revision }); editor.markClean();
        } });
    }
    if (loadResult && record?.kind === "waybill") {
      const bill = record.value, receipt = operation.receipt;
      const canContinue = () => !receiptNavigationDisabled && session.isCurrent("multimodal") && can("waybills:read");
      if (railwayLoadResult) actions.push({ id: "loaded-railway", kind: "command", label: "核对本次装车与铁路货票", permissions: permit("waybills:read"),
        disabled: receiptNavigationDisabled, emphasis: "primary", execute: async () => {
          if (!canContinue()) throw new Error("当前运输读取权限已变化");
          const bookingId = await readRailwayAfterWaybillLoad(request, enterpriseId, bill, receipt);
          if (!canContinue()) throw new Error("当前运输读取权限已变化");
          navigate("railway-request-detail", { enterpriseId, bookingId });
        } });
      actions.push({ id: "loaded-trip", kind: "command", label: "核对本次装载的原趟次", permissions: permit("waybills:read"), disabled: receiptNavigationDisabled,
        execute: async () => {
          if (!canContinue()) throw new Error("当前运输读取权限已变化");
          const trip = await readTripAfterWaybillLoad(request, enterpriseId, bill, receipt);
          if (!canContinue()) throw new Error("当前运输读取权限已变化");
          navigate("waybills-detail", { enterpriseId, kind: "trip", recordId: trip.id });
        } });
    }
    actions.push({ id: "reload", kind: "command", label: "读取当前版本继续办理", execute: async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); setSelection(undefined); capacityBasis.current = undefined; editor.markClean(); } });
  }
  else if (revisionChanged) actions.push({ id: "clear-stale", kind: "command", label: "清除本次输入", disabled: unavailable || editor.busy,
    confirmation: editor.dirty ? "清除尚未提交的办理输入？已记录的原业务不受影响。" : undefined,
    execute: async () => { form.resetFields(); setSelection(undefined); capacityBasis.current = undefined; editor.markClean(); } });
  else if (action && available[action]) actions.push({ id: "execute", kind: "command", label: available[action], permissions: permit(permission),
    disabled: finishBlocked || disabled || action === "assign" && (!nextCapacityBasis || needsBoxes && !boxSourcesReady), pending: editor.busy, emphasis: "primary",
    confirmation: `确认${available[action]}？请核对实际对象、数量、时间及原凭证。到达不代替交接，已装载占用不会因计划到期自动释放。`, execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={title} status={value ? executionStatus(value.state, record?.kind === "waybill" ? record.arrivalRoute : undefined) : undefined} onBack={() => navigate(back.pageId, back.params)}
      header={<CorePage<Values> title={title} actions={actions}>{null}</CorePage>}>
      <WaybillFeedback operation={operation} error={editor.error} /><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {allowed && active && operator && !query.error && !query.isFetching && !query.isPlaceholderData &&
          record?.kind === "waybill" && record.value.id === recordId &&
          <TransportAgentReference kind="record" id={record.value.id} revision={record.value.revision}
            label={"运单 · " + record.value.number} skills={["freight-plan"]}
            facts={[{ label: "状态", value: waybillStates[record.value.state] }]} />}
        {currentSource && record?.kind === "waybill" && record.value.state === "arrived" && (!record.arrivalRoute || record.arrivalRoute === "review")
          && <Alert type="warning" title="到达去向待核" description="请核对实际到达、执行计划和合同约定的交付地点。" />}
        {record && <WaybillFacts record={record} />}</QueryState>
      {revisionChanged && <Alert type="warning" title="原办理版本已变化" description="本次输入尚未提交。请核对当前资料，清除本次输入后重新选择办理动作。" />}
      {operator && record?.kind === "trip" && (tripResult ? <ListSection title={tripResult.state === "departed" ? "本次发运更新的运单" : "本次到达更新的运单"}>
        {tripResult.waybills.length === 0 ? <p>本次记录未更新运单。</p> : <Table rowKey="id" dataSource={tripResult.waybills}
          pagination={tripResult.waybills.length > 20 ? { defaultPageSize: 20, showSizeChanger: false } : false} columns={[
            { title: "原运单", key: "record", render: (_, value) => <DataTableText primary={value.id} secondary={`记录版本 ${value.revision}`} /> },
            { title: "本次记录状态", key: "state", render: (_, value) => waybillStates[value.state] },
            { title: "操作", key: "actions", render: (_, value) => <Button disabled={receiptNavigationDisabled} onClick={() => openRecordedWaybill(value.id)}>
              {tripResult.state === "arrived" ? "查看本单下一步" : "查看原运单"}</Button> },
          ]} />}
      </ListSection> : <TripWaybills key={enterpriseId + ":" + record.value.id} enterpriseId={enterpriseId} trip={record.value} disabled={sourceNavigationDisabled} />)}
      {currentSource && record?.kind === "waybill" && !record.value.reverseExecution && ["arrived", "handover", "completed"].includes(record.value.state)
        && <WaybillHandoverResults bill={record.value} enterpriseId={enterpriseId} sourceKey={detailKey} navigationDisabled={sourceNavigationDisabled} />}
      {kind === "waybill" && <ListSection title="本运单承运原始单据"><QueryState loading={documents.isPending} error={documents.error} onRetry={() => documents.refetch({ throwOnError: true })}>
        <Table rowKey="id" pagination={false} dataSource={documents.data?.rows ?? []} columns={[{ title: "原单号", dataIndex: "number" }, { title: "类型", dataIndex: "documentType", render: value => documentTypes[value as keyof typeof documentTypes] },
          { title: "真实签发方", dataIndex: "issuer" }, { title: "本单分配", key: "cargo", render: (_, value) => value.allocations.flatMap(value => value.cargo).map(line => `${line.quantity} ${transportUnit(line.unit)}`).join("、") }]} />
      </QueryState></ListSection>}
      {!operation.receipt && (revisionChanged || Object.keys(available).length > 0) && <ListSection title="本次办理">{!revisionChanged && <Select aria-label="运输动作" disabled={disabled || editor.dirty} value={action} options={options(available)} onChange={next => {
        if (!record || disabled || editor.dirty || !available[next]) return;
        setSelection({ action: next, revision: record.value.revision }); form.resetFields(); capacityBasis.current = undefined;
        form.setFieldsValue(next === "load" && record.kind === "waybill" ? blankWaybillLoadFields(record.value)
          : next === "assign" ? { allocations: [], capacities: [], railWagonIds: [] } : {}); editor.markClean();
      }} />}
        {action === "finish" && <QueryState loading={finishCheck.isPending} error={finishCheck.error} onRetry={() => finishCheck.refetch({ throwOnError: true })}>
          {!finishCheck.error && finishCheck.data && (finishCheck.data.pending.length
            ? <Alert type="warning" title="本趟还有未结束运单" description={finishCheck.data.pending.slice(0, 5)
              .map(bill => bill.number + " · " + waybillStates[bill.state]).join("、") + "。请先完成卸货交接或核对取消结果。"} />
            : <Alert type="info" title={finishCheck.data.more ? "仅核对前 100 份运单，提交时将核对全部运单" : "结束趟次将释放本趟占用的资源"} />)}
        </QueryState>}
        {action && <>{noteField(["evidence"], "办理依据", disabled || finishBlocked)}
          {["load", "unload", "depart", "arrive"].includes(action) && <><OccurrenceFields disabled={disabled} />{dateField(["occurrence", "occurredAt"], "实际发生时间", disabled)}</>}
          {action === "assign" && <><Form.Item name="tripId" label="已预留资源的趟次" rules={[{ required: true }]}><WaybillRecordChoice enterpriseId={enterpriseId} kind="trip" state="scheduled" mode={record?.kind === "waybill" ? record.value.mode : undefined} disabled={disabled}
            onChange={() => { capacityBasis.current = undefined; form.setFieldValue("capacities", []);
              form.setFieldValue("railWagonIds", []); form.setFieldValue("boxCarriers", {});
              if (bulk) form.setFieldValue("railwayAllocationOperationId", undefined); }} /></Form.Item>
            {tripId && <QueryState loading={assignmentTrip.isPending || assignmentTrip.isFetching} error={assignmentTrip.error}
              onRetry={() => assignmentTrip.refetch({ throwOnError: true })}>{null}</QueryState>}
            <Form.Item name="bookingId" label={bulk ? "本次原大宗请车" : "复用本客户已确认班期预订（可选）"} rules={[{ required: bulk }]}
              extra="实际运单承接原确认份额；铁路分批配车只使用本批余量。"><WaybillRecordChoice enterpriseId={enterpriseId} kind="booking" state="confirmed" mode={record?.kind === "waybill" ? record.value.mode : undefined} disabled={disabled}
                selectable={candidate => candidate.kind === "booking" && (bulk ? Boolean(candidate.value.railwayRequest && record?.kind === "waybill"
                  && candidate.value.railwayRequest.source.orderId === record.value.orderId && candidate.value.railwayRequest.source.flowId === record.value.flowId) : !candidate.value.railwayRequest)}
                onChange={() => { form.setFieldValue("allocations", []); form.setFieldValue("railwayAllocationOperationId", undefined); if (bulk) form.setFieldValue("railWagonIds", []); }} /></Form.Item>
            {bulk && <><QueryState loading={Boolean(bookingId && railway.isPending)} error={railway.error} onRetry={() => railway.refetch({ throwOnError: true })}>{null}</QueryState>
              <Form.Item name="railwayAllocationOperationId" label="本次真实配车批复" rules={[{ required: true }]}
                extra={selectedRailwayRequest && selectedTrip && !railBatches.length ? (selectedRailwayRequest.bookingState === "confirmed"
                  ? "本请车没有匹配本趟次班期和装车时段的批复。" : "请先核对原请车结果及当前可配载状态。") : undefined}>
                <Select disabled={disabled || !railBatches.length} options={railBatches.map(value => ({ value: value.operationId,
                  label: `${value.allocationReference} · ${value.wagonType} · 批复${value.confirmedWagons}辆` }))}
                  onChange={() => form.setFieldValue("railWagonIds", [])} /></Form.Item>
              <Form.Item name="railWagonIds" label="本实际运单使用的车皮" rules={[{ required: true }]}><Select mode="multiple" disabled={disabled || !railAssignment || !selectedRailBatch}
                options={railAssignment?.wagons.map(value => ({ value: value.id, label: selectedCapacity?.rows.find(row => row.target.id === value.id)?.title ?? "原车皮" })) ?? []} /></Form.Item></>}
            {chooseBoxWagons && <Form.Item name="railWagonIds" label="本运单实际使用的车皮" rules={[{ required: true }]}>
              <Select mode="multiple" disabled={disabled} options={railAssignment?.wagons.map(value => ({ value: value.id,
                label: selectedCapacity?.rows.find(row => row.target.id === value.id)?.title ?? "原车皮" })) ?? []} />
            </Form.Item>}
            <QueryState loading={cargo.isPending && (!bulk || selectedRailwayRequest?.bookingState === "confirmed")} error={cargo.error}
              onRetry={() => cargo.refetch({ throwOnError: true })}>{null}</QueryState>
            <Form.List name="allocations">{(fields, { add, remove }) => <>{fields.map(field => <FormSection key={field.key} title={`实际货物领用 ${field.name + 1}`}>
              <Form.Item name={[field.name, "positionId"]} label="起点实存" rules={[{ required: true }]}><Select disabled={disabled || !cargo.data || Boolean(cargo.error)} options={cargo.data?.rows.map(value => ({ value: value.positionId, label: `${value.title} · 批次 ${value.batchId} · 可用 ${value.available} ${value.unit}` }))} /></Form.Item>
              {quantityField([field.name, "quantity"], "本次领用量", disabled)}<Button disabled={disabled} onClick={() => remove(field.name)}>移除此领用</Button>
            </FormSection>)}<Button disabled={disabled || !cargo.data || fields.length >= 100} onClick={() => add({ positionId: undefined, quantity: null })}>添加领用位置</Button></>}</Form.List>
            {selectedTrip && <QueryState loading={capacities.isPending || capacities.isFetching} error={capacities.error}
              onRetry={async () => {
                const current = await assignmentTrip.refetch({ throwOnError: true });
                if (current.data?.id === selectedTrip.id && current.data.revision === selectedTrip.revision)
                  await client.invalidateQueries({ queryKey: capacityKey, exact: true }, { throwOnError: true });
              }}>{null}</QueryState>}
            {needsBoxes && !boxSourcesReady && !cargo.isFetching && <Alert type="warning" title="缺少完整的原箱TEU来源" description="请先核对本运单选箱及仍有效的装箱记录。" />}
            {needsBoxes && boxSourcesReady && <FormSection title="实际箱位">
              {boxes?.map(box => boxCarriers.length > 1
                ? <Form.Item key={box.container.id} name={["boxCarriers", box.container.id]} label={`${box.label} · ${box.teu} TEU`} rules={[{ required: true }]}>
                  <Select disabled={disabled} options={boxCarriers.map(row => ({ value: row.target.id, label: row.title }))} />
                </Form.Item> : <p key={box.container.id}>{box.label} · {box.teu} TEU · {boxCarriers[0]?.title ?? "未选承载资源"}</p>)}
            </FormSection>}
            {selectedCapacity && nextCapacityBasis && <Form.List name="capacities">{fields => <>{fields.map(field => { const item = form.getFieldValue(["capacities", field.name]), target = selectedCapacity.rows.find(value => value.target.id === item?.target?.id), dimension = target?.dimensions.find(value => value.unit === item.unit);
              return <FormSection key={field.key} title={`${target?.title ?? "原资源"} · ${unitLabels[item?.unit as keyof typeof unitLabels] ?? "容量"}`}>
                {dimension && <p>原确认 {dimension.confirmed ?? "未知"}，已有占用 {dimension.occupied}</p>}
                {item?.unit === "teu" ? <p>由所选原箱计算；同趟同箱不重复占用。</p> : quantityField([field.name, "quantity"], "本运单占用量", disabled)}
              </FormSection>; })}</>}</Form.List>}</>}
          {action === "load" && record?.kind === "waybill" && <Form.List name="measurements">{fields => <>{fields.map(field => {
            const lineId = form.getFieldValue(["measurements", field.name, "lineId"]);
            const cargoLine = record.value.cargo.find(value => value.lineId === lineId);
            return <FormSection key={field.key} title={`装载计量 · ${cargoLine?.title ?? `货物行 ${field.name + 1}`}`}>
              {cargoLine && <p>原配载净重：{cargoLine.weightTonnes === null ? "未确认" : `${cargoLine.weightTonnes} 吨`}；原配载体积：{cargoLine.volumeM3 === null ? "未设" : `${cargoLine.volumeM3} 立方米`}。</p>}
              <Form.Item name={[field.name, "measurement", "weightUnit"]} label="重量单位" rules={[{ required: true }]}><Select disabled={disabled} options={options({ kg: "千克", tonne: "吨" })} /></Form.Item>
              {quantityField([field.name, "measurement", "gross"], "毛重", disabled)}{quantityField([field.name, "measurement", "tare"], "皮重", disabled)}
              {loadQuantityField([field.name, "measurement", "net"], "实测净重", disabled, true)}
              {loadQuantityField([field.name, "measurement", "volumeM3"], "实测体积（立方米）", disabled, !!cargoLine && cargoLine.volumeM3 !== null)}
              {dateField([field.name, "measurement", "measuredAt"], "实际计量时间", disabled)}{textField([field.name, "measurement", "source"], "计量来源", 160, disabled)}{textField([field.name, "measurement", "externalReference"], "原计量凭证号", 160, disabled)}{noteField([field.name, "measurement", "evidence"], "计量依据", disabled)}
            </FormSection>;
          })}</>}</Form.List>}
        </>}
      </ListSection>}
    </RecordDetailLayout>
  </Form>;
}
