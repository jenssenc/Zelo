/** 逐行对账参加原Native；独立往返记录不另设资金账，操作号、收据与审计同事务。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { Statement } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementExecution, SettlementStore } from "../ports";
import type { StatementDisputeAction, StatementDisputeEvent, StatementDisputeRecord, StoredStatementDisputeReceipt } from "./contracts";

export interface StatementDisputeRepository {
  get(enterpriseId: string, statementId: string): Promise<StatementDisputeRecord | undefined>;
  chargeRecords(enterpriseId: string, chargeId: string): Promise<StatementDisputeRecord[]>;
  adjustmentOwner(enterpriseId: string, adjustmentId: string): Promise<{ statementId: string; chargeId: string } | undefined>;
  event(enterpriseId: string, statementId: string, revision: number): Promise<StatementDisputeEvent | undefined>;
  history(enterpriseId: string, statementId: string, offset: number, limit: number): Promise<{ rows: StatementDisputeEvent[]; total: number }>;
  save(value: StatementDisputeRecord, expectedRevision: number, event: StatementDisputeEvent): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredStatementDisputeReceipt }>;
  saveReceipt(receipt: StoredStatementDisputeReceipt): Promise<void>;
}
export interface StatementDisputeContext extends SettlementContext { principal: CorePrincipal; customerId: string | null }
export interface StatementDisputeRepositories {
  native: MultimodalSqlTransaction; tenantId: string; store: SettlementStore; disputes: StatementDisputeRepository;
}
export interface StatementDisputeOptions {
  execution: SettlementExecution; runner: SettlementContextRunner;
  nativeIn(context: StatementDisputeContext): MultimodalSqlTransaction;
  repositoriesIn(context: StatementDisputeContext, native: MultimodalSqlTransaction): Promise<StatementDisputeRepositories>;
  assertWriteIn(context: StatementDisputeContext, native: MultimodalSqlTransaction,
    operation: { operationId: string; action: StatementDisputeAction }): Promise<void>;
  /** 原账单替代仍写原仓储；此观察只供中心接原财务后置参加者，不能创建新事务。 */
  changedIn?(context: StatementDisputeContext, record: StatementDisputeRecord, changed: readonly Statement[]): Promise<void>;
}
