/** 普通后台和 T43 共用原 OperationsCaseService；observe 只读原号，不转成重新提交。 */
import { OperationsCaseService } from "../../reporting/operations-cases/service";
import { createGovernanceIntakeSources } from "./participant";
import type { GovernanceIntakeApplicationDependencies } from "./ports";
export * from "./contracts";
export * from "./ports";
export * from "./authority";
export * from "./participant";
export function createGovernanceIntake(input: GovernanceIntakeApplicationDependencies) {
  const sources = createGovernanceIntakeSources(input);
  return { sources, service: new OperationsCaseService(input.execution, sources, input.clock) };
}
