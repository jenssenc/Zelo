/** 付款准备只选择已获权的原销售费用；不按页面余额给付金额，也不确认付款或到账。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, QueryState, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { SettlementId } from "../../src/settlements/contracts";
import { ConfirmedChargeSelect } from "./charge-select";
import { ordinaryChargeOrigin } from "./charge-origin";
import type { FinanceSelectionScope } from "./source-selection";
import { settlementPath, useSettlementNavigation } from "./shared";

export function paymentChargeSelection(input: unknown, scope: FinanceSelectionScope & { chargeId: string }) {
  const { charge, partyName } = ordinaryChargeOrigin(input, scope);
  if (charge.direction !== "receivable" || charge.source.kind === "commission")
    throw new Error("此入口只准备原销售合同客户付款；采购和受托费用请从原收付凭证办理");
  return { enterpriseId: charge.enterpriseId, customerId: charge.counterpartyId, businessKind: charge.business.kind,
    businessId: charge.business.id, chargeId: charge.id, statementId: null, accountId: null, amount: "",
    originalCharge: { title: charge.chargeName, customerName: partyName, sellerName: charge.seller.legalName } };
}
export type PaymentChargeSelection = ReturnType<typeof paymentChargeSelection>;
interface PaymentRow { enterpriseId: string; customerId: string; businessKind: "transport" | "service"; businessId: string;
  accountId: string; chargeId?: string | null; statementId?: string | null; amount: string }
/** 原一合同一子单可含多笔费用；合同预收仍保持独立，不和实际费用混合。 */
export function paymentPreparationItems(rows: readonly PaymentRow[], normalizeAmount: (value: string) => string) {
  const items = new Map<string, { enterpriseId: string; customerId: string; accountId: string; business: { kind: "transport" | "service"; id: string };
    debts: { chargeId: string | null; statementId: string | null; amount: string }[] }>();
  rows.forEach((row, index) => {
    const key = JSON.stringify([row.enterpriseId, row.customerId, row.businessKind, row.businessId, row.accountId, row.chargeId ? "charge" : index]);
    const item = items.get(key) ?? { enterpriseId: row.enterpriseId, customerId: row.customerId, accountId: row.accountId,
      business: { kind: row.businessKind, id: row.businessId }, debts: [] };
    item.debts.push({ chargeId: row.chargeId || null, statementId: row.statementId || null, amount: normalizeAmount(row.amount) });
    items.set(key, item);
  });
  return [...items.values()];
}
interface Props { enterpriseId: string; initialChargeId?: string; disabled: boolean; onSelect(value: PaymentChargeSelection): void }
export function PaymentChargePicker(props: Props) {
  const { queryKey } = useCoreRequest();
  return <OriginalPaymentCharge key={JSON.stringify([queryKey, props.enterpriseId, props.initialChargeId])} {...props} />;
}
function OriginalPaymentCharge({ enterpriseId, initialChargeId, disabled, onSelect }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const [chargeId, setChargeId] = useState<string | undefined>(() => SettlementId.safeParse(initialChargeId).success ? initialChargeId : undefined);
  const [selectionError, setSelectionError] = useState<string>();
  const tenantId = session.data?.tenantId, allowed = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const query = useQuery({ queryKey: [...queryKey, "payment-charge-source", enterpriseId, chargeId], enabled: allowed && Boolean(chargeId), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (!tenantId || !chargeId) throw new Error("请先选择本企业的原销售费用");
      return paymentChargeSelection(await request(settlementPath(enterpriseId, `charges/${encodeURIComponent(chargeId)}`), { signal }), { tenantId, enterpriseId, chargeId });
    } });
  const ready = allowed && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" && !query.error;
  if (!allowed) return null;
  return <>
    <Form.Item label="选入本企业已确认销售费用"><ConfirmedChargeSelect enterpriseId={enterpriseId} direction="receivable" value={chargeId}
      disabled={disabled} onChange={value => { setChargeId(value); setSelectionError(undefined); }} /></Form.Item>
    {chargeId && <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {ready && query.data && <><RecordFacts items={[
        { key: "charge", label: "原费用", value: query.data.originalCharge.title }, { key: "seller", label: "收款企业", value: query.data.originalCharge.sellerName },
        { key: "customer", label: "原合同客户", value: query.data.originalCharge.customerName }, { key: "business", label: "原合同", value: query.data.businessId }
      ]} /><Button disabled={disabled} onClick={() => {
        setSelectionError(undefined);
        try { if (!ready || !query.data) throw new Error("请先完成当前原费用读取"); onSelect(query.data); }
        catch (error) { setSelectionError(error instanceof Error ? error.message : "未能选入，请核对原费用"); }
      }}>选入付款明细</Button></>}
    </QueryState>}
    {selectionError && <Alert type="error" title="本项尚未选入" description={selectionError} />}
    <Alert type="info" title="选入费用后核实本次付款金额和收款账户"
      description="保存只是准备付款明细；付款人确认、实际支付、银行到账和核销仍分别办理。" />
  </>;
}
