/** 场站作业只选原保管位置。卸货读上段实存，站内工序读本方实收；可作业量仍由Core核定。 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { StationTaskPositions } from "../../src/project-handover-contracts";
import type { StationStay, StationTask } from "../../src/handovers/station-contracts";
import { WaybillsPage } from "../../src/waybills/contracts";
import { executionKey, type CoreRequest } from "./project-selection";
import { CargoFields, type CargoPositionChoice } from "./fields";
import { ProjectTransferFacts } from "./project-facts";
import { unitLabels, useHandoverNavigation } from "./shared";
export async function readProjectTaskPositions(request: CoreRequest, enterpriseId: string, stay: StationStay, process: StationTask["process"], offset = 0, signal?: AbortSignal) {
  const transfer = stay.projectTransfer;
  if (!transfer || stay.operatorEnterpriseId !== enterpriseId || transfer.receiverEnterpriseId !== enterpriseId) throw new Error("原存储不是当前企业的项目接收关系");
  if (process === "rework") throw new Error("项目货物检验和原隔离来源尚未接通，不能准备项目返工");
  const page = StationTaskPositions.parse(await request(`/enterprises/${enterpriseId}/station-task-positions/${stay.id}`, {
    signal, params: { expectedStayRevision: stay.revision, process, offset, limit: 20 } }));
  if (page.stayId !== stay.id || page.stayRevision !== stay.revision || page.process !== process || page.offset !== offset || page.limit !== 20
    || page.node.id !== stay.node.id || page.node.version !== stay.node.version || !page.projectTransfer
    || page.projectTransfer.sourceEnterpriseId !== transfer.sourceEnterpriseId || page.projectTransfer.receiverEnterpriseId !== enterpriseId
    || executionKey(page.projectTransfer.source) !== executionKey(transfer.source) || executionKey(page.projectTransfer.receiver) !== executionKey(transfer.receiver))
    throw new Error("原存储作业来源已变化，请重新读取后选择");
  const positions: CargoPositionChoice[] = page.positions.map(row => ({ id: row.id, revision: row.revision, quantity: row.quantity, unit: row.unit, title: row.title }));
  return { positions, total: page.total, found: true, arrived: page.arrived };
}
export function ProjectTaskCargoFields({ enterpriseId, stay, process, disabled, onPosition }: {
  enterpriseId: string; stay: StationStay; process?: StationTask["process"]; disabled: boolean; onPosition: (index: number, revision: number) => void;
}) {
  const { request, queryKey } = useCoreRequest(), { can } = useHandoverNavigation(), [offset, setOffset] = useState(0);
  const [manual, setManual] = useState(false), allowed = can("handovers:read"), currentScope = JSON.stringify(queryKey);
  useEffect(() => { setOffset(0); setManual(false); }, [enterpriseId, stay.id, stay.revision, process, currentScope]);
  const query = useQuery({ queryKey: [...queryKey, "project-task-positions", enterpriseId, stay.id, stay.revision, process, offset],
    enabled: Boolean(process && process !== "rework" && allowed && !manual), meta: { liveRefresh: false }, queryFn: ({ signal }) => readProjectTaskPositions(request, enterpriseId, stay, process!, offset, signal) });
  return <><ProjectTransferFacts value={stay.projectTransfer!} />
    {process === "rework" ? <Alert type="warning" title="项目返工来源尚未接通" description="须先接通原项目检验与隔离，不能把其他合同的检验替代本份货物。" /> : <>
      <FormSection title="原作业位置来源" description="仅采用原位置与版本。实存量并非可作业余量，数量、领用预留、隔离和累计工序量由保存及排程服务复核。">
        {!allowed && <Alert type="info" title="缺少当前原位置目录读取权" />}
        {allowed && process && !manual && <Button disabled={disabled || query.isFetching} onClick={() => query.refetch()}>重新读取原位置</Button>}
        {process && allowed && !manual && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
          {query.data && !query.error && !query.isFetching && (!query.data.arrived ? <Alert type="info" title="原运单尚未实际到达" /> : !query.data.positions.length ? <Alert type="info" title="当前没有该存储关系下的原作业位置" /> : null)}
        </QueryState>}
        {process && !manual && <><Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页来源</Button>
          <Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页来源</Button></>}
        <Button disabled={disabled} onClick={() => setManual(!manual)}>{manual ? "读取原位置目录" : "填写已取得的准确原引用"}</Button>
        {manual && <Alert type="info" title="沿原记录填写位置与版本" description="目录未接或无权读取时，只能使用已获权取得的真实原引用；保存仍由原服务重新核验。受托企业不会改用委托方身份读账。" />}
      </FormSection>
      <CargoFields disabled={disabled} positions={manual ? undefined : !allowed || query.isFetching || query.error ? [] : query.data?.positions ?? []}
        positionLabel={process === "unload" ? "上段已到达原保管位置" : "本次已实收原位置"} onPosition={onPosition} />
    </>}
  </>;
}
/** 装车候选沿本企业原列表，只取本接收合同/货物流；准确节点、计划延续与领用预留由原服务复核。 */
export function ProjectOutboundChoice({ enterpriseId, stay, disabled, value, onChange }: { enterpriseId: string; stay: StationStay; disabled: boolean; value?: string | null; onChange?: (value: string | null) => void }) {
  const { request, queryKey } = useCoreRequest(), { can } = useHandoverNavigation(), [offset, setOffset] = useState(0), ref = stay.projectTransfer!.receiver;
  const query = useQuery({ queryKey: [...queryKey, "project-task-outbound", enterpriseId, ref, offset], enabled: can("waybills:read"), meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`, { signal, params: { kind: "waybill", orderId: ref.orderId, state: "planned", offset, limit: 20 } })) });
  const rows = query.error || query.isFetching ? [] : (query.data?.rows ?? []).flatMap(row => row.kind === "waybill" && row.value.operatorEnterpriseId === enterpriseId
    && row.value.projectExecution?.projectId === ref.projectId && row.value.projectExecution.orderId === ref.orderId && row.value.projectExecution.flowId === ref.flowId ? [row.value] : []);
  return <>{!can("waybills:read") ? <Alert type="info" title="缺少原运单读取权限" /> : <>
    <Select aria-label="本接收合同下一段已分派运单" value={value ?? undefined} disabled={disabled || query.isFetching || Boolean(query.error)}
      options={rows.map(row => ({ value: row.id, label: `${row.number} · 版本 ${row.revision} · ${row.cargo.map(line => `${line.quantity} ${unitLabels[line.unit]}`).join("；")}` }))} onChange={next => onChange?.(next ?? null)} />
    <Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页运单</Button>
    <Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页运单</Button>
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
    {value && <p>原装车运单：{value}</p>}
  </>}</>;
}
