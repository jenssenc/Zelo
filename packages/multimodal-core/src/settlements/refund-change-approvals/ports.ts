/** 原财务事务参加者。中心在同一 Native 提供业务仓储、唯一原号和独立收据审计。 */
import type { MultimodalSqlTransaction } from "../../postgres";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementMoneyService } from "../money";
import type { SettlementExecution, SettlementStore } from "../ports";
import type { RefundChangeApproval, StoredRefundChangeApprovalReceipt } from "./contracts";

export interface RefundChangeApprovalRecords {
  forMovement(enterpriseId: string, movementId: string): Promise<RefundChangeApproval[]>;
  get(enterpriseId: string, id: string): Promise<RefundChangeApproval | undefined>;
  byReference(enterpriseId: string, reference: string): Promise<RefundChangeApproval | undefined>;
  append(value: RefundChangeApproval): Promise<void>;
}
export interface RefundChangeApprovalOperations {
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredRefundChangeApprovalReceipt }>;
  saveReceipt(value: StoredRefundChangeApprovalReceipt): Promise<void>;
}
export interface RefundChangeApprovalRepositories {
  native: MultimodalSqlTransaction; tenantId: string; store: SettlementStore;
  records: RefundChangeApprovalRecords; operations: RefundChangeApprovalOperations;
}
export interface RefundChangeApprovalOptions {
  execution: SettlementExecution; runner: SettlementContextRunner; money: SettlementMoneyService;
  nativeIn(context: SettlementContext): MultimodalSqlTransaction;
  repositoriesIn(context: SettlementContext, native: MultimodalSqlTransaction): Promise<RefundChangeApprovalRepositories>;
  assertWriteIn(context: SettlementContext, native: MultimodalSqlTransaction, operationId: string): Promise<void>;
}
