/** 本方付款子单只提供收款主体、合同及原账户；实际凭证、银行核实和到账关联分别沿原财务动作。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, Button, QueryState, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { SettlementId, type MoneyMovement } from "../../src/settlements/contracts";
import { SellerPaymentItemSchema } from "../../src/settlements/payment-orders/contracts";
import { settlementSourceDestination } from "./form-definition";
import { permit, settlementPath, useSettlementNavigation } from "./shared";

type PaymentItemView = z.infer<typeof SellerPaymentItemSchema>;
const eligible = (value: PaymentItemView, enterpriseId: string) => value.enterpriseId === enterpriseId
  && value.id === value.item.id && value.item.enterpriseId === enterpriseId
  && value.item.contract.tenantId === value.tenantId && value.item.contract.enterpriseId === enterpriseId
  && value.item.contract.customerId === value.item.customerId && value.item.merchant.enterpriseId === enterpriseId
  && !value.item.receiptMovementId && !value.item.settlementRecordedAt
  && !value.item.debtApplied && ["pending", "processing", "unknown", "succeeded"].includes(value.item.state);

export function paymentMovementAction(enterpriseId: string, value: PaymentItemView): CoreAdminPageAction<unknown> | undefined {
  if (!eligible(value, enterpriseId)) return;
  return { id: "payment-item-movement", kind: "navigate", label: "登记本方实际收款凭证", permissions: permit("settlements:money"),
    to: settlementSourceDestination(value.enterpriseId, "movement-from-payment", value.id) };
}

export function paymentMovementSelection(input: unknown, scope: { tenantId: string; enterpriseId: string; itemId: string }) {
  const original = SellerPaymentItemSchema.parse(input);
  if (original.tenantId !== scope.tenantId || original.id !== scope.itemId || !eligible(original, scope.enterpriseId))
    throw new Error("请读取本企业当前待关联到账的原付款子单，已有到账须回原凭证核对");
  const item = original.item;
  const fields: Pick<MoneyMovement, "kind" | "counterpartyId" | "business" | "accountId" | "currency"> = {
    kind: "receipt", counterpartyId: item.customerId, business: item.contract.business,
    accountId: item.merchant.account.id, currency: "CNY"
  };
  return { original, fields };
}

interface Props { enterpriseId: string; itemId: string; disabled: boolean; onSelect(value: ReturnType<typeof paymentMovementSelection>): void }
export function PaymentMovementPicker(props: Props) {
  const { queryKey } = useCoreRequest();
  return <OriginalPaymentMovement key={JSON.stringify([queryKey, props.enterpriseId, props.itemId])} {...props} />;
}
function OriginalPaymentMovement({ enterpriseId, itemId, disabled, onSelect }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can, navigate } = useSettlementNavigation();
  const [selectionError, setSelectionError] = useState<string>();
  const tenantId = session.data?.tenantId, allowed = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const query = useQuery({ queryKey: [...queryKey, "payment-item-movement", enterpriseId, itemId], enabled: allowed, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (!tenantId || !session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("当前原付款子单读取权限尚未就绪");
      const source = await request(settlementPath(enterpriseId, `payment-items/${SettlementId.parse(itemId)}`), { signal });
      if (!session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("原付款子单读取权限已变化");
      return paymentMovementSelection(source, { tenantId, enterpriseId, itemId });
    } });
  const ready = allowed && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" && !query.error;
  if (!allowed) return <Alert type="warning" title="请先取得原付款子单读取权限" />;
  return <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {ready && query.data && <><RecordFacts items={[
      { key: "customer", label: "原合同客户", value: query.data.original.item.contract.buyerName },
      { key: "contract", label: "原合同", value: query.data.fields.business?.id },
      { key: "amount", label: "原付款子单金额", value: `CNY ${query.data.original.item.amount}` },
      { key: "account", label: "原收款账户", value: `${query.data.original.item.merchant.account.accountName} · 尾号${query.data.original.item.merchant.account.accountNumber.slice(-4)}` }
    ]} /><Button disabled={disabled || !can("settlements:money")} onClick={() => {
      setSelectionError(undefined);
      try {
        if (!ready || !query.data || !session.isCurrent("multimodal") || !can("settlements:read") || !can("settlements:money"))
          throw new Error("请先核对当前原付款子单及凭证登记权限");
        onSelect(query.data);
      } catch (error) { setSelectionError(error instanceof Error ? error.message : "尚未采用原收款主体，请重新核对"); }
    }}>采用原客户、合同与收款账户</Button>
      <Button disabled={disabled} onClick={() => {
        if (!ready || !session.isCurrent("multimodal") || !can("settlements:read")) return;
        navigate("settlement-payment-detail", { enterpriseId, kind: "payment-items", recordId: itemId });
      }}>返回原付款子单</Button>
      {selectionError && <Alert type="error" title="尚未采用原收款来源" description={selectionError} />}
      <Alert type="info" title="实收金额按银行原凭证填写"
        description="保存仅登记待核实凭证。银行核实后返回原付款子单关联到账；原子单金额和渠道状态不证明银行已到账。已有凭证时请直接回原子单关联。" /></>}
  </QueryState>;
}
