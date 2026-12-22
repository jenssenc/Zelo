/** 稳定工具贡献供中心原发布器消费；持有函数不表示已获工具/业务/数据或模型执行权。 */
import { KnowledgeSearchInput, KnowledgeSearchOutput, PartyResolveInput, PartyResolveOutput, OperationReceiptInput, OperationReceiptOutput,
  PermissionChangeInput, PermissionChangeOutput } from "./contracts";
import type { CommonToolIntegration } from "./ports";
import { MultimodalCommonTools } from "./service";
export const COMMON_TOOL_DEFINITIONS = [
  { task: "MM-T01", code: "multimodal.knowledge.search", input: KnowledgeSearchInput, output: KnowledgeSearchOutput,
    audiences: ["operator", "client"], sources: ["C06 knowledge-persistence", "MM04 current category/source bindings"], recovery: "current_source_acl" },
  { task: "MM-T02", code: "multimodal.party.resolve", input: PartyResolveInput, output: PartyResolveOutput,
    audiences: ["operator", "client"], sources: ["MM02 MultimodalService", "MM02 MultimodalDirectoryService"], recovery: "current_business_relation" },
  { task: "MM-T24", code: "multimodal.operation.receipt", input: OperationReceiptInput, output: OperationReceiptOutput,
    audiences: ["operator", "client"], sources: ["multimodal_operations", "original domain receipt authorizers"], recovery: "original_operation_only" },
  { task: "MM-T48", code: "multimodal.permission.change.prepare", input: PermissionChangeInput, output: PermissionChangeOutput,
    audiences: ["operator"], sources: ["MM02 current members", "public identity and permission inspection"], recovery: "read_and_prepare_only" }
] as const;
export function createCommonToolContribution(integration: CommonToolIntegration) {
  const service = new MultimodalCommonTools(integration), calls = {
    "multimodal.knowledge.search": service.knowledgeSearch.bind(service), "multimodal.party.resolve": service.partyResolve.bind(service),
    "multimodal.operation.receipt": service.operationReceipt.bind(service), "multimodal.permission.change.prepare": service.permissionChangePrepare.bind(service)
  };
  return { tools: COMMON_TOOL_DEFINITIONS.map(definition => ({ ...definition, version: "1" as const, risk: "R0" as const, sideEffect: "none" as const,
    limits: { ...integration.limits }, publication: "requires_current_owner_publication" as const, invoke: calls[definition.code] })), service };
}
