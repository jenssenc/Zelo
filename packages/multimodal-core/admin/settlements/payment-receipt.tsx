/** 本方付款子单选择原已核实收款；只带入原凭证，关联和核销仍由原付款服务同事务办理。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, Button, Form, Input, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { MovementDetailSchema, MovementPage, type MoneyMovement } from "../../src/settlements/contracts";
import { SellerPaymentItemSchema } from "../../src/settlements/payment-orders/contracts";
import { at, settlementPath, stateLabels, useSettlementNavigation } from "./shared";

type PaymentItemView = z.infer<typeof SellerPaymentItemSchema>;
function paymentTarget(value: PaymentItemView, tenantId: string, enterpriseId: string) {
  const original = SellerPaymentItemSchema.parse(value), item = original.item;
  if (original.tenantId !== tenantId || original.enterpriseId !== enterpriseId || original.id !== item.id || item.enterpriseId !== enterpriseId
    || item.contract.tenantId !== tenantId || item.contract.enterpriseId !== enterpriseId || item.contract.customerId !== item.customerId
    || item.merchant.enterpriseId !== enterpriseId) throw new Error("原付款子单与当前企业、客户或合同不一致");
  return item;
}
function matchesReceipt(movement: MoneyMovement, item: PaymentItemView["item"]) {
  return movement.state === "confirmed" && movement.kind === "receipt" && !movement.claim && movement.amount === item.amount
    && movement.counterpartyId === item.customerId && movement.accountId === item.merchant.account.id
    && movement.accountSnapshot.id === movement.accountId && movement.accountSnapshot.accountNumber === item.merchant.account.accountNumber
    && movement.business?.id === item.contract.business.id && movement.business?.kind === item.contract.business.kind
    && Boolean(movement.verifiedAt && movement.verifiedBy && movement.bankReference && movement.verificationEvidence);
}
export function paymentReceiptSelection(input: unknown, scope: { tenantId: string; enterpriseId: string; movementId: string; original: PaymentItemView }) {
  const item = paymentTarget(scope.original, scope.tenantId, scope.enterpriseId), detail = MovementDetailSchema.parse(input), movement = detail.movement;
  if (movement.tenantId !== scope.tenantId || movement.enterpriseId !== scope.enterpriseId || movement.id !== scope.movementId
    || detail.balance.movementId !== movement.id || !matchesReceipt(movement, item))
    throw new Error("原收款须已核实，且客户、合同、金额及收款账户与本方付款子单一致");
  return movement;
}
interface Props { enterpriseId: string; original: PaymentItemView; disabled: boolean; onSelect(movementId: string): void }
export function PaymentReceiptPicker(props: Props) {
  const { queryKey } = useCoreRequest();
  return <OriginalReceiptPicker key={JSON.stringify([queryKey, props.enterpriseId, props.original.id, props.original.revision])} {...props} />;
}
function OriginalReceiptPicker({ enterpriseId, original, disabled, onSelect }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const [search, setSearch] = useState(""), [offset, setOffset] = useState(0), [movementId, setMovementId] = useState<string>();
  const tenantId = session.data?.tenantId, allowed = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read"), item = original.item;
  const page = useQuery({ queryKey: [...queryKey, "payment-receipt-options", enterpriseId, original.id, original.revision, search, offset], enabled: allowed,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("尚未取得本企业收款读取身份");
      const target = paymentTarget(original, tenantId, enterpriseId);
      const result = MovementPage.parse(await request(settlementPath(enterpriseId, "movements"), { params: {
        direction: "receivable", counterpartyId: target.customerId, businessId: target.contract.business.id, search, offset, limit: 20 }, signal }));
      if (result.rows.some(row => row.tenantId !== tenantId || row.enterpriseId !== enterpriseId || row.kind !== "receipt"
        || row.counterpartyId !== target.customerId || row.business?.id !== target.contract.business.id)) throw new Error("原收款列表与本方合同范围不一致");
      return result;
    } });
  const detail = useQuery({ queryKey: [...queryKey, "payment-receipt-selection", enterpriseId, original.id, original.revision, movementId], enabled: allowed && Boolean(movementId),
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!tenantId || !movementId) throw new Error("尚未选择原已核实收款");
      return paymentReceiptSelection(await request(settlementPath(enterpriseId, `movements/${encodeURIComponent(movementId)}`), { signal }), { tenantId, enterpriseId, movementId, original });
    } });
  const pageReady = allowed && page.isSuccess && !page.isPlaceholderData && !page.isFetching && page.fetchStatus === "idle" && !page.error;
  const ready = allowed && detail.isSuccess && !detail.isPlaceholderData && !detail.isFetching && detail.fetchStatus === "idle" && !detail.error;
  const choices = (pageReady ? page.data.rows : []).map(row => ({ value: row.id,
    label: `${stateLabels[row.state]} · ${row.amount} 元 · ${row.actualPayer} · ${row.bankReference ?? "待核银行流水"}`, disabled: !matchesReceipt(row, item) }));
  if (movementId && !choices.some(row => row.value === movementId)) choices.push({ value: movementId, label: ready ? `原收款 ${detail.data.bankReference}` : "原收款待读取", disabled: true });
  return <>
    <Form.Item label="查找本合同原收款"><Input value={search} allowClear maxLength={160} disabled={disabled || !allowed} placeholder="凭证编号"
      onChange={event => { setSearch(event.target.value); setOffset(0); }} /></Form.Item>
    <Form.Item label="选择与本方子单一致的已核实收款"><Select value={movementId} options={choices} disabled={disabled || !pageReady} allowClear onChange={value => {
      if (value && !choices.some(row => row.value === value && !row.disabled)) throw new Error("请从当前本方原收款列表选择"); setMovementId(value);
    }} /></Form.Item>
    <Button disabled={disabled || !pageReady || !offset} onClick={() => setOffset(offset - 20)}>上一页收款</Button>
    <Button disabled={disabled || !pageReady || offset + 20 >= (page.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页收款</Button>
    {!allowed ? <Alert type="warning" title="当前没有原收款读取权限" /> : <QueryState loading={page.isPending || page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>{null}</QueryState>}
    {pageReady && !page.data.rows.length && <Alert type="info" title="当前范围没有原收款" description="请先登记并核实本合同真实收款凭证，再关联本方付款子单。" />}
    {movementId && <QueryState loading={detail.isPending || detail.isFetching} error={detail.error} onRetry={() => detail.refetch({ throwOnError: true })}>
      {ready && <><RecordFacts items={[{ key: "amount", label: "原收款金额", value: `${detail.data.amount} 元` }, { key: "bank", label: "银行流水", value: detail.data.bankReference },
        { key: "time", label: "财务核实时间", value: at(detail.data.verifiedAt) }, { key: "account", label: "原收款账户", value: `${detail.data.accountSnapshot.accountName} · 尾号${detail.data.accountSnapshot.accountNumber.slice(-4)}` }]} />
        <Button disabled={disabled} onClick={() => { if (!ready) throw new Error("请先完成当前收款读取"); onSelect(detail.data.id); }}>选入原收款凭证</Button></>}
    </QueryState>}
    <Alert type="info" title="保存关联后由原服务核销对应费用" description="本页不登记新的收款。已有核销、退款、占用或来源变化仍由原服务核验，选中凭证不代表关联已完成。" />
  </>;
}
