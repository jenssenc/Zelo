/** 延迟读取原Orders服务，避免根初始化期间取得空依赖；不创建新授权或事务。 */
import type { OrdersAcceptance } from "./acceptance";
import type { MultimodalOrdersService } from "./service";
export type OrderAcceptancePort = Pick<OrdersAcceptance, "read">;
export interface OrderAcceptanceModuleContext { orders(): MultimodalOrdersService }
export interface OrderAcceptanceModuleServices { orderAcceptance: OrderAcceptancePort }
export function createOrderAcceptanceServices(context: OrderAcceptanceModuleContext): OrderAcceptanceModuleServices {
  return { orderAcceptance: { read: (...args) => {
    const service = context.orders()?.acceptance; if (!service) throw new Error("原订单受理读取尚未装配"); return service.read(...args);
  } } };
}
