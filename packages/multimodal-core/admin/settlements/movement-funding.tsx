/** 原款项详情的只读资金字段；核同一银行来源版本，金额全部取Core，不自算可用额。 */
import { useQuery } from "@tanstack/react-query";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import type { ComponentType } from "react";
import { Alert, QueryState, useCoreRequest } from "@rental-os/platform-admin/core";
import { DataTableMoney, RecordFacts } from "@rental-os/platform-admin/ui";
import { SettlementMovementFundingSchema } from "../../src/settlements/movement-funding/contracts";
import { at, settlementPath } from "./shared";

export interface MovementFundingTarget {
  enterpriseId: string; movementId: string; movementRevision: number; bankFundingFingerprint: string; disabled: boolean;
}
export function SettlementMovementFundingPanel(target: MovementFundingTarget) {
  const { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "settlement-movement-funding", target.enterpriseId, target.movementId,
    target.movementRevision, target.bankFundingFingerprint], enabled: !target.disabled, staleTime: 0, queryFn: async ({ signal }) => {
    const value = SettlementMovementFundingSchema.parse(await request(settlementPath(target.enterpriseId, `movements/${encodeURIComponent(target.movementId)}/funding`), { signal }));
    if (value.enterpriseId !== target.enterpriseId || value.movementId !== target.movementId || value.movementRevision !== target.movementRevision
      || value.bankFundingFingerprint !== target.bankFundingFingerprint) throw new Error("原款项及占用来源已变化，请先刷新原款项再核对可用额");
    return value;
  } });
  const value = !target.disabled && query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle" ? query.data : undefined;
  const amount = (value: string | null) => value === null ? "尚待核实" : <DataTableMoney formatted={`CNY ${value}`} />;
  if (target.disabled) return <Alert type="info" title="请先完成原款项读取，再核对当前可用额" />;
  if (!query.error && query.fetchStatus === "paused") return <Alert type="info" title="资金读取已暂停，恢复连接后请重新核对" />;
  return <QueryState loading={query.isPending || query.isFetching} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {value && <>
      <RecordFacts items={[
        { key: "unallocated", label: "当前未核销资金上限", value: amount(value.availableUnallocatedAmount) },
        { key: "refundable", label: "当前资金可退上限", value: amount(value.availableForRefund) },
        { key: "distribution", label: "受益分配占用", value: amount(value.distributionHeldAmount) },
        { key: "prepaid", label: "已结转预收占用", value: amount(value.purposeHeldAmount) },
        { key: "source-time", label: "来源更新时间", value: value.sourceUpdatedAt === null ? "未记录" : at(value.sourceUpdatedAt) }
      ]} />
      <Alert type="info" title="核销和退款仍须核对原业务依据" description="资金上限不代表退款已获批准或资金已退，办理仍走原财务入口。" />
    </>}
  </QueryState>;
}
/** 本贡献嵌入已登记的原详情；没有新增菜单或独立办理页面。 */
export function createPages(): CoreAdminContribution<ComponentType>["pages"] { return []; }
