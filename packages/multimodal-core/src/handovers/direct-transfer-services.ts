/** 原服务的纯工厂出口，根装配无需加载 Nest 或创建第二实例。 */
import type { ProjectDirectTransfers } from "./direct-transfer";
import type { MultimodalHandoversService } from "./service";
export interface DirectTransferModuleContext { handovers: Pick<MultimodalHandoversService, "directTransfers"> }
export interface DirectTransferModuleServices { directTransfers: ProjectDirectTransfers }
export function createDirectTransferServices(context: DirectTransferModuleContext): DirectTransferModuleServices {
  return { directTransfers: context.handovers.directTransfers };
}
