/** 原承运管理工厂的独立入口；服务聚合不加载HTTP、控制器或模块声明。 */
import { createCarrierManagement, type CarrierManagementHost } from "../../carrier-management";
import type { MultimodalExecution } from "../../service";

export interface CarrierLogisticsModuleContext {
  execution: MultimodalExecution;
  clock: () => Date;
  carrierHost?: CarrierManagementHost;
}
export interface CarrierLogisticsModuleServices {
  carrierManagement: ReturnType<typeof createCarrierManagement> | undefined;
}

export function createCarrierLogisticsServices({ execution, clock, carrierHost }: CarrierLogisticsModuleContext): CarrierLogisticsModuleServices {
  return { carrierManagement: carrierHost ? createCarrierManagement(execution, carrierHost, clock) : undefined };
}
