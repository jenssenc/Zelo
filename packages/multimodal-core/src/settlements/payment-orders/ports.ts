/** 原企业事务内的付款账和权威来源；渠道接点只读规范化已验结果，不在事务中发送资金请求。 */
import type { PaymentAllocationPlan, PaymentChannel, PaymentContract, PaymentItem, PaymentMerchant, PaymentObservation, PaymentOrder, PaymentQuery, PaymentResultFact, AllocationReversal } from "./contracts";
import type { SettlementAccess, SettlementStore } from "../ports";
import type { SettlementReadScope } from "../list-scope/contracts";
export interface PaymentOrderRepository {
  orders(enterpriseId: string, query: PaymentQuery): Promise<{ rows: PaymentOrder[]; total: number }>;
  order(enterpriseId: string, id: string): Promise<PaymentOrder | undefined>;
  itemOrder(sellerEnterpriseId: string, itemId: string): Promise<PaymentOrder | undefined>;
  sellerOrders(sellerEnterpriseId: string, query: PaymentQuery): Promise<{ rows: { order: PaymentOrder; itemId: string }[]; total: number }>;
  customerItems(enterpriseId: string, customerId: string, business: PaymentContract["business"]): Promise<{ order: PaymentOrder; itemId: string }[]>;
  saveOrder(value: PaymentOrder, expectedRevision: number): Promise<void>;
  debtOrders(enterpriseId: string, businessId: string, chargeId: string | null): Promise<PaymentOrder[]>;
  movementOrder(enterpriseId: string, movementId: string): Promise<PaymentOrder | undefined>;
  observations(enterpriseId: string, orderId: string): Promise<PaymentObservation[]>;
  observationBySource(sourceKey: string): Promise<PaymentObservation | undefined>;
  appendObservation(value: PaymentObservation): Promise<void>;
  /** 普通财务入口必须传同事务完整范围；省略仅供已核整企业权限的内部监管聚合。 */
  plans(enterpriseId: string, query: PaymentQuery, scope?: SettlementReadScope): Promise<{ rows: PaymentAllocationPlan[]; total: number }>;
  plan(enterpriseId: string, id: string): Promise<PaymentAllocationPlan | undefined>;
  movementPlans(enterpriseId: string, movementId: string): Promise<PaymentAllocationPlan[]>;
  debtPlans(enterpriseId: string, chargeId: string): Promise<PaymentAllocationPlan[]>;
  payoutPlan(enterpriseId: string, movementId: string): Promise<PaymentAllocationPlan | undefined>;
  savePlan(value: PaymentAllocationPlan, expectedRevision: number): Promise<void>;
  reversal(enterpriseId: string, id: string): Promise<AllocationReversal | undefined>;
  planReversals(enterpriseId: string, planId: string): Promise<AllocationReversal[]>;
  saveReversal(value: AllocationReversal, expectedRevision: number): Promise<void>;
}
export interface PaymentOrderSources {
  /** MM14同事务核底座配置当前CAS、真实企业商户及原子单。返回值不含私有配置/密钥，不执行网络。 */
  integrationBinding(store: SettlementStore, access: SettlementAccess, order: PaymentOrder, item: PaymentItem, dispatchOperationId: string): Promise<import("./contracts").PaymentIntegrationBinding | undefined>;
  /** 必须核当前合同/项目范围与用户对本客户债务的准备权；协调授权不自动包含代付款授权。 */
  contract(store: SettlementStore, access: SettlementAccess, selection: { enterpriseId: string; customerId: string; business: PaymentContract["business"] }): Promise<PaymentContract | undefined>;
  merchant(store: SettlementStore, access: SettlementAccess, enterpriseId: string, accountId: string, channelId: string): Promise<PaymentMerchant | undefined>;
  channel(store: SettlementStore, access: SettlementAccess, channelId: string, merchants: PaymentMerchant[]): Promise<PaymentChannel | undefined>;
  /** 原客户确认/正式委托的不可变依据，须匹配冻结的总单指纹；不把财务填写字符串当客户接受。 */
  confirmation(store: SettlementStore, access: SettlementAccess, order: PaymentOrder, reference: string, fingerprint: string): Promise<{
    tenantId: string; orderId: string; payerKey: string; fingerprint: string; confirmedBy: string; confirmedAt: string; reference: string } | undefined>;
  /** MM14原入站已核签名、商户及连接授权的持久结果；禁止这里调用外部网络。 */
  result(store: SettlementStore, access: SettlementAccess, order: PaymentOrder, resultReference: string): Promise<PaymentResultFact | undefined>;
  /** 多企业总单只在当前具备完整客户付款授权时返回整单；普通企业不得读其他卖方金额。 */
  authorizeOrder(store: SettlementStore, access: SettlementAccess, order: PaymentOrder): Promise<boolean>;
  /** 同一卖方渠道受益人及退款能力的真实配置。缺少时只允许有凭据的原人工路径。 */
  allocationChannel(store: SettlementStore, access: SettlementAccess, enterpriseId: string, channelId: string): Promise<PaymentChannel | undefined>;
  /** 分配与回退的规范化结果须回到已核真实付款/退款对象，不能仅凭字符串标成功。 */
  allocationResult(store: SettlementStore, access: SettlementAccess, plan: PaymentAllocationPlan, item: PaymentAllocationPlan["items"][number], reference: string): Promise<{
    state: "succeeded" | "failed" | "unknown"; amount: string; operationId: string; paymentMovementId: string | null; occurredAt: string | null } | undefined>;
  /** 原渠道回退失败也须核实，不能凭人工状态释放一笔可能已执行的回退占额。 */
  reversalResult(store: SettlementStore, access: SettlementAccess, plan: PaymentAllocationPlan, reversal: AllocationReversal, reference: string): Promise<{
    tenantId: string; enterpriseId: string; planId: string; allocationItemId: string; reversalId: string; operationId: string;
    state: "succeeded" | "failed" | "unknown"; amount: string; refundId: string | null; occurredAt: string | null } | undefined>;
}
export type PaymentOrderItemSelection = Pick<PaymentItem, "enterpriseId" | "customerId"> & { business: PaymentContract["business"]; accountId: string };
