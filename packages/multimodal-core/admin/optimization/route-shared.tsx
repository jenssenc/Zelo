/** 线路观察沿原服务数据展示；排名仅来自服务端合法候选，未知成本不显示为零。 */
import { useState } from "react";
import { Alert, Button, DataTableText, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { RouteSearchReceipt, RouteSearchReceiptLookup, type RouteSearchPreview } from "../../src/optimization/route-contracts";
import { transportOperationFailure, useMultimodalOriginalOperation } from "../transport-resources/operation";
import { modeLabels } from "../transport-resources/shared";
import { at, useOptimizationNavigation } from "./shared";
export const routeSorts = { earliest_arrival: "最早到达", lowest_known_cost: "最低已知成本", fewest_transfers: "最少中转", weighted: "权重排序" };
const states = { eligible: "当前来源可核", needs_review: "待核", rejected: "不符合" };
export function useRouteSearchOperation(enterpriseId: string) {
  return useMultimodalOriginalOperation({ module: "optimization", receipt: RouteSearchReceipt.parse, lookup: RouteSearchReceiptLookup.parse,
    identity: value => ({ id: value.routeSearchId, enterpriseId: value.enterpriseId, tenantId: value.tenantId }) }, undefined, enterpriseId);
}
export function RouteSearchFeedback({ operation, error }: { operation: ReturnType<typeof useRouteSearchOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="本次线路观察已保存" />}
    {operation.unknown && <Alert type="warning" title="原保存结果待核" description={`保留操作号 ${operation.operationId}，核对前不可重做。`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="本次尚未完成" description={transportOperationFailure(operation.failure || error)} />}</>;
}
export function RouteSearchFacts({ preview, preparePlan }: { preview: RouteSearchPreview; preparePlan?: (candidateKey: string) => void }) {
  const { navigate, can } = useOptimizationNavigation(), enterpriseId = preview.enterpriseId, [selectedKey, setSelectedKey] = useState<string>();
  const selected = preview.candidates.find(row => row.key === selectedKey) ?? preview.candidates[0];
  return <><ListSection title="原范围与对比"><RecordFacts items={[
    { key: "order", label: "原合同", value: preview.orderNumber }, { key: "revision", label: "合同修订", value: preview.orderRevision },
    { key: "ready", label: "合同可交货开始", value: at(preview.readyFrom) }, { key: "until", label: "合同范围截止", value: at(preview.requestedArrivalAt) },
    { key: "promise", label: "原客户承诺到达", value: at(preview.promisedArrivalAt) },
    { key: "sales", label: "原销售报价计费额", value: preview.originalSalesAmount === null ? "未核定" : `${preview.originalSalesAmount} CNY` },
    { key: "sort", label: "本次排序", value: routeSorts[preview.request.sort] },
    { key: "preference", label: "配置来源", value: preview.request.preference ? `企业配置 · 版本 ${preview.request.preference.revision}` : "本次设置" },
    { key: "weights", label: "到达/成本/中转权重", value: preview.request.weights ? `${preview.request.weights.arrival}/${preview.request.weights.cost}/${preview.request.weights.transfers}` : "未使用" },
    { key: "max", label: "最多运输段", value: preview.limits.maxLegs }, { key: "at", label: "观察时间", value: at(preview.evaluatedAt) }
    , { key: "buffer", label: "每段缓冲分钟", value: preview.request.bufferMinutes }
  ]} /><Alert type={preview.coverage === "limited" ? "warning" : "info"} title={preview.coverage === "limited" ? "本次搜索有截断" : "按本次范围比较原登记来源"} description={preview.issues.join("；")} />
    {can("orders:read") && <Button onClick={() => navigate("orders-detail", { enterpriseId, kind: "order", recordId: preview.orderId })}>原合同</Button>}
    {can("transport:read") && preview.originalServiceRoute && <Button onClick={() => navigate("transport-detail", { recordId: preview.originalServiceRoute!.id })}>原服务线路</Button>}
  </ListSection>
    <ListSection title="完整路径对比"><Table rowKey="key" dataSource={preview.candidates} pagination={{ pageSize: 10 }} columns={[
      { title: "排名", key: "rank", render: (_, row) => row.rank ?? "不参与" },
      { title: "路径", key: "route", render: (_, row) => <DataTableText primary={[row.legs[0].fromTitle, ...row.legs.map(leg => leg.toTitle)].join(" → ")} secondary={row.legs.map(leg => modeLabels[leg.mode]).join(" → ")} /> },
      { title: "状态", key: "state", render: (_, row) => states[row.state] }, { title: "预计到达", key: "at", render: (_, row) => at(row.arrivalAt) },
      { title: "原采购成本", key: "cost", render: (_, row) => row.cost.amount === null ? "未核定" : `${row.cost.amount} ${row.cost.currency}` },
      { title: "中转次数", dataIndex: "transfers" }, { title: "作业/等候/运行分钟", key: "minutes", render: (_, row) => [row.handlingMinutes, row.waitingMinutes, row.travelMinutes].map(value => value === null ? "待核" : Math.round(value * 10) / 10).join(" / ") },
      { title: "权重得分", key: "score", render: (_, row) => row.score === null ? "未参与" : `${row.score.toFixed(2)}（越低越优）` },
      { title: "待核条件", key: "issues", render: (_, row) => [...new Set([...row.issues, ...row.legs.flatMap(leg => leg.issues)])].join("；") || "仍须原业务提交时复验" },
      { title: "操作", key: "actions", render: (_, row) => <><Button onClick={() => setSelectedKey(row.key)}>查看逐段依据</Button>
        {preparePlan && row.state === "eligible" && <Button onClick={() => preparePlan(row.key)}>准备原计划</Button>}</> }
    ]} /></ListSection>
    {selected && <ListSection title={`路径 ${preview.candidates.indexOf(selected) + 1} · 逐段依据`}><Table rowKey={row => `${row.route.id}:${row.legIndex}:${row.trip?.id ?? row.schedule?.id ?? "time"}`}
      dataSource={selected.legs} pagination={false} columns={[
        { title: "线路段", key: "route", render: (_, row) => <DataTableText primary={`${row.fromTitle} → ${row.toTitle}`} secondary={`${row.routeTitle} · 版本 ${row.route.version} · ${modeLabels[row.mode]}`} /> },
        { title: "衔接后可发", key: "ready", render: (_, row) => at(row.readyAt) }, { title: "发运", key: "depart", render: (_, row) => at(row.departureAt) },
        { title: "到达", key: "arrive", render: (_, row) => at(row.arrivalAt) }, { title: "依据", key: "reason", render: (_, row) => row.issues.join("；") || "原来源可核" },
        { title: "查看", key: "actions", render: (_, row) => <>{can("transport:read") && <Button onClick={() => navigate("transport-detail", { recordId: row.route.id })}>线路</Button>}
          {can("waybills:read") && row.trip && <Button onClick={() => navigate("waybills-detail", { enterpriseId, kind: "trip", recordId: row.trip!.id })}>实配趟次</Button>}
          {can("transport:read") && row.schedule && <Button onClick={() => navigate("transport-detail", { recordId: row.schedule!.id })}>班期</Button>}</> }
      ]} /></ListSection>}
    {preview.rejectedLegs.length > 0 && <ListSection title="已排除的运输段"><Table dataSource={preview.rejectedLegs.map((row, index) => ({ ...row, index }))} rowKey="index" pagination={{ pageSize: 10 }} columns={[
      { title: "段", key: "leg", render: (_, row) => `${row.fromTitle} → ${row.toTitle} · ${modeLabels[row.mode]}` }, { title: "原因", key: "issues", render: (_, row) => row.issues.join("；") }
    ]} /></ListSection>}
  </>;
}
