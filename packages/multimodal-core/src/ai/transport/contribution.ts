/** 工具定义与原服务调用贡献；正式注册/发布归MM21，R2仅交原批准Runner，不提供普通invoke。 */
import { transportTrackingInput, orderExplanationInput, TripCapacityCheckInput, TRANSPORT_TOOL_DEFINITIONS, type TransportConfirmedToolCode, type TransportToolCode } from "./contracts";
import type { TransportToolIntegration } from "./ports";
import { MultimodalTransportTools } from "./service";
type Definition = typeof TRANSPORT_TOOL_DEFINITIONS[number];
type ReadDefinition = Exclude<Definition, { readonly risk: "R2" }>;
export interface TransportContribution {
  tools: Array<Omit<ReadDefinition, "input"> & {
    input: ReadDefinition["input"] | ReturnType<typeof transportTrackingInput> | ReturnType<typeof orderExplanationInput> | typeof TripCapacityCheckInput;
    limits: TransportToolIntegration["limits"];
    invoke(input: unknown): Promise<unknown>;
  }>;
  confirmations: Array<{ definition: Extract<Definition, { readonly risk: "R2" }>;
    executor: ReturnType<MultimodalTransportTools["confirmationExecutor"]> }>;
  catalogue(): ReturnType<MultimodalTransportTools["catalogue"]>;
}

export type TransportToolFeatures = Omit<TransportToolIntegration, "authority" | "limits" | "confirmations">;
export type TransportReadToolDefinition = Omit<ReadDefinition, "input"> & { input: TransportContribution["tools"][number]["input"] };
/** 同一原工具开关和闭合输入供Task计划与普通贡献复用；定义不授予发布或调用权。 */
export function transportReadToolDefinitions(integration: TransportToolFeatures): TransportReadToolDefinition[] {
  return TRANSPORT_TOOL_DEFINITIONS.filter(tool => tool.risk !== "R2").filter(tool => tool.code !== "multimodal.route.compare" || integration.routeComparison === "operator_confirmed_contract")
      .filter(tool => tool.code !== "multimodal.quote.preview" || integration.quotePreview === "operator_original_sources")
      .filter(tool => tool.code !== "multimodal.transport.event.draft.save" || integration.eventDrafts === "operator_original_draft")
      .map(tool => ({ ...tool, input: tool.code === "multimodal.transport.track" ? transportTrackingInput({ customer: integration.customerTracking === "customer_order_progress",
          eta: integration.etaTracking === "operator_saved_observation" })
        : tool.code === "multimodal.order.explain" ? orderExplanationInput(integration.customerProjects === "customer_owned_project", integration.projectCargo === "operator_original_ledger")
        : tool.code === "multimodal.capacity.check" && integration.capacityObservation !== "operator_resource_window" ? TripCapacityCheckInput : tool.input }));
}
export function createTransportContribution(integration: TransportToolIntegration): TransportContribution {
  const service = new MultimodalTransportTools(integration);
  const calls = {
    "multimodal.order.search": service.searchOrders.bind(service),
    "multimodal.order.explain": service.explainOrder.bind(service),
    "multimodal.transport.track": service.track.bind(service),
    "multimodal.route.compare": service.compareRoutes.bind(service),
    "multimodal.quote.preview": service.previewQuote.bind(service),
    "multimodal.capacity.check": service.capacity.bind(service),
    "multimodal.demand.draft.save": service.saveDemand.bind(service),
    "multimodal.quote.draft.save": service.saveQuote.bind(service),
    "multimodal.transport.plan.propose": service.proposePlan.bind(service),
    "multimodal.change.preview": service.previewChange.bind(service),
    "multimodal.exception.draft.save": service.saveIncidentDraft.bind(service),
    "multimodal.transport.event.draft.save": service.saveTransportEventDraft.bind(service),
    "multimodal.automation.policy.preview": service.previewPolicy.bind(service),
    "multimodal.automation.policy.draft.save": service.savePolicy.bind(service),
    "multimodal.automation.status.read": service.policyStatus.bind(service)
  } satisfies Record<Exclude<TransportToolCode, TransportConfirmedToolCode>, (input: unknown) => Promise<unknown>>;
  return {
    tools: transportReadToolDefinitions(integration).map(tool => ({ ...tool, limits: integration.limits, invoke: calls[tool.code] })),
    confirmations: TRANSPORT_TOOL_DEFINITIONS.filter(tool => tool.risk === "R2").map(tool => ({ definition: tool, executor: service.confirmationExecutor(tool.code) })),
    catalogue: () => service.catalogue()
  };
}
