/** 原EnterpriseExecution的计费参加者。宿主扩展原权限、仓储和收据后直接供给，禁止另开事务或操作账。 */
import type { Enterprise } from "../contracts";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest, StoredReceipt } from "../service";
import type { BillingPermission, BillingQuery, BillingResult, ChargeDefinition, PricingRule, TaxProfile } from "./contracts";

export interface BillingRepository {
  charges(enterpriseId: string, query: BillingQuery): Promise<{ rows: ChargeDefinition[]; total: number }>;
  charge(enterpriseId: string, id: string): Promise<ChargeDefinition | undefined>;
  chargeByCode(enterpriseId: string, code: string): Promise<ChargeDefinition | undefined>;
  saveCharge(value: ChargeDefinition, expectedRevision: number): Promise<void>;
  chargeReferenced(enterpriseId: string, id: string): Promise<boolean>;
  taxes(enterpriseId: string, query: BillingQuery): Promise<{ rows: TaxProfile[]; total: number }>;
  tax(enterpriseId: string, id: string): Promise<TaxProfile | undefined>;
  latestTax(enterpriseId: string, code: string): Promise<TaxProfile | undefined>;
  saveTax(value: TaxProfile, expectedRevision: number, previousState?: TaxProfile["state"]): Promise<void>;
  taxReferenced(enterpriseId: string, id: string): Promise<boolean>;
  rules(enterpriseId: string, query: BillingQuery): Promise<{ rows: PricingRule[]; total: number }>;
  rule(enterpriseId: string, id: string): Promise<PricingRule | undefined>;
  latestRule(enterpriseId: string, code: string): Promise<PricingRule | undefined>;
  saveRule(value: PricingRule, expectedRevision: number, previousState?: PricingRule["state"]): Promise<void>;
}
export type BillingAccess = EnterpriseAccess & import("../reporting/operations/access").PlatformOperationsReadAccess & { billingPermissions?: readonly BillingPermission[] };
export type BillingStoredReceipt = StoredReceipt & { billing?: BillingResult };
export interface BillingStore extends EnterpriseRepository {
  billing: BillingRepository;
  receipt(operationId: string): Promise<BillingStoredReceipt | undefined>;
  saveReceipt(receipt: BillingStoredReceipt): Promise<void>;
}
export interface BillingExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: BillingPermission },
    work: (store: BillingStore, access: BillingAccess) => Promise<T>): Promise<T>;
}
export type BillingEnterpriseReader = (store: EnterpriseRepository, id: string, access: EnterpriseAccess) => Promise<Enterprise>;
