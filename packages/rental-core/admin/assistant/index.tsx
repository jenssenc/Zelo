/** 显式恢复原 Agent 工作台、导航与 Copilot 面板，页面结构和交互由原组件单源提供。 */
import type { PlatformAgentContribution } from "@rental-os/platform-admin/application";
import { RENTAL_CORE_ID } from "@rental-os/rental-core";
import { RENTAL_AGENT_DIRECTORY, RENTAL_STANDARD_AI_SCENES } from "@rental-os/rental-core/ai";
import { rentalAssistantPresentation } from "./definitions";
import type { ComponentProps, ComponentType } from "react";
import { createRentalAssistantContext, RentalAssistantHost, type RentalAssistantOptions } from "./host";
import { AiOperatorPage } from "./ai-operator/AiOperatorPage";
import { AgentWorkbenchChat, RentalAssistantHistory, useRentalHistorySource } from './ai-operator/AgentWorkbenchChat';
import { AiOperatorNavigation, OperatorModeSwitch } from "./ai-operator/AiOperatorNavigation";
import { OperatorProvider } from "./ai-operator/OperatorContext";
import { CopilotProvider } from "./copilot/CopilotProvider";
import { CopilotLayout } from "./copilot/CopilotLayout";
import { CopilotSection } from "./copilot/CopilotSection";
import { CalendarSourceEntry } from "./ai-native/CalendarSourceEntry";
import { RuleSourceEntry } from "./ai-native/RuleSourceEntry";
import { CategoryAssistFlow } from "./ai-native/CategoryAssistFlow";
import { NotificationDraftFlow } from "./ai-native/NotificationDraftFlow";
import { createRentalAgentTaskSources } from './agent-task-source';

export function createRentalAssistant(options: RentalAssistantOptions) {
  const context = createRentalAssistantContext(options);
  function bind<Props extends object>(Component: ComponentType<Props>) {
    return function RentalAssistantComponent(props: Props) {
      return <RentalAssistantHost value={context}><Component {...props} /></RentalAssistantHost>;
    };
  }
  const Chat = bind(AgentWorkbenchChat), History = bind(RentalAssistantHistory);
  const Provider = (props: Omit<ComponentProps<typeof RentalAssistantHost>, "value">) =>
    <RentalAssistantHost value={context} {...props} />;
  const taskSources = createRentalAgentTaskSources(context);
  function agentContribution(installed: boolean): PlatformAgentContribution {
    return { version: 1, coreId: RENTAL_CORE_ID, agentDirectory: RENTAL_AGENT_DIRECTORY, presentation: rentalAssistantPresentation,
      references: [
        { pageId: "orders", kind: "record", resourceType: "order", skills: ["orders"] },
        { pageId: "order-detail", kind: "record", resourceType: "order", skills: ["orders"] },
        { pageId: "governance", kind: "setting", resourceType: "policy", skills: ["opening"] },
      ],
      ...(installed ? { taskSources, conversation: { Chat, history: { Provider, useSource: useRentalHistorySource },
        bindings: Object.entries(RENTAL_STANDARD_AI_SCENES).map(([presetId, scene]) => ({ presetId, scene })) } } : {}) };
  }
  return {
    agentContribution,
    Provider,
    AiOperatorPage: bind(AiOperatorPage), AiOperatorNavigation: bind(AiOperatorNavigation), OperatorModeSwitch,
    AgentWorkbenchChat: Chat,
    AssistantHistory: History,
    agentTaskSources: taskSources,
    OperatorProvider: bind(OperatorProvider), CopilotProvider: bind(CopilotProvider), CopilotLayout: bind(CopilotLayout), CopilotSection,
    CalendarSourceEntry: bind(CalendarSourceEntry), RuleSourceEntry: bind(RuleSourceEntry), NotificationDraftFlow: bind(NotificationDraftFlow),
    CategoryAssistFlow: bind(CategoryAssistFlow),
  };
}

export { useOperator } from "./ai-operator/OperatorContext";
export { useCopilot } from "./copilot/CopilotProvider";
export type { RentalAssistantOptions, RentalAssistantNavigation, RentalAssistantRoute } from "./host";
