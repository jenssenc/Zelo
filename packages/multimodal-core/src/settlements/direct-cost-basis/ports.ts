/** 依据仓储与读写参加者持有原Native；正式装配及审计由原宿主提供，不引入执行器或授权副本。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementExecution } from "../ports";
import type { BusinessReference } from "../contracts";
import type { DirectCostBasisRecord, StoredDirectCostBasisReceipt } from "./contracts";

export interface DirectCostBasisRepository {
  readonly native: MultimodalSqlTransaction;
  readonly tenantId: string;
  record(enterpriseId: string, id: string): Promise<DirectCostBasisRecord | undefined>;
  latest(enterpriseId: string, basisId: string): Promise<DirectCostBasisRecord | undefined>;
  byReference(enterpriseId: string, reference: string): Promise<DirectCostBasisRecord | undefined>;
  history(enterpriseId: string, basisId: string, offset: number, limit: number): Promise<{ rows: DirectCostBasisRecord[]; total: number }>;
  append(value: DirectCostBasisRecord, expectedVersion: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredDirectCostBasisReceipt }>;
  saveReceipt(receipt: StoredDirectCostBasisReceipt): Promise<void>;
}
export interface DirectCostBasisContext extends SettlementContext {
  principal: CorePrincipal;
  readBusinesses: Map<string, BusinessReference>;
}
export interface DirectCostBasisJoined { native: MultimodalSqlTransaction; repository: DirectCostBasisRepository }
export interface DirectCostBasisOptions {
  execution: SettlementExecution;
  runner: SettlementContextRunner;
  nativeIn(context: DirectCostBasisContext): MultimodalSqlTransaction;
  repositoryIn(context: DirectCostBasisContext, native: MultimodalSqlTransaction): DirectCostBasisRepository;
  assertWriteIn(context: DirectCostBasisContext, native: MultimodalSqlTransaction, operationId: string): Promise<void>;
}
