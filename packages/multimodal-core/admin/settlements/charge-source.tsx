/** 从本企业已成交合同及原接受报价选费用行；保存继续调用原费用准备服务。 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { OrdersPage } from "../../src/orders/contracts";
import { SettlementId, type FeeSourceReference } from "../../src/settlements/contracts";
import { orderFeeSelection } from "./source-selection";
import { useSettlementNavigation } from "./shared";

interface Props { enterpriseId: string; kind: "order" | "service"; disabled: boolean;
  onReady(source: FeeSourceReference | undefined): void; onChange(): void }
export function OrderFeeSourceFields(props: Props) {
  const { queryKey } = useCoreRequest();
  return <OrderFeeSourcePicker key={JSON.stringify([queryKey, props.enterpriseId, props.kind])} {...props} />;
}
function OrderFeeSourcePicker({ enterpriseId, kind, disabled, onReady, onChange }: Props) {
  const form = Form.useFormInstance(), orderId = Form.useWatch(["source", "id"], form), lineId = Form.useWatch(["source", "lineId"], form);
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation(), [offset, setOffset] = useState(0);
  const tenantId = session.data?.tenantId, allowed = can("orders:read") && Boolean(tenantId), validId = SettlementId.safeParse(orderId).success;
  const prefix = `/enterprises/${encodeURIComponent(enterpriseId)}/orders`;
  const page = useQuery({ queryKey: [...queryKey, "finance-contract-selection", enterpriseId, offset], enabled: allowed, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = OrdersPage.parse(await request(prefix, { params: { kind: "order", state: "customer_confirmed", offset, limit: 20 }, signal }));
      if (value.rows.some(row => row.kind !== "order" || row.value.tenantId !== tenantId || row.value.enterpriseId !== enterpriseId))
        throw new Error("合同列表不属于当前企业");
      return value;
    } });
  const original = useQuery({ queryKey: [...queryKey, "finance-contract-fees", enterpriseId, kind, orderId], enabled: allowed && validId, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("当前租户身份尚未就绪");
      return orderFeeSelection(await request(`${prefix}/order/${encodeURIComponent(orderId)}`, { signal }), { tenantId, enterpriseId, orderId, kind });
    } });
  const pageReady = allowed && page.isSuccess && !page.isPlaceholderData && !page.isFetching && page.fetchStatus === "idle";
  const ready = allowed && original.isSuccess && !original.isPlaceholderData && !original.isFetching && original.fetchStatus === "idle";
  const selected = ready ? original.data?.lines.find(line => line.source.lineId === lineId) : undefined;
  const source = useMemo(() => selected?.source, [selected]);
  useEffect(() => { onReady(source); return () => onReady(undefined); }, [source, onReady]);
  const choices = (pageReady ? page.data?.rows ?? [] : []).flatMap(row => row.kind === "order" && row.value.kind === (kind === "order" ? "transport" : "service")
    && row.value.state === "customer_confirmed" ? [{ value: row.value.id, label: `${row.value.internalNumber} · ${row.value.acceptedQuote?.customer.legalName ?? "原合同客户"}` }] : []);
  if (orderId && !choices.some(row => row.value === orderId)) choices.push({ value: orderId, label: ready ? original.data!.order.internalNumber : `已选原合同 · ${orderId}` });
  return <>
    <Form.Item name={["source", "id"]} label="已成交合同" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" disabled={disabled || !pageReady} options={choices}
      onChange={() => { form.setFieldValue(["source", "lineId"], undefined); onReady(undefined); onChange(); }} /></Form.Item>
    <Button disabled={disabled || !allowed || !offset || page.isFetching} onClick={() => setOffset(offset - 20)}>上一页合同</Button>
    <Button disabled={disabled || !allowed || page.isFetching || offset + 20 >= (page.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页合同</Button>
    {!allowed ? <Alert type="info" title="需要本企业订单读取权限才能选择合同费用" />
      : <QueryState loading={page.isPending || page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>{null}</QueryState>}
    {pageReady && !choices.length && <Alert type="info" title="本页没有可选的已成交合同" description="可翻页查找，或先完成原报价接受。" />}
    <Form.Item name={["source", "lineId"]} label="原报价费用行" rules={[{ required: true }]}><Select disabled={disabled || !ready}
      options={(ready ? original.data?.lines ?? [] : []).map(line => ({ value: line.source.lineId, label: `${line.title} · CNY ${line.amounts.gross}` }))} /></Form.Item>
    {allowed && validId && <QueryState loading={original.isPending || original.isFetching} error={original.error} onRetry={() => original.refetch({ throwOnError: true })}>{null}</QueryState>}
    {ready && !original.data?.lines.length && <Alert type="info" title="原报价没有计费依据完整的费用行" />}
    {selected && <RecordFacts items={[{ key: "net", label: "合同依据净额", value: `CNY ${selected.amounts.net}` },
      { key: "tax", label: "合同依据税额", value: `CNY ${selected.amounts.tax}` }, { key: "gross", label: "合同依据价税合计", value: `CNY ${selected.amounts.gross}` }]} />}
  </>;
}
