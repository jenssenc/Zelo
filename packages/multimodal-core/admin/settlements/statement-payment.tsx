/** 原采购账单只带入已获权的付款主体和合同范围；实际款项、银行核实及核销仍由原财务服务办理。 */
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, QueryState, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { SettlementId, StatementSchema, type LegalPartySnapshot, type MoneyMovement, type Statement } from "../../src/settlements/contracts";
import { ordinaryChargeOrigin } from "./charge-origin";
import type { FinanceSelectionScope } from "./source-selection";
import { settlementSourceDestination } from "./form-definition";
import { permit, settlementPath, useSettlementNavigation } from "./shared";

const payableStatement = (value: Statement, enterpriseId: string) => value.enterpriseId === enterpriseId && value.direction === "payable"
  && ["pending", "disputed", "confirmed"].includes(value.state) && value.buyer.enterpriseId === enterpriseId
  && value.buyer.directoryPartyId === null && value.seller.directoryPartyId === value.counterpartyId && value.seller.enterpriseId !== enterpriseId;
export function statementPaymentAction(enterpriseId: string, value: Statement): CoreAdminPageAction<unknown> | undefined {
  if (!payableStatement(value, enterpriseId)) return;
  return { id: "statement-payment", kind: "navigate", label: "登记本账单实际付款", permissions: permit("settlements:money"),
    to: settlementSourceDestination(value.enterpriseId, "movement-from-statement", value.id) };
}
export function payableStatementSource(input: unknown, scope: FinanceSelectionScope & { statementId: string }) {
  const value = StatementSchema.parse(input);
  if (value.tenantId !== scope.tenantId || value.id !== scope.statementId || !payableStatement(value, scope.enterpriseId)
    || new Set(value.lines.map(line => line.chargeId)).size !== value.lines.length)
    throw new Error("请读取本企业当前有效的原采购账单；草稿和已替代账单不能作为本次付款来源");
  return value;
}
export function statementPaymentSelection(input: unknown, charges: unknown[], scope: FinanceSelectionScope & { statementId: string }) {
  const statement = payableStatementSource(input, scope);
  if (charges.length !== statement.lines.length) throw new Error("请先完整读取原账单关联费用");
  const partyIdentity = (party: LegalPartySnapshot) => JSON.stringify([party.kind, party.legalName, party.registrationCode, party.enterpriseId, party.directoryPartyId]);
  const originals = statement.lines.map((line, index) => {
    const value = ordinaryChargeOrigin(charges[index], { ...scope, chargeId: line.chargeId });
    if (value.charge.direction !== "payable" || value.charge.counterpartyId !== statement.counterpartyId
      || partyIdentity(value.charge.buyer) !== partyIdentity(statement.buyer) || partyIdentity(value.charge.seller) !== partyIdentity(statement.seller))
      throw new Error("原费用与账单的采购方或供应商不一致，请返回原账核对");
    return value;
  });
  const businesses = new Map(originals.map(value => [JSON.stringify(value.charge.business), value.charge.business]));
  const fields: Pick<MoneyMovement, "kind" | "counterpartyId" | "business" | "currency"> = { kind: "payment", counterpartyId: statement.counterpartyId,
    business: businesses.size === 1 ? originals[0]!.charge.business : null, currency: "CNY" };
  const sourceVersion = JSON.stringify([statement.revision, originals.map(({ charge }) => [charge.id, charge.revision])]);
  return { statement, fields, sourceVersion, businessCount: businesses.size, partyName: statement.seller.legalName };
}

export async function readStatementPaymentSource(request: ReturnType<typeof useCoreRequest>["request"],
  scope: FinanceSelectionScope & { statementId: string }, assertCurrent: () => void, signal?: AbortSignal) {
  assertCurrent();
  const { enterpriseId, statementId } = scope;
  const statement = payableStatementSource(await request(settlementPath(enterpriseId, `statements/${SettlementId.parse(statementId)}`), { signal }), scope), charges: unknown[] = [];
  for (let offset = 0; offset < statement.lines.length; offset += 8) {
    assertCurrent();
    charges.push(...await Promise.all(statement.lines.slice(offset, offset + 8).map(line =>
      request(settlementPath(enterpriseId, `charges/${line.chargeId}`), { signal }))));
  }
  signal?.throwIfAborted();
  assertCurrent();
  return statementPaymentSelection(statement, charges, scope);
}

interface Props { enterpriseId: string; statementId: string; disabled: boolean; onSelect(value: ReturnType<typeof statementPaymentSelection>): void }
export function StatementPaymentPicker(props: Props) {
  const { queryKey } = useCoreRequest();
  return <OriginalStatementPayment key={JSON.stringify([queryKey, props.enterpriseId, props.statementId])} {...props} />;
}
function OriginalStatementPayment({ enterpriseId, statementId, disabled, onSelect }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation(), tenantId = session.data?.tenantId;
  const allowed = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const query = useQuery({ queryKey: [...queryKey, "statement-payment-origin", enterpriseId, statementId], enabled: allowed, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("当前原账读取权限尚未就绪");
      return readStatementPaymentSource(request, { tenantId, enterpriseId, statementId }, () => {
        if (!session.isCurrent("multimodal") || !can("settlements:read")) throw new Error("当前原账读取权限已变化");
      }, signal);
    } });
  const ready = allowed && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" && !query.error;
  if (!allowed) return <Alert type="warning" title="请先取得本企业原账读取权限" />;
  return <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {ready && query.data && <><RecordFacts items={[
      { key: "statement", label: "原采购账单", value: query.data.statement.id },
      { key: "party", label: "原供应商", value: query.data.partyName },
      { key: "business", label: "付款合同范围", value: query.data.fields.business ? query.data.fields.business.id : `同一供应商的 ${query.data.businessCount} 份原合同` }
    ]} /><Button disabled={disabled} onClick={() => query.refetch()}>重新读取原账单及费用</Button>
      <Button disabled={disabled || !can("settlements:money")} onClick={() => {
      if (!ready || !query.data || !session.isCurrent("multimodal") || !can("settlements:read") || !can("settlements:money"))
        throw new Error("请先核对当前原账单与付款登记权限");
      onSelect(query.data);
    }}>采用原账单付款主体</Button>
      <Alert type="info" title="按银行原凭证填写本次实付款"
        description={query.data.fields.business ? "账单与款项分别办理。保存后仍须核实实际付款，再按原费用核销。"
          : "此账单跨合同，本凭证不预设某一合同。核实后按同一供应商的原费用逐行核销。"} /></>}
  </QueryState>;
}
