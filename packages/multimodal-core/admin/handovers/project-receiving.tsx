/** 接收选择沿本方合同或真实执行任务；受托企业不借用主办企业读取整个项目。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, DataTableText, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { EnterpriseProjectPage } from "../../src/orders/project-directory-contracts";
import { ProjectPlansOverview } from "../../src/transport-plans/project-contracts";
import type { ProjectExecutionReference } from "../../src/transport-plans/project-execution-contracts";
import { WaybillTaskSchema, WaybillTasksPage } from "../../src/waybills/contracts";
import { columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import { ProjectExecutionFacts } from "./project-facts";
import { executionKey, executionLabel, readProjectReceiving, receivingSelection, type ProjectReceivingSelection, type ReceivingCandidate } from "./project-selection";
import { useHandoverNavigation } from "./shared";
export type { ProjectReceivingSelection } from "./project-selection";
export function ProjectReceivingChoice({ enterpriseId, disabled, value, onChange, fixed }: {
  enterpriseId: string; disabled: boolean; value?: ProjectReceivingSelection; onChange?: (value: ProjectReceivingSelection | undefined) => void;
  fixed?: Pick<ProjectReceivingSelection, "waybillId" | "receiverExecution">;
}) {
  const { request, queryKey } = useCoreRequest(), { can } = useHandoverNavigation();
  const original = fixed?.receiverExecution ?? value?.receiverExecution;
  const [basis, setBasis] = useState<"direct_contract" | "commission">(), [side, setSide] = useState<"owner" | "supplier">("supplier");
  const [selectedProject, setProject] = useState<string>(), [selectedFlow, setFlow] = useState<string>(), [selectedCommission, setCommission] = useState<string>();
  const [directoryOffset, setDirectoryOffset] = useState(0), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const activeBasis = basis ?? original?.basis.kind ?? "direct_contract", projectId = selectedProject ?? original?.projectId;
  const commissionId = selectedCommission ?? (original?.basis.kind === "commission" ? original.basis.id : undefined);
  const allowed = can(activeBasis === "commission" ? "waybills:read" : "plans:read");
  const projects = useQuery({ queryKey: [...queryKey, "receiving-projects", enterpriseId, directoryOffset], enabled: allowed && activeBasis === "direct_contract" && !fixed,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => EnterpriseProjectPage.parse(await request(`/enterprises/${enterpriseId}/transport-projects`, { signal, params: { relation: "contract", offset: directoryOffset, limit: 20 } })) });
  const overview = useQuery({ queryKey: [...queryKey, "receiving-project-scope", enterpriseId, projectId], enabled: allowed && activeBasis === "direct_contract" && Boolean(projectId),
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const result = ProjectPlansOverview.parse(await request(`/enterprises/${enterpriseId}/transport-projects/${projectId}/plans`, { signal }));
      if (result.projectId !== projectId) throw new Error("原项目与当前选择不符"); return result;
    } });
  const tasks = useQuery({ queryKey: [...queryKey, "receiving-commissions", enterpriseId, side, directoryOffset], enabled: allowed && activeBasis === "commission" && !fixed,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => WaybillTasksPage.parse(await request(`/enterprises/${enterpriseId}/transport-tasks`, { signal, params: { side, offset: directoryOffset, limit: 20 } })) });
  const task = useQuery({ queryKey: [...queryKey, "receiving-commission", enterpriseId, commissionId], enabled: allowed && activeBasis === "commission" && Boolean(commissionId),
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const result = WaybillTaskSchema.parse(await request(`/enterprises/${enterpriseId}/transport-tasks/${commissionId}`, { signal }));
      if (result.commissionId !== commissionId || result.enterpriseId !== enterpriseId || result.flows.some(flow => flow.projectExecution &&
        (flow.projectExecution.orderId !== result.orderId || flow.projectExecution.planId !== result.planId || flow.projectExecution.flowId !== flow.id
        || flow.projectExecution.basis.kind !== "commission" || flow.projectExecution.basis.id !== commissionId || flow.projectExecution.basis.version !== result.commissionVersion)))
        throw new Error("原委托执行任务与当前企业或版本不符"); return result;
    } });
  const plan = overview.error ? undefined : overview.data?.plans.find(row => fixed ? row.id === fixed.receiverExecution.planId : row.state === "confirmed");
  const scopes: { reference: ProjectExecutionReference; label: string }[] = activeBasis === "direct_contract"
    ? plan ? overview.data!.contracts.filter(contract => contract.own).flatMap(contract => {
      const binding = plan.bindings.find(row => row.orderId === contract.orderId);
      return plan.flows.filter(flow => binding?.flowIds.includes(flow.id)).map(flow => ({
        reference: { projectId: overview.data!.projectId, orderId: contract.orderId, planId: plan.id, planVersion: plan.version, flowId: flow.id, basis: { kind: "direct_contract" as const } },
        label: `${contract.number} · ${plan.segments.find(segment => segment.id === flow.segmentId)?.title ?? "原运输段"} · ${flow.id}`
      }));
    }) : [] : task.error ? [] : (task.data?.flows ?? []).flatMap(flow => flow.projectExecution?.basis.kind === "commission"
      ? [{ reference: flow.projectExecution, label: `${task.data!.orderNumber} · ${flow.title} · ${executionLabel(flow.projectExecution)}` }] : []);
  const flowKey = selectedFlow ?? (original ? executionKey(original) : undefined), scope = scopes.find(row => executionKey(row.reference) === flowKey);
  const sourceReady = allowed && (activeBasis === "commission" ? !task.isFetching && !task.error : !overview.isFetching && !overview.error);
  const key = [...queryKey, "project-receiving-options", enterpriseId, flowKey, offset, limit];
  const options = useQuery({ queryKey: key, enabled: Boolean(scope && sourceReady), meta: { liveRefresh: false }, queryFn: ({ signal }) =>
    readProjectReceiving(request, enterpriseId, scope!.reference, offset, limit, signal) });
  const clear = () => { setFlow(""); setOffset(0); onChange?.(undefined); };
  const directory = activeBasis === "direct_contract" ? projects : tasks;
  const source = activeBasis === "direct_contract" ? overview : task;
  const flowOptions = scopes.map(row => ({ value: executionKey(row.reference), label: row.label, disabled: false }));
  if (flowKey && !flowOptions.some(option => option.value === flowKey)) flowOptions.push({ value: flowKey, label: "已选原执行版本 · 当前来源待核", disabled: true });
  return <FormSection title="本方项目接收范围" description="从本方直接合同或已接受委托选择承接段；预留仓位不代表已实收。">
    <Select aria-label="接收执行依据" value={activeBasis} disabled={disabled || Boolean(fixed)} options={[
      { value: "direct_contract", label: "本企业直接合同" }, { value: "commission", label: "真实委托执行" }
    ]} onChange={next => { setBasis(next); setProject(""); setCommission(""); setDirectoryOffset(0); clear(); }} />
    {!allowed && <Alert type="info" title="缺少原执行来源读取权限" description={activeBasis === "commission" ? "需当前运输执行读取权；不能借用委托方项目权限。" : "需当前项目计划读取权。"} />}
    {allowed && <>{!fixed && <>
      {activeBasis === "direct_contract" ? <Select aria-label="获权项目" value={projectId || undefined} disabled={disabled || projects.isFetching || Boolean(projects.error)}
        options={projects.data?.rows.map(row => ({ value: row.id, label: `${row.number} · ${row.mode === "MULTI_DIRECT" ? "逐段直接合同" : "主承运合同"}` })) ?? []}
        onChange={next => { setProject(next); clear(); }} /> : <>
        <Select aria-label="原委托关系" value={side} disabled={disabled} options={[{ value: "supplier", label: "本方受托" }, { value: "owner", label: "本方发起的执行任务" }]}
          onChange={next => { setSide(next); setCommission(""); setDirectoryOffset(0); clear(); }} />
        <Select aria-label="已接受的原执行委托" value={commissionId || undefined} disabled={disabled || tasks.isFetching || Boolean(tasks.error)}
          options={tasks.data?.rows.filter(row => row.flows.some(flow => flow.projectExecution)).map(row => ({ value: row.commissionId, label: `${row.orderNumber} · ${row.segment.title} · 委托版本 ${row.commissionVersion}` })) ?? []}
          onChange={next => { setCommission(next); clear(); }} />
      </>}
      <Button disabled={disabled || !directoryOffset || directory.isFetching} onClick={() => setDirectoryOffset(directoryOffset - 20)}>上一页来源</Button>
      <Button disabled={disabled || directory.isFetching || directoryOffset + 20 >= (directory.data?.total ?? 0)} onClick={() => setDirectoryOffset(directoryOffset + 20)}>下一页来源</Button>
      <QueryState loading={directory.isPending || directory.isFetching} error={directory.error} onRetry={() => directory.refetch({ throwOnError: true })}>{null}</QueryState>
    </>}
    {(activeBasis === "commission" ? commissionId : projectId) && <QueryState loading={source.isPending || source.isFetching} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>
      <Select aria-label="本方合同与运输段" value={flowKey || undefined} disabled={disabled || Boolean(fixed) || !sourceReady}
        options={flowOptions} onChange={next => { setFlow(next); setOffset(0); onChange?.(undefined); }} />
      {sourceReady && !scopes.length && <Alert type="info" title="当前没有可选的本方项目执行段" description="需原合同获权并有已确认计划，或真实委托已接受。" />}
      {fixed && sourceReady && !scope && <Alert type="warning" title="原草稿执行版本不在当前可用来源中" description="保留原引用；请沿原合同或委托处理版本衔接，不自动改用新版本。" />}
    </QueryState>}
    {scope && sourceReady && <><ProjectExecutionFacts reference={scope.reference} title="当前选择的接收执行" />
      <MultimodalList<ReceivingCandidate> query={options} queryKey={key} rowKey="waybillId" caption="可选上段运单" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
        { title: "原运单", key: "waybill", ...columnRole.primary(190), render: (_, row) => <DataTableText primary={row.number} secondary={`${row.sourceLegalName} · v${row.waybillRevision}`} /> },
        { title: "原交出合同", key: "source", ...columnRole.text(170), render: (_, row) => <DataTableText primary={<ShortCode value={row.sourceExecution.orderId} />} secondary={executionLabel(row.sourceExecution)} /> },
        { title: "到达", key: "state", ...columnRole.status(132), render: (_, row) => row.arrivedAt ? <TabularText>{shortAt(row.arrivedAt)}</TabularText> : <StatusPill tone="warning">待实际到达</StatusPill> },
        { title: "原货物", key: "cargo", ...columnRole.text(200), render: (_, row) => row.cargo.map(line => `${line.title} ${line.quantity} ${line.unit}`).join("；") },
        { title: "操作", ...columnRole.actions(132), render: (_, row) => <RowActions><RowAction disabled={disabled || options.isFetching || Boolean(options.error) || !options.data || Boolean(fixed && fixed.waybillId !== row.waybillId)}
          onClick={() => options.data && onChange?.(receivingSelection(options.data, row, offset, limit))}>{value?.waybillId === row.waybillId && value.observed ? "重新核对并采用" : "核对并采用"}</RowAction></RowActions> }
      ]} /></>}
    </>}
    {value && <><ProjectExecutionFacts reference={value.receiverExecution} title="待保存的接收依据" />
      <RecordFacts items={[{ key: "waybill", label: "原运单", value: value.waybillId, wide: true },
        { key: "revision", label: "已核运单版本", value: value.observed?.waybillRevision ?? "请核对当前来源", wide: true },
        { key: "node", label: "原接收节点", value: value.observed ? `${value.observed.node.id} · 版本 ${value.observed.node.version}` : "待核对", wide: true }]} /></>}
  </FormSection>;
}
