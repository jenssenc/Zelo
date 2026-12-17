/** 普通对账准备的原账单选择；沿原列表/详情读取，不由页面确认账单、计算应收或执行核销。 */
import { useLayoutEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Input, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { SettlementId, type MoneyMovement, type Statement } from "../../src/settlements/contracts";
import { reconciliationStatementPage, reconciliationStatementSource } from "./statement-selection";
import { settlementPath, stateLabels, useSettlementNavigation } from "./shared";

interface Props { enterpriseId: string; movement?: MoneyMovement; value?: string | null; disabled?: boolean;
  onChange?(id: string | undefined): void; onReady(value: Statement | undefined): void }
export function ReconciliationStatementSelect(props: Props) {
  const { queryKey } = useCoreRequest();
  return <StatementPicker key={JSON.stringify([queryKey, props.enterpriseId, props.movement?.id, props.movement?.revision])} {...props} />;
}
function StatementPicker({ enterpriseId, movement, value, disabled, onChange, onReady }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const [search, setSearch] = useState(""), [offset, setOffset] = useState(0), tenantId = session.data?.tenantId;
  const allowed = Boolean(movement && tenantId && movement.tenantId === tenantId && movement.enterpriseId === enterpriseId
    && movement.state !== "rejected" && session.isCurrent("multimodal") && can("settlements:read"));
  const scope = [tenantId, enterpriseId, movement?.id, movement?.revision, movement?.counterpartyId, movement?.kind];
  const page = useQuery({ queryKey: [...queryKey, "reconciliation-statement-selection", ...scope, search, offset], enabled: allowed, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      if (!movement || !allowed) throw new Error("请先读取原收付款凭证");
      return reconciliationStatementPage(await request(settlementPath(enterpriseId, "statements"), {
        params: { search, offset, limit: 20, counterpartyId: movement.counterpartyId, direction: movement.kind === "receipt" ? "receivable" : "payable" }, signal
      }), movement);
    } });
  const detail = useQuery({ queryKey: [...queryKey, "reconciliation-selected-statement", ...scope, value],
    enabled: allowed && SettlementId.safeParse(value).success, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!movement || !allowed || !value) throw new Error("请先读取原款项并选择账单");
      return reconciliationStatementSource(await request(settlementPath(enterpriseId, `statements/${encodeURIComponent(value)}`), { signal }), movement, value);
    } });
  const ready = allowed && page.isSuccess && !page.isPlaceholderData && !page.isFetching && page.fetchStatus === "idle";
  const current = allowed && detail.isSuccess && !detail.isPlaceholderData && !detail.isFetching && detail.fetchStatus === "idle" ? detail.data : undefined;
  useLayoutEffect(() => { onReady(current); return () => onReady(undefined); }, [current, onReady]);
  const label = (row: Statement) => `${stateLabels[row.state]} · ${row.seller.legalName} → ${row.buyer.legalName} · 归集 CNY ${row.amount} · ${row.id}`;
  const choices = (ready ? page.data.rows : []).map(row => ({ value: row.id, label: label(row) }));
  if (value && !choices.some(row => row.value === value)) choices.push({ value, label: current ? label(current) : "原账单待读取" });
  return <>
    <Input aria-label="搜索原账单" placeholder="原账单编号" value={search} maxLength={160} allowClear disabled={disabled || !allowed}
      onChange={event => { setSearch(event.target.value); setOffset(0); }} />
    <Select aria-label="选择同主体原账单" value={value ?? undefined} options={choices} disabled={disabled || !ready} allowClear onChange={next => {
      if (!allowed || !ready || next && !page.data.rows.some(row => row.id === next)) throw new Error("请从当前原账单列表选择");
      onReady(undefined); onChange?.(next);
    }} />
    <Button disabled={disabled || !ready || !offset} onClick={() => setOffset(offset - 20)}>上一页账单</Button>
    <Button disabled={disabled || !ready || offset + 20 >= (page.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页账单</Button>
    {value && <Button disabled={disabled || !allowed || detail.isFetching} onClick={() => detail.refetch({ throwOnError: true })}>核对当前账单</Button>}
    {!allowed ? <Alert type="info" title="请先选择当前原收付款凭证" /> : <>
      <QueryState loading={page.isPending || page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>{null}</QueryState>
      {ready && !page.data.rows.length && <Alert type="info" title="本页没有可选账单" description="可继续翻页；未引用账单时也可按原费用准备建议。" />}
      {value && <QueryState loading={detail.isPending || detail.isFetching} error={detail.error} onRetry={() => detail.refetch({ throwOnError: true })}>{null}</QueryState>}
    </>}
    {current && <Alert type="info" title={`已读取原账单 ${current.lines.length} 行费用`} description="逐行选择本次候选；原服务仍核已确认费用、原款项绑定合同及当前余额，账单归集额不代表可核销金额。" />}
  </>;
}
