/** 票据维护薄控制器沿原客户主体、原票据实例和错误映射，不增加执行器或授权。 */
import { Body, Controller, Header, HttpCode, Inject, Param, Post } from "@nestjs/common";
import type { MultimodalService } from "../service";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../subdomains/http-runtime";
import { INVOICE_MAINTENANCE_HTTP as HTTP, createInvoiceMaintenanceHttpHandlers } from "./customer-maintenance-module-http";

@Controller("cores/multimodal")
export class InvoiceCustomerMaintenanceController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: Pick<MultimodalService, "invoices">,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Post(HTTP.reviseCustomerInvoiceRequest.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  reviseCustomerInvoiceRequest(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createInvoiceMaintenanceHttpHandlers(this.service.invoices.customer).reviseCustomerInvoiceRequest(who, params, body));
  }
  @Post(HTTP.decideCustomerInvoiceRequest.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  decideCustomerInvoiceRequest(@Param() params: unknown, @Body() body: unknown) {
    return invokeMultimodalHttp(this.principal, who => createInvoiceMaintenanceHttpHandlers(this.service.invoices.customer).decideCustomerInvoiceRequest(who, params, body));
  }
}
