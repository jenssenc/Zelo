/** 根普通入口只调用同一银行导入服务与宿主原主体；预检和保存待核凭证不确认银行资金。 */
import { Body, Controller, Header, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "./http-runtime";
import { SETTLEMENT_MOVEMENT_IMPORT_HTTP as HTTP, createSettlementMovementImportHttpHandlers } from "./movement-import-http";
import type { SettlementMovementImportServices } from "./movement-import-services";

@Controller("cores/multimodal")
export class SettlementMovementImportController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: SettlementMovementImportServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Post(HTTP.previewSettlementMovementImport.path) @Header("Cache-Control", "no-store")
  previewSettlementMovementImport(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal,
      who => createSettlementMovementImportHttpHandlers(this.service).previewSettlementMovementImport(who, params, body));
  }
  @Post(HTTP.saveSettlementImportedMovement.path) @Header("Cache-Control", "no-store")
  saveSettlementImportedMovement(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal,
      who => createSettlementMovementImportHttpHandlers(this.service).saveSettlementImportedMovement(who, params, body));
  }
}
