/** 结案只选服务端核出的原履约结果；页面不能自报完成量、取消事实或释放占用。 */
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, ListSection, QueryState, Table, useCoreRequest } from "@rental-os/platform-admin/core";
import { ForecastOutcome, type CapacityForecast } from "../../src/optimization/forecast-contracts";
import { at } from "./shared";
import { forecastAmount } from "./forecast-shared";
const states = { completed: "已完成", cancelled: "已取消", unresolved: "待处理" };
export function ForecastClosureFacts({ outcome }: { outcome: ForecastOutcome }) {
  return <>
    <Alert type={outcome.status === "ready" ? "success" : "warning"} title={outcome.status === "ready" ? "原责任与占用已核清" : "尚有事项不能结案"}
      description={`核对时间：${at(outcome.evaluatedAt)}。结案保留原预测与历史预警，不改变运输责任。`} />
    {outcome.missing.length > 0 && <Table pagination={{ pageSize: 10 }} rowKey="id" dataSource={outcome.missing.map((message, id) => ({ id, message }))}
      columns={[{ title: "待办事项", dataIndex: "message" }]} />}
    <Table rowKey="key" dataSource={outcome.tasks} pagination={{ pageSize: 10 }} columns={[
      { title: "原任务", dataIndex: "title" }, { title: "原计划量", key: "expected", render: (_, row) => forecastAmount(row.expected) },
      { title: "原完成量", key: "completed", render: (_, row) => forecastAmount(row.completed) }, { title: "状态", key: "state", render: (_, row) => states[row.state] }
    ]} />
    <Table rowKey={row => `${row.reference.kind}:${row.reference.id}`} dataSource={outcome.capacities} pagination={{ pageSize: 10 }} columns={[
      { title: "原班期或趟次", dataIndex: "title" }, { title: "履约及占用", key: "state", render: (_, row) => states[row.state] }
    ]} />
  </>;
}
export function ForecastClosureChoice({ previous, value, onChange, disabled }: {
  previous: CapacityForecast; value?: ForecastOutcome; onChange?(value?: ForecastOutcome): void; disabled: boolean;
}) {
  const { request, queryKey } = useCoreRequest(), query = useQuery({ queryKey: [...queryKey, "forecast-closure", previous.enterpriseId, previous.id, previous.revision],
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const result = ForecastOutcome.parse(await request(`/enterprises/${previous.enterpriseId}/capacity-forecasts/closure-preview/${previous.id}`,
        { method: "post", signal, data: { expectedRevision: previous.revision } }));
      if (result.forecastId !== previous.id || result.forecastRevision !== previous.revision) throw new Error("原结案核对版本不符");
      return result;
    } });
  return <ListSection title="原履约与取消核对"><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {!query.error && query.data && <><ForecastClosureFacts outcome={query.data} />
      <Button disabled={disabled || query.isFetching || query.data.status !== "ready"} onClick={() => onChange?.(query.data)}>
        {value?.basisHash === query.data.basisHash ? "已选本次核对" : "采用本次核对依据"}</Button></>}
  </QueryState><Button disabled={disabled || query.isFetching} onClick={async () => { onChange?.(undefined); await query.refetch({ throwOnError: true }); }}>重新核对原结果</Button></ListSection>;
}
