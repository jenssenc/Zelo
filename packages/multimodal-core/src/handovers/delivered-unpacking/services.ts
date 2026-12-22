/** 只装配原同Native执行与原箱货消息。 */
import type { ExceptionsDependencies } from "../../exceptions/ports";
import type { ContainersDependencies } from "../containers/ports";
import type { DeliveredUnpackingExecution } from "./ports";
import { DeliveredUnpackingService } from "./service";

export type DeliveredUnpackingPort = Pick<DeliveredUnpackingService, "preparation" | "operatorList" | "receipt" | "authorize" | "revoke" | "unpack">;
export interface DeliveredUnpackingModuleContext {
  deliveredUnpackingExecution: DeliveredUnpackingExecution;
  orders: NonNullable<ExceptionsDependencies["orders"]>;
  containerEvents: NonNullable<ContainersDependencies["events"]>;
  clock?: () => Date;
}
export interface DeliveredUnpackingModuleServices { deliveredUnpacking: DeliveredUnpackingPort }
export function createDeliveredUnpackingServices(context: DeliveredUnpackingModuleContext): DeliveredUnpackingModuleServices {
  return { deliveredUnpacking: new DeliveredUnpackingService(context.deliveredUnpackingExecution, context.orders, context.containerEvents, context.clock) };
}
