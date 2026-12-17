/** 仅消费原Core会话/HTTP/缓存及已注册页面，浏览器不创建服务身份或推断经营权限。 */
import { useRef, useState } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { Alert, Button, Input, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { ActionButton, Table } from "@rental-os/platform-admin/ui";
import { Id } from "../../../../src/enterprise-contracts";
import { LogisticsAnchorRequest, LogisticsCatalog, LogisticsChoice, LogisticsChoices, type LogisticsAnchor, type LogisticsBusinessResult, type LogisticsField, type LogisticsRecord, type LogisticsWindow } from "../../../../src/integrations/carrier-logistics/contracts";
import { useCarrierNavigation } from "../shared";
export { destination, permit, useCarrierNavigation } from "../shared";
export const logisticsPath = (enterpriseId: string, connectionId: string) => `/enterprises/${Id.parse(enterpriseId)}/carrier-connections/${Id.parse(connectionId)}/logistics`;
export const kindLabels = { plan: "运输计划", commission: "真实委托", waybill: "运单执行", handover: "双边交接", stay: "场站存储", task: "站内作业", position: "货物位置", movement: "货物移动", binding: "装拆箱", tracking: "货物轨迹", railway_booking: "铁路大宗请车" };
export const familyLabels = { plans: "合同计划／委托", project_plans: "项目计划／货物", waybills: "运单与趟次", handovers: "交接与场站", containers: "箱货与轨迹" };
const businessLabels: Record<LogisticsBusinessResult["state"], string> = { pending_approval: "等待原批准", accepted: "业务已受理", completed: "业务已完成", rejected: "业务已拒绝", unknown: "结果待核", needs_review: "业务待核", unavailable: "原结果不可用" };
const nextLabels: Record<LogisticsBusinessResult["next"], string> = { read_original: "查询原结果", correct_input: "回原业务核对并修正材料", original_approval: "回原审批办理", manual_review: "回原业务人工核对", none: "原收据无后续办理要求" };
/** 展示词遵循原领域页面；保留原字段和状态码，不从数量、时间或技术结果推断业务状态。 */
const factLabels: Record<LogisticsField, string> = {
  state: "原对象状态", number: "原编号", order_id: "合同号", project_id: "项目号", plan_id: "计划号", plan_version: "计划版本",
  commission_id: "委托号", commission_version: "委托版本", segment_id: "运输段号", flow_id: "原货流号", trip_id: "趟次号", waybill_id: "运单号",
  station_id: "场站号", source_id: "原来源号", source_revision: "原来源修订", line_id: "原货物行号", quantity: "原数量", unit: "单位", process: "作业类型",
  occurred_at: "实际发生时间", received_at: "原接收时间", updated_at: "原更新时间", from_at: "开始时间", until_at: "结束时间",
  departed_at: "实际发运时间", arrived_at: "实际到达时间", provider: "原提供方", event_id: "原事件号", quality: "来源质量", source_method: "来源方式",
  latitude: "纬度", longitude: "经度", coordinate_system: "坐标系", booking_id: "原预订或请车号", offer_version: "原运力答复版本",
  accepted_offer_version: "已接受答复版本", offered_at: "原运力答复时间", offer_valid_until: "原运力答复效期", customer_decision: "原客户决定",
  customer_decided_at: "原客户决定时间", external_status: "原外部状态", external_reference: "原外部凭据号", recorded_at: "原登记时间",
  issued_at: "原签发时间", document_type: "原单证类型", parent_document_id: "原主单证号", mode: "运输方式", observed_at: "原观测时间",
  departure_at: "计划发运时间", arrival_at: "计划到达时间", released_at: "原释放时间", window: "原持久窗口", result: "原结果说明"
};
const planStateLabels: Record<string, string> = { draft: "草稿", confirmed: "已确认", superseded: "历史计划", recorded: "已登记", reserved: "有效预留", released: "已解除", consumed: "已转装载", frozen: "已隔离",
  pending: "待对方接受", accepted: "已接受", rejected: "已拒绝", change_requested: "对方建议变更", cancel_pending: "取消待确认", cancelled: "已取消" };
const waybillStateLabels: Record<string, string> = { draft: "待安排", planned: "待装载", loaded: "已装载待发", departed: "已发运", arrived: "到达待交接", handover: "交接中", completed: "已结束",
  cancelled: "已取消", deleted: "已删除草稿", scheduled: "已安排资源", recorded: "已登记", reserved: "有效预留", occupied: "实际占用", released: "已释放",
  submitted: "待受理", offered: "待客户确认", accepted: "客户已接受", pending_external: "外部处理中", unknown: "外部结果未知", confirmed: "已确认份额", rejected: "已拒绝", cancel_requested: "待核原取消", allocated: "已转运单" };
const handoverStateLabels: Record<string, string> = { draft: "草稿", submitted: "待接收方确认", confirmed: "已确认实收", rejected: "已拒绝", withdrawn: "已撤回", correction_requested: "待确认更正", reversed: "已反向更正",
  recorded: "已记录", active: "已启用", suspended: "已停用", reserved: "已预留", received: "已实收占用", released: "已释放", scheduled: "已排程", accepted: "已接单", running: "作业中", paused: "已暂停", completed: "已完成", cancelled: "已取消" };
const factStates: Record<string, { labels: Record<string, string>; allowed: readonly string[] }> = {
  plan: { labels: planStateLabels, allowed: ["draft", "confirmed", "superseded"] },
  commission: { labels: planStateLabels, allowed: ["draft", "pending", "accepted", "rejected", "change_requested", "cancel_pending", "cancelled"] },
  waybill: { labels: waybillStateLabels, allowed: ["draft", "planned", "loaded", "departed", "arrived", "handover", "completed", "cancelled", "deleted"] },
  trip: { labels: waybillStateLabels, allowed: ["draft", "scheduled", "departed", "arrived", "completed", "cancelled"] },
  booking: { labels: waybillStateLabels, allowed: ["submitted", "offered", "accepted", "pending_external", "unknown", "confirmed", "rejected", "cancel_requested", "cancelled", "allocated"] },
  capacity: { labels: waybillStateLabels, allowed: ["reserved", "occupied", "released"] }, document: { labels: waybillStateLabels, allowed: ["recorded"] },
  handover: { labels: handoverStateLabels, allowed: ["draft", "submitted", "confirmed", "rejected", "withdrawn", "correction_requested", "reversed"] },
  pickup_handover: { labels: handoverStateLabels, allowed: ["draft", "submitted", "confirmed", "rejected", "withdrawn", "correction_requested", "reversed"] },
  stay: { labels: handoverStateLabels, allowed: ["draft", "reserved", "received", "released"] },
  task: { labels: handoverStateLabels, allowed: ["draft", "scheduled", "accepted", "running", "paused", "completed", "cancelled"] }
};
export function logisticsFactLabel(field: string) {
  return Object.hasOwn(factLabels, field) ? `${factLabels[field as LogisticsField]}（${field}）` : field;
}
export function logisticsFactValue(type: string, field: string, value: LogisticsRecord["values"][string]) {
  if (value === null) return "未知／未发生";
  if (field !== "state" || typeof value !== "string") return String(value);
  const kind = ["plans.plan", "plans.plan.cargo", "project_plans.plan", "project_plans.plan.cargo"].includes(type) ? "plan" : originalTransportKind(type),
    source = kind ? factStates[kind] : undefined;
  return source?.allowed.includes(value) && Object.hasOwn(source.labels, value) ? `${source.labels[value]}（${value}）` : value;
}
export function LogisticsBusinessResultView({ label, value }: { label: string; value: LogisticsBusinessResult | null }) {
  if (!value) return <p>{label}：尚未取得原业务结果。</p>;
  return <><p>{label}：{businessLabels[value.state]}；原规则码：{value.code ?? "未提供"}；原处理要求：{nextLabels[value.next]}。</p>
    <p>原受理时间：{value.acceptedAt ?? "未取得"}；原完成时间：{value.completedAt ?? "未取得"}。</p></>;
}
export function useLogisticsCatalog(enterpriseId: string, connectionId: string) {
  const { request, queryKey } = useCoreRequest();
  return useQuery({ queryKey: [...queryKey, "carrier-logistics-catalog", enterpriseId, connectionId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const result = LogisticsCatalog.parse(await request(`${logisticsPath(enterpriseId, connectionId)}/catalog`, { signal }));
    if (result.connectionId !== connectionId) throw new Error("原连接目录不符"); return result;
  } });
}
/** 查询外壳在后台刷新时保留子内容；原办理入口只使用已经确认的当前读取。 */
export function confirmedLogisticsRead<Value>(query: Pick<UseQueryResult<Value>, "data" | "error" | "fetchStatus" | "isPlaceholderData" | "isSuccess">) {
  return query.isSuccess && !query.error && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined;
}
export function currentLogisticsAllows(catalog: ReturnType<typeof LogisticsCatalog.parse> | undefined, operation: string,
  request: { connectionRevision: number; fields: readonly LogisticsField[] }) {
  return Boolean(catalog && catalog.revision === request.connectionRevision
    && catalog.capabilities.some(value => value.operation === operation && request.fields.every(field => value.fields.includes(field))));
}
const logisticsAnchorKey = (anchor: LogisticsAnchor) => JSON.stringify([anchor.kind, anchor.id, anchor.revision]);
export function LogisticsAnchorSelect({ enterpriseId, connectionId, value, onChange, disabled = false, kind: fixedKind }: {
  enterpriseId: string; connectionId: string; kind?: LogisticsAnchor["kind"]; value?: LogisticsAnchor; onChange?: (value: LogisticsAnchor | undefined) => void; disabled?: boolean;
}) {
  const { request, queryKey } = useCoreRequest(), { can } = useCarrierNavigation(), queryClient = useQueryClient(), catalog = useLogisticsCatalog(enterpriseId, connectionId),
    [selectedKind, setKind] = useState<"sale" | "commission">(value?.kind ?? "sale"), [offset, setOffset] = useState(0), [referenceId, setReferenceId] = useState(""),
    [referenceInput, setReferenceInput] = useState<ReturnType<typeof LogisticsAnchorRequest.parse>>();
  const kind = fixedKind ?? selectedKind;
  const basis = (selected: LogisticsAnchor["kind"], id: string) => JSON.stringify([queryKey, enterpriseId, connectionId, selected, id.trim(), disabled]);
  const liveBasis = useRef(""); liveBasis.current = basis(kind, referenceId);
  const current = confirmedLogisticsRead(catalog), catalogKey = [...queryKey, "carrier-logistics-catalog", enterpriseId, connectionId];
  const referenceOptions = (input?: ReturnType<typeof LogisticsAnchorRequest.parse>) => ({
    queryKey: [...queryKey, "carrier-logistics-anchor", enterpriseId, connectionId, input], staleTime: 0, retry: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const query = LogisticsAnchorRequest.parse(input), result = LogisticsChoice.parse(await request(`${logisticsPath(enterpriseId, connectionId)}/anchor`, { method: "post", data: query, signal }));
      if (result.anchor.kind !== query.kind || result.anchor.id !== query.id) throw new Error("返回的原对象与本次查询不符"); return result;
    }
  });
  const reference = useQuery({ ...referenceOptions(referenceInput), enabled: false });
  const referenceData = !disabled && can("carrier-integrations:read") && current?.revision === referenceInput?.connectionRevision
    && referenceInput?.kind === kind && referenceInput.id === referenceId.trim() ? confirmedLogisticsRead(reference) : undefined;
  const assertReference = (input: ReturnType<typeof LogisticsAnchorRequest.parse>) => {
    const latest = queryClient.getQueryState(catalogKey);
    if (disabled || !can("carrier-integrations:read") || liveBasis.current !== basis(input.kind, input.id) || !current
      || current.revision !== input.connectionRevision || latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== current)
      throw new Error("当前连接、原号或读取范围已变化，请重新核定");
  };
  const adoptReference = () => {
    if (!referenceInput || !referenceData) throw new Error("请先核定准确的原对象");
    assertReference(referenceInput);
    const latest = queryClient.getQueryState(referenceOptions(referenceInput).queryKey);
    if (latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== referenceData) throw new Error("原对象依据已变化，请重新读取");
    onChange?.(referenceData.anchor);
  };
  const directoryKey = [...queryKey, "carrier-logistics-choices", enterpriseId, connectionId, kind, offset, current?.revision],
    directoryBasis = JSON.stringify([directoryKey, disabled]), liveDirectoryBasis = useRef("");
  liveDirectoryBasis.current = directoryBasis;
  const assertDirectory = () => {
    const latest = queryClient.getQueryState(catalogKey);
    if (disabled || !can("carrier-integrations:read") || !current || liveDirectoryBasis.current !== directoryBasis
      || latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== current)
      throw new Error("当前连接、合同关系或目录读取权限已变化，请重新读取");
  };
  const query = useQuery({ queryKey: directoryKey, enabled: !disabled && Boolean(current) && can("carrier-integrations:read"), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    assertDirectory();
    const result = LogisticsChoices.parse(await request(`${logisticsPath(enterpriseId, connectionId)}/choices`, { signal, params: { kind, offset, limit: 20 } }));
    assertDirectory();
    if (result.rows.some(row => row.anchor.kind !== kind)) throw new Error("原目录与本次合同关系不符"); return result;
  } });
  const data = !disabled && current && can("carrier-integrations:read") ? confirmedLogisticsRead(query) : undefined, selectedKey = value ? logisticsAnchorKey(value) : undefined;
  const assertDirectoryPage = () => {
    assertDirectory(); const latest = queryClient.getQueryState(directoryKey);
    if (!data || latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== data || query.isPlaceholderData)
      throw new Error("原合同目录已变化，请重新读取");
  };
  const choices: { value: string; label: string; disabled?: boolean }[] = (data?.rows ?? []).map(row => ({ value: logisticsAnchorKey(row.anchor), label: `${row.title} · r${row.anchor.revision}` }));
  if (referenceData && !choices.some(row => row.value === logisticsAnchorKey(referenceData.anchor)))
    choices.push({ value: logisticsAnchorKey(referenceData.anchor), label: `${referenceData.title} · r${referenceData.anchor.revision}` });
  // 目录当前修订不能替换或冒充已选原引用；不同修订须由操作者明确选择。
  if (value && !choices.some(row => row.value === selectedKey)) choices.push({ value: selectedKey!, label: `${value.id} · r${value.revision}（原引用，待核对）`, disabled: true });
  return <>{!fixedKind && <Select aria-label="合同关系" disabled={disabled} value={kind} options={[{ value: "sale", label: "本企业销售合同" }, { value: "commission", label: "本企业真实受托段" }]}
    onChange={next => { liveBasis.current = basis(next, ""); liveDirectoryBasis.current = ""; setKind(next); setOffset(0); setReferenceId(""); setReferenceInput(undefined); onChange?.(undefined); }} />}
    <Select aria-label="原合同或委托" value={selectedKey} disabled={disabled || !data || query.isFetching || Boolean(query.error)} options={choices} onChange={key => {
      assertDirectoryPage();
      const row = data?.rows.find(row => logisticsAnchorKey(row.anchor) === key);
      if (row) onChange?.(row.anchor);
      else if (referenceData && logisticsAnchorKey(referenceData.anchor) === key) adoptReference();
      else throw new Error("原目录已变化，请重新读取");
    }} />
    <ActionButton label="重读原对象目录" disabled={disabled || !current || !can("carrier-integrations:read") || query.isFetching} onAction={async () => {
      assertDirectory(); if (query.isFetching) throw new Error("当前原目录不可重读"); await query.refetch({ throwOnError: true }); assertDirectory();
    }} />
    <Input aria-label="准确原合同或委托号" value={referenceId} maxLength={64} disabled={disabled || catalog.isFetching} placeholder="目录未列出时，输入准确原对象号"
      onChange={event => { const id = event.target.value; liveBasis.current = basis(kind, id); setReferenceId(id); setReferenceInput(undefined); }} />
    <ActionButton label="按原号核定对象" disabled={disabled || !current || reference.isFetching || !referenceId.trim() || !can("carrier-integrations:read")} onAction={async () => {
      const input = LogisticsAnchorRequest.parse({ connectionRevision: current?.revision, kind, id: referenceId.trim() }); assertReference(input);
      setReferenceInput(input); await queryClient.fetchQuery(referenceOptions(input)); assertReference(input);
    }} />
    {referenceInput && <QueryState loading={reference.isPending || reference.isFetching} error={reference.error}>{referenceData && <>
      <p>已核定原对象 {referenceData.title} · {referenceData.anchor.id} · r{referenceData.anchor.revision}。采用只设置查询范围，不办理原业务。</p>
      <ActionButton label="采用此原对象" disabled={disabled || reference.isFetching} onAction={async () => adoptReference()} />
    </>}</QueryState>}
    {value && data?.rows.some(row => row.anchor.id === value.id && row.anchor.kind === value.kind && row.anchor.revision !== value.revision)
      && <p>当前目录已有不同修订；原选择仍为 r{value.revision}，请明确选择需采用的版本。</p>}
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{data && <>
      <p>{data.complete ? `当前获权共 ${data.total} 项` : "当前目录超过读取上限，目录不完整；可按准确原对象号单独核定，或从原业务页携引用进入。"}</p>
      <Button disabled={disabled || query.isFetching || offset === 0} onClick={() => { assertDirectoryPage(); liveDirectoryBasis.current = ""; setOffset(value => Math.max(0, value - 20)); }}>上一页</Button>
      <Button disabled={disabled || query.isFetching || data.rows.length < 20 || data.total !== null && offset + 20 >= data.total} onClick={() => { assertDirectoryPage(); liveDirectoryBasis.current = ""; setOffset(value => value + 20); }}>下一页</Button>
    </>}</QueryState></>;
}
export function LogisticsWindowSummary({ window }: { window: LogisticsWindow }) {
  const incomplete = window.reason === "booking_source_unavailable"
    ? "存在尚未核定原合同、委托或收据的铁路请车记录，请回原请车单核对；本窗口不提供完整总数或后续分页。"
    : window.reason === "tracking_source_not_connected" ? "原轨迹来源尚未接通，不能据此判断完整轨迹或切换主办。"
      : "请指定原对象或缩小历史窗口，不能据此切换主办。";
  return <Alert type={window.complete ? "info" : "warning"} title={window.complete ? "此持久窗口完整" : "此窗口尚不完整"}
    description={`截止 ${window.cutoffAt}；范围 ${window.from ?? "截止时当前版本"}；获权明细 ${window.total ?? "未知"}；水位 ${window.watermark ?? "未取得"}。${window.complete ? "不证明外部同步完成或原在途清零。" : incomplete}`} />;
}
type TransportEntry = { enterpriseId: string; anchor: LogisticsAnchor };
/** 原投影携领域前缀；明细行仍指向同一原对象，不能按任意类型后缀猜测办理入口。 */
function originalTransportKind(type: string) {
  switch (type) {
    case "commission": case "plans.commission": case "plans.commission.cargo": return "commission";
    case "waybill": case "waybills.waybill": case "waybills.waybill.cargo": return "waybill";
    case "trip": case "waybills.trip": return "trip";
    case "waybills.capacity": return "capacity";
    case "waybills.document": case "waybills.document.allocation": return "document";
    case "waybills.booking": case "waybills.booking.requested": case "waybills.booking.offered": case "waybills.booking.observation": return "booking";
    case "handovers.pickup_handover": return "pickup_handover";
    case "handovers.handover": case "handovers.handover.offered": case "handovers.handover.accepted": return "handover";
    case "handovers.stay": case "handovers.stay.reserved": case "handovers.stay.occupied": return "stay";
    case "handovers.task": case "handovers.task.scheduled": case "handovers.task.actual": return "task";
    default: return undefined;
  }
}
export function OriginalTransportButton({ row, scope }: { row: Pick<LogisticsRecord, "type" | "id">; scope: TransportEntry }) {
  const { can, navigate } = useCarrierNavigation(), id = Id.safeParse(row.id), { anchor, enterpriseId } = scope, kind = originalTransportKind(row.type);
  if (!id.success || !kind || !can("carrier-integrations:read")) return null;
  const open = (pageId: string, params: Record<string, string>, permission: string) => {
    if (!can("carrier-integrations:read") || !can(permission)) throw new Error("当前原业务读取权限已变化，请重新核对");
    navigate(pageId, params);
  };
  if (kind === "commission" && can("plans:read")) {
    if (anchor.kind === "commission") return row.id === anchor.id
      ? <Button onClick={() => open("transport-plans-received", { enterpriseId, recordId: id.data }, "plans:read")}>打开原委托</Button> : null;
    return <Button onClick={() => open("transport-plans-detail", { enterpriseId, kind: "commission", recordId: id.data }, "plans:read")}>打开原委托</Button>;
  }
  if (["pickup_handover", "handover", "stay", "task"].includes(kind) && can("handovers:read"))
    return <Button onClick={() => open("handovers-detail", { enterpriseId, kind, recordId: id.data }, "handovers:read")}>打开原交接与场站记录</Button>;
  if ((kind === "waybill" || kind === "trip" || kind === "capacity" || kind === "document" || kind === "booking") && can("waybills:read")) {
    const labels = { waybill: "打开原运单", trip: "打开原趟次", capacity: "打开原资源占用", document: "打开原承运单证", booking: "打开原预订" };
    return <Button onClick={() => open("waybills-detail", { enterpriseId, kind, recordId: id.data }, "waybills:read")}>{labels[kind]}</Button>;
  }
  return null;
}
export function LogisticsRecords({ rows, originalTransport }: { rows: LogisticsRecord[]; originalTransport?: TransportEntry }) {
  return <Table dataSource={rows.map((row, index) => ({ ...row, rowKey: `${row.type}:${row.id}:${row.revision}:${index}` }))} rowKey="rowKey" pagination={false} columns={[
    { title: "原对象", render: (_, row) => <>{row.type}<br />{row.id}</> }, { title: "原修订", dataIndex: "revision" },
    { title: "获权事实", render: (_, row) => <>{Object.entries(row.values).map(([key, value]) => <p key={key}>{logisticsFactLabel(key)}：{logisticsFactValue(row.type, key, value)}</p>)}</> },
    ...(originalTransport && rows.some(row => originalTransportKind(row.type))
      ? [{ title: "原业务", key: "actions", render: (_: unknown, row: LogisticsRecord) => <OriginalTransportButton row={row} scope={originalTransport} /> }]
      : [])
  ]} />;
}
