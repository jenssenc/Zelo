/** 显式取得原请车服务实例；根服务在运输实例就绪后装配，不加载HTTP、Nest或另建执行器。 */
import type { MultimodalWaybillsService } from "../service";
import type { RailwayBookingRequests } from "./service";

export interface RailwayRequestsModuleContext { waybills: Pick<MultimodalWaybillsService, "railwayRequests"> }
export interface RailwayRequestsModuleServices { railwayRequests: RailwayBookingRequests }
export function createRailwayRequestsServices(context: RailwayRequestsModuleContext): RailwayRequestsModuleServices {
  return { railwayRequests: context.waybills.railwayRequests };
}
