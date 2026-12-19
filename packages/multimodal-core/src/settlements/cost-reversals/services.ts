/** 原账归零服务唯一工厂；复用原执行器、Runner及Native，不建立新仓储或操作账。 */
import { multimodalNative } from "../../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { SettlementContextRunner } from "../context";
import { CostReversalService } from "./service";
export interface CostReversalModuleContext { execution: MultimodalExecution; settlementRunner: SettlementContextRunner }
export interface CostReversalModuleServices { costReversals: CostReversalService }
export function createCostReversalServices(options: CostReversalModuleContext): CostReversalModuleServices {
  return { costReversals: new CostReversalService({ execution: options.execution, runner: options.settlementRunner,
    nativeIn: context => multimodalNative(context.store as MultimodalRepository) }) };
}
