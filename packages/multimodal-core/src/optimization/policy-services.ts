/** 仅构造原政策服务；原Native仓储、当前政策权限和真实源由宿主提供，不创建身份、队列或自动委托。 */
import { MultimodalCarrierPolicyService } from "./policy-service";
import type { CarrierPolicyDependencies, PolicyExecution } from "./policy-ports";
export interface CarrierPolicyServices { readonly policies: MultimodalCarrierPolicyService }
export interface CarrierPolicyServiceContext { execution: PolicyExecution; dependencies: CarrierPolicyDependencies; clock?: () => Date }
export function createCarrierPolicyServices(context: CarrierPolicyServiceContext): CarrierPolicyServices {
  return { policies: new MultimodalCarrierPolicyService(context.execution, context.dependencies, context.clock) };
}
