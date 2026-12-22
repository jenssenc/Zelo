/** 普通运力预测页面贡献；中心注册后沿公共宿主、当前权限和原API办理。 */
import { useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CoreList, CorePage, DataTableText, useCoreRequest } from "@rental-os/platform-admin/core";
import { EnterprisePage, type Enterprise } from "@rental-os/multimodal-core/contracts";
import { CapacityForecastPage, type CapacityForecast } from "../../src/optimization/forecast-contracts";
import { modeLabels, unitLabels } from "../transport-resources/shared";
import { CapacityForecastEditor } from "./forecast-editor";
import { CapacityForecastDetail } from "./forecast-detail";
import { forecastAlerts, forecastAmount, forecastStates } from "./forecast-shared";
import { at, destination, permit, useOptimizationNavigation } from "./shared";
function Home() {
  const { can, navigate } = useOptimizationNavigation(), { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "forecast-enterprises", offset, limit], query = useQuery({ queryKey: key, enabled: can("enterprise:read"), queryFn: async ({ signal }) =>
    EnterprisePage.parse(await request("/enterprise-pages", { signal, params: { offset, limit } })) });
  return <CorePage title="运力预测" summary="查看供需、样本和预警处置。">{can("enterprise:read") ? <CoreList<Enterprise> query={query} queryKey={key} rowKey="id"
    pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "企业", dataIndex: "legalName" }, { title: "操作", key: "actions", render: (_, value) => <Button onClick={() => navigate("capacity-forecast-list", { enterpriseId: value.id })}>查看供需预测</Button> }
    ]} /> : <Alert type="info" title="当前需要企业目录读取权限" />}</CorePage>;
}
function List() { const { params } = useOptimizationNavigation(); return <Forecasts key={params.enterpriseId} />; }
function Forecasts() {
  const { params, navigate } = useOptimizationNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0), [limit, setLimit] = useState(20);
  const key = [...queryKey, "capacity-forecasts", enterpriseId, offset, limit], query = useQuery({ queryKey: key, queryFn: async ({ signal }) =>
    CapacityForecastPage.parse(await request(`/enterprises/${enterpriseId}/capacity-forecasts`, { signal, params: { offset, limit } })) });
  return <CorePage title="企业供需预测" actions={[{ id: "back", kind: "navigate", label: "选择企业", slot: "navigation", to: destination("capacity-forecasts") },
    { id: "new", kind: "navigate", label: "观察供需", to: destination("capacity-forecast-create", { enterpriseId }), permissions: permit("optimization:read") }]}>
    <CoreList<CapacityForecast> query={query} queryKey={key} rowKey="id" pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(size); } }} columns={[
      { title: "范围", key: "scope", render: (_, row) => <DataTableText primary={`${modeLabels[row.preview.scope.mode]} · ${row.preview.scope.region ?? "全部已登记区域"}`} secondary={`${at(row.preview.scope.window.from)} 至 ${at(row.preview.scope.window.until)}`} /> },
      { title: "结果", key: "alert", render: (_, row) => forecastAlerts[row.preview.alert] }, { title: "办理状态", key: "state", render: (_, row) => forecastStates[row.state] },
      { title: "缺口", key: "gap", render: (_, row) => `${forecastAmount(row.preview.gap)} ${unitLabels[row.preview.scope.unit]}` },
      { title: "完整样本", key: "samples", render: (_, row) => `${row.preview.sampleCount}/4` }, { title: "数据截止", key: "at", render: (_, row) => at(row.preview.evaluatedAt) },
      { title: "操作", key: "actions", render: (_, row) => <Button onClick={() => navigate("capacity-forecast-detail", { enterpriseId, forecastId: row.id })}>查看并处置</Button> }
    ]} />
  </CorePage>;
}
export function capacityForecastPages(): CoreAdminContribution<ComponentType>["pages"] { return [
  { id: "capacity-forecasts", path: "/capacity-forecasts", title: "运力预测", menu: { order: 19 }, permissions: permit("optimization:read"), component: Home },
  { id: "capacity-forecast-list", path: "/capacity-forecasts/:enterpriseId", title: "企业供需预测", parent: "capacity-forecasts", permissions: permit("optimization:read"), component: List },
  { id: "capacity-forecast-create", path: "/capacity-forecasts/:enterpriseId/new", title: "观察供需", parent: "capacity-forecasts", permissions: permit("optimization:read"), component: CapacityForecastEditor },
  { id: "capacity-forecast-followup", path: "/capacity-forecasts/:enterpriseId/from/:forecastId", title: "后续供需观察", parent: "capacity-forecasts", permissions: permit("optimization:read"), component: CapacityForecastEditor },
  { id: "capacity-forecast-detail", path: "/capacity-forecasts/:enterpriseId/records/:forecastId", title: "供需预测与处置", parent: "capacity-forecasts", permissions: permit("optimization:read"), component: CapacityForecastDetail }
]; }
