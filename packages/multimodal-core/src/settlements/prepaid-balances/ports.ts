/** 参加原租户锁及Native；最终义务来自原业务源，保存使用原operations唯一号和独立领域收据。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { Enterprise } from "../../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementExecution, SettlementStore } from "../ports";
import type { SettlementMoneyService } from "../money";
import type { RefundApplicationRepository } from "../refund-applications/ports";
import type { FinalPrepaidBasis, PrepaidAction, PrepaidCarryover, PrepaidEvent, PrepaidReceipt, PrepaidSelection } from "./contracts";

export interface StoredPrepaidReceipt extends PrepaidReceipt { enterprise: Enterprise; actorId: string; audience: "operator" | "client"; fingerprint: string }
export interface PrepaidOperations {
  operation(id: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredPrepaidReceipt }>;
  saveReceipt(value: StoredPrepaidReceipt): Promise<void>;
}
export interface PrepaidRepository extends PrepaidOperations {
  get(enterpriseId: string, id: string): Promise<PrepaidCarryover | undefined>;
  forProposal(enterpriseId: string, movementId: string, proposalFingerprint: string): Promise<PrepaidCarryover | undefined>;
  movementRecords(enterpriseId: string, movementId: string): Promise<PrepaidCarryover[]>;
  businessRecords(enterpriseId: string, customerId: string, business: PrepaidSelection["business"]): Promise<PrepaidCarryover[]>;
  history(enterpriseId: string, id: string): Promise<PrepaidEvent[]>;
  /** CAS当前行与不可变历史必须成对保存；任一步失败交原事务整体回滚。 */
  save(value: PrepaidCarryover, expectedRevision: number, event: PrepaidEvent): Promise<void>;
}
export interface PrepaidContext extends SettlementContext { principal: CorePrincipal }
export interface PrepaidRepositories<Native extends object> {
  native: Native; tenantId: string; store: SettlementStore; prepaid: PrepaidRepository;
  refundApplications: Pick<RefundApplicationRepository, "closureCandidates" | "get">;
}
export interface PrepaidOptions<Native extends object> {
  execution: SettlementExecution; runner: SettlementContextRunner; money: Pick<SettlementMoneyService, "saveRefundIn">;
  nativeIn(context: PrepaidContext): Native;
  repositoriesIn(context: PrepaidContext, native: Native): Promise<PrepaidRepositories<Native>>;
  /** 覆盖原计量、全部收费义务、变更及迟来费用；不能从空账行、银行余额或卖方状态推定完整。 */
  finalBasisIn(context: PrepaidContext, selection: PrepaidSelection, repositories: PrepaidRepositories<Native>): Promise<FinalPrepaidBasis | undefined>;
  /** 原执行器核准确操作、同Native及原写锁；只读事务不能升级成资金执行。 */
  assertWriteIn(context: PrepaidContext, native: Native, operation: { operationId: string; action: PrepaidAction | "refund-draft" }): Promise<void>;
  /** 原金额/订单/结单参加者已核准的准确对象；不要求其伪装成企业财务，也不向请求开放此读取能力。 */
  assertConsumerIn(context: PrepaidContext, native: Native, request: { purpose: "funding" | "payment" | "closeout";
    enterpriseId: string; customerId: string; business: PrepaidSelection["business"] | null; movementId: string }): Promise<void>;
}
