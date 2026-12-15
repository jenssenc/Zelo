/** 接收方从当前项目合同、原计划流与上段运单选择；只准备原存储命令，数量和责任由Core重核。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, DataTableText, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { EnterpriseProjectPage } from "../../src/orders/project-directory-contracts";
import { ProjectPlansOverview } from "../../src/transport-plans/project-contracts";
import { ProjectReceivingOptions } from "../../src/handovers/contracts";
import type { ProjectExecutionReference } from "../../src/transport-plans/project-execution-contracts";
import { columnRole, MultimodalList, RowAction, RowActions, StatusPill } from "../list-ui";
export interface ProjectReceivingSelection { waybillId: string; receiverExecution: ProjectExecutionReference }
type Candidate = ReturnType<typeof ProjectReceivingOptions.parse>["rows"][number];
export function ProjectReceivingChoice({ enterpriseId, disabled, value, onChange }: {
  enterpriseId: string; disabled: boolean; value?: ProjectReceivingSelection; onChange?: (value: ProjectReceivingSelection | undefined) => void
}) {
  const { request, queryKey } = useCoreRequest(), [selectedProject, setProject] = useState<string>(), [selectedFlow, setFlow] = useState<string>(),
    [projectOffset, setProjectOffset] = useState(0), [offset, setOffset] = useState(0);
  const projectId = selectedProject ?? value?.receiverExecution.projectId;
  const projects = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "receiving-projects", enterpriseId, projectOffset], queryFn: async ({ signal }) =>
    EnterpriseProjectPage.parse(await request(`/enterprises/${enterpriseId}/transport-projects`, { signal, params: { offset: projectOffset, limit: 20 } })) });
  const overview = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "receiving-project-scope", enterpriseId, projectId], enabled: Boolean(projectId), queryFn: async ({ signal }) =>
    ProjectPlansOverview.parse(await request(`/enterprises/${enterpriseId}/transport-projects/${projectId}/plans`, { signal })) });
  const plan = overview.error ? undefined : overview.data?.plans.find(row => row.state === "confirmed");
  const scopes = plan ? overview.data!.contracts.filter(contract => contract.own).flatMap(contract => {
    const binding = plan.bindings.find(row => row.orderId === contract.orderId);
    return plan.flows.filter(flow => binding?.flowIds.includes(flow.id)).map(flow => ({ key: `${contract.orderId}:${flow.id}`, orderId: contract.orderId,
      flowId: flow.id, label: `${contract.number} · ${plan.segments.find(segment => segment.id === flow.segmentId)?.title ?? "原运输段"} · ${flow.id}` }));
  }) : [];
  const flowKey = selectedFlow ?? (value ? `${value.receiverExecution.orderId}:${value.receiverExecution.flowId}` : undefined), scope = scopes.find(row => row.key === flowKey);
  const key = [...queryKey, "project-receiving-options", enterpriseId, projectId, plan?.id, flowKey, offset];
  const options = useQuery({ meta: { liveRefresh: false }, queryKey: key, enabled: Boolean(scope && plan && !overview.error && !overview.isFetching), queryFn: async ({ signal }) =>
    ProjectReceivingOptions.parse(await request(`/enterprises/${enterpriseId}/project-receiving-options/${projectId}`, { signal,
      params: { orderId: scope!.orderId, planId: plan!.id, flowId: scope!.flowId, offset, limit: 20 } })) });
  return <FormSection title="本方项目接收范围" description="选择本方直接合同的承接段，再读取真实上段运单；预留仓位不代表货物已实收。">
    <Select aria-label="获权项目" value={projectId} disabled={disabled || projects.isFetching || Boolean(projects.error)}
      options={projects.data?.rows.map(row => ({ value: row.id, label: `${row.number} · ${row.mode === "MULTI_DIRECT" ? "逐段直接合同" : "主承运合同"}` })) ?? []}
      onChange={next => { setProject(next); setFlow(undefined); setOffset(0); onChange?.(undefined); }} />
    <Button disabled={disabled || !projectOffset || projects.isFetching} onClick={() => setProjectOffset(projectOffset - 20)}>上一页项目</Button>
    <Button disabled={disabled || projects.isFetching || projectOffset + 20 >= (projects.data?.total ?? 0)} onClick={() => setProjectOffset(projectOffset + 20)}>下一页项目</Button>
    <QueryState loading={projects.isPending || projects.isFetching} error={projects.error} onRetry={() => projects.refetch({ throwOnError: true })}>{null}</QueryState>
    {projectId && <QueryState loading={overview.isPending || overview.isFetching} error={overview.error} onRetry={() => overview.refetch({ throwOnError: true })}>
      <Select aria-label="本方合同与运输段" value={flowKey} disabled={disabled || overview.isFetching || Boolean(overview.error)} options={scopes.map(row => ({ value: row.key, label: row.label }))}
        onChange={next => { setFlow(next); setOffset(0); onChange?.(undefined); }} />
      {!plan && !overview.isPending && !overview.error && <Alert type="info" title="当前项目尚无已确认共同计划" />}
    </QueryState>}
    {scope && <MultimodalList<Candidate> query={options} queryKey={key} rowKey="waybillId" caption="可选上段运单" pagination={{ offset, limit: 20, onChange: next => setOffset(next) }} columns={[
      { title: "原运单", key: "waybill", ...columnRole.primary(180), render: (_, row) => <DataTableText primary={row.number} secondary={row.sourceLegalName} /> },
      { title: "状态", key: "state", ...columnRole.status(104), render: (_, row) => <StatusPill tone={row.arrivedAt ? "success" : "warning"}>{row.arrivedAt ? "已到达" : "待实际到达"}</StatusPill> },
      { title: "原合同货物", key: "cargo", ...columnRole.text(220), render: (_, row) => row.cargo.map(line => `${line.title} ${line.quantity} ${line.unit}`).join("；") },
      { title: "操作", ...columnRole.actions(104), render: (_, row) => <RowActions><RowAction disabled={disabled || options.isFetching || Boolean(options.error) || !options.data}
        onClick={() => options.data && onChange?.({ waybillId: row.waybillId, receiverExecution: options.data.receiverExecution })}>{value?.waybillId === row.waybillId ? "已选择" : "选择接收"}</RowAction></RowActions> }
    ]} />}
  </FormSection>;
}
