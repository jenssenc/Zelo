/** 核销、对账和票据共用原已确认费用选择；展示原账，不代算可核销或可开票额度。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, Input, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { SettlementId, type BusinessReference } from "../../src/settlements/contracts";
import { chargeSelectionPage, selectedCharge } from "./source-selection";
import { directionLabels, settlementPath, useSettlementNavigation } from "./shared";

interface Props { enterpriseId: string; value?: string; onChange?(id: string | undefined): void; disabled?: boolean;
  counterpartyId?: string; direction?: "receivable" | "payable"; business?: BusinessReference;
  statementAmount?: { canUseAvailable: boolean; onSelect(amount: string): void } }
export function ConfirmedChargeSelect(props: Props) {
  const { queryKey } = useCoreRequest();
  return <ChargePicker key={JSON.stringify([queryKey, props.enterpriseId, props.counterpartyId, props.direction, props.business])} {...props} />;
}
function ChargePicker({ enterpriseId, value, onChange, disabled, counterpartyId, direction, business, statementAmount }: Props) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useSettlementNavigation();
  const [search, setSearch] = useState(""), [offset, setOffset] = useState(0), tenantId = session.data?.tenantId;
  const allowed = can("settlements:read") && Boolean(tenantId), filters = { counterpartyId, direction, business };
  const query = useQuery({ queryKey: [...queryKey, "confirmed-charge-selection", enterpriseId, filters, search, offset], enabled: allowed,
    queryFn: async ({ signal }) => {
      if (!tenantId) throw new Error("当前租户身份尚未就绪");
      return chargeSelectionPage(await request(settlementPath(enterpriseId, "charges"), { params: { counterpartyId, direction, businessId: business?.id, search, offset, limit: 20 }, signal }), { tenantId, enterpriseId, ...filters });
    } });
  const detail = useQuery({ queryKey: [...queryKey, "selected-confirmed-charge", enterpriseId, filters, value], enabled: allowed && SettlementId.safeParse(value).success,
    queryFn: async ({ signal }) => {
      if (!tenantId || !value) throw new Error("尚未选择原费用");
      return selectedCharge(await request(settlementPath(enterpriseId, `charges/${encodeURIComponent(value)}`), { signal }), { tenantId, enterpriseId, chargeId: value, ...filters });
    } });
  const ready = allowed && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle";
  const current = allowed && detail.isSuccess && !detail.isPlaceholderData && !detail.isFetching && detail.fetchStatus === "idle" ? detail.data : undefined;
  const capacity = current?.statementCapacity?.chargeId === current?.charge.id && current?.statementCapacity?.confirmedGross === current?.balance.amounts.gross
    ? current?.statementCapacity : undefined;
  const choices = (ready ? query.data?.rows ?? [] : []).map(row => ({ value: row.id,
    label: `${row.chargeName} · ${directionLabels[row.direction]} · ${row.direction === "receivable" ? row.buyer.legalName : row.seller.legalName} · CNY ${row.amounts.gross} · ${row.id}` }));
  if (value && !choices.some(row => row.value === value)) choices.push({ value, label: current ? current.charge.chargeName : `原关联 · ${value}` });
  // 原开票岗位可能没有财务目录读权；保留原编号输入，写入仍由原服务逐费用复权。
  if (!allowed) return <Input aria-label="原已确认费用编号" value={value} disabled={disabled} onChange={event => onChange?.(event.target.value)} />;
  return <>
    <Input aria-label="搜索原费用编号" placeholder="原费用编号" value={search} disabled={disabled} allowClear
      onChange={event => { setSearch(event.target.value); setOffset(0); }} />
    <Select aria-label="选择原已确认费用" value={value} disabled={disabled || !ready} options={choices} allowClear onChange={next => {
      if (next && !query.data?.rows.some(row => row.id === next)) throw new Error("请从当前读取的费用列表选择"); onChange?.(next);
    }} />
    <Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页费用</Button>
    <Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页费用</Button>
    <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
    {ready && !query.data?.rows.length && <Alert type="info" title="本页没有已确认费用" description="可翻页查找，或先确认原费用草稿。" />}
    {value && <QueryState loading={detail.isPending || detail.isFetching} error={detail.error} onRetry={() => detail.refetch({ throwOnError: true })}>
      {current && <Alert type="info" title={`当前费用价税合计 CNY ${current.balance.amounts.gross} · 未清 CNY ${current.balance.outstandingGross}`}
        description="核销仍核款项占用与费用余额；开票额度另按原价税、争议和蓝红票核定。" />}
      {current && statementAmount && (capacity ? <>
        <Alert type={capacity.availableGross.startsWith("-") ? "warning" : "info"}
          title={`有效账单已归集 CNY ${capacity.assignedGross} · 可新归集 CNY ${capacity.availableGross}`}
          description={capacity.availableGross.startsWith("-") ? "当前费用已调减，请先按原账单办理替代或异议处理；负余额保留。"
            : statementAmount.canUseAvailable ? "本金额只扣有效账单归集，实际收款和开票分别办理。保存和提交时仍核当前原账。"
              : "当前可新归集额未排除正在编辑或替代的原账单；本次金额仍按原账单逐行核对。"} />
        {statementAmount.canUseAvailable && <Button disabled={disabled || !session.isCurrent("multimodal") || !can("settlements:reconcile")
          || capacity.availableGross.startsWith("-") || capacity.availableGross === "0.00"} onClick={() => {
          if (!current || !capacity || !session.isCurrent("multimodal") || !can("settlements:read") || !can("settlements:reconcile")
            || capacity.availableGross.startsWith("-") || capacity.availableGross === "0.00") throw new Error("请先核对当前原费用及可归集余额");
          statementAmount.onSelect(capacity.availableGross);
        }}>采用当前可归集金额</Button>}
      </> : <Alert type="info" title="原账单归集余额尚未提供" description="不以费用未清额代替可归集额；填写本次核准金额后仍由原服务核对。" />)}
    </QueryState>}
  </>;
}
