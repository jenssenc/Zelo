/** 普通铁路请车列表、建立与办理；沿原执行任务读取来源，原结果未知时保留原号与表单，不自动重发。 */
import { useDispatchAccess } from "./shared";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Alert, Button, CoreList, CorePage, DataTableText, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { WaybillExecutionTaskSchema } from "../../src/waybills/contracts";
import { CreateRailRequest, RailwayExecution, RailwayPreparationView, RailwayRequestView, RailwayRequestsPage as RailwayRequestsPageSchema,
  type RailwayRequestAction } from "../../src/waybills/rail-requests/contracts";
import type { z } from "zod";
import { dateField, destination, options, permit, textField, useWaybillsNavigation, WaybillFeedback } from "./shared";
import { RailwayActionFields, RailwayGoodsFields, railwayCommand, railwayGoodsLines, readRailwayRequestAfterReceipt } from "./railway-request-forms";
import { RailwayRequestFacts, railwayActions, railwayPhases } from "./railway-request-facts";
import { useRailwayRequestOperation } from "./railway-request-operations";
import { railwayExecutionOrigin } from "./railway-execution-origin";

type Values = Record<string, unknown>;
type Task = z.infer<typeof WaybillExecutionTaskSchema>;
export function RailwayRequestsPage() {
  const { params, navigate } = useWaybillsNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(),
    [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), key = [...queryKey, "railway-requests", enterpriseId, offset, limit];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => RailwayRequestsPageSchema.parse(await request(`/enterprises/${enterpriseId}/railway-requests`, { signal, params: { offset, limit } })) });
  return <CorePage summary="从已获权的铁路承运任务建立请车；实货、提报、配车与实际运单分别保留。" actions={[
    { id: "back", kind: "navigate", label: "运单与调度", slot: "navigation", to: destination("waybills-enterprise", { enterpriseId }) }
  ]}><CoreList<z.infer<typeof RailwayRequestsPageSchema>["rows"][number]> query={query} queryKey={key} rowKey="bookingId"
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "原请车", key: "number", render: (_, value) => <DataTableText primary={value.number} secondary={`原修订 ${value.revision}`} /> },
      { title: "进度", key: "phase", render: (_, value) => railwayPhases[value.phase] },
      { title: "操作", key: "actions", render: (_, value) => <Button onClick={() => navigate("railway-request-detail", { enterpriseId, bookingId: value.bookingId })}>查看原请车</Button> }
    ]} /></CorePage>;
}
function executionFor(task: Task | undefined, flowId: string | undefined) {
  const flow = task?.flows.find(value => value.id === flowId);
  if (!task || !flow || !task.orderRevision || !task.planVersion || task.segment.mode !== "rail") return undefined;
  if ("reverseExecution" in flow) return RailwayExecution.parse({ kind: "reverse", orderRevision: task.orderRevision, reference: flow.reverseExecution });
  if (flow.projectExecution) return RailwayExecution.parse({ kind: "project", orderRevision: task.orderRevision, reference: flow.projectExecution });
  if (!task.commissionId || !task.commissionVersion) return undefined;
  return RailwayExecution.parse({ kind: "commission", orderId: task.orderId, orderRevision: task.orderRevision, commissionId: task.commissionId,
    commissionVersion: task.commissionVersion, planId: task.planId, planVersion: task.planVersion, flowId });
}
export function RailwayRequestCreatePage() {
  const { params } = useWaybillsNavigation(); return <RailwayRequestCreate key={JSON.stringify(params)} />;
}
function RailwayRequestCreate() {
  const { params, can } = useWaybillsNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(),
    flowId = Form.useWatch("flowId", form) as string | undefined, reverse = Boolean(params.reversePlanId), direct = !reverse && Boolean(params.orderId);
  const sourceKey = JSON.stringify([params.commissionId, params.orderId, params.planId, params.reversePlanId, params.segmentId]), operation = useRailwayRequestOperation(enterpriseId, undefined, sourceKey);
  const task = useQuery({ queryKey: [...queryKey, "railway-create-task", enterpriseId, sourceKey], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = WaybillExecutionTaskSchema.parse(await request(reverse ? `/enterprises/${enterpriseId}/reverse-transport-tasks/${params.reversePlanId}`
      : direct ? `/enterprises/${enterpriseId}/transport-contract-tasks/${params.orderId}` : `/enterprises/${enterpriseId}/transport-tasks/${params.commissionId}`,
    { signal, ...(reverse ? { params: { segmentId: params.segmentId, ...(params.commissionId ? { commissionId: params.commissionId } : {}) } }
      : direct ? { params: { planId: params.planId, segmentId: params.segmentId } } : {}) }));
    if (value.enterpriseId !== enterpriseId || value.segment.mode !== "rail") throw new Error("请从本企业已获权铁路承运任务建立请车"); return value;
  } });
  const execution = executionFor(task.data, flowId), source = useQuery({ queryKey: [...queryKey, "railway-create-source", enterpriseId, JSON.stringify(execution)], enabled: Boolean(execution),
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const value = RailwayPreparationView.parse(await request(`/enterprises/${enterpriseId}/railway-request-sources`, { method: "post", data: execution, signal }));
      if (value.source.operatorEnterpriseId !== enterpriseId || value.source.orderId !== task.data?.orderId || value.source.flowId !== flowId || value.source.planId !== task.data.planId)
        throw new Error("请车来源与原任务不符"); return value;
    } });
  const access = useDispatchAccess(enterpriseId);
  const unavailable = !access.allowed || !task.data || Boolean(task.error) || task.isFetching || !execution || !source.data || Boolean(source.error) || source.isFetching
    || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("waybills:manage"), disabled: unavailable, onSave: async () => {
    if (unavailable || !source.data || !execution) throw new Error("请先核原铁路任务及起点实货");
    const values = form.getFieldsValue(true), lines = railwayGoodsLines(source.data.goodsOptions, values.lines);
    const command = CreateRailRequest.parse({ operationId: crypto.randomUUID(), expectedRevision: 0, execution, number: values.number, occurredAt: values.occurredAt,
      contactName: values.contactName, contactPhone: values.contactPhone, evidence: values.evidence, lines });
    return operation.executeRailway("create_rail_request", command);
  } });
  const disabled = unavailable || editor.busy || !can("waybills:manage"), actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: "原请车列表", slot: "navigation", to: destination("railway-requests", { enterpriseId }) }
  ];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原建立结果", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看原请车", to: destination("railway-request-detail", { enterpriseId, bookingId: operation.receipt.records[0].id }) });
  else actions.push({ id: "create", kind: "command", label: "核对到场并建立请车", permissions: permit("waybills:manage"), disabled, emphasis: "primary",
    confirmation: "确认原起点、本批实货及到场时间？本次建立请车记录，尚未提报95306或取得配车。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> actions={actions}><WaybillFeedback operation={operation} error={editor.error} />
      <QueryState loading={task.isPending} error={task.error} onRetry={() => task.refetch({ throwOnError: true })}>{task.data && <ListSection title="原铁路承运任务"><RecordFacts items={[
        { key: "order", label: "合同", value: task.data.orderNumber }, { key: "segment", label: "铁路段", value: task.data.segment.title }
      ]} /><Form.Item name="flowId" label="本次原批次流" rules={[{ required: true }]}><Select disabled={editor.dirty || operation.busy || operation.unknown || Boolean(operation.receipt)}
        options={task.data.flows.map(value => ({ value: value.id, label: `${value.title} · ${value.cargo.map(line => `${line.quantity} ${line.unit}`).join("、")}` }))} /></Form.Item></ListSection>}</QueryState>
      {execution && <QueryState loading={source.isPending} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>{null}</QueryState>}
      {source.data?.reasons.length ? <Alert type="info" title="原实货待核" description={source.data.reasons.join("；")} /> : null}
      <FormSection title="本次请车资料">{textField(["number"], "本企业请车编号", 160, disabled)}{dateField(["occurredAt"], "原实货到场时间", disabled)}
        {textField(["contactName"], "现场联系人", 160, disabled)}{textField(["contactPhone"], "联系电话", 40, disabled)}{textField(["evidence"], "原到场及保管依据", 2000, disabled)}</FormSection>
      <ListSection title="本次核对的原实货"><RailwayGoodsFields rows={source.data?.goodsOptions ?? []} disabled={disabled} /></ListSection>
    </CorePage></Form>;
}
export function RailwayRequestDetailPage({ bookingId }: { bookingId?: string } = {}) {
  const { params } = useWaybillsNavigation(); return <RailwayRequestDetail key={`${params.enterpriseId}:${bookingId ?? params.bookingId ?? params.recordId}`} bookingId={bookingId ?? params.bookingId ?? params.recordId} />;
}
function RailwayRequestDetail({ bookingId }: { bookingId: string }) {
  const { params, can, navigate } = useWaybillsNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), session = useCoreSession(), [form] = Form.useForm<Values>(),
    [action, setAction] = useState<RailwayRequestAction | undefined>(), [basis, setBasis] = useState<string>(), operation = useRailwayRequestOperation(enterpriseId, bookingId);
  const client = useQueryClient(), detailKey = [...queryKey, "railway-request-detail", enterpriseId, bookingId];
  const query = useQuery({ queryKey: detailKey, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = RailwayRequestView.parse(await request(`/enterprises/${enterpriseId}/railway-requests/${bookingId}`, { signal }));
    if (value.bookingId !== bookingId || value.request?.source.operatorEnterpriseId !== enterpriseId) throw new Error("原请车范围不符"); return value;
  } });
  const value = query.isSuccess && query.fetchStatus === "idle" && !query.isPlaceholderData ? query.data : undefined,
    currentBasis = value ? JSON.stringify([queryKey, session.data?.tenantId, session.data?.subjectId, enterpriseId, bookingId, value.revision]) : undefined,
    changed = Boolean(action && basis !== currentBasis), available: Partial<Record<RailwayRequestAction, string>> = {};
  const { allowed } = useDispatchAccess(enterpriseId);
  if (allowed && value?.request && can("waybills:manage")) {
    if (!value.request.submission) { available.record_rail_arrival = railwayActions.record_rail_arrival; available.record_rail_plan = railwayActions.record_rail_plan;
      if (value.request.internalPlan) available.submit_rail_request = railwayActions.submit_rail_request;
    } else { available.observe_rail_request = railwayActions.observe_rail_request;
      if (!["rejected", "cancelled", "cancel_requested"].includes(value.bookingState)) { available.record_rail_allocation = railwayActions.record_rail_allocation; available.request_rail_cancellation = railwayActions.request_rail_cancellation; }
      if (["rejected", "cancelled"].includes(value.phase) && value.bookingState === "unknown" && !value.request.assignments.some(item => item.state === "allocated")) available.release_rail_request = railwayActions.release_rail_request;
    }
  }
  if (allowed && value?.request?.assignments.some(item => item.state === "allocated") && can("waybills:execute")) available.record_rail_loading = railwayActions.record_rail_loading;
  const permission = action === "record_rail_loading" ? "waybills:execute" : "waybills:manage", unavailable = !value || Boolean(query.error) || query.isFetching
    || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt), editor = useCoreForm({ form, permissions: permit(permission), disabled: unavailable || changed, onSave: async () => {
      const latest = client.getQueryState(detailKey);
      if (!value || !action || !available[action] || unavailable || changed || !session.isCurrent("multimodal") || !can(permission)
        || latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== value)
        throw new Error("原请车版本或当前权限已变化，请保留输入，清除后重读并重新核对");
      return operation.executeRailway(action, railwayCommand(action, value, form.getFieldsValue(true), crypto.randomUUID()));
    } });
  const back = params.sourceCapacityId ? destination("waybills-detail", { enterpriseId, kind: "capacity", recordId: params.sourceCapacityId })
    : destination("railway-requests", { enterpriseId });
  const disabled = unavailable || changed || editor.busy || !can(permission), actions: CoreAdminPageAction<Values>[] = [
    { id: "back", kind: "navigate", label: params.sourceCapacityId ? "返回资源占用" : "返回请车列表", slot: "navigation", to: back }
  ];
  const origin = value && railwayExecutionOrigin(value, enterpriseId, session.data?.tenantId);
  const canOpenOrigin = () => !!origin && !unavailable && !editor.busy && !editor.dirty && query.isSuccess && !query.isPlaceholderData
    && query.fetchStatus === "idle" && session.isCurrent("multimodal") && can("plans:read") && can("waybills:read");
  if (origin) actions.push({ id: "execution-origin", kind: "command", label: origin.label, slot: "navigation",
    permissions: [...permit("plans:read"), ...permit("waybills:read")], disabled: !canOpenOrigin(), execute: async () => {
      const latest = client.getQueryState(detailKey);
      if (!canOpenOrigin() || latest?.status !== "success" || latest.fetchStatus !== "idle" || latest.data !== value)
        throw new Error("请先核对当前请车与原办理结果，再读取原执行来源");
      navigate(origin.pageId, origin.params);
    } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原办理", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "reload", kind: "command", label: "读取当前版本", permissions: permit("waybills:read"),
    disabled: query.isFetching || operation.busy || !operation.ready || !session.isCurrent("multimodal"), execute: async () => {
      const receipt = operation.receipt, tenantId = session.data?.tenantId;
      const current = () => session.isCurrent("multimodal") && can("waybills:read") && session.data?.tenantId === tenantId;
      if (!receipt || !tenantId || !current()) throw new Error("请在原会话与企业范围核对办理收据");
      const refreshed = await query.refetch({ throwOnError: true });
      if (!current() || !refreshed.isSuccess || refreshed.error || refreshed.isPlaceholderData || refreshed.fetchStatus !== "idle")
        throw new Error("当前原请车尚未核定，请保留原收据继续读取");
      readRailwayRequestAfterReceipt(refreshed.data, receipt, { tenantId, enterpriseId, bookingId });
      operation.prepareNext(); form.resetFields(); setAction(undefined); setBasis(undefined); editor.markClean();
    } });
  else if (action && available[action]) actions.push({ id: "execute", kind: "command", label: available[action]!, permissions: permit(permission), disabled, emphasis: "primary",
    confirmation: "确认按同一原申请、批次及真实凭证办理？配车不代替实装，未知结果和取消请求继续保留原责任与预留。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  if (!operation.unknown && !operation.receipt && (action || editor.dirty)) actions.push({ id: "clear-draft", kind: "command", label: "清除本次输入",
    disabled: operation.busy || editor.busy || !operation.ready, confirmation: "清除尚未提交的本次请车输入？原已记录事实保持不变。", execute: async () => {
      if (operation.unknown || operation.receipt || operation.busy || editor.busy || !operation.ready || !session.isCurrent("multimodal"))
        throw new Error("当前办理尚未核清，不能清除原输入");
      form.resetFields(); setAction(undefined); setBasis(undefined); editor.markClean();
    } });
  if (!operation.unknown && !operation.receipt) actions.push({ id: "refresh-original", kind: "command", label: "重读原请车", permissions: permit("waybills:read"),
    disabled: editor.dirty || editor.busy || operation.busy || !operation.ready || query.isFetching || !session.isCurrent("multimodal"), execute: async () => {
      if (editor.dirty || editor.busy || operation.busy || operation.unknown || operation.receipt || !operation.ready
        || !session.isCurrent("multimodal") || !can("waybills:read")) throw new Error("请先保留并清除未提交输入，再重读原请车");
      return query.refetch({ throwOnError: true });
    } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title={value?.number ?? "原铁路请车"} status={value ? railwayPhases[value.phase] : undefined} onBack={() => navigate(back.pageId, back.params)}
      header={<CorePage<Values> actions={actions}>{null}</CorePage>}><WaybillFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <>
        {value.reasons.length > 0 && <Alert type="warning" title="原事项待处理" description={value.reasons.join("；")} />}<RailwayRequestFacts view={value} />
      </>}</QueryState>
      {action && value && changed && <Alert type="warning" title="原请车版本已变化" description="本次输入仍保留。请核对原变更，清除本次输入后重读并重新选择办理动作。" />}
      {!operation.receipt && Object.keys(available).length > 0 && <ListSection title="本次办理"><Select aria-label="请车动作" disabled={unavailable || editor.busy || editor.dirty} value={action} options={options(available as Record<string, string>)}
        onChange={next => { const selected = next as RailwayRequestAction;
          if (unavailable || editor.busy || editor.dirty || !value || !available[selected] || !session.isCurrent("multimodal")) return;
          setAction(selected); setBasis(currentBasis); form.resetFields(); form.setFieldsValue({ provider: "95306", reference: value.request?.submission?.reference,
          ...(selected === "record_rail_allocation" ? { capacities: [] } : selected === "record_rail_arrival" ? { lines: [] } : {}) }); editor.markClean(); }} />
        {value && action && <RailwayActionFields enterpriseId={enterpriseId} view={value} action={action} disabled={disabled} />}
      </ListSection>}
    </RecordDetailLayout></Form>;
}
