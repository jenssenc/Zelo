/** 同Native原委托只读来源与本方不可变映射；来源只能投影供应商获权的原接受条款。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { BillingStore } from "../../billing/ports";
import type { MultimodalBillingService } from "../../billing/service";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementExecution, SettlementStore } from "../ports";
import type { ProcurementReceivableRecord, ProcurementReceivableSource, StoredProcurementReceivableReceipt } from "./contracts";

export interface ProcurementReceivableRepository {
  latest(enterpriseId: string, mappingId: string): Promise<ProcurementReceivableRecord | undefined>;
  version(enterpriseId: string, mappingId: string, version: number): Promise<ProcurementReceivableRecord | undefined>;
  history(enterpriseId: string, mappingId: string, offset: number, limit: number): Promise<{ rows: ProcurementReceivableRecord[]; total: number }>;
  append(value: ProcurementReceivableRecord, expectedVersion: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredProcurementReceivableReceipt }>;
  saveReceipt(receipt: StoredProcurementReceivableReceipt): Promise<void>;
}
export interface ProcurementReceivableContext extends SettlementContext { principal: CorePrincipal }
export interface ProcurementReceivableRepositories {
  native: MultimodalSqlTransaction; tenantId: string; store: SettlementStore & BillingStore; receivables: ProcurementReceivableRepository;
}
/** 不传acceptedRevision表示供新增使用的当前有效原接受；传版本表示历史读取，仍核当前受托关系及原业务权限。 */
export type ProcurementAcceptanceReader = (context: ProcurementReceivableContext,
  reference: { commissionId: string; lineId: string; acceptedRevision?: number }) => Promise<ProcurementReceivableSource | undefined>;
export interface ProcurementReceivableOptions {
  execution: SettlementExecution; runner: SettlementContextRunner;
  billing: Pick<MultimodalBillingService, "publishedSalesMappingIn">;
  acceptedIn: ProcurementAcceptanceReader;
  nativeIn(context: ProcurementReceivableContext): MultimodalSqlTransaction;
  repositoriesIn(context: ProcurementReceivableContext, native: MultimodalSqlTransaction): Promise<ProcurementReceivableRepositories>;
  assertWriteIn(context: ProcurementReceivableContext, native: MultimodalSqlTransaction, operationId: string): Promise<void>;
}
