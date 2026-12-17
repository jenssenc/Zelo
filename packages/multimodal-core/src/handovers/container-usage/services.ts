/** 根以原同Native执行器装配；不从服务工厂加载Nest。 */
import { ContainerUsageService } from "./service";
import type { ContainerUsageExecution } from "./ports";

export type ContainerUsagePort = Pick<ContainerUsageService, "list" | "read" | "receipt" | "issue" | "present" | "decide">;
export interface ContainerUsageModuleContext { containerUsageExecution: ContainerUsageExecution; clock?: () => Date }
export interface ContainerUsageModuleServices { containerUsage: ContainerUsagePort }
export function createContainerUsageServices(context: ContainerUsageModuleContext): ContainerUsageModuleServices {
  return { containerUsage: new ContainerUsageService(context.containerUsageExecution, context.clock) };
}
