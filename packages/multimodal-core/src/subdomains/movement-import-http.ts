/** 银行凭证原HTTP的静态根接点；只补金融生命周期元信息及参数解码，不授权或确认到账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MOVEMENT_IMPORT_HTTP } from "../settlements/movement-import/http";
import type { SettlementMovementImportServices } from "./movement-import-services";

export const SETTLEMENT_MOVEMENT_IMPORT_HTTP = {
  previewSettlementMovementImport: { ...MOVEMENT_IMPORT_HTTP.previewSettlementMovementImport, startsNewBusiness: false },
  saveSettlementImportedMovement: { ...MOVEMENT_IMPORT_HTTP.saveSettlementImportedMovement, startsNewBusiness: false }
} as const;

export function createSettlementMovementImportHttpHandlers(service: SettlementMovementImportServices) {
  return {
    previewSettlementMovementImport(principal: CorePrincipal, input: unknown, body: unknown) {
      const params = SETTLEMENT_MOVEMENT_IMPORT_HTTP.previewSettlementMovementImport.params.parse(input);
      return service.settlementMovementImport.preview(principal, params.enterpriseId, body);
    },
    saveSettlementImportedMovement(principal: CorePrincipal, input: unknown, body: unknown) {
      const params = SETTLEMENT_MOVEMENT_IMPORT_HTTP.saveSettlementImportedMovement.params.parse(input);
      return service.settlementMovementImport.save(principal, params.enterpriseId, body);
    }
  };
}
