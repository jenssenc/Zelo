/** 宿主在原Core事务供给当前主体、MM04与C06；同Native参加者不建立连接、事务或第二操作账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { KnowledgeModulePorts } from "@rental-os/ai-native-server/knowledge-persistence";
import type { MultimodalSqlTransaction } from "../postgres";
import type { ExecutionRequest, MultimodalAccess, MultimodalRepository } from "../service";
import type { MultimodalPortalService } from "../portal/service";
import type { BindingDocument, BindingQuery, BindingReceipt, BindingSource, KnowledgeBinding } from "./contracts";

export interface StoredBindingReceipt extends BindingReceipt { actorId: string; fingerprint: string }
export interface BindingOperations {
  operation(id: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredBindingReceipt }>;
  /** 中心接唯一multimodal_operations及原审计，须与binding保存共用Native。 */
  saveReceipt(receipt: StoredBindingReceipt): Promise<void>;
}
export interface BindingRepository {
  get(id: string): Promise<KnowledgeBinding | undefined>;
  page(query: BindingQuery): Promise<{ rows: KnowledgeBinding[]; total: number }>;
  history(id: string, offset: number, limit: number): Promise<{ rows: KnowledgeBinding[]; total: number }>;
  candidates(categoryId: string, projection: KnowledgeBinding["projection"]): Promise<KnowledgeBinding[]>;
  save(value: KnowledgeBinding, expectedRevision: number): Promise<void>;
}
export interface BindingKnowledge {
  /** 只能是宿主真实获权上下文；不得把tenant伪装成workspace。 */
  context: AiExecutionContext;
  ports: KnowledgeModulePorts;
  /** 从原导入/文件绑定记录核来源，不能以调用方输入、相同标题或人工备注充当导入证据。 */
  provenance?: { readIn(context: BindingContext, source: BindingSource, document: BindingDocument): Promise<{ revision: string } | null> };
}
export interface BindingContext {
  principal: CorePrincipal; access: MultimodalAccess; store: MultimodalRepository; native: MultimodalSqlTransaction;
  bindings: BindingRepository; operations: BindingOperations; portal: MultimodalPortalService; knowledge?: BindingKnowledge;
  revalidate(): Promise<void>;
}
export interface BindingExecution {
  /** 原createPostgresMultimodalExecution的适配；宿主仍持主体/Core锁和最终复权。 */
  run<T>(request: ExecutionRequest, work: (context: BindingContext) => Promise<T>): Promise<T>;
}
