/** 评价只参加原 Core 执行器。独立正文、统一操作索引和审计必须在同一 Native 原子提交。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../../service";
import type { CustomerEvaluation, CustomerEvaluationHistoryQuery, CustomerEvaluationPreparation, CustomerEvaluationReceipt } from "./evaluation-contracts";
import type { CustomerEvaluationSourceContext, CustomerEvaluationSourceInput, createCustomerEvaluationSource } from "./evaluation-source";

export interface StoredCustomerEvaluationReceipt extends CustomerEvaluationReceipt { actorId: string; fingerprint: string }
export type CustomerEvaluationOperation = { status: "absent" } | { status: "other" }
  | { status: "recorded"; receipt: StoredCustomerEvaluationReceipt };
export interface CustomerEvaluationRepository {
  operation(operationId: string): Promise<CustomerEvaluationOperation>;
  get(id: string): Promise<CustomerEvaluation | undefined>;
  page(userId: string, query: CustomerEvaluationHistoryQuery): Promise<{ rows: CustomerEvaluation[]; total: number }>;
  /** 仅 INSERT；不得覆盖既有评分或把同号冲突解释为成功。 */
  save(value: CustomerEvaluation): Promise<void>;
  /** 必须登记原唯一号、独立收据和原审计；任一步失败直接传播给原事务。 */
  saveReceipt(receipt: StoredCustomerEvaluationReceipt): Promise<void>;
}
export type CustomerEvaluationContext = CustomerEvaluationSourceContext & { evaluations: CustomerEvaluationRepository };
export interface CustomerEvaluationExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: "orders:self" },
    work: (context: CustomerEvaluationContext) => Promise<T>): Promise<T>;
}
export interface CustomerEvaluationAuthority {
  readIn: ReturnType<typeof createCustomerEvaluationSource>["readIn"];
  currentIn: ReturnType<typeof createCustomerEvaluationSource>["currentIn"];
  /** 核原交付历史仍存在、当前本人及合同/交付读权；版本后来变化不拿当前正文覆盖原依据。 */
  assertRecordedIn(context: CustomerEvaluationSourceContext, principal: CorePrincipal,
    source: CustomerEvaluationSourceInput): Promise<CustomerEvaluationPreparation>;
}
