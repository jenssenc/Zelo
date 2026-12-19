/** 铁路请车事实复用原详情与表格；实货、批复、实际运单和货票分别展示，不由页面判断履约完成。 */
import { Button, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import type { RailwayRequestView } from "../../src/waybills/rail-requests/contracts";
import type { z } from "zod";
import { railwayPhaseLabels } from "../../src/waybills/rail-requests/contracts";
import { at, unitLabels, useWaybillsNavigation } from "./shared";

export const railwayPhases = railwayPhaseLabels;
export const railwayCargoUnitLabels = { ...unitLabels, container: "箱" };
export const railwayActions = { create_rail_request: "建立原请车", record_rail_arrival: "更正到场核对", record_rail_plan: "记录内部计划",
  submit_rail_request: "登记95306提报", observe_rail_request: "核对外部原结果", record_rail_allocation: "记录分批配车", record_rail_loading: "核对实装与铁路货票",
  request_rail_cancellation: "请求取消原申请", release_rail_request: "释放原保留预留" };
const responseLabels: Record<string, string> = { pending: "处理中", unknown: "未知", approved: "已有批复", rejected: "明确拒绝", cancel_requested: "取消待核", cancelled: "明确取消" };
export function RailwayRequestFacts({ view }: { view: z.infer<typeof RailwayRequestView> }) {
  const { navigate } = useWaybillsNavigation(), request = view.request;
  if (!request) return null;
  return <><ListSection title="本次原请车"><RecordFacts items={[{ key: "number", label: "请车编号", value: view.number },
    { key: "phase", label: "当前进度", value: railwayPhases[view.phase] }, { key: "order", label: "原合同", value: request.source.orderNumber },
    { key: "arrival", label: "实货到场", value: at(request.goods.occurredAt) }, { key: "plan", label: "内部计划号", value: request.internalPlan?.number ?? "尚未记录" },
    { key: "submission", label: "95306原申请号", value: request.submission?.reference ?? "尚未提报" },
    { key: "wagons", label: "原计划车种／车数", value: request.internalPlan ? `${request.internalPlan.wagonType} · ${request.internalPlan.requestedWagons}辆` : "尚未明确" },
    { key: "window", label: "装车窗口", value: request.internalPlan ? `${at(request.internalPlan.loadingFrom)} → ${at(request.internalPlan.loadingUntil)}` : "尚未明确" }]} /></ListSection>
    <ListSection title="本次实货"><Table rowKey="positionId" pagination={false} dataSource={request.goods.lines} columns={[
      { title: "原批次", dataIndex: "batchId" }, { title: "货物", key: "cargo", render: (_, line) => view.goodsOptions.find(value => value.lineId === line.lineId)?.title ?? line.lineId },
      { title: "到场量", key: "quantity", render: (_, line) => `${line.quantity} ${railwayCargoUnitLabels[line.unit]}` },
      { title: "当前可转配量", key: "available", render: (_, line) => view.goodsOptions.find(value => value.positionId === line.positionId)?.available ?? "需核原位置" }
    ]} /></ListSection>
    <ListSection title="分批配车批复"><Table rowKey="operationId" pagination={false} dataSource={request.allocations} columns={[
      { title: "批复号", dataIndex: "allocationReference" }, { title: "确认时间", dataIndex: "confirmedAt", render: at }, { title: "车种", dataIndex: "wagonType" },
      { title: "车数", dataIndex: "confirmedWagons" }, { title: "装车专用线", dataIndex: "loadingTrack" }, { title: "货位", dataIndex: "loadingLocation" },
      { title: "本批货物份额", key: "capacity", render: (_, value) => value.capacities.map(line => `${line.quantity} ${unitLabels[line.unit]}`).join("、") }
    ]} /></ListSection>
    <ListSection title="实际运单与撤配"><Table rowKey="operationId" pagination={false} dataSource={request.assignments} columns={[
      { title: "实际分派", dataIndex: "recordedAt", render: at }, { title: "本批车皮数", key: "wagons", render: (_, value) => value.wagons.length },
      { title: "本单货物", key: "cargo", render: (_, value) => value.cargo.map(line => `${line.quantity} ${railwayCargoUnitLabels[line.unit]}`).join("、") },
      { title: "状态", key: "state", render: (_, value) => value.state === "restored" ? `已恢复原份额 · ${at(value.restoredAt)}` : "已分派，沿实际运单办理" },
      { title: "操作", key: "actions", render: (_, value) => <Button onClick={() => navigate("waybills-detail", { enterpriseId: request.source.operatorEnterpriseId, kind: "waybill", recordId: value.waybillId })}>原运单</Button> }
    ]} /></ListSection>
    <ListSection title="实际装车与铁路货票"><Table rowKey="operationId" pagination={false} dataSource={request.loadings} columns={[
      { title: "实际时间", dataIndex: "occurredAt", render: at }, { title: "实装车数", dataIndex: "reportedWagons" }, { title: "原分配车数", dataIndex: "allocatedWagons" },
      { title: "核对结果", key: "assessment", render: (_, value) => value.assessment === "matches_original_allocation" ? "本单实装与原分配一致" : "车数差异待核" },
      { title: "铁路货票号", key: "document", render: (_, value) => value.document.number },
      { title: "操作", key: "actions", render: (_, value) => <Button onClick={() => navigate("waybills-detail", { enterpriseId: request.source.operatorEnterpriseId, kind: "document", recordId: value.document.id })}>原铁路货票</Button> }
    ]} /></ListSection>
    <ListSection title="外部原号观察"><Table rowKey="operationId" pagination={false} dataSource={request.observations} columns={[
      { title: "原申请号", dataIndex: "reference" }, { title: "结果", dataIndex: "status", render: value => responseLabels[value] ?? value },
      { title: "实际发生", dataIndex: "occurredAt", render: at }, { title: "登记时间", dataIndex: "recordedAt", render: at }, { title: "原依据", dataIndex: "evidence" }
    ]} /></ListSection></>;
}
