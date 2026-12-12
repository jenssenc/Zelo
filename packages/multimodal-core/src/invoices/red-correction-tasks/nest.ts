/** 三项红冲待办读取复用宿主同一服务及主体，不提供税务开具或任意状态写入。 */
import { Controller, Get, Header, Inject, Param, Query } from "@nestjs/common";
import type { MultimodalService } from "../../service";
import { MULTIMODAL_HTTP_PRINCIPAL, MULTIMODAL_HTTP_SERVICE, invokeMultimodalHttp,
  type MultimodalHttpPrincipalSource } from "../../subdomains/http-runtime";
import { INVOICE_RED_CORRECTION_TASK_HTTP as HTTP } from "./http";
import { createInvoiceRedCorrectionHttpHandlers } from "./module-http";

@Controller("cores/multimodal")
export class InvoiceRedCorrectionTaskController {
  constructor(@Inject(MULTIMODAL_HTTP_SERVICE) private readonly service: MultimodalService,
    @Inject(MULTIMODAL_HTTP_PRINCIPAL) private readonly principal: MultimodalHttpPrincipalSource) {}
  @Get(HTTP.invoiceRedCorrectionTasks.path) @Header("Cache-Control", "no-store")
  invoiceRedCorrectionTasks(@Param() params: unknown, @Query() query: unknown) {
    return invokeMultimodalHttp(this.principal, who => createInvoiceRedCorrectionHttpHandlers(this.service.invoiceRedCorrectionTasks).invoiceRedCorrectionTasks(who, params, query));
  }
  @Get(HTTP.invoiceRedCorrectionTask.path) @Header("Cache-Control", "no-store")
  invoiceRedCorrectionTask(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createInvoiceRedCorrectionHttpHandlers(this.service.invoiceRedCorrectionTasks).invoiceRedCorrectionTask(who, params));
  }
  @Get(HTTP.invoiceRedCorrectionTaskHistory.path) @Header("Cache-Control", "no-store")
  invoiceRedCorrectionTaskHistory(@Param() params: unknown) {
    return invokeMultimodalHttp(this.principal, who => createInvoiceRedCorrectionHttpHandlers(this.service.invoiceRedCorrectionTasks).invoiceRedCorrectionTaskHistory(who, params));
  }
}
