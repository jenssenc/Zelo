/** 从本企业已成交合同及原接受报价选费用行；保存继续调用原费用准备服务。 */
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { Alert, Button, Form, Input, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { DatePicker, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import type { RevisedFixedTotal } from "../../src/billing/contract-line-pricing";
import { OrdersPage } from "../../src/orders/contracts";
import { SettlementId, type Charge, type ChargeQuantityChangeOption, type FeeSourceReference } from "../../src/settlements/contracts";
import { orderFeeSelection } from "./source-selection";
import { at, useSettlementNavigation } from "./shared";

interface Props { enterpriseId: string; kind: "order" | "service"; disabled: boolean; fixedSource?: boolean;
  onReady(source: FeeSourceReference | undefined): void; onChange(): void }
export function OrderFeeSourceFields(props: Props) {
  const { queryKey } = useCoreRequest();
  return <OrderFeeSourcePicker key={JSON.stringify([queryKey, props.enterpriseId, props.kind])} {...props} />;
}
function OrderFeeSourcePicker({ enterpriseId, kind, disabled, fixedSource, onReady, onChange }: Props) {
  const form = Form.useFormInstance(), orderId = Form.useWatch(["source", "id"], form), lineId = Form.useWatch(["source", "lineId"], form);
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation(), [offset, setOffset] = useState(0);
  const tenantId = session.data?.tenantId, allowed = can("orders:read") && session.isCurrent("multimodal") && Boolean(tenantId), validId = SettlementId.safeParse(orderId).success;
  const prefix = `/enterprises/${encodeURIComponent(enterpriseId)}/orders`;
  const page = useQuery({ queryKey: [...queryKey, "finance-contract-selection", enterpriseId, offset], enabled: allowed && !fixedSource, meta: { liveRefresh: false },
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
  const pageReady = !fixedSource && allowed && page.isSuccess && !page.isPlaceholderData && !page.isFetching && page.fetchStatus === "idle";
  const ready = allowed && original.isSuccess && !original.isPlaceholderData && !original.isFetching && original.fetchStatus === "idle";
  const selected = ready ? original.data?.lines.find(line => line.source.lineId === lineId) : undefined;
  const source = useMemo(() => selected?.source, [selected]);
  useEffect(() => { onReady(source); return () => onReady(undefined); }, [source, onReady]);
  const choices = (pageReady ? page.data?.rows ?? [] : []).flatMap(row => row.kind === "order" && row.value.kind === (kind === "order" ? "transport" : "service")
    && row.value.state === "customer_confirmed" ? [{ value: row.value.id, label: `${row.value.internalNumber} · ${row.value.acceptedQuote?.customer.legalName ?? "原合同客户"}` }] : []);
  if (orderId && !choices.some(row => row.value === orderId)) choices.push({ value: orderId, label: ready ? original.data!.order.internalNumber : `已选原合同 · ${orderId}` });
  return <>
    <Form.Item name={["source", "id"]} label="已成交合同" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" disabled={disabled || !pageReady} options={choices}
      onChange={() => { form.setFieldValue(["source", "lineId"], undefined); form.setFieldValue("revisedFixedTotal", undefined); onReady(undefined); onChange(); }} /></Form.Item>
    {!fixedSource && <><Button disabled={disabled || !allowed || !offset || page.isFetching} onClick={() => setOffset(offset - 20)}>上一页合同</Button>
    <Button disabled={disabled || !allowed || page.isFetching || offset + 20 >= (page.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页合同</Button>
    {!allowed ? <Alert type="info" title="需要本企业订单读取权限才能选择合同费用" />
      : <QueryState loading={page.isPending || page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>{null}</QueryState>}
    {pageReady && !choices.length && <Alert type="info" title="本页没有可选的已成交合同" description="可翻页查找，或先完成原报价接受。" />}</>}
    <Form.Item name={["source", "lineId"]} label="原报价费用行" rules={[{ required: true }]}><Select disabled={disabled || fixedSource || !ready}
      options={(ready ? original.data?.lines ?? [] : []).map(line => ({ value: line.source.lineId, label: `${line.title} · CNY ${line.amounts.gross}` }))}
      onChange={() => { form.setFieldValue("revisedFixedTotal", undefined); onReady(undefined); onChange(); }} /></Form.Item>
    {allowed && validId && <QueryState loading={original.isPending || original.isFetching} error={original.error} onRetry={() => original.refetch({ throwOnError: true })}>{null}</QueryState>}
    {ready && !original.data?.lines.length && <Alert type="info" title="原报价没有计费依据完整的费用行" />}
    {fixedSource && ready && !!original.data?.lines.length && !selected && <Alert type="warning" title="原报价已找不到该收费行，请返回结单重新核对" />}
    {selected && <RecordFacts items={[{ key: "net", label: "合同依据净额", value: `CNY ${selected.amounts.net}` },
      { key: "tax", label: "合同依据税额", value: `CNY ${selected.amounts.tax}` }, { key: "gross", label: "合同依据价税合计", value: `CNY ${selected.amounts.gross}` }]} />}
    {allowed && original.data && original.data.order.id === orderId && original.data.lines.filter(line => line.source.lineId === lineId).map(line => line.fixedTotalReview
      ? <FixedTotalApprovalFields key={`${orderId}/${lineId}/${line.fixedTotalReview.quantityChange.operationId}`} review={line.fixedTotalReview} disabled={disabled || !ready} /> : null)}
  </>;
}

type FixedTotalReview = NonNullable<ReturnType<typeof orderFeeSelection>["lines"][number]["fixedTotalReview"]>;
export function latestChargePriceReview(changes: readonly ChargeQuantityChangeOption[] | undefined) {
  const latest = changes?.at(-1);
  return latest && !latest.postedAdjustmentId && !latest.retainedOperationId ? latest : undefined;
}
function QuantityChangeField() { return null; }
function FixedTotalApprovalFields({ review, initial, retained, disabled }: { review: Pick<FixedTotalReview, "quantityChange" | "appliedAt">;
  initial?: RevisedFixedTotal; retained?: RevisedFixedTotal["amounts"]; disabled: boolean }) {
  const text = (name: "reference" | "sellerConfirmedBy" | "buyerConfirmedBy", label: string) => <Form.Item name={["revisedFixedTotal", name]}
    label={label} initialValue={initial?.[name]} preserve={false} rules={[{ required: true }]}><Input maxLength={160} disabled={disabled} /></Form.Item>;
  const amount = (name: keyof RevisedFixedTotal["amounts"], label: string) => <Form.Item name={["revisedFixedTotal", "amounts", name]}
    label={label} initialValue={retained?.[name] ?? initial?.amounts[name]} preserve={false} rules={[{ required: true, pattern: /^(0|[1-9]\d{0,23})(\.\d{1,2})?$/, message: "填写非负金额，最多两位小数" }]}><Input inputMode="decimal" disabled={disabled} readOnly={Boolean(retained)} /></Form.Item>;
  return <FormSection title="减量后双方确认的包干总价">
    <Alert type="info" title={`原合同第 ${review.quantityChange.orderRevision} 版已实施减量`}
      description={`生效时间：${at(review.appliedAt)}。${retained ? "请核对双方凭据与下方当前已入账价税。双方核准金额不同，请从原费用办理差额。" : "填写双方确认、已含适用优惠的最终价税。双方确认为零元时，三项都填零；保存后还须核定。"}`} />
    <Form.Item name={["revisedFixedTotal", "quantityChange"]} initialValue={review.quantityChange} hidden preserve={false}><QuantityChangeField /></Form.Item>
    {text("reference", "双方确认凭据编号")}{text("sellerConfirmedBy", "销售方确认人")}{text("buyerConfirmedBy", "购买方确认人")}
    <Form.Item name={["revisedFixedTotal", "confirmedAt"]} label="双方实际确认时间" initialValue={initial?.confirmedAt} preserve={false} rules={[{ required: true }]}
      getValueProps={value => ({ value: value ? dayjs(value as string) : null })} getValueFromEvent={(value: Dayjs | null) => value?.toISOString() ?? null}>
      <DatePicker showTime disabled={disabled} />
    </Form.Item>
    {amount("net", "最终未税总额（元）")}{amount("tax", "最终税额（元）")}{amount("gross", "最终含税总额（元）")}
    <Form.Item name={["revisedFixedTotal", "evidence"]} label="双方确认的金额依据" initialValue={initial?.evidence} preserve={false} rules={[{ required: true }]}>
      <Input.TextArea maxLength={2000} disabled={disabled} />
    </Form.Item>
  </FormSection>;
}

export function RetainChargeTotalFields({ change, amounts, disabled }: { change: ChargeQuantityChangeOption; amounts: RevisedFixedTotal["amounts"]; disabled: boolean }) {
  return <FixedTotalApprovalFields review={{ quantityChange: change.reference, appliedAt: change.appliedAt }} retained={amounts} disabled={disabled} />;
}

export function RefreshOrderFeeReview({ charge, disabled, onReady }: { charge: Charge; disabled: boolean; onReady(value: boolean): void }) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const { enterpriseId, tenantId, source } = charge;
  const allowed = source.kind === "order" && session.data?.tenantId === tenantId && session.isCurrent("multimodal") && can("settlements:read") && can("orders:read");
  const query = useQuery({ queryKey: [...queryKey, "finance-contract-fees", enterpriseId, "order", source.id], enabled: allowed, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => orderFeeSelection(await request(`/enterprises/${encodeURIComponent(enterpriseId)}/orders/order/${encodeURIComponent(source.id)}`, { signal }),
      { tenantId, enterpriseId, orderId: source.id, kind: "order" }) });
  const line = query.data?.lines.find(item => item.source.lineId === source.lineId), review = line?.fixedTotalReview;
  const ready = allowed && Boolean(line) && query.isSuccess && !query.isFetching && !query.isPlaceholderData && query.fetchStatus === "idle";
  useEffect(() => { onReady(ready); return () => onReady(false); }, [onReady, ready]);
  const original = charge.contractPricing?.kind === "fixed_total" ? charge.contractPricing.revisedTotal : undefined;
  const initial = !charge.noReceivable && original && JSON.stringify(original.quantityChange) === JSON.stringify(review?.quantityChange) ? original : undefined;
  if (!allowed) return <Alert type="warning" title="请取得原合同及费用读权后再刷新草稿" />;
  return <>
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
    {charge.noReceivable && <Alert type="info" title="原费用已核定无应收" description="双方再次确认总价后，填写新的凭据和实际确认时间。原核定收据保留。" />}
    {query.isSuccess && !line && <Alert type="warning" title="原合同已没有对应的收费行，请核对原业务" />}
    {review && <FixedTotalApprovalFields key={`${charge.id}/${review.quantityChange.operationId}`} review={review} initial={initial} disabled={disabled || !ready} />}
  </>;
}
