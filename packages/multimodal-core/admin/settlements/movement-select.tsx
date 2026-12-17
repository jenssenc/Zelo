/** 对账准备选取原收付凭证；读取原状态，不核实到账、不计算可用额或执行核销。 */
import { useLayoutEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Input, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { SettlementId, type MoneyMovement } from "../../src/settlements/contracts";
import { movementSelectionPage, selectedMovement } from "./source-selection";
import { at, settlementPath, stateLabels, useSettlementNavigation } from "./shared";

interface Props { enterpriseId: string; value?: string; onChange?(id: string | undefined): void; disabled?: boolean;
  onReady(value: MoneyMovement | undefined): void }
export function ReconciliationMovementSelect(props: Props) {
  const { queryKey } = useCoreRequest();
  return <MovementPicker key={JSON.stringify([queryKey, props.enterpriseId])} {...props} />;
}
function MovementPicker({ enterpriseId, value, onChange, disabled, onReady }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const [search, setSearch] = useState(""), [offset, setOffset] = useState(0), tenantId = session.data?.tenantId;
  const allowed = Boolean(tenantId) && session.isCurrent("multimodal") && can("settlements:read");
  const page = useQuery({ queryKey: [...queryKey, "reconciliation-movement-selection", tenantId, enterpriseId, search, offset],
    enabled: allowed, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("请先取得原收付款读取身份");
      return movementSelectionPage(await request(settlementPath(enterpriseId, "movements"), { params: { search, offset, limit: 20 }, signal }), { tenantId, enterpriseId });
    } });
  const detail = useQuery({ queryKey: [...queryKey, "reconciliation-selected-movement", tenantId, enterpriseId, value],
    enabled: allowed && SettlementId.safeParse(value).success, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      if (!tenantId || !value) throw new Error("尚未选择原收付款凭证");
      return selectedMovement(await request(settlementPath(enterpriseId, `movements/${encodeURIComponent(value)}`), { signal }), { tenantId, enterpriseId, movementId: value });
    } });
  const ready = allowed && page.isSuccess && !page.isPlaceholderData && !page.isFetching && page.fetchStatus === "idle";
  const current = allowed && detail.isSuccess && !detail.isPlaceholderData && !detail.isFetching && detail.fetchStatus === "idle" ? detail.data.movement : undefined;
  useLayoutEffect(() => { onReady(current); return () => onReady(undefined); }, [current, onReady]);
  const label = (row: MoneyMovement) => `${row.kind === "receipt" ? "收款" : "付款"} · ${stateLabels[row.state]} · 原凭证 ${row.amount} 元 · ${row.actualPayer} → ${row.actualPayee} · ${at(row.occurredAt)}`;
  const choices = (ready ? page.data.rows : []).map(row => ({ value: row.id, label: label(row) }));
  if (value && !choices.some(row => row.value === value)) choices.push({ value, label: current ? label(current) : "原凭证待读取" });
  return <>
    <Input aria-label="搜索原收付款凭证" placeholder="原凭证编号" value={search} disabled={disabled || !allowed} maxLength={160} allowClear
      onChange={event => { setSearch(event.target.value); setOffset(0); }} />
    <Select aria-label="选择原收付款凭证" value={value} disabled={disabled || !ready} options={choices} allowClear onChange={next => {
      if (!allowed || !ready || next && !page.data.rows.some(row => row.id === next)) throw new Error("请从当前原凭证列表选择");
      onReady(undefined); onChange?.(next);
    }} />
    <Button disabled={disabled || !ready || !offset} onClick={() => setOffset(offset - 20)}>上一页凭证</Button>
    <Button disabled={disabled || !ready || offset + 20 >= (page.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页凭证</Button>
    {!allowed ? <Alert type="warning" title="当前没有原收付款读取权限" /> : <>
      <QueryState loading={page.isPending || page.isFetching} error={page.error} onRetry={() => page.refetch({ throwOnError: true })}>{null}</QueryState>
      {ready && !page.data.rows.length && <Alert type="info" title="本页没有可用于对账的凭证" description="可继续翻页，或先登记原收付款凭证；被拒绝的凭证不能准备核销建议。" />}
      {value && <QueryState loading={detail.isPending || detail.isFetching} error={detail.error} onRetry={() => detail.refetch({ throwOnError: true })}>{null}</QueryState>}
    </>}
    {current && <Alert type={current.state === "confirmed" ? "info" : "warning"} title={`原凭证${stateLabels[current.state]}，${current.business ? "候选限定原绑定合同" : "候选限定本企业同一往来主体"}`}
      description="凭证金额不是当前可核销余额。准备建议由原服务扣除占额；尚未核实到账的款项不能据此完成核销。" />}
  </>;
}
