/** 原路由只解码准确企业并调用同一导入实例；来源、金额、权限及原号由原财务服务决定。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { SETTLEMENT_CHARGE_IMPORT_HTTP as HTTP } from "./module-http";
import type { SettlementChargeImportServices } from "./services";

export function createSettlementChargeImportHttpHandlers(service: SettlementChargeImportServices) {
  return {
    previewSettlementChargeImport(principal: CorePrincipal, input: unknown, body: unknown) {
      const params = HTTP.previewSettlementChargeImport.params.parse(input);
      return service.settlementChargeImport.preview(principal, params.enterpriseId, body);
    },
    prepareSettlementImportedCharge(principal: CorePrincipal, input: unknown, body: unknown) {
      const params = HTTP.prepareSettlementImportedCharge.params.parse(input);
      return service.settlementChargeImport.prepare(principal, params.enterpriseId, body);
    }
  };
}
