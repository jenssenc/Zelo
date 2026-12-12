/** 政策仅参加原Core事务。正式企业委托、唯一执行方和原动作结果来自中心权威，缺少时不得启用。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../service";
import type { WaybillsAccess, WaybillsStore } from "../waybills/ports";
import type { CarrierPolicy, PolicyDefinition, PolicyFacts, PolicyLocator, PolicyPermission, PolicyQuery, PolicyReceipt, PolicySimulation, PolicyUsage } from "./policy-contracts";
import type { PolicyIntervention, PolicyInterventionReceipt } from "./policy-intervention-contracts";
export type PolicyStore = WaybillsStore & { carrierPolicies: CarrierPolicyRepository };
export type PolicyAccess = WaybillsAccess & { policyPermissions: readonly PolicyPermission[] };
export interface PolicyContext { principal: CorePrincipal; store: PolicyStore; access: PolicyAccess }
export interface PolicyExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: PolicyPermission }, work: (store: PolicyStore, access: PolicyAccess) => Promise<Result>): Promise<Result>;
}
export interface StoredPolicyReceipt extends PolicyReceipt { actorId: string; fingerprint: string }
export interface StoredPolicyInterventionReceipt extends PolicyInterventionReceipt { actorId: string; fingerprint: string }
export interface CarrierPolicyRepository {
  get(id: string): Promise<CarrierPolicy | undefined>;
  version(id: string, revision: number): Promise<CarrierPolicy | undefined>;
  page(enterpriseId: string, query: PolicyQuery): Promise<{ rows: CarrierPolicy[]; total: number }>;
  enabled(enterpriseId: string): Promise<CarrierPolicy[]>;
  save(value: CarrierPolicy, expectedRevision: number): Promise<void>;
  simulation(id: string): Promise<PolicySimulation | undefined>;
  saveSimulation(value: PolicySimulation): Promise<void>;
  usages(policyId: string): Promise<PolicyUsage[]>;
  usageForIntent(intentKey: string): Promise<PolicyUsage | undefined>;
  usageForOperation(operationId: string): Promise<PolicyUsage | undefined>;
  usageVersion(id: string, revision: number): Promise<PolicyUsage | undefined>;
  businessUsages(enterpriseId: string, businessKey: string): Promise<PolicyUsage[]>;
  saveUsage(value: PolicyUsage, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredPolicyReceipt }>;
  saveReceipt(receipt: StoredPolicyReceipt): Promise<void>;
  intervention(id: string): Promise<PolicyIntervention | undefined>;
  interventionVersion(id: string, revision: number): Promise<PolicyIntervention | undefined>;
  interventionForIntent(intentKey: string): Promise<PolicyIntervention | undefined>;
  interventionForLocator(enterpriseId: string, locator: PolicyLocator): Promise<PolicyIntervention | undefined>;
  interventions(enterpriseId: string): Promise<PolicyIntervention[]>;
  saveIntervention(value: PolicyIntervention, expectedRevision: number): Promise<void>;
  interventionOperation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredPolicyInterventionReceipt }>;
  saveInterventionReceipt(value: StoredPolicyInterventionReceipt): Promise<void>;
}
export interface PolicySource {
  /** 仅核当前原对象和字段读取权，不要求对象仍处于旧执行状态；历史样本也不能绕过撤权。 */
  assertReadIn(context: PolicyContext, enterpriseId: string, locator: PolicyLocator): Promise<void>;
  /** 按原event/object读取并复权；不接收模型/HTTP提供的金额、资源或授权事实。 */
  observeIn(context: PolicyContext, enterpriseId: string, locator: PolicyLocator): Promise<{ status: "available"; facts: PolicyFacts }
    | { status: "not_connected" | "unavailable"; reason: string }>;
}
export interface PolicyAuthority {
  /** 当前人工有权人对所有动作/客户/线路/资源及限额可授范围。草稿权限不代替此权威。 */
  assertGrantIn(context: PolicyContext, enterpriseId: string, definition: PolicyDefinition): Promise<{ revision: string }>;
  /** 只读核原正式持久企业委托、授权人当前权利与政策范围。不得在此领取意图或提交动作；仍在同一Native事务参加。 */
  delegationIn(context: PolicyContext, policy: CarrierPolicy, phase: "enable" | "execute"): Promise<{ reference: string; authorityRevision: string }>;
  /** 原MM21/自动化唯一意图权威。必须拒绝已由人工、另一政策或另一执行器领取的同一原意图。 */
  assertExecutorIn(context: PolicyContext, policy: CarrierPolicy, facts: PolicyFacts, original: PolicyExecutionIdentity): Promise<void>;
}
export interface PolicyExecutionIdentity { operationId: string; actionKey: string; executionId: string; ruleId: string; ruleVersion: number }
export type PolicyOriginalOutcome = { state: "recorded" | "unknown" | "not_submitted"; reference: { kind: string; id: string }; evidence: string };
export interface PolicyOriginalAction {
  /** 调用原Core同事务方法或MM14原命令暂存；TMS主办绝不调用本地业务执行。不得新开事务或直接发网络请求。 */
  executeIn(context: PolicyContext, policy: CarrierPolicy, facts: PolicyFacts, original: PolicyExecutionIdentity): Promise<PolicyOriginalOutcome>;
  /** 按原操作查询。not_submitted须来源确证未提交；超时/查无行本身只返回unknown。 */
  readResultIn(context: PolicyContext, usage: PolicyUsage): Promise<PolicyOriginalOutcome>;
}
export interface CarrierPolicyDependencies {
  sources?: PolicySource; authority?: PolicyAuthority;
  /** 分离本地与TMS原命令参加者，缺少主办通路时不回退另一方执行。 */
  actions?: { core?: PolicyOriginalAction; tms?: PolicyOriginalAction };
}
export function policyAuditProjection(value: StoredPolicyReceipt) {
  return { coreId: "multimodal", tenantId: value.tenantId, userId: value.actorId, operationId: value.operationId, targetType: "multimodal-carrier-policy",
    targetId: value.policyId, revision: value.revision, state: value.state, action: value.action, fingerprint: value.fingerprint,
    ...(value.usage ? { usage: value.usage } : {}) };
}
