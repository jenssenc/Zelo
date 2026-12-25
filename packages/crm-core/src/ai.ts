/** CRM 的显式 AI 贡献。订单核对仅供本人准备目标，模型、任务与批准由原运行时单独受理。 */
import type { CoreManifest } from "@rental-os/core-contracts";
import { AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER } from "@rental-os/platform-contracts/ai-task-plan";
import { CORE_AI_CONTRIBUTION_VERSION, parseCoreAiContribution } from "@rental-os/core-contracts/ai";
import { CRM_AGENT_DIRECTORY, CRM_RENEWAL_PRESET, CRM_RENEWAL_READ, CRM_RENEWAL_PROPOSAL_TARGET, CRM_CORE_ID, CRM_CORE_VERSION,
  CRM_FOLLOWUP_PRESET, CRM_FOLLOWUP_RECEIPT, CRM_FOLLOWUP_CREATE, CRM_FOLLOWUP_TOOL, CRM_FOLLOWUP_CHECKPOINTS, CreateCrmCustomerTaskSchema,
  CrmCustomerTaskReceiptSchema, CrmCustomerTaskReceiptLookupSchema, CrmIdSchema, CrmRenewalQuerySchema, CrmRenewalReviewSchema } from "./contracts";

export function createCrmRenewalContribution(manifest: CoreManifest) {
  const permissions = ["crm:agent:read", "crm:agent:run", "crm:customer:read", "crm:customer-field-name:read"];
  const resourceTypes = ["customer", "renewal-order"];
  const capability = CRM_RENEWAL_READ;
  const followupPermissions = [...permissions, "crm:task:read", "crm:task:create", "crm:task:process"];
  const receipt = CRM_FOLLOWUP_RECEIPT, create = CRM_FOLLOWUP_CREATE;
  const { link, review } = CRM_FOLLOWUP_CHECKPOINTS;
  return parseCoreAiContribution(manifest, {
    contractVersion: CORE_AI_CONTRIBUTION_VERSION, coreId: CRM_CORE_ID, implementationVersion: CRM_CORE_VERSION,
    agentDirectory: CRM_AGENT_DIRECTORY,
    capabilities: [{ ...capability, tool: { code: capability.id, version: capability.version }, effectLevel: "read",
      inputSchema: CrmRenewalQuerySchema.extend({ customerId: CrmIdSchema }).required({ configuration: true }),
      outputSchema: CrmRenewalReviewSchema, permissions, scopeKinds: ["tenant"], resourceTypes,
      purposes: ["renewal-review"], projectionPolicy: "member-linked-orders-v1", preconditions: [link], approvalPolicy: "none" },
      { ...receipt, tool: { code: receipt.id, version: "1" }, effectLevel: "read",
        inputSchema: CrmCustomerTaskReceiptSchema.pick({ operationId: true, customerId: true }), outputSchema: CrmCustomerTaskReceiptLookupSchema,
        permissions: ["crm:agent:read", "crm:customer:read", "crm:task:read"], scopeKinds: ["tenant"], resourceTypes: ["customer-task"],
        purposes: ["original-receipt"], projectionPolicy: "own-task-receipt", preconditions: [], approvalPolicy: "none" },
      { ...create, tool: CRM_FOLLOWUP_TOOL, effectLevel: "commit", inputSchema: CreateCrmCustomerTaskSchema.extend({ customerId: CrmIdSchema }),
        outputSchema: CrmCustomerTaskReceiptSchema, permissions: followupPermissions, scopeKinds: ["tenant"], resourceTypes: ["customer-task"],
        purposes: ["renewal-followup"], projectionPolicy: "own-customer-task", preconditions: [link, review],
        approvalPolicy: "mandatory_proposal", idempotencyPolicy: "original-renewal-intent", reconcileRead: receipt }],
    checkpoints: [{ id: link, capabilities: [capability, create] }, { id: review, capabilities: [create] }],
    presets: [{ id: CRM_RENEWAL_PRESET.presetId, version: CRM_RENEWAL_PRESET.templateVersion,
      title: { default: "续租跟进", translations: { "en-US": "Renewal follow-up" } },
      description: { default: "选择一个客户，按到期时间核对已关联的订单。",
        translations: { "en-US": "Choose a customer and check linked orders by date." } },
      goal: "核对所选客户本月到期的订单，整理回访前还需确认的问题。",
      requiredPages: ["customers"], permissions, resourceTypes, capabilities: [capability],
      modelPolicies: [], resourceLimits: { orders: 10 }, requiredScopePolicies: ["member-linked-orders-v1"],
      optionalScopePolicies: [], requireApprovalFor: [], configurable: [] },
      { id: CRM_FOLLOWUP_PRESET.presetId, version: CRM_FOLLOWUP_PRESET.templateVersion,
        title: { default: "跟进计划", translations: { "en-US": "Follow-up plan" } },
        description: { default: "审阅续租方案，批准后为本人安排一条 CRM 跟进待办。",
          translations: { "en-US": "Review a renewal proposal and approve one CRM follow-up task for yourself." } },
        goal: "根据所选订单和获权依据核对跟进内容，提交给本人审批。", requiredPages: ["renewal-task", "customer-tasks"],
        permissions: followupPermissions, resourceTypes: [...resourceTypes, "customer-task"], capabilities: [capability, receipt, create],
        modelPolicies: ["tenant-renewal-text"], resourceLimits: { orders: 10, tasks: 1 }, requiredScopePolicies: ["member-linked-orders-v1", "own-customer-task"],
        optionalScopePolicies: [], requireApprovalFor: [create], configurable: [] }],
    artifactRenderers: [AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER], proposalTargets: [CRM_RENEWAL_PROPOSAL_TARGET],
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
