/** 权益页面复用正式HTTP、公共缓存和目录选择；输入只引用已存在的业务对象。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, Input, QueryState, Select, useCoreRequest } from "@rental-os/platform-admin/core";
import { DataTableStatus } from "@rental-os/platform-admin/ui";
import { PartyPage } from "@rental-os/multimodal-core/contracts";
import { ChargeDefinitionPage } from "../../src/billing/contracts";
import { TransportPage } from "../../src/transport-resources/contracts";
import { BenefitRulePage } from "../../src/benefits/contracts";
import { useDirectoryNavigation } from "../directory-shared";
export { destination, permit, options, useDirectoryNavigation as useBenefitsNavigation } from "../directory-shared";
export { at } from "../billing/shared";
export const benefitPath = (enterpriseId: string, suffix = "") => `/enterprises/${encodeURIComponent(enterpriseId)}/benefits${suffix ? `/${suffix}` : ""}`;
export const benefitStates: Record<string, string> = { draft: "草稿", published: "已发布", retired: "停止新发行", deleted: "已删除草稿",
  available: "待使用", reserved: "报价占用中", consumed: "已成交使用", expired: "已到期", revoked: "已撤回", awarded: "已发奖励" };
export const benefitKinds = { coupon: "企业优惠券", points: "建议积分" };
export function BenefitsStatus({ state }: { state: string }) {
  return <DataTableStatus variant="soft" tone={["published", "available", "awarded"].includes(state) ? "success" : ["draft", "reserved"].includes(state) ? "warning" : "neutral"}>{benefitStates[state] ?? state}</DataTableStatus>;
}
export function BenefitsReferenceSelect({ enterpriseId, kind, value, onChange, disabled, multiple = false }: {
  enterpriseId: string; kind: "customer" | "charge" | "route" | "coupon" | "points"; value?: string | string[] | null;
  onChange?: (value: string | string[] | null) => void; disabled?: boolean; multiple?: boolean;
}) {
  const { request, queryKey } = useCoreRequest(), { can } = useDirectoryNavigation(), [search, setSearch] = useState(""), [offset, setOffset] = useState(0);
  const permission = kind === "customer" ? "parties:read" : kind === "charge" ? "billing:read" : kind === "route" ? "transport:read" : "benefits:read";
  const allowed = can(permission);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "benefits-reference", enterpriseId, kind, search, offset], enabled: allowed,
    queryFn: async ({ signal }) => {
      const path = kind === "customer" ? `/enterprises/${enterpriseId}/party-pages` : kind === "charge" ? `/enterprises/${enterpriseId}/billing/charges`
        : kind === "route" ? "/transport-resource-pages" : benefitPath(enterpriseId, "rules");
      const result = await request(path, { signal, params: { search, offset, limit: 20, ...(kind === "customer" ? { kind: "customer", state: "active" }
        : kind === "charge" ? { state: "active" } : kind === "route" ? { kind: "service_route", enterpriseId, state: "published" } : { kind }) } });
      const page = kind === "customer" ? PartyPage.parse(result) : kind === "charge" ? ChargeDefinitionPage.parse(result) : kind === "route" ? TransportPage.parse(result) : BenefitRulePage.parse(result);
      return { total: page.total, rows: page.rows.map(row => ({ value: row.id, label: "legalName" in row ? row.legalName : "title" in row ? row.title : `${row.name}${"version" in row ? ` · v${row.version}` : ""}`,
        disabled: "version" in row && row.state !== "published" })) };
    } });
  const selected = Array.isArray(value) ? value : value ? [value] : [], choices = [...(query.error ? [] : query.data?.rows ?? [])];
  for (const id of selected) if (!choices.some(option => option.value === id)) choices.push({ value: id, label: `已保存关联 · ${id}`, disabled: false });
  return <><Input value={search} allowClear disabled={disabled || !allowed} aria-label="搜索业务对象" placeholder={allowed ? "按名称搜索" : "当前账号缺少目录读取权限"}
    onChange={event => { setSearch(event.target.value); setOffset(0); }} />
    <Select value={multiple ? selected : selected[0]} mode={multiple ? "multiple" : undefined} options={choices} allowClear disabled={disabled || !allowed || Boolean(query.error)}
      onChange={(next: string | string[] | undefined) => onChange?.(multiple ? Array.isArray(next) ? next : [] : typeof next === "string" ? next : null)} />
    <Button disabled={disabled || offset === 0 || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页</Button>
    <Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页</Button>
    {allowed && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}</>;
}
