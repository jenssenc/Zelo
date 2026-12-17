/** 只为已登记页面安排业务菜单分组；路由、面包屑和权限继续沿原页面贡献。 */
import type { CoreAdminPage } from "@rental-os/core-contracts";

const groups = [
  { title: "订单管理", pages: ["orders-pool", "orders", "quote-negotiations", "customer-address-books"] },
  { title: "运输履约", pages: ["transport-plans", "waybills", "handovers", "containers", "exceptions", "plan-etas"] },
  { title: "客户与物流企业", pages: ["shipper-management", "carrier-management", "enterprises"] },
  { title: "运力资源", pages: ["transport", "resource-safety"] },
  { title: "财务结算", pages: ["billing", "settlements", "invoices", "directory", "payment-integrations", "merchant-verification-home"] },
  { title: "运营服务", pages: ["portal", "notification-publishing", "messages", "support", "benefits", "knowledge-bindings"] },
  { title: "统计监管", pages: ["reporting", "reporting-operations", "report-subscriptions"] },
  { title: "系统设置", pages: ["client-channels", "carrier-integrations", "setup"] },
] as const;

const menus = new Map<string, NonNullable<CoreAdminPage<unknown>["menu"]>>(
  groups.flatMap((group, groupIndex) => group.pages.map((pageId, pageIndex) => [pageId, {
    group: group.title, order: groupIndex * 100 + pageIndex * 10,
  }])),
);

export function groupMultimodalAdminPages<TComponent>(pages: readonly CoreAdminPage<TComponent>[]): CoreAdminPage<TComponent>[] {
  return pages.map(page => {
    const menu = menus.get(page.id);
    return menu ? { ...page, menu: { ...page.menu, ...menu } } : page;
  });
}
