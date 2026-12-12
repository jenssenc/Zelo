/** 复用原交接实例与工作流；纯服务工厂不加载HTTP、Nest或另建执行器。 */
import type { MultimodalHandoversService } from "../service";
import { ProjectQualitySources } from "./service";

export interface ProjectQualityModuleContext { handovers: Pick<MultimodalHandoversService, "workflow"> }
export interface ProjectQualityModuleServices { projectQualitySources: ProjectQualitySources }
export function createProjectQualityServices(context: ProjectQualityModuleContext): ProjectQualityModuleServices {
  return { projectQualitySources: new ProjectQualitySources(context.handovers) };
}
