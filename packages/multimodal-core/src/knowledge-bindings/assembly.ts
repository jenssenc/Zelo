/** 在原portal建立后装配知识绑定；只组合原宿主、操作账与执行器，不创建身份、C06或事务。 */
import type { MultimodalExecution } from "../service";
import type { MultimodalPortalService } from "../portal/service";
import { createKnowledgeBindingHostAdapter, type KnowledgeBindingHost } from "./host";
import { createKnowledgeBindingServices } from "./services";

export function createKnowledgeBindingAssembly(input: {
  execution: MultimodalExecution; portal: MultimodalPortalService; host?: KnowledgeBindingHost; clock: () => Date;
}) {
  const bindHostIn = createKnowledgeBindingHostAdapter(input.host);
  return createKnowledgeBindingServices({ execution: input.execution, clock: input.clock, async bindIn(context) {
    return { portal: input.portal, operations: context.store.knowledgeBindingOperations, ...await bindHostIn(context) };
  } });
}
