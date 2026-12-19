/** 发布方保存规范化输入和原摘要；临时模型参数不能扩大已发布的记录集合。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_AI_RESEARCH_TOOL_VERSION, CrmAiResearchToolCodeSchema, CrmAiCustomerResearchInputSchema,
  CrmAiLeadResearchInputSchema, type CrmAiResearchToolCode } from "./ai-research-contracts";

export function prepareCrmAiResearchInput(toolCode: CrmAiResearchToolCode, input: unknown) {
  CrmAiResearchToolCodeSchema.parse(toolCode);
  const payload = toolCode === "crm.customer.context.read" ? CrmAiCustomerResearchInputSchema.parse(input)
    : CrmAiLeadResearchInputSchema.parse(input);
  const permissions = ["crm:agent:read", "crm:agent:run", toolCode === "crm.customer.context.read" ? "crm:customer:read" : "crm:lead:read",
    ...("contacts" in payload && payload.contacts.length ? ["crm:contact:read"] : []),
    ...(payload.activities.length ? ["crm:activity:read"] : []), ...(payload.tasks.length ? ["crm:task:read"] : [])];
  return { toolCode, toolVersion: CRM_AI_RESEARCH_TOOL_VERSION, payload, permissions,
    fingerprint: requestFingerprint({ toolCode, toolVersion: CRM_AI_RESEARCH_TOOL_VERSION, payload }) };
}
