/** 节点交接只薄转原 Handovers 服务；延迟读取已构造服务，避免根工厂初始化期间取得空依赖。 */
import type { MultimodalHandoversService } from "./service";
import type { PickupHandovers } from "./pickup";
export type PickupHandoversPort = Pick<PickupHandovers, "successors" | "preparation" | "save" | "submit" | "confirm" | "end"> & { requestReversal: PickupHandovers["corrections"]["request"];
  endReversal: PickupHandovers["corrections"]["end"]; reverse: PickupHandovers["corrections"]["reverse"] };
export interface PickupHandoverModuleContext { handovers(): MultimodalHandoversService }
export interface PickupHandoverModuleServices { pickupHandovers: PickupHandoversPort }
export function createPickupHandoverServices(context: PickupHandoverModuleContext): PickupHandoverModuleServices {
  return { pickupHandovers: {
    successors: (...args) => context.handovers().pickup.successors(...args),
    preparation: (...args) => context.handovers().pickup.preparation(...args), save: (...args) => context.handovers().pickup.save(...args),
    submit: (...args) => context.handovers().pickup.submit(...args), confirm: (...args) => context.handovers().pickup.confirm(...args), end: (...args) => context.handovers().pickup.end(...args),
    requestReversal: (...args) => context.handovers().pickup.corrections.request(...args), endReversal: (...args) => context.handovers().pickup.corrections.end(...args),
    reverse: (...args) => context.handovers().pickup.corrections.reverse(...args)
  } };
}
