/** 主体页面只组合底座公开组件与已登记路由；数据范围、金额和资格由Core服务确定。 */
import * as AdminCore from "@rental-os/platform-admin/core";
import type { ComponentType } from "react";
import { corePageKey, resolveCorePageLocation } from "@rental-os/core-contracts";
import { Alert, CorePage, useCorePageHost } from "@rental-os/platform-admin/core";
import { DataTableStatus } from "@rental-os/platform-admin/ui";
import type { Party } from "@rental-os/multimodal-core/contracts";
// 新宿主提供业务页引用。旧组合没有该出口时保留手工办理，不构造本地助手。
type TransportReferenceProps = { kind: "record"; resourceType?: string; id: string; revision: number; label: string;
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

// 岗位查询只用于收起不适用的企业动作。财务服务仍按当次身份、成员和原对象复核。
export function useEnterpriseWorkAccess(_enterpriseId: string, _operation: "orders" | "dispatch") {
  const platform = useFinanceObserver();
  return { allowed: !platform, platform, active: !platform, pending: false, error: null, retry: async () => undefined };
}
export function useFinanceObserver() {
  const host = useCorePageHost();
  const possible = ["platform-operations:read","supervision:read"].some(key => host.canAccess("multimodal", permit(key)));
  return possible;
}

export function FinanceObserverNotice({ pageId }: { pageId: string }) {
  const { params } = useDirectoryNavigation();
  return <CorePage actions={[{ id: "back", kind: "navigate", label: "返回查询", slot: "navigation",
    to: destination(pageId, { enterpriseId: params.enterpriseId }) }]}>
    <Alert type="info" title="当前账号仅可查询" description="请由交易企业的财务人员或管理员办理。" />
  </CorePage>;
}
