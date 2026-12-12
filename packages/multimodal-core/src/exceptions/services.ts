/** 根只传入原执行器和真实参加者；本工厂创建唯一异常服务，不建事务、权限或替代业务来源。 */
import type { ExceptionsDependencies, ExceptionsExecution } from "./ports";
import { MultimodalExceptionsService } from "./service";

export interface ExceptionsModuleContext {
  execution: ExceptionsExecution;
  dependencies: ExceptionsDependencies;
  clock?: () => Date;
}
export interface ExceptionsModuleServices { exceptions: MultimodalExceptionsService }
export function createExceptionsServices(context: ExceptionsModuleContext): ExceptionsModuleServices {
  return { exceptions: new MultimodalExceptionsService(context.execution, context.dependencies, context.clock) };
}
