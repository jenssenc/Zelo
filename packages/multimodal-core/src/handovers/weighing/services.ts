/** 复用原交接实例与工作流；纯服务工厂不加载HTTP、Nest或另建执行器。 */
import type { MultimodalHandoversService } from "../service";
import type { HandoverWeighings } from "./service";

export interface HandoverWeighingModuleContext { handovers: Pick<MultimodalHandoversService, "weighing"> }
export interface HandoverWeighingModuleServices { handoverWeighing: HandoverWeighings }
export function createHandoverWeighingServices(context: HandoverWeighingModuleContext): HandoverWeighingModuleServices {
  return { handoverWeighing: context.handovers.weighing };
}
