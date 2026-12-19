/** 受托方关闭只消费原采购责任范围及同Native仓储；完整性必须来自原义务，不能从现有账行数量推定。 */
import { z } from "zod";
import type { CommunicationContext, CommunicationSources, CommunicationStore } from "../../communications/ports";
import type { SupportCase } from "../../communications/contracts";
import type { Enterprise } from "../../contracts";
import type { Order } from "../../orders/contracts";
import type { OrdersRepository } from "../../orders/ports";
import type { Commission } from "../../transport-plans/contracts";
import type { TransportPlansRepository } from "../../transport-plans/ports";
import { BusinessReference, SettlementId } from "../contracts";
import type { SettlementRepository } from "../ports";
import type { RefundApplicationRepository } from "../refund-applications/ports";

export const DelegatedClosureScope = z.object({
  tenantId: z.string().min(1).max(191), enterpriseId: SettlementId, buyerEnterpriseId: SettlementId,
  commissionId: SettlementId, commissionRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  business: BusinessReference, counterpartyId: SettlementId, complete: z.boolean(), sourceVersion: z.string().min(1).max(191),
  chargeIds: z.array(SettlementId), unallocatedMovementIds: z.array(SettlementId)
}).strict().superRefine((value, context) => {
  for (const name of ["chargeIds", "unallocatedMovementIds"] as const) if (new Set(value[name]).size !== value[name].length)
    context.addIssue({ code: "custom", path: [name], message: "原财务责任范围不能重复引用" });
});
export type DelegatedClosureScope = z.infer<typeof DelegatedClosureScope>;

export interface DelegatedClosureBasis {
  commission: Commission; order: Order; enterprise: Enterprise; buyer: Enterprise; business: BusinessReference;
}
export interface DelegatedClosureStore extends CommunicationStore {
  settlements: SettlementRepository;
  orders: Pick<OrdersRepository, "get">;
  transportPlans: Pick<TransportPlansRepository, "get" | "version">;
}
export interface DelegatedClosureRepositories<Native extends object> {
  native: Native; tenantId: string; store: DelegatedClosureStore;
  refundApplications: Pick<RefundApplicationRepository, "closureCandidates" | "get">;
}
export interface DelegatedClosureOptions<Native extends object> {
  /** 原执行器登记的Native；不接受从请求字段取得的句柄，也不另开事务。 */
  nativeIn(context: CommunicationContext): Native;
  /** store须是传入的原store，退款申请仓储须以同一native构造。 */
  repositoriesIn(context: CommunicationContext, native: Native): Promise<DelegatedClosureRepositories<Native>>;
  /** 复用原委托/计划当前权威，前后复核准确委托，不用任一同订单委托替代。 */
  assertBasisIn(context: CommunicationContext, enterpriseId: string, source: NonNullable<SupportCase["source"]>,
    anchor: { kind: "commission"; id: string; revision: number }): Promise<void>;
  /** 原采购权威给出全部本方义务及原预收映射；缺未记账义务、变更/历史或采购源时complete须为false。 */
  financialScopeIn?(context: CommunicationContext, basis: DelegatedClosureBasis, repositories: DelegatedClosureRepositories<Native>):
    Promise<DelegatedClosureScope | undefined>;
}
export type DelegatedClosureFacts = Awaited<ReturnType<NonNullable<CommunicationSources["closure"]>>>;
