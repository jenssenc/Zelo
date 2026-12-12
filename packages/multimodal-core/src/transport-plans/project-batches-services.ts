/** 复用已装配的项目货物服务；纯工厂不加载HTTP或Nest，调用时才读取原服务。 */
import type { MultimodalTransportPlansService } from "./service";
import type { ProjectPlansCargo } from "./project-cargo";
export type ProjectBatchesPort = Pick<ProjectPlansCargo, "restructure">;
export interface ProjectBatchesContext { transportPlans: MultimodalTransportPlansService }
export interface ProjectBatchesServices { projectBatches: ProjectBatchesPort }
export function createProjectBatchesServices(context: ProjectBatchesContext): ProjectBatchesServices {
  return { projectBatches: { restructure: (principal, enterpriseId, input) => context.transportPlans.projects.cargo.restructure(principal, enterpriseId, input) } };
}
