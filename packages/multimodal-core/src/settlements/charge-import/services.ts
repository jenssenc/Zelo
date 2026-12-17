/** 构造唯一原费用导入服务；复用调用方财务执行器和来源，构造时不读库或执行业务。 */
import type { SettlementEnterpriseReader, SettlementExecution, SettlementSources } from "../ports";
import { SettlementChargeImportService } from "./service";

export interface SettlementChargeImportContext {
  readonly execution: SettlementExecution;
  readonly visible: SettlementEnterpriseReader;
  readonly settlementSources: Partial<SettlementSources>;
  clock(): Date;
}
export interface SettlementChargeImportServices {
  readonly settlementChargeImport: SettlementChargeImportService;
}
export function createSettlementChargeImportServices(context: SettlementChargeImportContext): SettlementChargeImportServices {
  return { settlementChargeImport: new SettlementChargeImportService(
    context.execution, context.visible, context.settlementSources, context.clock) };
}
