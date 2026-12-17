/** 实际结算页面共用正式目录、组件和原HTTP，不在浏览器推导账务余额。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { AccountSchema, PartyPage } from "@rental-os/multimodal-core/contracts";
import { Button, Input, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { DataTableStatus } from "@rental-os/platform-admin/ui";
import { useDirectoryNavigation } from "../directory-shared";
export { destination, permit, options, useDirectoryNavigation as useSettlementNavigation } from "../directory-shared";
export { at } from "../billing/shared";
export const settlementPath = (enterpriseId: string, suffix: string) => `/enterprises/${encodeURIComponent(enterpriseId)}/settlements/${suffix}`;
export const settlementTabs = { charges: "实际费用", movements: "收付与核销", refunds: "退款", statements: "双方对账", costs: "自营成本", reconciliations: "对账建议草稿" };
export type SettlementTab = keyof typeof settlementTabs;
export const directionLabels = { receivable: "应收", payable: "应付" };
export const closeoutDesks = { scope: "合同财务", sales: "销售应收", procurement: "采购应付", additional: "附加费用", cost: "成本核算",
  claim: "理赔经办", statement: "账单核对", payment: "收付核销", refund: "退款核对", invoice: "票据核验" };
export const stateLabels: Record<string, string> = { draft: "草稿", confirmed: "已确认", void: "已作废", no_receivable: "已核定无应收", pending: "待核实／待确认", unknown: "结果待核",
  rejected: "已拒绝", reserved: "退款已占额", succeeded: "退款已发生", failed: "已核明失败", cancelled: "已取消草稿", disputed: "有异议", superseded: "已被替代", open: "财务待处理", settled: "财务已结清" };
export function SettlementStatus({ state }: { state: string }) {
  return <DataTableStatus variant="soft" tone={["confirmed", "no_receivable", "succeeded", "settled"].includes(state) ? "success" : ["unknown", "disputed"].includes(state) ? "error" : ["pending", "reserved", "draft", "open"].includes(state) ? "warning" : "neutral"}>{stateLabels[state] ?? state}</DataTableStatus>;
}
interface DirectorySelectProps { enterpriseId: string; kind: "customer" | "carrier" | "account";
  value?: string | null; onChange?: (value: string | null) => void; disabled: boolean }
export function SettlementDirectorySelect(props: DirectorySelectProps) {
  const { queryKey } = useCoreRequest();
  return <DirectorySelect key={JSON.stringify([queryKey, props.enterpriseId, props.kind])} {...props} />;
}
function DirectorySelect({ enterpriseId, kind, value, onChange, disabled }: DirectorySelectProps) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { can } = useDirectoryNavigation(), [search, setSearch] = useState(""), [offset, setOffset] = useState(0);
  const tenantId = session.data?.tenantId, allowed = can(kind === "account" ? "accounts:read" : "parties:read") && Boolean(tenantId);
  const query = useQuery({ queryKey: [...queryKey, "settlement-directory", enterpriseId, kind, search, offset], enabled: allowed,
    queryFn: async ({ signal }) => {
      if (kind === "account") {
        const values = z.array(AccountSchema).parse(await request(`/enterprises/${enterpriseId}/accounts`, { signal }));
        if (values.some(row => row.tenantId !== tenantId || row.enterpriseId !== enterpriseId)) throw new Error("账户目录不属于当前租户或企业");
        return { rows: values.filter(row => row.partyId === null && row.state === "verified" && row.currency === "CNY")
          .map(row => ({ value: row.id, label: `${row.accountName} · ${row.bankName} · 尾号${row.accountNumber.slice(-4)}` })), total: 0 };
      }
      const page = PartyPage.parse(await request(`/enterprises/${enterpriseId}/party-pages`, { params: { kind, search, offset, limit: 20 }, signal }));
      if (page.rows.some(row => row.tenantId !== tenantId || row.enterpriseId !== enterpriseId || row.kind !== kind)) throw new Error("往来主体目录不属于当前租户、企业或类型");
      return { rows: page.rows.map(row => ({ value: row.id, label: row.legalName })), total: page.total };
    } });
  const ready = allowed && query.isSuccess && !query.isPlaceholderData && !query.isFetching && query.fetchStatus === "idle" && !query.error;
  const choices = [...(ready && query.data ? query.data.rows : [])];
  if (value && !choices.some(choice => choice.value === value)) choices.push({ value, label: `原关联 · ${value}` });
  return <>{kind !== "account" && <Input value={search} allowClear disabled={disabled || !allowed} aria-label="搜索往来主体" placeholder="客户或供应商名称"
    onChange={event => { setSearch(event.target.value); setOffset(0); }} />}
    <Select value={value ?? undefined} options={choices} disabled={disabled || !ready} allowClear onChange={next => onChange?.(next ?? null)} />
    {kind !== "account" && <><Button disabled={disabled || !offset || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页</Button>
      <Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页</Button></>}
    {allowed && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}</>;
}
