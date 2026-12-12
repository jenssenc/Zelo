/** 浏览器与宿主共用原费用导入路由；仅补生命周期元信息，不加载服务、仓储或 Nest。 */
import { CHARGE_IMPORT_HTTP } from "./http";

export const SETTLEMENT_CHARGE_IMPORT_HTTP = {
  previewSettlementChargeImport: { ...CHARGE_IMPORT_HTTP.previewSettlementChargeImport, startsNewBusiness: false },
  prepareSettlementImportedCharge: { ...CHARGE_IMPORT_HTTP.prepareSettlementImportedCharge, startsNewBusiness: false }
} as const;
