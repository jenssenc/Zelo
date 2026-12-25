/** 开发预览只编辑目标。核对与交办使用各自的技能版本，原任务读取独立核权。 */
import { CRM_CORE_ID as coreId, CRM_AGENT_DIRECTORY, CRM_RENEWAL_PRESET, CRM_RENEWAL_READ, CRM_RENEWAL_SCENE,
  CRM_FOLLOWUP_PRESET, CRM_FOLLOWUP_CREATE, CRM_FOLLOWUP_RECEIPT } from "@rental-os/crm-core/contracts";
import { CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION } from "@rental-os/core-contracts/ai";
import { isAiTaskMetadataPage, isAiTaskMetadataQuery } from "@rental-os/platform-contracts";
import type { PlatformAgentContribution, PlatformAgentTaskSource } from "@rental-os/platform-admin/application";
import type { AdminRuntime } from "@rental-os/platform-admin/runtime";
import { RenewalPreparation } from "./renewal-review";
import { renewalWork } from "./renewal-work";
import { createCrmRenewalMandatesSource } from "./renewal-mandates";

export function createCrmAgentTaskSources(runtime: AdminRuntime): readonly PlatformAgentTaskSource[] {
  const scene = CRM_RENEWAL_SCENE;
  const reader = (shared: boolean): Pick<PlatformAgentTaskSource, "list" | "workspace"> => {
    const list: PlatformAgentTaskSource["list"] = async (filter, request, current) => {
      if (filter.relation !== undefined && (!shared || filter.relation !== "participant")) throw Error("AI_INVALID_INPUT");
      const query = shared ? { ...filter, relation: "participant" as const } : filter;
      const signal = AbortSignal.any([request, runtime.currentSessionSignal()]);
      if (!isAiTaskMetadataQuery(query) || signal.aborted || !current()) throw Error("AI_SCOPE_CHANGED");
      const result = await runtime.request("/cores/crm/agent/renewals/query", { method: "post", data: { filter: query }, signal });
      if (signal.aborted || !current()) throw Error("AI_SCOPE_CHANGED");
      if (!isAiTaskMetadataPage(result, query) || !result.readValidity || result.items.some(task =>
        task.sceneCode !== scene.code || task.sceneVersion !== scene.version)) throw Error("AI_RESOURCE_UNAVAILABLE");
      return result;
    };
    return { list, async workspace(taskId, signal, current) {
      const page = await list({ limit: 1, taskIds: [taskId] }, signal, current);
      if (page.items.length !== 1 || page.nextCursor || page.items[0].taskId !== taskId) throw Error("AI_ACCESS_DENIED");
      return { referenceVersion: CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION, taskId, sceneCode: scene.code,
        sceneVersion: scene.version, conversation: null, execution: "read_only_no_start_no_dispatch" };
    } };
  };
  const owner = reader(false);
  const sceneLabels = { [scene.code]: { default: "客户续租跟进", translations: { "en-US": "Renewal follow-up" } } };
  return [{ id: "renewals", coreId, pageId: "renewal-task", registeredSceneSearch: true, sceneLabels,
    ...owner, ...renewalWork(runtime, owner.list),
    mandates: createCrmRenewalMandatesSource(runtime),
    taskBinding: { presetId: CRM_FOLLOWUP_PRESET.presetId, templateVersion: CRM_FOLLOWUP_PRESET.templateVersion, scene },
    label: { default: "销售跟进", translations: { "en-US": "Sales follow-ups" } },
  }, { id: "renewals-shared", coreId, pageId: "renewal-shared", relations: ["participant"], registeredSceneSearch: true,
    label: { default: "共享给我的销售跟进", translations: { "en-US": "Sales follow-ups shared with me" } },
    sceneLabels, ...reader(true) }];
}

const references: PlatformAgentContribution["references"] = [
  ...["customers", "customer-detail"].map(pageId => ({ pageId, kind: "record" as const,
    resourceType: "customer", skills: CRM_AGENT_DIRECTORY.assistants[0].skills })),
  { pageId: "customer-tasks", kind: "record", resourceType: "renewal-order", skills: [CRM_RENEWAL_PRESET.presetId, CRM_FOLLOWUP_PRESET.presetId] },
];

export function createCrmAgentPreparation(): PlatformAgentContribution {
  return { version: 1, coreId, agentDirectory: CRM_AGENT_DIRECTORY, references,
    preparations: [{ presetId: CRM_RENEWAL_PRESET.presetId, templateVersion: CRM_RENEWAL_PRESET.templateVersion,
      capability: CRM_RENEWAL_READ, Panel: RenewalPreparation },
      { presetId: CRM_FOLLOWUP_PRESET.presetId, templateVersion: CRM_FOLLOWUP_PRESET.templateVersion,
        capability: CRM_RENEWAL_READ, assignment: { action: CRM_FOLLOWUP_CREATE, receipt: CRM_FOLLOWUP_RECEIPT }, Panel: RenewalPreparation }],
    presentation: en => ({ "sales-followup": { icon: "customers", manualPages: [
      { coreId, pageId: "customers", label: en ? "Customer records" : "客户档案", icon: "customers" },
      { coreId, pageId: "my-tasks", label: en ? "My follow-ups" : "我的待办", icon: "orders" },
    ] } }),
  };
}

export function createCrmAgentPreview(): PlatformAgentContribution {
  const previewGoals = [
    { id: "customer-review", title: "回访准备", description: "梳理回访目的、待确认的问题和下一步",
      prompt: "按客户背景、最近沟通、未确认事项和下一步行动，帮我准备回访提纲。" },
    { id: "follow-up", title: "跟进计划", description: "明确跟进范围、截止时间和人工确认点",
      prompt: "为我负责的客户准备跟进计划。请先核对客户与相关业务记录的关联，缺失时列出待确认项，未经批准不创建待办。" },
    { id: "renewal-review", title: "续租跟进", description: "核对客户与到期订单的关联，准备续租建议和回访安排",
      prompt: "请整理本月即将到期的租赁客户，按负责人和到期日列出已核订单、续租建议与待确认事项。只使用明确关联的订单，创建跟进待办前先让我审阅。" },
  ].map(goal => ({ ...goal, pageId: "customers", icon: "customers" as const }));
  return { version: 1, coreId, agentDirectory: CRM_AGENT_DIRECTORY, previewGoals, references,
    presentation: en => ({ "sales-followup": { icon: "customers", delegationExample: {
      coreId, skillId: "renewal-review", label: en ? "Renewal follow-up" : "到期续租跟进",
      goal: en ? "Prepare renewal suggestions and a follow-up plan. Flag missing order links and request my approval before creating a CRM task."
        : "按到期日整理续租建议和回访计划。缺少订单关联时列为待确认，创建 CRM 跟进待办前先让我审阅。",
      scope: en ? "My customers with linked rental orders ending this month" : "我负责的客户中，本月到期且已明确关联的租赁订单",
      trigger: "schedule", condition: en ? "Weekdays at 9 AM" : "每个工作日上午 9 点",
    } } }),
  };
}
