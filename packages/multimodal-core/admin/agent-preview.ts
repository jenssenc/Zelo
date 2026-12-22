/** 仅准备运输目标。页面引用沿当前已注册的本 Core 业务页。 */
import { corePageKey, type CoreRegisteredPage } from "@rental-os/core-contracts";
import { defineCoreAgentDirectory } from "@rental-os/core-contracts/ai";
import { MULTIMODAL_CORE_ID as coreId } from "@rental-os/multimodal-core/contracts";
import type { PlatformAgentContribution } from "@rental-os/platform-admin/application";

export function createMultimodalAgentPreview(pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>): PlatformAgentContribution {
  const previewGoals = [
    { id: "freight-inquiry", pageId: "orders", title: "询价准备", description: "整理货物、起讫地、时效和报价要求",
      prompt: "帮我整理一份运输询价，列出还需要向货主确认的资料。" },
    { id: "freight-plan", pageId: "transport-plans", title: "运输安排", description: "梳理运输区段、交接要求和时间限制",
      prompt: "帮我梳理这次运输的分段安排、交接要求和时间限制。" },
  ].map(goal => ({ ...goal, icon: "vehicle" as const }));
  const agentDirectory = defineCoreAgentDirectory({ version: 1, coreId, assistants: [{
    id: "freight-preparation", name: { default: "运输助手", translations: { "en-US": "Transport assistant" } },
    description: { default: "整理运输询价和交接要求，准备一份清晰的工作目标。",
      translations: { "en-US": "Prepare freight enquiries and transport requirements." } },
    skills: previewGoals.map(goal => goal.id),
  }] });
  const references = [
    ...["orders-detail", "transport-plans-enterprise", "transport-waybill-project", "transport-project-plans", "containers-pack"]
      .map(pageId => ({ pageId, kind: "record" as const, resourceType: "transport-contract", skills: ["freight-plan"] })),
    ...["orders-detail", "orders-quote-inquiry", "orders-pool-detail"]
      .map(pageId => ({ pageId, kind: "record" as const, resourceType: "inquiry", skills: ["freight-inquiry"] })),
    ...["waybills-detail", "waybills-edit", "handovers-edit", "handovers-prepare", "containers-edit"]
      .map(pageId => ({ pageId, kind: "record" as const, resourceType: "waybill", skills: ["freight-plan"] })),
  ].filter(item => pages.has(corePageKey(coreId, item.pageId)));
  return { version: 1, coreId, agentDirectory, previewGoals, references,
    presentation: en => ({ "freight-preparation": { icon: "vehicle", delegationExample: {
      coreId, skillId: "freight-plan", label: en ? "Delivery delays" : "运输延误跟进",
      goal: en ? "Check the affected legs and prepare alternatives for my review. Do not change the itinerary or contact the customer."
        : "核对受影响的运输区段，准备备选安排供我审阅。不要直接改班或联系客户。",
      scope: en ? "Active shipments I manage" : "我负责的在途运单", trigger: "event",
      condition: en ? "Estimated arrival is later than the agreed delivery time" : "预计到达时间晚于约定交付时间",
    } } }),
  };
}
