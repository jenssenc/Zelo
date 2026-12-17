/** 承运商工具的人工发布接口；复用原operator Guard和租户配置事务，不注册模型可调用的权限动作。 */
import { Body, Controller, Get, Header, HttpCode, HttpException, Inject, Module, Post } from "@nestjs/common";
import { CoreOpenApiContributionSchema, coreOpenApiSchema } from "@rental-os/core-contracts";
import { AiTaskRepositoryError } from "@rental-os/ai-native-server/task-errors";
import { PlatformDatabaseClient } from "@rental-os/platform-api/database";
import { matchableRequestPath } from "@rental-os/platform-server/request-path";
import { z, ZodError } from "zod";
import type { MultimodalClientTaskExtension } from "./app.module";
import type { composeMultimodalApplication } from "./assembly";
import { TransportTaskOutcomeUnknown } from "./client-ai-transport";
import { assertCarrierTaskPublicationManager, createCarrierTaskPublication, CarrierTaskPublicationOperation,
  CarrierTaskPublicationReceipt, CarrierTaskPublicationSave, CarrierTaskPublicationView } from "./operator-ai-transport-publication";

const path = "platform/multimodal/carrier-task-publication", token = Symbol("multimodal.carrier.task.publication");
const operations = {
  read: { method: "GET", path: "/" + path, response: CarrierTaskPublicationView, summary: "读取承运商工具发布" },
  save: { method: "POST", path: "/" + path, body: CarrierTaskPublicationSave, response: CarrierTaskPublicationReceipt, summary: "发布或撤回承运商工具" },
  operation: { method: "POST", path: "/" + path + "/operation", body: CarrierTaskPublicationOperation,
    response: z.object({ operationId: z.string().uuid(), receipt: CarrierTaskPublicationReceipt.nullable(), retryable: z.literal(false) }).strict(),
    summary: "按原号核对承运商工具发布" }
} as const;
const registered = (method: string, path: string) => Object.values(operations).some(route =>
  route.method === (method.toUpperCase() === "HEAD" ? "GET" : method.toUpperCase()) && route.path === matchableRequestPath(path));
function httpError(error: unknown) {
  if (error instanceof ZodError) return new HttpException({ code: "AI_INVALID_INPUT", message: "请核对原操作号、发布版本和工具选择" }, 400);
  if (error instanceof TransportTaskOutcomeUnknown) return new HttpException({ code: error.code, message: "请按原号核对发布结果", retryable: false }, 409);
  if (error instanceof AiTaskRepositoryError && error.code === "AI_INVALID_INPUT")
    return new HttpException({ code: error.code, message: "请核对工具选择，不能重复同一版本" }, 400);
  if (error instanceof AiTaskRepositoryError && error.code === "AI_ACCESS_DENIED")
    return new HttpException({ code: error.code, message: "当前身份无权管理工具发布" }, 403);
  if (error instanceof AiTaskRepositoryError && error.code === "AI_REVISION_CONFLICT")
    return new HttpException({ code: error.code, message: "原发布版本已变化" }, 409);
  return new HttpException({ code: "AI_RESOURCE_UNAVAILABLE", message: "工具发布服务暂不可用" }, 503);
}
@Controller(path)
class CarrierTaskPublicationController {
  constructor(@Inject(token) private readonly publication: ReturnType<typeof createCarrierTaskPublication>) {}
  private async consume(work: () => Promise<unknown>) { try { return await work(); } catch (error) { throw httpError(error); } }
  @Get() @Header("Cache-Control", "no-store")
  read() { return this.consume(this.publication.read); }
  @Post() @HttpCode(200) @Header("Cache-Control", "no-store")
  save(@Body() raw: unknown) { return this.consume(() => this.publication.save(raw)); }
  @Post("operation") @HttpCode(200) @Header("Cache-Control", "no-store")
  operation(@Body() raw: unknown) { return this.consume(() => this.publication.operation(raw)); }
}
@Module({})
class CarrierTaskPublicationModule {}

export function carrierTaskPublicationExtension(): MultimodalClientTaskExtension {
  return { routes: [], openApi: CoreOpenApiContributionSchema.parse({ paths: {}, schemas: {} }),
    operatorHttp(original) {
      return { registered: (method, path, audience) => audience === "operator" && registered(method, path) || original.registered(method, path, audience),
        async authorize(method, path) {
          if (!registered(method, path)) return original.authorize(method, path);
          try { assertCarrierTaskPublicationManager(); } catch (error) { throw httpError(error); }
        } };
    },
    operatorOpenApi(original) {
      const result = structuredClone(original);
      for (const [name, route] of Object.entries(operations)) {
        const item = result.paths["/api" + route.path] ??= {}, method = route.method.toLowerCase();
        if (Object.hasOwn(item, method)) throw new Error("承运商工具发布接口与原路径重叠");
        item[method] = { operationId: "multimodal.carrier-task-publication-" + name, summary: route.summary,
          security: [{ bearerAuth: [] }], "x-platform-permission": "system:params:manage",
          ...("body" in route ? { requestBody: { required: true, content: { "application/json": { schema: coreOpenApiSchema(route.body) } } } } : {}),
          responses: { 200: { description: "当前发布或原操作回执", content: { "application/json": { schema: { type: "object", required: ["data", "requestId"],
            properties: { data: coreOpenApiSchema(route.response), requestId: { type: "string" } } } } } },
            400: { description: "发布输入无效" }, 401: { description: "原会话失效" }, 403: { description: "缺少当前租户配置权" },
            409: { description: "原版本变化或按原号核对" }, 503: { description: "固定数据或原配置权威不可用" } } };
      }
      return result;
    },
    register(options) {
      type Assembly = ReturnType<typeof composeMultimodalApplication>;
      return { module: CarrierTaskPublicationModule, imports: options.imports, controllers: [CarrierTaskPublicationController], providers: [{
        provide: token, inject: [PlatformDatabaseClient, options.assembly], useFactory: (database: PlatformDatabaseClient, assembly: Assembly) => {
          if (!assembly.clientAiData) throw new Error("承运商工具发布缺少正式选装数据观察");
          return createCarrierTaskPublication({ database: database as unknown as Parameters<typeof createCarrierTaskPublication>[0]["database"],
            principals: assembly.multimodal.principals, assertAvailableIn: assembly.clientAiData.assertAvailableIn });
        }
      }] };
    }
  };
}
