/** 普通财务入口复用宿主原主体和错误映射；预检只读，保存仍为原费用草稿。 */
import { Body, Controller, Header, Inject, Param, Post } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { SETTLEMENT_CHARGE_IMPORT_HTTP as HTTP } from "./module-http";
import { createSettlementChargeImportHttpHandlers } from "./handlers";
import type { SettlementChargeImportServices } from "./services";

@Controller("cores/multimodal")
export class SettlementChargeImportController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: SettlementChargeImportServices,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Post(HTTP.previewSettlementChargeImport.path) @Header("Cache-Control", "no-store")
  previewSettlementChargeImport(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal,
      who => createSettlementChargeImportHttpHandlers(this.service).previewSettlementChargeImport(who, params, body));
  }
  @Post(HTTP.prepareSettlementImportedCharge.path) @Header("Cache-Control", "no-store")
  prepareSettlementImportedCharge(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal,
      who => createSettlementChargeImportHttpHandlers(this.service).prepareSettlementImportedCharge(who, params, body));
  }
}
