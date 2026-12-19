/** 原合同读取、不可变依据仓储和原Native写围栏；不代交通业务确认、重算合同或建立另一套账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { BillingStore } from "../../billing/ports";
import type { MultimodalBillingService } from "../../billing/service";
import type { MultimodalOrdersService } from "../../orders/service";
import type { MultimodalTransportPlansService } from "../../transport-plans/service";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { MultimodalAccess, MultimodalRepository } from "../../service";
import type { BusinessReference } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementAccess, SettlementExecution, SettlementStore } from "../ports";
import type { AdditionalChargeRecord, StoredAdditionalChargeReceipt } from "./contracts";

export interface AdditionalChargeRepository {
  latest(enterpriseId: string, basisId: string): Promise<AdditionalChargeRecord | undefined>;
  version(enterpriseId: string, basisId: string, version: number): Promise<AdditionalChargeRecord | undefined>;
  history(enterpriseId: string, basisId: string, offset: number, limit: number): Promise<{ rows: AdditionalChargeRecord[]; total: number }>;
  business(enterpriseId: string, business: BusinessReference): Promise<AdditionalChargeRecord[]>;
  append(value: AdditionalChargeRecord, expectedVersion: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredAdditionalChargeReceipt }>;
  saveReceipt(receipt: StoredAdditionalChargeReceipt): Promise<void>;
}
export interface AdditionalChargeContext extends SettlementContext { principal: CorePrincipal }
export interface AdditionalChargeRepositories { native: MultimodalSqlTransaction; tenantId: string;
  store: SettlementStore & BillingStore; bases: AdditionalChargeRepository }
export interface AdditionalChargeDependencies {
  contextIn(store: SettlementStore, access: SettlementAccess): { principal: CorePrincipal; store: MultimodalRepository; access: MultimodalAccess };
  orders(): Pick<MultimodalOrdersService, "assertReadIn" | "fulfillment">;
  plans(): MultimodalTransportPlansService;
}
export interface AdditionalChargeOptions {
  execution: SettlementExecution; runner: SettlementContextRunner;
  billing: Pick<MultimodalBillingService, "publishedSalesMappingIn" | "publishedPurchaseMappingIn">;
  dependencies: AdditionalChargeDependencies;
  nativeIn(context: AdditionalChargeContext): MultimodalSqlTransaction;
  repositoriesIn(context: AdditionalChargeContext, native: MultimodalSqlTransaction): Promise<AdditionalChargeRepositories>;
  assertWriteIn(context: AdditionalChargeContext, native: MultimodalSqlTransaction, operationId: string): Promise<void>;
}
