import { Controller, Get, Header, Inject, Param } from "@nestjs/common";
import { MULTIMODAL_HTTP_PRINCIPAL, invokeMultimodalHttp, type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { CUSTOMER_CONTAINER_USAGE_HTTP, readCustomerContainerUsageHttp } from "./customer-http";
import type { CustomerContainerUsageService } from "./customer";

export const CUSTOMER_CONTAINER_USAGE_SERVICE = Symbol("multimodal.customer-container-usage");
@Controller("cores/multimodal")
export class CustomerContainerUsageController {
  constructor(@Inject(CUSTOMER_CONTAINER_USAGE_SERVICE) private readonly service: Pick<CustomerContainerUsageService,"read">,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(CUSTOMER_CONTAINER_USAGE_HTTP.customerContainerUsage.path) @Header("Cache-Control", "no-store")
  read(@Param() params: unknown) { return invokeMultimodalHttp(this.principal, who => readCustomerContainerUsageHttp(this.service, who, params)); }
}
