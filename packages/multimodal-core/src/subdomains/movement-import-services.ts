/** 只构造原银行凭证逐行服务，沿根同一执行器、企业和财务来源；不在构造时执行业务或加载HTTP。 */
import type { MultimodalExecution } from "../service";
import type { SettlementEnterpriseReader, SettlementSources } from "../settlements/ports";
import { SettlementMovementImportService } from "../settlements/movement-import/service";

export interface SettlementMovementImportContext {
  execution: MultimodalExecution;
  visible: SettlementEnterpriseReader;
  settlementSources: Partial<SettlementSources>;
  clock(): Date;
}
export interface SettlementMovementImportServices {
  settlementMovementImport: SettlementMovementImportService;
}
export function createSettlementMovementImportServices(context: SettlementMovementImportContext): SettlementMovementImportServices {
  return { settlementMovementImport: new SettlementMovementImportService(
    context.execution, context.visible, context.settlementSources, context.clock) };
}
