/** 本合同原受理/客户成交只读呈现；失败、缺凭据或当前办理待核时不显示伪成功。 */
import { useQuery } from "@tanstack/react-query";
import { Alert, ListSection, QueryState, useCoreRequest } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import type { Order } from "../../src/orders/contracts";
import { OrderAcceptanceView } from "../../src/orders/acceptance-contracts";
import { at } from "./shared";
export function OrderAcceptanceFacts({ order, enterpriseId, canRead, disabled }: { order: Order; enterpriseId: string; canRead: boolean; disabled: boolean }) {
  const { request, queryKey } = useCoreRequest(), query = useQuery({ queryKey: [...queryKey, "order-acceptance", enterpriseId, order.id, order.revision],
    enabled: canRead && !disabled && order.kind === "transport", meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const result = OrderAcceptanceView.parse(await request(`/enterprises/${enterpriseId}/orders/order/${order.id}/acceptance?expectedOrderRevision=${order.revision}`, { signal }));
      if (result.orderId !== order.id || result.enterpriseId !== enterpriseId || result.orderRevision !== order.revision || result.state !== order.state
        || result.status === "recorded" && result.stage === "already_in_original_flow" && !result.confirmed) throw new Error("原受理凭据与当前合同版本不符");
      return result;
    } });
  if (!canRead) return null;
  return <ListSection title="原受理与成交凭据">{disabled
    ? <Alert type="info" title="当前合同办理待核对" description="请先读取当前版本并核清原办理结果，再查看凭据。" />
    : <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{query.data && (query.data.status === "unavailable"
      ? <Alert type="warning" title="原受理凭据待核" description="当前凭据暂无法完整核对；不能据此判断尚未受理或再次接单。" />
      : <><RecordFacts items={[
        { key: "received-at", label: "企业原受理", value: at(query.data.received.receivedAt) },
        { key: "received-operation", label: "受理办理号", value: query.data.received.operationId },
        { key: "accepted-at", label: "货主原接受", value: query.data.confirmed ? at(query.data.confirmed.acceptedAt) : "未记录成交" },
        ...(query.data.confirmed ? [{ key: "accepted-operation", label: "成交办理号", value: query.data.confirmed.operationId }] : [])
      ]} />{query.data.stage === "cancelled" && <Alert type="info" title="当前合同已取消" description="原凭据仅供核对，后续办理沿当前合同及原变更。" />}
        <p>签署、付款和运输就绪仍按本合同原条件核对。</p></>)}</QueryState>}</ListSection>;
}
