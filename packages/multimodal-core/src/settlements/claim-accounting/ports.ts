/** 只参加原Native的依据仓储、写围栏和审计；不给新身份或第二套资金账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { BillingStore } from "../../billing/ports";
import type { MultimodalBillingService } from "../../billing/service";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementAccess, SettlementExecution, SettlementStore } from "../ports";
import type { ClaimAccountingRecord, StoredClaimAccountingReceipt } from "./contracts";

export interface ClaimAccountingRepository {
  latest(enterpriseId: string, claimId: string): Promise<ClaimAccountingRecord | undefined>;
  version(enterpriseId: string, claimId: string, version: number): Promise<ClaimAccountingRecord | undefined>;
  history(enterpriseId: string, claimId: string, offset: number, limit: number): Promise<{ rows: ClaimAccountingRecord[]; total: number }>;
  append(value: ClaimAccountingRecord, expectedVersion: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredClaimAccountingReceipt }>;
  saveReceipt(receipt: StoredClaimAccountingReceipt): Promise<void>;
}
export interface ClaimAccountingContext extends SettlementContext { principal: CorePrincipal }
export interface ClaimAccountingRepositories { native: MultimodalSqlTransaction; tenantId: string;
  store: SettlementStore & BillingStore; accounting: ClaimAccountingRepository }
export interface ClaimAccountingOptions {
  execution: SettlementExecution; runner: SettlementContextRunner;
  billing: Pick<MultimodalBillingService, "calculateIn">;
  nativeIn(context: ClaimAccountingContext): MultimodalSqlTransaction;
  repositoriesIn(context: ClaimAccountingContext, native: MultimodalSqlTransaction): Promise<ClaimAccountingRepositories>;
  assertWriteIn(context: ClaimAccountingContext, native: MultimodalSqlTransaction, operationId: string): Promise<void>;
}
export type ClaimAccountingAccess = SettlementAccess;
