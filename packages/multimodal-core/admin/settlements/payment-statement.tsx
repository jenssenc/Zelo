/** 销售账单逐行选入原付款准备；保留账单与合同关系，认可范围和待付占额仍由原付款服务核定。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Form, QueryState, Select, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { SettlementId, StatementSchema, type Statement } from "../../src/settlements/contracts";
import { statementPaymentText } from "../../src/settlements/statement-disputes/client";
import { StatementDisputeView } from "../../src/settlements/statement-disputes/contracts";
import { paymentChargeSelection } from "./payment-charge";
import { selectedCharge, type FinanceSelectionScope } from "./source-selection";
import { paymentPreparationDestination } from "./form-definition";
import { permit, settlementPath, useSettlementNavigation } from "./shared";

const eligible = (value: Statement, enterpriseId: string) => value.enterpriseId === enterpriseId && value.direction === "receivable"
  && ["pending", "disputed", "confirmed"].includes(value.state) && value.seller.enterpriseId === enterpriseId
  && value.seller.directoryPartyId === null && value.buyer.directoryPartyId === value.counterpartyId;
export function paymentStatementAction(enterpriseId: string, value: Statement): CoreAdminPageAction<unknown> | undefined {
  if (!eligible(value, enterpriseId)) return;
  return { id: "payment-from-statement", kind: "navigate", label: "按本账单准备付款明细", permissions: permit("settlements:prepare"),
    to: paymentPreparationDestination(value.enterpriseId, "statement", value.id) };
}
export function paymentStatementSource(input: unknown, scope: FinanceSelectionScope & { statementId: string }) {
  const value = StatementSchema.parse(input);
  if (value.tenantId !== scope.tenantId || value.id !== scope.statementId || !eligible(value, scope.enterpriseId)
    || new Set(value.lines.map(line => line.chargeId)).size !== value.lines.length)
    throw new Error("请从本企业当前有效的原销售账单准备付款，草稿或已替代账单不可采用");
  return value;
}
export function paymentStatementBalance(input: unknown, statement: Statement) {
  const { statement: reviewed, payment } = StatementDisputeView.parse(input);
  if (reviewed.id !== statement.id || reviewed.tenantId !== statement.tenantId || reviewed.enterpriseId !== statement.enterpriseId
    || reviewed.counterpartyId !== statement.counterpartyId || reviewed.direction !== statement.direction || reviewed.currency !== statement.currency
    || reviewed.revision !== statement.revision || reviewed.state !== statement.state || reviewed.amount !== statement.amount
    || reviewed.lines.length !== statement.lines.length || statement.lines.some(line => !reviewed.lines.some(row => row.chargeId === line.chargeId && row.amount === line.amount)))
    throw new Error("原账单与付款余额的版本不一致，请刷新后核对");
  if (payment && (payment.lines.length !== statement.lines.length || statement.lines.some(line => !payment.lines.some(row => row.chargeId === line.chargeId))))
    throw new Error("当前付款余额没有覆盖原账单全部费用，请刷新后核对");
  return payment ?? null;
}
export function paymentStatementSelection(input: unknown, chargeInput: unknown, scope: FinanceSelectionScope & { statementId: string; chargeId: string }) {
  const statement = paymentStatementSource(input, scope), line = statement.lines.find(value => value.chargeId === scope.chargeId);
  if (!line) throw new Error("所选费用不属于当前原账单");
  const detail = selectedCharge(chargeInput, { ...scope, counterpartyId: statement.counterpartyId, direction: "receivable" });
  const identity = (party: Statement["seller"]) => JSON.stringify([party.kind, party.legalName, party.registrationCode, party.enterpriseId, party.directoryPartyId]);
  if (identity(detail.charge.seller) !== identity(statement.seller) || identity(detail.charge.buyer) !== identity(statement.buyer))
    throw new Error("原费用与账单的销购主体不一致，请先核实原账");
  return { ...paymentChargeSelection(detail, scope), statementId: statement.id,
    originalStatement: { id: statement.id, revision: statement.revision, assignedAmount: line.amount } };
}

interface Props { enterpriseId: string; statementId: string; disabled: boolean; onSelect(value: ReturnType<typeof paymentStatementSelection>): void }
export function PaymentStatementPicker(props: Props) {
  const { queryKey } = useCoreRequest();
  return <OriginalPaymentStatement key={JSON.stringify([queryKey, props.enterpriseId, props.statementId])} {...props} />;
}
function OriginalPaymentStatement({ enterpriseId, statementId, disabled, onSelect }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation(), tenantId = session.data?.tenantId;
  const [chargeId, setChargeId] = useState<string>(), [selectionError, setSelectionError] = useState<string>();
  const allowed = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const statementQuery = useQuery({ queryKey: [...queryKey, "payment-statement-source", enterpriseId, statementId], enabled: allowed,
    staleTime: 0, refetchOnMount: "always", meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (!tenantId || !session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("当前原账读取权限尚未就绪");
      const path = settlementPath(enterpriseId, `statements/${SettlementId.parse(statementId)}`);
      const statement = paymentStatementSource(await request(path, { signal }), { tenantId, enterpriseId, statementId });
      const payment = paymentStatementBalance(await request(`${path}/line-review`, { params: { offset: 0, limit: 1, payment: "current" }, signal }), statement);
      if (!session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("当前原账读取权限已变化");
      return { statement, payment };
    } });
  const current = allowed && statementQuery.isSuccess && !statementQuery.isPlaceholderData && !statementQuery.isFetching
    && statementQuery.fetchStatus === "idle" && !statementQuery.error ? statementQuery.data : undefined;
  const statement = current?.statement, payment = current?.payment;
  const detailQuery = useQuery({ queryKey: [...queryKey, "payment-statement-charge", enterpriseId, statementId, statement?.revision, chargeId],
    enabled: Boolean(statement && chargeId && statement.lines.some(line => line.chargeId === chargeId)), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!tenantId || !statement || !chargeId || !session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("请先读取原账单并选择本次费用");
      return paymentStatementSelection(statement, await request(settlementPath(enterpriseId, `charges/${SettlementId.parse(chargeId)}`), { signal }),
        { tenantId, enterpriseId, statementId, chargeId });
    } });
  const selected = statement && detailQuery.isSuccess && !detailQuery.isPlaceholderData && !detailQuery.isFetching && detailQuery.fetchStatus === "idle"
    && !detailQuery.error ? detailQuery.data : undefined;
  const selectedPayment = payment?.lines.find(line => line.chargeId === chargeId);
  if (!allowed) return <Alert type="warning" title="请先取得本企业原账读取权限" />;
  return <QueryState loading={statementQuery.isPending || statementQuery.isFetching} error={statementQuery.error} onRetry={() => statementQuery.refetch({ throwOnError: true })}>
    {statement && <><Form.Item label="选入本账单原费用"><Select value={chargeId} disabled={disabled || !payment} allowClear options={statement.lines.map(line => {
      const balance = payment?.lines.find(row => row.chargeId === line.chargeId);
      return { value: line.chargeId, disabled: !balance || balance.availableGross === "0.00",
        label: `${statement.chargeSnapshots.find(row => row.chargeId === line.chargeId)?.name ?? line.chargeId} · ${balance ? `可安排 ${balance.availableGross} 元` : "付款余额待核"}` };
    })} onChange={value => { setChargeId(value); setSelectionError(undefined); }} /></Form.Item>
      {!payment && <Alert type="info" title="当前付款余额待核" description="核对原账单及款项后刷新，再选入实际可安排的费用。" />}
      {chargeId && <QueryState loading={detailQuery.isPending || detailQuery.isFetching} error={detailQuery.error} onRetry={() => detailQuery.refetch({ throwOnError: true })}>
        {selected && <><RecordFacts items={[
          { key: "charge", label: "原费用", value: selected.originalCharge.title }, { key: "customer", label: "原客户", value: selected.originalCharge.customerName },
          { key: "business", label: "原合同", value: selected.businessId }, { key: "statement", label: "原账单", value: selected.statementId },
          { key: "payment", label: "本行付款余额", value: selectedPayment ? statementPaymentText(selectedPayment) : "待核", wide: true }
        ]} /><Button disabled={disabled || !can("settlements:prepare") || !selectedPayment || selectedPayment.availableGross === "0.00"} onClick={() => {
          setSelectionError(undefined);
          try {
            if (!selected || !session.isCurrent("multimodal") || !can("settlements:read") || !can("settlements:prepare")) throw new Error("请先核对当前账单及付款准备权限");
            if (!selectedPayment || selectedPayment.availableGross === "0.00") throw new Error("本行当前没有可安排金额，请复核原账");
            onSelect(selected);
          } catch (error) { setSelectionError(error instanceof Error ? error.message : "本行尚未选入，请核对原账单"); }
        }}>选入本行付款明细</Button></>}
      </QueryState>}
      {selectionError && <Alert type="error" title="本行尚未选入" description={selectionError} />}
      <Alert type="info" title="本次只填写核准支付的部分"
        description="本次金额仍按真实付款安排填写。保存时原服务会重新核对账单、核销和待付占用。" /></>}
  </QueryState>;
}
