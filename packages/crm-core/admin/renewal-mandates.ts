/** 销售助手持续委托前端来源适配。仅转发原服务端有界列表、创建、状态变更与原键核对，不缓存权限或模拟结果。 */
import type { AgentContinuousMandatesSource } from "@rental-os/platform-admin/core";
import type { AdminRuntime } from "@rental-os/platform-admin/runtime";
import {
  CRM_RENEWAL_PRESET, CRM_RENEWAL_WATCH_PURPOSE, CRM_RENEWAL_WATCH_TRIGGERS,
  CrmCustomerPageSchema,
  CrmCreateRenewalMandateReceiptSchema,
  CrmCreateRenewalMandateSchema,
  CrmRenewalMandateCreationLookupSchema,
  CrmRenewalMandateOutcomeSchema,
  CrmRenewalMandatePageSchema,
  CrmRenewalMandateQuerySchema,
  CrmRenewalWakeupReceiptSchema,
  CrmRenewalWakeupPageSchema,
  CrmRenewalWakeupQuerySchema,
  CrmRenewalMandateTransitionSchema
} from "@rental-os/crm-core/contracts";

export function createCrmRenewalMandatesSource(runtime: AdminRuntime): AgentContinuousMandatesSource {
  const base = "/cores/crm/agent/mandates";
  const query = async (input: ReturnType<typeof CrmRenewalMandateQuerySchema.parse>, signal: AbortSignal) => {
    const data = CrmRenewalMandateQuerySchema.parse(input);
    const response = await runtime.request(base + "/query", { method: "post", data, signal });
    const { watchPolicy, ...page } = CrmRenewalMandatePageSchema.parse(response);
    if (!watchPolicy) return page;
    const { schedule, settlement, periodCalls } = watchPolicy.limits;
    const triggerKinds = CRM_RENEWAL_WATCH_TRIGGERS.filter(item => item.kind === "schedule" ? schedule : settlement)
      .map(item => item.kind);
    return { ...page, watchLimits: { triggerKinds, periodCalls } };
  };
  return {
    readWatch: {
      preset: CRM_RENEWAL_PRESET,
      targetPage: { pageId: "customer-tasks", objectType: "customer", parameter: "customerId" },
      title: ["客户续租巡检", "Renewal watch"],
      purpose: CRM_RENEWAL_WATCH_PURPOSE,
      targetLabel: ["本人负责的客户", "Customers I own"],
      triggers: [
        { value: CRM_RENEWAL_WATCH_TRIGGERS[0], label: ["周一至周五 09:00（北京时间）", "Mon–Fri at 09:00 (China time)"] },
        { value: CRM_RENEWAL_WATCH_TRIGGERS[1], label: ["关联租赁订单结算后", "When a linked rental order settles"] },
      ],
      async targets({ search, offset, signal }) {
        const session = runtime.getSession();
        const limit = 20;
        if (!session.sessionVerified || !session.user || !session.tenant) throw Error("AI_SCOPE_CHANGED");
        const page = CrmCustomerPageSchema.parse(await runtime.request("/cores/crm/customers/query", {
          method: "post", data: { search: search.trim() || undefined, offset, limit }, signal,
        }));
        if (signal.aborted || runtime.getSession() !== session || page.rows.length > limit
          || page.rows.some(row => row.tenantId !== session.tenant?.tenantId)) throw Error("AI_SCOPE_CHANGED");
        const items = page.rows.filter(row => row.ownerId === session.user?.id && !row.archived && !row.mergedIntoId)
          .map(row => ({ label: row.name + " · " + row.id, objectId: row.id, revision: String(row.revision) }));
        return { items, nextOffset: offset + limit < page.total ? offset + limit : null };
      },
    },
    list({ statusFilter, cursor, signal }) {
      return query({ statusFilter, cursor }, signal);
    },
    readMandate({ mandateId, signal }) {
      return query({ statusFilter: "all", mandateId }, signal);
    },
    async create({ signal, ...command }) {
      const checked = CrmCreateRenewalMandateSchema.safeParse(command);
      if (!checked.success) return { status: "rejected", reason: "invalid_command" };
      const payload = checked.data;
      const response = await runtime.request(base, {
        method: "post",
        data: payload,
        signal,
        retryAuthentication: false,
      });
      return CrmCreateRenewalMandateReceiptSchema.parse(response);
    },
    async reconcileCreation({ operationId, signal }) {
      const response = await runtime.request(base + "/creation/" + encodeURIComponent(operationId), { signal });
      return CrmRenewalMandateCreationLookupSchema.parse(response);
    },
    async transition({ mandateId, expectedRevision, operationId, action, reason, signal }) {
      const payload = CrmRenewalMandateTransitionSchema.parse({ expectedRevision, operationId, action, reason });
      const response = await runtime.request(base + "/" + encodeURIComponent(mandateId) + "/transition", {
        method: "post",
        data: payload,
        signal,
        retryAuthentication: false,
      });
      return CrmRenewalMandateOutcomeSchema.parse(response);
    },
    async listWakeups({ mandateId, signal, ...input }) {
      const data = CrmRenewalWakeupQuerySchema.parse(input);
      const response = await runtime.request(base + "/" + encodeURIComponent(mandateId) + "/wakeups/query", {
        method: "post", data, signal,
      });
      return CrmRenewalWakeupPageSchema.parse(response);
    },
    async readWakeup({ mandateId, eventKey, signal }) {
      const response = await runtime.request(base + "/" + encodeURIComponent(mandateId) + "/wakeups/" + encodeURIComponent(eventKey), { signal });
      return CrmRenewalWakeupReceiptSchema.parse(response);
    },
    async reconcileOperation({ mandateId, operationId, signal }) {
      const response = await runtime.request(
        base + "/" + encodeURIComponent(mandateId) + "/operations/" + encodeURIComponent(operationId),
        { signal }
      );
      return CrmRenewalMandateOutcomeSchema.parse(response);
    },
  };
}
