/** 阶段净额核准参加原 Native；不可变业务依据、独立收据和审计共同提交。 */
import type { MultimodalSqlTransaction } from "../../postgres";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementExecution, SettlementSources, SettlementStore } from "../ports";
import type { RevenuePerformanceDependencies } from "../revenue-performance/ports";
import type { RevenueStageApproval, RevenueStageApprovalView, StoredRevenueStageApprovalReceipt } from "./contracts";

export interface RevenueStageApprovalRecords {
  forCharge(enterpriseId: string, chargeId: string): Promise<RevenueStageApproval[]>;
  get(enterpriseId: string, id: string): Promise<RevenueStageApproval | undefined>;
  byReference(enterpriseId: string, reference: string): Promise<RevenueStageApproval | undefined>;
  append(value: RevenueStageApproval): Promise<void>;
}
export interface RevenueStageApprovalOperations {
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredRevenueStageApprovalReceipt }>;
  saveReceipt(value: StoredRevenueStageApprovalReceipt): Promise<void>;
}
export interface RevenueStageApprovalRepositories {
  native: MultimodalSqlTransaction; tenantId: string; store: SettlementStore;
  records: RevenueStageApprovalRecords; operations: RevenueStageApprovalOperations;
}
export interface RevenueStageApprovalOptions {
  execution: SettlementExecution; runner: SettlementContextRunner; dependencies: RevenuePerformanceDependencies;
  basePerformance?: SettlementSources["performance"];
  /** 本企业原受托节点；只供服务依据，核准金额仍由本企业财务在原服务保存。 */
  supplierStageNodesIn?(context: SettlementContext, charge: import("../contracts").Charge):
    Promise<Pick<RevenueStageApprovalView["choices"][number], "source" | "contract" | "evidence">[]>;
  nativeIn(context: SettlementContext): MultimodalSqlTransaction;
  repositoriesIn(context: SettlementContext, native: MultimodalSqlTransaction): Promise<RevenueStageApprovalRepositories>;
  assertWriteIn(context: SettlementContext, native: MultimodalSqlTransaction, operationId: string): Promise<void>;
}
