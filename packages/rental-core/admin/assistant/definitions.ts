/** Rental job descriptions and GUI links. No model or tool activation. */
import { coreAssistantDefinitions, type AssistantDefinition, type PlatformAgentContribution } from "@rental-os/platform-admin/application";
import { RENTAL_CORE_ID } from "@rental-os/rental-core";
import { RENTAL_AGENT_DIRECTORY } from "@rental-os/rental-core/ai";
import { OPERATOR_CAPABILITIES } from "./ai-operator/capabilities";

// Keep the original non-conversation catalog as direct GUI destinations.
// Only stable page IDs cross into the shell, never old paths or sample data.
function rentalManualPages(en: boolean, entries: readonly [string, string, string][]) {
  return entries.flatMap(([id, pageId, english]) => {
    const entry = OPERATOR_CAPABILITIES.find(item => item.id === id && !item.nativeScene);
    return entry ? [{ coreId: RENTAL_CORE_ID, pageId, icon: entry.icon, label: en ? english : entry.name }] : [];
  });
}

export const rentalAssistantPresentation: NonNullable<PlatformAgentContribution["presentation"]> = en => ({
  "rental-service": { icon: "inventory",
    delegationExample: { coreId: RENTAL_CORE_ID, skillId: "orders", label: en ? "Upcoming returns" : "归还提醒",
      goal: en ? "List upcoming returns and items requiring confirmation. Do not contact customers."
        : "列出即将归还的订单和需要我确认的事项，不直接联系客户。",
      scope: en ? "My orders due tomorrow in this workspace" : "当前经营空间内由我负责、明天应归还的订单",
      trigger: "schedule", condition: en ? "Daily at 4 PM" : "每天下午 4 点" },
    manualPages: rentalManualPages(en, [["assets", "assets", "Asset care"], ["members", "personal-members", "Members"],
      ["pricing", "pricing-groups", "Pricing and promotions"], ["finance", "payment-reconciliation", "Reconciliation"]]),
  },
  "rental-operations": { icon: "chart",
    delegationExample: { coreId: RENTAL_CORE_ID, skillId: "opening", label: en ? "Opening checks" : "开业检查",
      goal: en ? "List missing setup and its impact for review. Do not publish changes."
        : "列出未完成的开业配置、影响及需要我确认的事项，不自动发布配置。",
      scope: en ? "Current workspace" : "当前经营空间", trigger: "schedule", condition: en ? "Mondays at 9 AM" : "每周一上午 9 点" },
    manualPages: rentalManualPages(en, [["brief", "workbench", "Daily overview"], ["team", "locations", "Location coordination"],
      ["guide", "governance", "Business rules"], ["review", "operation-report", "Performance review"]]),
  },
});

export function rentalAssistantDefinitions(en: boolean, additional: readonly AssistantDefinition[] = []): readonly AssistantDefinition[] {
  const roles = coreAssistantDefinitions(RENTAL_AGENT_DIRECTORY, en, rentalAssistantPresentation(en));
  roles.splice(1, 0, ...additional);
  return roles;
}
