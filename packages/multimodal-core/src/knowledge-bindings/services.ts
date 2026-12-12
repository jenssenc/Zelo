/** 知识绑定工厂复用原执行器与同Native绑定；只创建一份领域服务供根和薄模块共用，不建立依赖或事务。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../service";
import type { BindingReceipt } from "./contracts";
import type { StoredBindingReceipt } from "./ports";
import { createKnowledgeBindingExecution, withKnowledgeBindingContextIn } from "./execution";
import { MultimodalKnowledgeBindingsService } from "./service";

export function createKnowledgeBindingServices(input: {
  execution: MultimodalExecution;
  bindIn: Parameters<typeof createKnowledgeBindingExecution>[1];
  clock: () => Date;
}): { knowledgeBindings: MultimodalKnowledgeBindingsService;
  receiptIn(principal: CorePrincipal, store: MultimodalRepository, access: MultimodalAccess, receipt: StoredBindingReceipt): Promise<BindingReceipt> } {
  const bindingExecution = createKnowledgeBindingExecution(input.execution, input.bindIn);
  const knowledgeBindings = new MultimodalKnowledgeBindingsService(bindingExecution, input.clock);
  return { knowledgeBindings, receiptIn(principal, store, access, receipt) {
    return withKnowledgeBindingContextIn({ principal, permission: "portal:read", write: false, purpose: "original_receipt", targetAudience: "operator" },
      store, access, input.bindIn, context => knowledgeBindings.assertReceiptIn(context, receipt));
  } };
}
