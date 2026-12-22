/** 仅准备跟进目标。原客户页提供当前可见范围，任务创建仍经原 CRM 流程。 */
import { defineCoreAgentDirectory } from "@rental-os/core-contracts/ai";
import { CRM_CORE_ID as coreId } from "@rental-os/crm-core/contracts";
import type { PlatformAgentContribution } from "@rental-os/platform-admin/application";

export function createCrmAgentPreview(): PlatformAgentContribution {
  const previewGoals = [
    { id: "customer-review", title: "回访准备", description: "梳理回访目的、待确认的问题和下一步",
      prompt: "按客户背景、最近沟通、未确认事项和下一步行动，帮我准备回访提纲。" },
    { id: "follow-up", title: "跟进计划", description: "明确跟进范围、截止时间和人工确认点",
      prompt: "为我负责的客户准备跟进计划。请先核对客户与相关业务记录的关联，缺失时列出待确认项，未经批准不创建待办。" },
    { id: "renewal-review", title: "续租跟进", description: "核对客户与到期订单的关联，准备续租建议和回访安排",
      prompt: "请整理本月即将到期的租赁客户，按负责人和到期日列出已核订单、续租建议与待确认事项。只使用明确关联的订单，创建跟进待办前先让我审阅。" },
  ].map(goal => ({ ...goal, pageId: "customers", icon: "customers" as const }));
  const agentDirectory = defineCoreAgentDirectory({ version: 1, coreId, assistants: [{
    id: "sales-followup", name: { default: "销售助手", translations: { "en-US": "Sales assistant" } },
    description: { default: "准备客户回访提纲，整理跟进目标和行动计划。", translations: { "en-US": "Prepare customer check-ins and follow-up plans." } },
    skills: previewGoals.map(goal => goal.id),
  }] });
  return { version: 1, coreId, agentDirectory, previewGoals,
    presentation: en => ({ "sales-followup": { icon: "customers", delegationExample: {
      coreId, skillId: "renewal-review", label: en ? "Renewal follow-up" : "到期续租跟进",
      goal: en ? "Prepare renewal suggestions and a follow-up plan. Flag missing order links and request my approval before creating a CRM task."
        : "按到期日整理续租建议和回访计划。缺少订单关联时列为待确认，创建 CRM 跟进待办前先让我审阅。",
      scope: en ? "My customers with linked rental orders ending this month" : "我负责的客户中，本月到期且已明确关联的租赁订单",
      trigger: "schedule", condition: en ? "Weekdays at 9 AM" : "每个工作日上午 9 点",
    } } }),
  };
}
