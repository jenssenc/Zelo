/** 原公共任务工作台中的业务准备、Task创建/续办与原结果；不建立聊天外壳或第二缓存。 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { corePageKey, resolveCorePageLocation, type CorePageLocation } from "@rental-os/core-contracts";
import { AiTaskWorkbench, type AiTaskDetailReader } from "@rental-os/rental-legacy-ai-admin/workbench";
import { Alert, Button, CorePage, CorePageActions, DataTableText, Form, Input, QueryState, Select,
  UnsavedChangesGuard, useCoreForm, useCorePageHost, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection, ListSection, RecordFacts, Table } from "@rental-os/platform-admin/ui";
import { CarrierScopePage, PreparationObservation, PrepareGoal, Selection, WorkEntry, type OperatorRole } from "../../ai/operator/contracts";
import { OperatorContext, OperatorCreation, OperatorContinueObservation, OperatorTaskPage, OperatorTaskView } from "../../ai/operator/wire";
import { useAssistantApi } from "./api";
import { EnterpriseBusinessEntry } from "../enterprise-workspace";
import type { Workplace } from "../../src/enterprise-workspace/contracts";
import { useAssistantOriginal } from "./original";
import { taskDetailPresentation, taskPresentation } from "./projection";
import { AssistantResult } from "./result";
import { AssistantProposals } from "./proposals";
import { OperatorDecisionReceipt } from "../../ai/operator/proposal-contracts";

type GoalForm = { goal: string; variant: string; from?: string; to?: string; region?: string; mode?: "road" | "rail" | "water" | "air"; enterpriseIds?: string; projectId?: string };
const titles = { carrier: "承运商业务助手", regulator: "政府监管助手", operator: "平台运营助手" };
const toolStates = { published: "已发布", unpublished: "未发布", not_connected: "未接入", denied: "当前无权限" };
function useNavigate() {
  const host = useCorePageHost();
  return (location: CorePageLocation) => {
    const page = host.pages.get(corePageKey(location.coreId, location.pageId));
    if (!page || !host.canAccess(location.coreId, page.definition.permissions)) throw new Error("原业务页面未登记或当前不可访问");
    host.navigate(resolveCorePageLocation(host.pages, location));
  };
}
export function CarrierAssistantHome() {
  return <EnterpriseBusinessEntry pageId="assistant-carrier-enterprise"
    render={(_,workplace)=><OperatorAssistantPage role="carrier" workplace={workplace}/>}>
    <PlatformCarrierSelection/>
  </EnterpriseBusinessEntry>;
}
function PlatformCarrierSelection() {
  const api = useAssistantApi(), navigate = useNavigate(), [offset, setOffset] = useState(0), limit = 20;
  const query = useQuery({ queryKey: [...api.queryKey, "assistant-carrier-enterprises", offset],
    queryFn: ({ signal }) => api.call("enterprises", { offset, limit }, CarrierScopePage, signal), retry: false });
  const busy = query.isPending || query.isFetching || Boolean(query.error), nextOffset = query.data?.nextOffset;
  return <CorePage title={titles.carrier} summary="选择企业后核对当前成员及岗位，再进入原任务。">
    <QueryState loading={false} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      <ListSection controls={<><Button disabled={busy || offset === 0} onClick={() => setOffset(Math.max(0, offset - limit))}>上一页</Button>
        <Button disabled={busy || nextOffset == null} onClick={() => { if (nextOffset != null) setOffset(nextOffset); }}>下一页</Button></>}>
        <Table<CarrierScopePage["rows"][number]> rowKey="enterpriseId" pagination={false} loading={busy} onRefresh={() => query.refetch()}
          dataSource={busy ? undefined : query.data?.rows} columns={[
            { key: "name", title: "企业", render: (_, row) => <DataTableText primary={row.title} secondary={row.memberRole} /> },
            { key: "open", title: "操作", render: (_, row) => <Button disabled={busy} onClick={() => navigate({ coreId: "multimodal", pageId: "assistant-carrier-enterprise", params: { enterpriseId: row.enterpriseId } })}>核对当前企业权限</Button> }
          ]} />
      </ListSection>
    </QueryState>
  </CorePage>;
}
export function OperatorAssistantPage({ role, initial, workplace }: { role: OperatorRole; initial?: Partial<PrepareGoal>; workplace?: Workplace }) {
  const host = useCorePageHost(), session = useCoreSession(), navigate = useNavigate(), api = useAssistantApi();
  const enterpriseId = role === "carrier" ? workplace?.enterpriseId ?? host.params?.enterpriseId : null;
  const selection = useMemo(() => Selection.parse({ role, enterpriseId }), [role, enterpriseId]);
  const original = useAssistantOriginal(selection), taskId = host.params?.taskId ?? null;
  const [form] = Form.useForm<GoalForm>();
  const [failure, setFailure] = useState(false), [cursors, setCursors] = useState<(string | undefined)[]>([undefined]), [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [sources, setSources] = useState<PrepareGoal["sources"]>(() => initial?.sources ?? []);
  const queryKey = [...api.queryKey, "operator-assistant", selection, workplace?.membershipRevision];
  const context = useQuery({ queryKey: [...queryKey, "context", refresh], queryFn: async ({ signal }) => {
    const result = await api.call("context", selection, OperatorContext, signal);
    const proof = result.scope;
    if (!session.isCurrent("multimodal") || !session.data || proof.tenantId !== session.data.tenantId || proof.userId !== session.data.subjectId
      || proof.selection.role !== role || proof.selection.enterpriseId !== enterpriseId
      || workplace && (proof.memberRevision !== workplace.membershipRevision || proof.memberRole !== workplace.role))
      throw new Error("当前岗位或任职企业已变化，请重新进入");
    return result;
  }, gcTime: 0, refetchOnMount: "always", retry: false, refetchOnWindowFocus: true });
  const available = context.isSuccess && context.isFetchedAfterMount && !context.isFetching && !context.isPlaceholderData ? context.data : undefined;
  const saved = useQuery({ queryKey: [...queryKey, "saved-preparation", original.preparedQuery?.preparationKey, context.dataUpdatedAt, refresh],
    enabled: Boolean(available && original.preparedQuery), queryFn: ({ signal }) => api.call("preparation", original.preparedQuery, PreparationObservation, signal), retry: false });
  const prepared = !saved.error && !saved.isFetching && saved.data?.state === "observed" ? saved.data.prepared : undefined;
  const preparationLocked = Boolean(original.preparedQuery || original.locator);
  const list = useQuery({ queryKey: [...queryKey, "list", page, cursors[page - 1], context.dataUpdatedAt, refresh], enabled: Boolean(available),
    queryFn: ({ signal }) => api.call("list", { selection, limit: 20, ...(cursors[page - 1] ? { cursor: cursors[page - 1] } : {}) }, OperatorTaskPage, signal), retry: false });
  const detail = useQuery({ queryKey: [...queryKey, "task", taskId, context.dataUpdatedAt, refresh], enabled: Boolean(available && taskId),
    queryFn: ({ signal }) => api.call("snapshot", { selection, taskId }, OperatorTaskView, signal), retry: false });
  const view = available && !detail.error && !detail.isFetching ? detail.data : undefined;
  const goTask = (id: string) => navigate({ coreId: "multimodal", pageId: `assistant-${role}-task`, params: { taskId: id, ...(enterpriseId ? { enterpriseId } : {}) } });
  const readTask = useCallback<AiTaskDetailReader>(async (id, current, signal) => {
    if (current.audience !== "operator" || current.tenantId !== session.data?.tenantId) throw new Error("当前任务范围已变化");
    const value = await api.call("snapshot", { selection, taskId: id }, OperatorTaskView, signal);
    signal.throwIfAborted(); return taskDetailPresentation(value);
  }, [api.call, selection, session.data?.tenantId, context.dataUpdatedAt, refresh]);
  const acceptPreparation = (value: PreparationObservation) => {
    if (value.state !== "observed") throw new Error("原准备尚待核对");
    original.rememberPreparation({ selection, preparationKey: value.preparationKey }); original.settled(); return value;
  };
  const editor = useCoreForm({ form, disabled: !available || available.publication.state !== "available" || available.preparation !== "connected" || preparationLocked || !original.ready,
    onSave: async (values: GoalForm) => {
      setFailure(false); const preparationKey = crypto.randomUUID();
      const request = PrepareGoal.parse({ preparationKey, selection, goal: values.goal, variant: values.variant,
        fields: { from: values.from?.trim() || null, to: values.to?.trim() || null, mode: values.mode ?? null, region: values.region?.trim() || null,
          enterpriseIds: enterpriseId ? [enterpriseId] : values.enterpriseIds?.split(",").map(value => value.trim()).filter(Boolean) ?? [], projectId: values.projectId?.trim() || null }, sources });
      return acceptPreparation(await original.run({ kind: "preparation", query: { selection, preparationKey } }, () => api.call("prepare", request, PreparationObservation)));
    }, onError: () => setFailure(true) });
  const preparedForm = () => prepared ? { goal: prepared.request.goal, variant: prepared.request.variant, from: prepared.request.fields.from ?? undefined,
    to: prepared.request.fields.to ?? undefined, region: prepared.request.fields.region ?? undefined, mode: prepared.request.fields.mode ?? undefined,
    projectId: prepared.request.fields.projectId ?? undefined, enterpriseIds: prepared.request.fields.enterpriseIds.join(",") } : undefined;
  useEffect(() => {
    // 原准备从服务端复权读取后恢复实际已填字段；不覆盖仍未保存的人工编辑。
    if (prepared && !editor.dirty && !editor.busy) { form.setFieldsValue(preparedForm()!); setSources(prepared.request.sources); editor.markClean(); }
  }, [prepared?.inputHash, form]);
  const reconcile = async () => {
    const locator = original.locator; if (!locator) return;
    if (locator.kind === "preparation") acceptPreparation(await api.call("preparation", locator.query, PreparationObservation));
    else if (locator.kind === "creation") {
      const value = await api.call("creation", locator.query, OperatorCreation);
      if (value.original.state !== "observed") throw new Error("原Task尚待核对");
      original.settled(); original.rememberPreparation(null); goTask(value.original.task.taskId);
    } else if (locator.kind === "decision") {
      const { reviewedPayloadHash, reviewedSourceHash: _source, decision, ...query } = locator.query;
      const value = await api.call("decisionReceipt", query, OperatorDecisionReceipt);
      if (value.status !== "recorded" || value.payloadHash !== reviewedPayloadHash || value.decision !== decision) throw new Error("原决定尚待核对");
      original.settled(); setRefresh(value => value + 1);
    } else {
      const value = await api.call("continuationReceipt", locator.query, OperatorContinueObservation);
      if (value.state !== "observed" || !value.outcome || ["unknown", "unavailable", "lease_unavailable"].includes(value.outcome.status)) throw new Error("原续办尚待核对");
      original.settled(); setRefresh(value => value + 1);
    }
    setFailure(false);
  };
  const actions: CoreAdminPageAction<GoalForm>[] = [{ id: "refresh", kind: "command", label: "刷新当前权限与原任务", slot: "tools", execute: async () => { setRefresh(value => value + 1); } }];
  if (original.locator) actions.push({ id: "observe", kind: "command", label: "核对原操作", execute: reconcile, onActionError: () => setFailure(true) });
  if (!taskId && !original.preparedQuery) actions.push({ id: "prepare", kind: "save", label: "准备任务", form, onSave: editor.submit,
    disabled: editor.busy || !original.ready || preparationLocked || !available || available.publication.state !== "available" || available.preparation !== "connected", onActionError: () => setFailure(true) });
  if (prepared && !original.locator) {
    actions.push({ id: "create", kind: "command", label: "创建原任务", confirmation: "按已展示的目标、范围和字段创建任务？创建后仍需明确开始办理。", disabled: !available || available.publication.state !== "available", onActionError: () => setFailure(true), execute: async () => {
      const query = { selection, preparationKey: prepared.request.preparationKey };
      const value = await original.run({ kind: "creation", query }, () => api.call("create", query, OperatorCreation));
      if (value.original.state !== "observed") throw new Error("Task创建尚待核对");
      original.settled(); original.rememberPreparation(null); goTask(value.original.task.taskId);
    } });
    actions.push({ id: "edit-prepared", kind: "command", label: "编辑为新的准备", execute: async () => {
      form.setFieldsValue(preparedForm()!); setSources(prepared.request.sources); original.rememberPreparation(null);
    } });
  }
  for (const continuation of view?.continuations ?? []) actions.push({ id: `continue:${continuation.continuationRef}`, kind: "command", slot: "content:task", label: continuation.label,
    confirmation: "按当前原任务继续？正式业务动作仍需对应版本的原批准。", disabled: Boolean(original.locator) || !original.ready || !available,
    onActionError: () => setFailure(true), execute: async () => {
      const query = { selection, taskId: continuation.taskId, continuationRef: continuation.continuationRef, expectedTaskRevision: continuation.taskRevision };
      const value = await original.run({ kind: "continuation", query }, () => api.call("continue", query, OperatorContinueObservation));
      if (value.state !== "observed" || !value.outcome || ["unknown", "unavailable", "lease_unavailable"].includes(value.outcome.status)) throw new Error("续办结果待核对");
      original.settled(); setRefresh(value => value + 1);
    } });
  for (const entry of view?.work.entries ?? []) actions.push({ id: `work:${entry.reference}`, kind: "command", label: entry.label, slot: "content:task",
    execute: async () => navigate((await api.call("entry", { selection, taskId, reference: entry.reference }, WorkEntry)).location) });
  for (const entry of available?.manualEntries ?? []) actions.push({ id: entry.reference, kind: "navigate", label: entry.label, slot: "content:manual", to: entry.location });
  return <Form form={form} layout="vertical" initialValues={{ goal: initial?.goal ?? "", variant: "simple", ...initial?.fields,
    enterpriseIds: initial?.fields?.enterpriseIds.join(",") ?? enterpriseId ?? "" }} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || Boolean(original.locator)} busy={editor.busy || original.busy} />
    <CorePage title={titles[role]} summary="任务状态与原业务结果分别核对，正式动作沿原权限和批准。" actions={actions}>
      {failure && <Alert type="error" title="办理尚未完成" description="输入已保留。请核对当前权限、原任务及原操作结果。" />}
      {original.storageError && <Alert type="error" title="无法保存原操作定位，当前不能提交" />}
      {original.locator && <Alert type="warning" title="原操作待核对" description={original.locator.kind === "continuation" ? original.locator.query.continuationRef : original.locator.kind === "decision" ? original.locator.query.proposalId : original.locator.query.preparationKey} />}
      <QueryState loading={context.isPending} error={context.error} onRetry={() => context.refetch({ throwOnError: true })}>
        {available && <>
          <RecordFacts items={[{ key: "scope", label: "当前业务范围", value: available.scope.title }, { key: "role", label: "当前岗位", value: available.scope.memberRole ?? titles[role] }]} />
          {(available.publication.state !== "available" || available.preparation !== "connected") && <Alert type="info" title="当前任务创建不可用" description={available.preparation !== "connected" ? "原任务准备接点尚未接入，可继续普通业务。" : available.publication.reason} />}
          <ListSection title="普通业务"><CorePageActions slot="content:manual" /></ListSection>
          {original.preparedQuery && <QueryState loading={saved.isPending} error={saved.error} onRetry={() => saved.refetch({ throwOnError: true })}>{null}</QueryState>}
          {!taskId && !saved.error && <FormSection title="任务目标与已知范围">
            <Form.Item name="goal" label="本次办理目标" rules={[{ required: true, max: 4000 }]}><Input.TextArea maxLength={4000} disabled={preparationLocked} /></Form.Item>
            <Form.Item name="variant" label="任务方式" rules={[{ required: true }]}><Select disabled={preparationLocked} options={available.variants.map(value => ({ value: value.value, label: value.value === "simple" ? "负责人单任务" : `${value.value}（多Agent未接入）`, disabled: value.state !== "available" }))} /></Form.Item>
            <Form.Item name="from" label="统计开始时间（ISO）"><Input placeholder="2026-12-01T00:00:00+08:00" disabled={preparationLocked} /></Form.Item>
            <Form.Item name="to" label="统计结束时间（ISO）"><Input disabled={preparationLocked} /></Form.Item>
            <Form.Item name="mode" label="运输方式"><Select allowClear disabled={preparationLocked} options={[{ value: "road", label: "公路" }, { value: "rail", label: "铁路" }, { value: "water", label: "水路" }, { value: "air", label: "航空" }]} /></Form.Item>
            <Form.Item name="region" label="地区"><Input maxLength={160} disabled={preparationLocked} /></Form.Item>
            {role !== "carrier" && <Form.Item name="enterpriseIds" label="业务企业编号（多个用逗号分隔）"><Input disabled={preparationLocked} /></Form.Item>}
            <Form.Item name="projectId" label="原项目编号"><Input disabled={preparationLocked} /></Form.Item>
          </FormSection>}
          {prepared && <ListSection title="已保存的任务准备"><RecordFacts items={[
            { key: "input", label: "原输入", value: prepared.locator.inputRef }, { key: "goal", label: "已准备目标", value: prepared.request.goal },
            ...prepared.fields.map((field, index) => ({ key: String(index), ...field }))
          ]} /></ListSection>}
          <ListSection title="当前工具发布"><Table rowKey="code" pagination={false} dataSource={available.publication.tools} columns={[
            { title: "工具", dataIndex: "code" }, { title: "风险", dataIndex: "risk" }, { title: "状态", key: "state", render: (_, row) => `${toolStates[row.state]}：${row.reason}` }
          ]} /></ListSection>
          <AiTaskWorkbench tasks={list.error ? undefined : list.data?.items.map(taskPresentation)} loading={list.isPending} paging={list.isFetching}
            error={list.error ? "当前任务列表不可用，请重新核对权限" : null} page={page} hasNext={Boolean(list.data?.nextCursor)}
            selectedTaskId={taskId} context={{ audience: "operator", tenantId: session.data?.tenantId }} enabled={Boolean(session.data && !context.error)}
            readTask={readTask} onSelectTask={goTask} onRetry={() => { void list.refetch(); }}
            onPageChange={next => { if (next > page && list.data?.nextCursor) setCursors(values => [...values.slice(0, page), list.data!.nextCursor!]); setPage(next); }}
            onResync={async () => { setRefresh(value => value + 1); }} detailActions={<CorePageActions slot="content:task" />} />
          {taskId && <QueryState loading={detail.isPending} error={detail.error} onRetry={() => detail.refetch({ throwOnError: true })}>
            {view && <>
              {view.continuationState === "not_connected" && <Alert type="info" title="原任务续办接点尚未接入" />}
              {view.work.state === "not_connected" && <Alert type="info" title="原批准与业务待办导航尚未接入" />}
              <AssistantResult selection={selection} view={view} refresh={detail.dataUpdatedAt} />
              <AssistantProposals selection={selection} view={view} original={original} refresh={detail.dataUpdatedAt} onChanged={() => setRefresh(value => value + 1)} />
            </>}
          </QueryState>}
        </>}
      </QueryState>
    </CorePage>
  </Form>;
}
