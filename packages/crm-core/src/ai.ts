/** CRM 的显式 AI 贡献。订单核对仅供本人准备目标，模型、任务与批准由原运行时单独受理。 */
import type { CoreManifest } from "@rental-os/core-contracts";
import { CORE_AI_CONTRIBUTION_VERSION, parseCoreAiContribution } from "@rental-os/core-contracts/ai";
import { CRM_AGENT_DIRECTORY, CRM_RENEWAL_PRESET, CRM_RENEWAL_READ, CRM_CORE_ID, CRM_CORE_VERSION,
  CrmIdSchema, CrmRenewalQuerySchema, CrmRenewalReviewSchema } from "./contracts";

export function createCrmRenewalContribution(manifest: CoreManifest) {
  const permissions = ["crm:agent:read", "crm:agent:run", "crm:customer:read", "crm:customer-field-name:read"];
  const resourceTypes = ["customer", "renewal-order"];
  const capability = CRM_RENEWAL_READ;
  return parseCoreAiContribution(manifest, {
    contractVersion: CORE_AI_CONTRIBUTION_VERSION, coreId: CRM_CORE_ID, implementationVersion: CRM_CORE_VERSION,
    agentDirectory: CRM_AGENT_DIRECTORY,
    capabilities: [{ ...capability, tool: { code: capability.id, version: capability.version }, effectLevel: "read",
      inputSchema: CrmRenewalQuerySchema.extend({ customerId: CrmIdSchema }).required({ configuration: true }),
      outputSchema: CrmRenewalReviewSchema, permissions, scopeKinds: ["tenant"], resourceTypes,
      purposes: ["renewal-review"], projectionPolicy: "member-linked-orders-v1", preconditions: ["explicit-link"], approvalPolicy: "none" }],
    checkpoints: [{ id: "explicit-link", capabilities: [capability] }],
    presets: [{ id: CRM_RENEWAL_PRESET.presetId, version: CRM_RENEWAL_PRESET.templateVersion,
      title: { default: "续租跟进", translations: { "en-US": "Renewal follow-up" } },
      description: { default: "选择一个客户，按到期时间核对已关联的订单。",
        translations: { "en-US": "Choose a customer and check linked orders by date." } },
      goal: "核对所选客户本月到期的订单，整理回访前还需确认的问题。",
      requiredPages: ["customers"], permissions, resourceTypes, capabilities: [capability],
      modelPolicies: [], resourceLimits: { orders: 10 }, requiredScopePolicies: ["member-linked-orders-v1"],
      optionalScopePolicies: [], requireApprovalFor: [], configurable: [] }],
    artifactRenderers: [], proposalTargets: [],
  });
}

export * from "./ai-research-contracts";
export * from "./ai-research-input";
export * from "./ai-research-postgres";
export * from "./ai-research-platform";
export * from "./ai-research-native";
export * from "./agent-task-contracts";
export * from "./agent-task-native";
export * from "./agent-run-contracts";
export * from "./agent-run-native";
export * from "./agent-step-native";
