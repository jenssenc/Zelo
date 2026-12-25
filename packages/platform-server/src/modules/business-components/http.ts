/** Core内的构件HTTP工厂；仅登记明确操作，原全局Guard与ALS仍在每次调用前生效。
 * 方法/路径/schema同时生成Core政策和OpenAPI，未注册操作保持拒绝。 */
import { Body, Controller, HttpCode, HttpException, Inject, Module, Param, Post, type DynamicModule, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import { z } from "zod";
import { CoreHttpContributionSchema, coreOpenApiSchema, type CorePrincipal, type CoreOpenApiContribution } from "@rental-os/core-contracts";
import { ActionInputSchema, BatchConfirmationSchema, BulkPreviewSchema, BusinessComponentsError, BusinessIdSchema, BusinessQuerySchema,
  BusinessRevisionSchema, BusinessViewSchema, ExtensionDefinitionSchema, ImportPreviewSchema, BusinessValuesSchema, type BusinessObject } from "@rental-os/core-contracts/business-components";
import type { BusinessComponentsService } from "./service";
import type { BusinessTransferService } from "./transfers";
import type { BusinessDiscussionService } from "./discussion";
import type { FileStorageApplicationTransaction } from "../files/file-storage.application-store";

import { BUSINESS_HTTP, businessHttpOperations } from "@rental-os/core-contracts/business-components-http";
export { BUSINESS_HTTP, createBusinessHttpContribution, createBusinessOpenApi } from "@rental-os/core-contracts/business-components-http";
type Discussion = Pick<BusinessDiscussionService<FileStorageApplicationTransaction>, "comments" | "mentions" | "saveComment" | "commentHistory" | "commentReceipt" | "attachments" | "upload" | "uploadReceipt" | "uploadByKey" | "complete" | "download" | "unbind" | "recycle">;
export interface BusinessHttpApplication<Tx> { business: BusinessComponentsService<Tx>; transfers: BusinessTransferService<Tx>;
  discussion?: Discussion; principals: { current(): CorePrincipal } }
export function createBusinessHttpModule<Tx>(object: BusinessObject, options: { imports?: ModuleMetadata["imports"] }
  & Pick<FactoryProvider<BusinessHttpApplication<Tx>>, "inject" | "useFactory">): DynamicModule {
  const token = Symbol(`${object.coreId}.${object.id}.business-components`);
  @Controller(`cores/${object.coreId}/components/${object.id}`)
  class BusinessController {
    constructor(@Inject(token) private readonly app: BusinessHttpApplication<Tx>) {}
    @Post(":operation") @HttpCode(200)
    async call(@Param("operation") operation: string, @Body() input: unknown) {
      if (!Object.hasOwn(BUSINESS_HTTP, operation)) throw new HttpException("操作不存在", 404);
      try {
        const route = businessHttpOperations(object)[operation as keyof typeof BUSINESS_HTTP];
        if (!route) throw new BusinessComponentsError("not_found", "Core未开放此操作");
        route.input.parse(input);
        const value = input as Record<string, never>, { business: b, transfers: t, discussion: d } = this.app, p = this.app.principals.current();
        if (["mentions", "comments", "save-comment", "comment-history", "comment-receipt", "attachments", "create-upload", "upload-receipt", "upload-key", "complete-upload", "download-attachment", "unbind-attachment", "recycle-attachment"].includes(operation) && !d)
          throw new BusinessComponentsError("unavailable", "当前宿主未接入对象附件评论");
        const dispatch = async () => { switch (operation) {
          case "describe": return await b.describe(p);
          case "query": return await b.list(p, input);
          case "get": return await b.get(p, value.id);
          case "execute": return await b.execute(p, input);
          case "receipt": return await b.receipt(p, value.id);
          case "views": return await b.views(p);
          case "save-view": return await b.saveView(p, input);
          case "preview-definition": return await b.previewDefinition(p, input);
          case "save-definition": return await b.saveDefinition(p, input);
          case "history": return await b.history(p, value as never);
          case "import-template": return await t.template(p, value.format);
          case "preview-import": return await t.previewImport(p, input);
          case "preview-bulk": return await t.previewBulk(p, input);
          case "confirm-batch": return await t.confirm(p, input);
          case "advance-batch": return await t.advance(p, value.id);
          case "read-batch": return await t.read(p, value.id);
          case "batches": return await t.list(p);
          case "cancel-batch": return await t.cancel(p, value.id);
          case "batch-results": return await t.downloadResults(p, value.id);
          case "create-export": return await t.createExport(p, input);
          case "download-export": return await t.downloadExport(p, value.id, value.format);
          case "comments": return await d!.comments(p, value.objectId);
          case "mentions": return await d!.mentions(p);
          case "save-comment": return await d!.saveComment(p, input);
          case "comment-history": return await d!.commentHistory(p, value.objectId, value.id);
          case "comment-receipt": return await d!.commentReceipt(p, value.objectId, value.id, value.operationId, value.revision);
          case "attachments": return await d!.attachments(p, value.objectId);
          case "create-upload": return await d!.upload(p, input);
          case "upload-receipt": return await d!.uploadReceipt(p, value.objectId, value.sessionId);
          case "upload-key": return await d!.uploadByKey(p, value.objectId, value.operationId);
          case "complete-upload": return await d!.complete(p, value.objectId, value.sessionId);
          case "download-attachment": return await d!.download(p, value.objectId, value.id);
          case "unbind-attachment": return await d!.unbind(p, value.objectId, value.id, value.expectedRevision);
          case "recycle-attachment": return await d!.recycle(p, value.objectId, value.id);
        } };
        const result = await dispatch(), parsed = route.output.safeParse(result);
        if (!parsed.success) throw new BusinessComponentsError("unavailable", "正式响应不符合构件合同，请保留原操作引用");
        return parsed.data;
      } catch (error) {
        if (error instanceof z.ZodError) throw new HttpException({ code: "invalid", message: "输入不符合构件合同" }, 400);
        if (error instanceof BusinessComponentsError) throw new HttpException({ code: error.code, message: error.message },
          { denied: 403, unavailable: 503, not_found: 404, invalid: 400, conflict: 409, repair_required: 409, expired: 409 }[error.code]);
        throw error;
      }
    }
  }
  // 门禁从实际控制器读取动态分派的有限操作集合，不能把 :operation 当作任意路由。
  Object.defineProperty(BusinessController, Symbol.for("zelo.business-http.operations"), {
    value: Object.freeze(Object.keys(businessHttpOperations(object)))
  });
  @Module({}) class BusinessModule {}
  return { module: BusinessModule, imports: options.imports ?? [], controllers: [BusinessController],
    providers: [{ provide: token, inject: options.inject ?? [], useFactory: options.useFactory }] };
}
