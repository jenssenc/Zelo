/** Rental job descriptions and GUI links. No model or tool activation. */
import type { AssistantDefinition } from "@rental-os/platform-admin/application";
import { RENTAL_CORE_ID } from "@rental-os/rental-core";
import { OPERATOR_CAPABILITIES } from "./ai-operator/capabilities";

// Keep the original non-conversation catalog as direct GUI destinations.
// Only stable page IDs cross into the shell, never old paths or sample data.
function rentalManualPages(en: boolean, entries: readonly [string, string, string][]) {
  return entries.flatMap(([id, pageId, english]) => {
    const entry = OPERATOR_CAPABILITIES.find(item => item.id === id && !item.nativeScene);
    return entry ? [{ coreId: RENTAL_CORE_ID, pageId, icon: entry.icon, label: en ? english : entry.name }] : [];
  });
}

export function rentalAssistantDefinitions(en: boolean, additional: readonly AssistantDefinition[] = []): readonly AssistantDefinition[] {
  return [
    { id: "rental-service", name: en ? "Rental assistant" : "租赁助手", icon: "inventory",
      description: en ? "Prepare reservations and follow up on orders." : "从预约准备到订单跟进，协助处理租赁业务。",
      delegationExample: { coreId: RENTAL_CORE_ID, skillId: "orders", label: en ? "Upcoming returns" : "归还提醒",
        goal: en ? "List upcoming returns and items requiring confirmation. Do not contact customers."
          : "列出即将归还的订单和需要我确认的事项，不直接联系客户。",
        scope: en ? "My orders due tomorrow in this workspace" : "当前经营空间内由我负责、明天应归还的订单",
        trigger: "schedule", condition: en ? "Daily at 4 PM" : "每天下午 4 点" },
      manualPages: rentalManualPages(en, [["assets", "assets", "Asset care"], ["members", "personal-members", "Members"],
        ["pricing", "pricing-groups", "Pricing and promotions"], ["finance", "payment-reconciliation", "Reconciliation"]]),
      skills: ["booking", "quote", "orders"].map(id => ({ coreId: RENTAL_CORE_ID, id })) },
    ...additional,
    { id: "rental-operations", name: en ? "Operations assistant" : "经营助手", icon: "chart",
      description: en ? "Check launch readiness and identify missing setup." : "检查开业准备，找出尚未完成的经营配置。",
      delegationExample: { coreId: RENTAL_CORE_ID, skillId: "opening", label: en ? "Opening checks" : "开业检查",
        goal: en ? "List missing setup and its impact for review. Do not publish changes."
          : "列出未完成的开业配置、影响及需要我确认的事项，不自动发布配置。",
        scope: en ? "Current workspace" : "当前经营空间", trigger: "schedule", condition: en ? "Mondays at 9 AM" : "每周一上午 9 点" },
      manualPages: rentalManualPages(en, [["brief", "workbench", "Daily overview"], ["team", "locations", "Location coordination"],
        ["guide", "governance", "Business rules"], ["review", "operation-report", "Performance review"]]),
      skills: [{ coreId: RENTAL_CORE_ID, id: "opening" }] },
  ];
}
