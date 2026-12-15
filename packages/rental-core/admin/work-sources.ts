/** 工作台贡献使用原portable Rental读口；经营空间、资金待办及对象权仍由原服务决定。 */
import type { CoreWorkSource, CoreWorkItem } from "@rental-os/platform-admin/core";
import type { RentalOrderPage, RentalWorkbenchTodos } from "@rental-os/rental-core";
import { rentalOrderLocation } from "./orders/pages";
import { rentalWorkOrderLocation } from "./work-orders/pages";

export function createRentalWorkSources(): readonly CoreWorkSource[] {
  return [
    { id: "pending-work", coreId: "rental", pageId: "workbench", kind: "tasks",
      label: { default: "待处理事项", translations: { "en-US": "Pending work" } },
      reads: [{ path: "/v1/workbench/todos", method: "get" }],
      load: async ({ request, signal, offset, limit, canOpen, locale }) => {
        const result = await request<RentalWorkbenchTodos>("/v1/workbench/todos", { signal });
        const items: CoreWorkItem[] = [];
        let visible = 0;
        for (const item of result.items) {
          const to = item.workOrderId ? rentalWorkOrderLocation(item.workOrderId) : item.orderId ? rentalOrderLocation(item.orderId) : undefined;
          if (!to || !canOpen(to)) continue;
          if (visible++ < offset) continue;
          if (items.length === limit) return { items, hasMore: true };
          const description = item.description?.replace(/\bappearance_damage\b/g, locale === "en-US" ? "Appearance damage" : "外观损伤");
          items.push({ id: item.id, title: item.title, description: [item.orderNo, description].filter(Boolean).join(" · "), to });
        }
        return { items, hasMore: false };
      } },
    { id: "orders", coreId: "rental", pageId: "orders", kind: "search",
      label: { default: "订单", translations: { "en-US": "Orders" } },
      reads: [{ path: "/v1/orders", method: "get" }],
      load: async ({ request, signal, query, offset, limit }) => {
        const result = await request<RentalOrderPage>("/v1/orders", { params: { keyword: query, page: offset / limit + 1, pageSize: limit }, signal });
        return { items: result.items.map(item => ({ id: item.id, title: item.orderNo,
          description: item.customerName || undefined, to: rentalOrderLocation(item.id) })), hasMore: offset + limit < result.total };
      } }
  ];
}
