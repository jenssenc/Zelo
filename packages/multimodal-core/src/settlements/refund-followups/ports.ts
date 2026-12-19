/** 原Native内的退款关联和独立收据；本域没有退款执行器或第二套资金余额。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementExecution, SettlementStore } from "../ports";
import type { Refund } from "../contracts";
import type { RefundFollowupRecord, StoredRefundFollowupReceipt } from "./contracts";

export interface RefundFollowupRepository {
  from(enterpriseId: string, refundId: string): Promise<RefundFollowupRecord | undefined>;
  to(enterpriseId: string, refundId: string): Promise<RefundFollowupRecord | undefined>;
  append(value: RefundFollowupRecord): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredRefundFollowupReceipt }>;
  saveReceipt(value: StoredRefundFollowupReceipt): Promise<void>;
}
export interface RefundFollowupRepositories { native: MultimodalSqlTransaction; tenantId: string; store: SettlementStore; followups: RefundFollowupRepository }
export interface RefundFollowupOptions { execution: SettlementExecution; runner: SettlementContextRunner;
  nativeIn(context: SettlementContext): MultimodalSqlTransaction;
  repositoriesIn(context: SettlementContext, native: MultimodalSqlTransaction): Promise<RefundFollowupRepositories>;
  assertWriteIn(context: SettlementContext, native: MultimodalSqlTransaction, operationId: string): Promise<void>;
}
export interface RefundFollowupContext extends SettlementContext { principal: CorePrincipal; joined: RefundFollowupRepositories;
  readRefunds: Map<string, Refund>; readLinks: Map<string, RefundFollowupRecord> }
export interface RefundFollowupResolution { fulfilled: boolean; terminalId: string; sourceFingerprint: string }
