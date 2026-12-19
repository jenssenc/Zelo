/** 工作台只读CRM原本人待办和客户查询，不扩大成员/负责人范围，不按名字连接其他Core对象。 */
import type { CoreWorkSource, CoreWorkItem } from "@rental-os/platform-admin/core";
import { CRM_CORE_ID, CrmCustomerPageSchema, CrmPendingTaskPageSchema, CrmPendingTaskQuerySchema } from "@rental-os/crm-core/contracts";

export function createCrmWorkSources(): readonly CoreWorkSource[] {
  return [{ id: "pending-tasks", coreId: CRM_CORE_ID, pageId: "my-tasks", kind: "tasks", pagination: "cursor",
    label: { default: "本人待办", translations: { "en-US": "My tasks" } },
    reads: [{ path: "/tasks/mine/query", method: "post" }],
    load: async ({ request, signal, cursor, limit, locale }) => {
      const data = CrmPendingTaskQuerySchema.parse({ after: cursor ? JSON.parse(cursor) : undefined, limit });
      const result = CrmPendingTaskPageSchema.parse(await request("/tasks/mine/query", { method: "post", data, signal }));
      return { items: result.rows.map((item): CoreWorkItem => ({ id: `${item.kind}:${item.parentId}:${item.taskId}`, title: item.title,
        description: `${locale === "en-US" ? "Due" : "截止"} ${new Date(item.dueAt).toLocaleString(locale)}`,
        to: item.kind === "customer" ? { coreId: CRM_CORE_ID, pageId: "customer-tasks", params: { customerId: item.customerId } }
          : { coreId: CRM_CORE_ID, pageId: "customer-opportunity", params: { customerId: item.customerId, opportunityId: item.parentId } } })),
        hasMore: !!result.next, nextCursor: result.next ? JSON.stringify(result.next) : undefined };
    }
  }, { id: "customers", coreId: CRM_CORE_ID, pageId: "customers", kind: "search",
    label: { default: "客户", translations: { "en-US": "Customers" } },
    reads: [{ path: "/customers/query", method: "post" }],
    load: async ({ request, signal, query, offset, limit }) => {
      const result = CrmCustomerPageSchema.parse(await request("/customers/query", {
        method: "post", data: { search: query, offset, limit }, signal
      }));
      return { items: result.rows.map(item => ({ id: item.id, title: item.name,
        description: [item.region, item.industry].filter(Boolean).join(" · ") || undefined,
        to: { coreId: CRM_CORE_ID, pageId: "customer-detail", params: { customerId: item.id } } })), hasMore: offset + limit < result.total };
    }
  }];
}
