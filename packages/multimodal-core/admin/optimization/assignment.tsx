/** 只提交原MM07分配动作与原操作号；优化结果关联另读原收据，网络未知不会重新派单。 */
import { useQuery } from "@tanstack/react-query";
import { CorePage, ListSection, QueryState, Table, UnsavedChangesGuard, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { AssignmentPreparation, type DispatchRun } from "../../src/optimization/contracts";
import type { WaybillReceipt } from "../../src/waybills/contracts";
import { useWaybillOperation, WaybillFeedback } from "../waybills/shared";
import { permit } from "./shared";
export function OptimizationAssignment({ run, locked, onRecorded }: { run: DispatchRun; locked: boolean; onRecorded(receipt: WaybillReceipt): void }) {
  const { request, queryKey } = useCoreRequest(), operation = useWaybillOperation(run.preview.waybillId, run.enterpriseId);
  const source = useQuery({ queryKey: [...queryKey, "optimization-assignment", run.enterpriseId, run.id, run.revision], meta: { liveRefresh: false },
    enabled: !operation.unknown && !operation.receipt, queryFn: async ({ signal }) => {
      const value = AssignmentPreparation.parse(await request(`/enterprises/${run.enterpriseId}/transport-optimization/${run.id}/assignment`, { signal }));
      if (value.runId !== run.id || value.runRevision !== run.revision || value.waybillId !== run.preview.waybillId) throw new Error("原派单准备版本不符"); return value;
    } });
  const disabled = locked || !source.data || Boolean(source.error) || source.isFetching || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const actions: CoreAdminPageAction<Record<string, unknown>>[] = [];
  if (!operation.receipt && !operation.unknown) actions.push({ id: "assign-original", kind: "command", label: "提交原运单分配", permissions: permit("waybills:manage"), disabled,
    confirmation: "确认按所选趟次与下列原货物分配办理？原运输服务会重新核资格、安全、容量和货物，并原子预留。",
    execute: async () => { const receipt = await operation.execute(`/enterprises/${run.enterpriseId}/waybills/${run.preview.waybillId}/assign`, source.data!.command); onRecorded(receipt); return receipt; } });
  if (operation.unknown) actions.push({ id: "reconcile-original", kind: "command", label: "核对原派单结果", disabled: operation.busy,
    execute: async () => { const receipt = await operation.reconcile(); onRecorded(receipt); return receipt; } });
  return <ListSection title="按当前方案办理原派单"><UnsavedChangesGuard dirty={operation.unknown} busy={operation.busy} />
    <CorePage title="原运单分配" actions={actions}>{null}</CorePage><WaybillFeedback operation={operation} />
    <QueryState loading={source.isPending && !operation.unknown && !operation.receipt} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>{null}</QueryState>
    {source.data && !operation.receipt && <Table rowKey="positionId" pagination={false} dataSource={source.data.command.allocations} columns={[
      { title: "原货物位置", dataIndex: "positionId" }, { title: "位置修订", dataIndex: "expectedRevision" }, { title: "分配量", dataIndex: "quantity" }
    ]} />}
  </ListSection>;
}
