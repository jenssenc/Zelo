/** 待办仅参加原Native；原费用、开票依据、票据分配和唯一操作由原模块负责。 */
import type { InvoiceContext } from "../context";
import type { InvoiceEnterpriseReader, InvoiceExecution, InvoiceSources, InvoiceStore } from "../ports";
import type { InvoiceRedCorrectionTask, InvoiceRedCorrectionTaskEvent, RedTaskQuery } from "./contracts";
export interface InvoiceRedTaskRepository {
  get(enterpriseId: string, chargeId: string): Promise<InvoiceRedCorrectionTask | undefined>;
  candidates(enterpriseId: string, query: RedTaskQuery): Promise<{ rows: InvoiceRedCorrectionTask[]; total: number }>;
  history(enterpriseId: string, chargeId: string): Promise<InvoiceRedCorrectionTaskEvent[]>;
  /** 同一事务CAS更新当前待办并追加完整历史；不允许只保存其中一半。 */
  save(value: InvoiceRedCorrectionTask, expectedRevision: number, event: InvoiceRedCorrectionTaskEvent): Promise<void>;
}
export interface InvoiceRedTaskRepositories<Native extends object> {
  native: Native; tenantId: string; store: InvoiceStore; tasks: InvoiceRedTaskRepository;
}
export interface InvoiceRedTaskOptions<Native extends object> {
  execution: InvoiceExecution; visible: InvoiceEnterpriseReader; sources: Partial<InvoiceSources>; clock?: () => Date;
  /** 从原执行器登记取得，不能从HTTP输入、模型或新事务构造。 */
  nativeIn(context: InvoiceContext): Native;
  repositoriesIn(context: InvoiceContext, native: Native): Promise<InvoiceRedTaskRepositories<Native>>;
  /** 原费用确认/调整或蓝红票变化的获权写入；核准确原操作和同Native，不另授权开票或资金动作。 */
  assertOriginIn(context: InvoiceContext, native: Native, origin: { operationId: string; chargeId: string }): Promise<void>;
}
