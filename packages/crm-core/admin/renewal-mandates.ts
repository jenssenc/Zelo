/** 销售助手持续委托前端来源适配。仅转发原服务端有界列表、创建、状态变更与原键核对，不缓存权限或模拟结果。 */
import type { AgentContinuousMandatesSource } from "@rental-os/platform-admin/core";
import type { AdminRuntime } from "@rental-os/platform-admin/runtime";
import {
  CrmCreateRenewalMandateReceiptSchema,
  CrmCreateRenewalMandateSchema,
  CrmRenewalMandateOutcomeSchema,
  CrmRenewalMandatePageSchema,
  CrmRenewalMandateQuerySchema,
  CrmRenewalMandateTransitionSchema
} from "@rental-os/crm-core/contracts";

export function createCrmRenewalMandatesSource(runtime: AdminRuntime): AgentContinuousMandatesSource {
  const base = "/cores/crm/agent/mandates";
  return {
    async list({ statusFilter, cursor, signal }) {
      const payload = CrmRenewalMandateQuerySchema.parse({ statusFilter, ...(cursor ? { cursor } : {}) });
      const response = await runtime.request(base + "/query", { method: "post", data: payload, signal });
      return CrmRenewalMandatePageSchema.parse(response);
    },
    async create({ signal, ...command }) {
      const payload = CrmCreateRenewalMandateSchema.parse(command);
      const response = await runtime.request(base, {
        method: "post",
        data: payload,
        signal,
        retryAuthentication: false,
      });
      return CrmCreateRenewalMandateReceiptSchema.parse(response);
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
    async reconcileOperation({ mandateId, operationId, signal }) {
      const response = await runtime.request(
        base + "/" + encodeURIComponent(mandateId) + "/operations/" + encodeURIComponent(operationId),
        { signal }
      );
      return CrmRenewalMandateOutcomeSchema.parse(response);
    },
  };
}
