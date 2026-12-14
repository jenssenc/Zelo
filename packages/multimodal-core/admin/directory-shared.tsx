/** 主体页面只组合底座公开组件与已登记路由；数据范围、金额和资格由Core服务确定。 */
import * as AdminCore from "@rental-os/platform-admin/core";
import type { ComponentType } from "react";
import { corePageKey, resolveCorePageLocation } from "@rental-os/core-contracts";
import { useQuery } from "@tanstack/react-query";
import { WorkplaceScope } from "../src/enterprise-workspace/contracts";
import { Alert, CorePage, useCorePageHost, useCoreSession, useCoreRequest } from "@rental-os/platform-admin/core";
import { DataTableStatus } from "@rental-os/platform-admin/ui";
import type { Party } from "@rental-os/multimodal-core/contracts";
// 新宿主提供业务页引用。旧组合没有该出口时保留手工办理，不构造本地助手。
type TransportReferenceProps = { kind: "record"; id: string; revision: number; label: string;
  facts: readonly { label: string; value: string }[]; skills: readonly string[]; compact?: boolean };
export const TransportAgentReference: ComponentType<TransportReferenceProps> =
  Reflect.get(AdminCore, "CoreAgentReference") ?? (() => null);
export const scopeLabels = { road: "公路", rail: "铁路", water: "水运", air: "航空", warehouse: "仓储", customs: "通关", handling: "装卸", "dangerous-goods": "特殊货物" };
export const memberLabels = { administrator: "客户管理员", business: "业务办理", finance: "账单与发票", viewer: "查询" };
export const qualificationLabels = { "business-license": "主体证明", transport: "运输资格", service: "服务资格", "special-cargo": "特殊货物资格", insurance: "保险资料", other: "其他证明" };
export const stateLabels: Record<string, string> = { draft: "草稿", active: "启用", inactive: "停用新增业务", deleted: "已删除草稿",
  verified: "人工已核验", disabled: "已停用", revoked: "已撤销", unverified: "待核验", valid: "有效", expired: "已到期", "not-yet-valid": "未生效" };
export const options = (values: Record<string, string>) => Object.entries(values).map(([value, label]) => ({ value, label }));
export const permit = (permission: string) => { const [resource, action] = permission.split(":"); return [{ resource, action }]; };
export const destination = (pageId: string, params: Record<string, string> = {}) => ({ coreId: "multimodal", pageId, params });
export const partyDestination = (kind: Party["kind"], enterpriseId: string, partyId: string) =>
  destination(kind === "customer" ? "shipper-detail" : "carrier-party-detail", { enterpriseId, partyId });
export const enterpriseQualifications = (enterpriseId: string) => destination("enterprise-qualifications", { enterpriseId });
export const partyQualifications = (kind: Party["kind"], enterpriseId: string, partyId: string) =>
  destination(kind === "customer" ? "shipper-qualifications" : "carrier-qualifications", { enterpriseId, partyId });
export function DirectoryStatus({ state }: { state: string }) { return <DataTableStatus variant="soft" tone={["active", "verified", "valid"].includes(state)
  ? "success" : ["expired", "revoked"].includes(state) ? "error" : ["draft", "unverified", "not-yet-valid"].includes(state) ? "warning" : "neutral"}>{stateLabels[state] ?? state}</DataTableStatus>; }
export function useDirectoryNavigation() {
  const host = useCorePageHost();
  return { host, params: host.params ?? {}, can: (permission: string) => host.canAccess("multimodal", permit(permission)),
    navigate: (pageId: string, params: Record<string, string> = {}) => {
      const target = host.pages.get(corePageKey("multimodal", pageId));
      if (!target || !host.canAccess("multimodal", target.definition.permissions)) throw new Error("当前页面不可用");
      host.navigate(resolveCorePageLocation(host.pages, destination(pageId, params)));
    } };
}

// 仅控制企业办理入口。业务服务始终按当前身份、企业范围和单据状态重新核权。
export function useEnterpriseWorkAccess(enterpriseId: string, operation: "orders" | "dispatch") {
  const host = useCorePageHost(), session = useCoreSession(), { request, queryKey } = useCoreRequest();
  const enabled = !!session.data && host.canAccess("multimodal", [{ resource: "enterprise", action: "read" }]);
  const scope = useQuery({ queryKey: [...queryKey, "business-workplace"], enabled, gcTime: 0,
    refetchOnMount: "always", refetchOnWindowFocus: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const value = WorkplaceScope.parse(await request("/enterprise-workspaces", { signal }));
      if (!session.isCurrent("multimodal") || value.tenantId !== session.data?.tenantId || value.userId !== session.data?.subjectId)
        throw new Error("当前企业岗位已变化，请重新进入");
      return value;
    } });
  const current = enabled && scope.isSuccess && scope.isFetchedAfterMount && !scope.isPlaceholderData ? scope.data : undefined;
  const member = current && !current.platform && current.rows.find(row => row.enterpriseId === enterpriseId);
  return { pending: enabled && scope.isPending, error: scope.error, retry: () => scope.refetch({ throwOnError: true }),
    canPlan: !!member && ["administrator", "business", "dispatch", "operations"].includes(member.role),
    platform: current?.platform, active: !!member && member.state === "active",
    allowed: !!member && (member.role === "administrator" || (operation === "orders" ? member.role === "business" : ["dispatch", "operations"].includes(member.role))) };
}

// 岗位查询只用于收起不适用的企业动作。财务服务仍按当次身份、成员和原对象复核。
export function useFinanceObserver() {
  const host = useCorePageHost();
  const possible = ["platform-operations:read","supervision:read"].some(key => host.canAccess("multimodal", permit(key)));
  const session = useCoreSession(), { request, queryKey } = useCoreRequest();
  const scope = useQuery({ queryKey: [...queryKey, "finance-workplace"], enabled: possible && !!session.data
    && host.canAccess("multimodal", permit("enterprise:read")), gcTime: 0, refetchOnMount: "always",
    refetchOnWindowFocus: false, meta: { liveRefresh: false }, queryFn: async ({signal}) => {
      const result = WorkplaceScope.parse(await request("/enterprise-workspaces", { signal }));
      if (!session.isCurrent("multimodal") || result.tenantId !== session.data?.tenantId || result.userId !== session.data?.subjectId)
        throw new Error("请重新确认当前岗位");
      return result.platform;
    } });
  return possible && (!scope.isSuccess || !scope.isFetchedAfterMount || scope.isPlaceholderData || scope.data);
}

export function FinanceObserverNotice({ pageId }: { pageId: string }) {
  const { params } = useDirectoryNavigation();
  return <CorePage actions={[{ id: "back", kind: "navigate", label: "返回查询", slot: "navigation",
    to: destination(pageId, { enterpriseId: params.enterpriseId }) }]}>
    <Alert type="info" title="当前账号仅可查询" description="请由交易企业的财务人员或管理员办理。" />
  </CorePage>;
}
