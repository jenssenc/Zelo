/** 评价服务只绑定已有 Core 执行器及原订单/异常实例；正文、索引、收据与审计共用其登记 Native。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { multimodalNative } from "../../postgres";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../../service";
import { createPostgresCustomerEvaluationRepository } from "./evaluation-postgres";
import type { CustomerEvaluationExecution, StoredCustomerEvaluationReceipt } from "./evaluation-ports";
import { CustomerEvaluationService } from "./evaluation-service";
import { createCustomerEvaluationSource } from "./evaluation-source";

export interface CustomerEvaluationHost {
  /** 原宿主审计，不能以空回调开放保存；此上下文仍是正在执行的同一 Core 事务。 */
  auditIn(context: { principal: CorePrincipal; store: MultimodalRepository; access: MultimodalAccess }, receipt: StoredCustomerEvaluationReceipt): Promise<void>;
}
export function createCustomerEvaluationServices(input: { execution: MultimodalExecution;
  orders: Parameters<typeof createCustomerEvaluationSource>[0]; exceptions: Parameters<typeof createCustomerEvaluationSource>[1];
  host: CustomerEvaluationHost; clock?: () => Date }): { customerEvaluations: CustomerEvaluationService } {
  if (!input.host || typeof input.host.auditIn !== "function")
    throw new MultimodalError("state_conflict", "原评价审计宿主尚未接入");
  const execution: CustomerEvaluationExecution = { run: (request, work) => input.execution.run(request, async (store, access) => {
    const native = multimodalNative(store), tenantId = request.principal.tenantId;
    if (access.tenantId !== tenantId || access.userId !== request.principal.subjectId || access.principal?.audience !== "client")
      throw new MultimodalError("denied", "评价须参加原本人租户事务");
    const evaluations = createPostgresCustomerEvaluationRepository(native, tenantId, request.write === true, {
      enterprise: (current, tenant, id) => {
        if (current !== native || tenant !== tenantId) throw new MultimodalError("denied", "评价企业来源不属于原事务");
        return store.find(id);
      },
      audit: (current, receipt) => {
        if (current !== native || receipt.tenantId !== tenantId) throw new MultimodalError("denied", "评价审计不属于原事务");
        return input.host.auditIn({ principal: request.principal, store, access }, receipt);
      }
    });
    return work({ principal: request.principal, store, access, evaluations });
  }) };
  return { customerEvaluations: new CustomerEvaluationService(execution, createCustomerEvaluationSource(input.orders, input.exceptions), input.clock) };
}
