/** 只参加原Native；业务版本、独立原号收据和审计由同一事务提交。 */
import type { MultimodalSqlTransaction } from "../../postgres";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementExecution } from "../ports";
import type { CostPeriodApproval, StoredCostPeriodReceipt } from "./contracts";
export interface CostPeriodRepository {
  latest(enterpriseId: string, chargeId: string, cutoff?: string): Promise<CostPeriodApproval | undefined>;
  get(enterpriseId: string, id: string): Promise<CostPeriodApproval | undefined>;
  byReference(enterpriseId: string, reference: string): Promise<CostPeriodApproval | undefined>;
  append(value: CostPeriodApproval): Promise<void>;
}
export interface CostPeriodOperations {
  operation(id: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredCostPeriodReceipt }>;
  saveReceipt(value: StoredCostPeriodReceipt): Promise<void>;
}
export interface CostPeriodOptions {
  execution: SettlementExecution; runner: SettlementContextRunner;
  nativeIn(context: SettlementContext): MultimodalSqlTransaction;
  repositoriesIn(context: SettlementContext, native: MultimodalSqlTransaction): Promise<{
    native: MultimodalSqlTransaction; store: SettlementContext["store"]; tenantId: string; records: CostPeriodRepository; operations: CostPeriodOperations;
  }>;
  assertWriteIn(context: SettlementContext, native: MultimodalSqlTransaction, operationId: string): Promise<void>;
}
