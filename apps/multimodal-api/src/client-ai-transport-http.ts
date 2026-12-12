/** 选装宿主的货主 Task 及租户发布接口；两个认证分面均沿原 Guard。 */
import { Body, Controller, Get, Header, HttpCode, HttpException, Inject, Module, Post, Req } from "@nestjs/common";
import { CoreHttpRouteSchema, CoreOpenApiContributionSchema, coreOpenApiSchema } from "@rental-os/core-contracts";
import { AiTaskRepositoryError } from "@rental-os/ai-native-server/task-errors";
import { PlatformDatabaseClient } from "@rental-os/platform-api/database";
import { SecretBox, SubscriptionService } from "@rental-os/platform-server";
import { PlatformClientAuthService } from "@rental-os/platform-server/client-auth";
import { matchableRequestPath } from "@rental-os/platform-server/request-path";
import { MultimodalError } from "@rental-os/multimodal-core/contracts";
import { CUSTOMER_TRANSPORT_TASK_PATHS as paths, TransportTaskCreated, TransportTaskCreation, TransportTaskPrepare,
  TransportTaskPrepared, TransportTaskPreparationReceipt, TransportTaskReference, TransportTaskRunObservation } from "@rental-os/multimodal-core/client-transport-task";
import { z, ZodError } from "zod";
import type { MultimodalClientTaskExtension } from "./app.module";
import type { composeMultimodalApplication } from "./assembly";
import { createCustomerTransportTaskRequests, TransportTaskOutcomeUnknown, type SelectedTransportTaskDatabase } from "./client-ai-transport";
import { assertTransportPublicationManager, createTransportPublication, TransportPublicationOperation, TransportPublicationReceipt,
  TransportPublicationSave, TransportPublicationView } from "./client-ai-transport-publication";

const token = Symbol("multimodal.client.transport.tasks");
const publicationPath = "platform/multimodal/transport-task-publication", publicationToken = Symbol("multimodal.transport.task.publication");
const uuid = z.string().uuid();
const endpoints = {
  prepare: { path: paths.prepare.slice(1), purpose: "business", summary: "登记本人查运原请求", body: TransportTaskPrepare, response: TransportTaskPrepared },
  preparation: { path: paths.preparation.slice(1), purpose: "original_receipt", summary: "按操作号核对查运原请求", body: TransportTaskPreparationReceipt, response: TransportTaskPrepared },
  create: { path: paths.create.slice(1), purpose: "business", summary: "从本人查运原请求创建任务", body: TransportTaskCreation, response: TransportTaskCreated },
  creation: { path: paths.creation.slice(1), purpose: "original_receipt", summary: "核对本人原任务创建结果", body: TransportTaskCreation, response: TransportTaskCreated },
  execute: { path: paths.execute.slice(1), purpose: "business", summary: "执行本人查运任务的首个运行", body: TransportTaskReference, response: TransportTaskRunObservation },
  result: { path: paths.result.slice(1), purpose: "original_receipt", summary: "读取本人查运任务原成果", body: TransportTaskReference, response: TransportTaskRunObservation }
} as const;
type Request = { headers: { authorization?: unknown }; aborted?: boolean; once?(event: "aborted", callback: () => void): unknown;
  removeListener?(event: "aborted", callback: () => void): unknown;
  res?: { once(event: "close", callback: () => void): unknown; removeListener(event: "close", callback: () => void): unknown } };
type Requests = ReturnType<typeof createCustomerTransportTaskRequests>;
type Action = keyof typeof endpoints;

function httpError(error: unknown) {
  if (error instanceof ZodError) return new HttpException({ code: "input_invalid", message: "请核对原操作号和请求参数" }, 400);
  if (error instanceof TransportTaskOutcomeUnknown) return new HttpException({ code: error.code,
    message: "请按原号核对处理结果", retryable: false }, 409);
  if (error instanceof AiTaskRepositoryError) {
    if (error.code === "AI_ACCESS_DENIED") return new HttpException({ code: error.code, message: "当前身份无权办理" }, 403);
    if (error.code === "AI_REVISION_CONFLICT") return new HttpException({ code: error.code, message: "原版本或依据已变更" }, 409);
    if (error.code === "AI_INVALID_INPUT") return new HttpException({ code: error.code, message: "查运任务输入不符" }, 400);
  }
  if (error instanceof MultimodalError && error.code === "denied")
    return new HttpException({ code: error.code, message: "当前客户、合同或场景不可访问" }, 403);
  return new HttpException({ code: "AI_RESOURCE_UNAVAILABLE", message: "查运服务暂不可用" }, 503);
}

@Controller("cores/multimodal")
class CustomerTransportTaskController {
  constructor(@Inject(token) private readonly requests: Requests) {}

  private async consume(action: Action, request: Request, raw: unknown) {
    const cancellation = new AbortController(), abort = () => cancellation.abort();
    if (request.aborted) abort();
    request.once?.("aborted", abort); request.res?.once("close", abort);
    try { return await this.requests.consume(action, request, raw, AbortSignal.any([cancellation.signal, AbortSignal.timeout(60000)])); }
    catch (error) { throw httpError(error); }
    finally { request.removeListener?.("aborted", abort); request.res?.removeListener("close", abort); }
  }
  @Post(endpoints.prepare.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Req() request: Request, @Body() raw: unknown) { return this.consume("prepare", request, raw); }
  @Post(endpoints.preparation.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  preparation(@Req() request: Request, @Body() raw: unknown) { return this.consume("preparation", request, raw); }
  @Post(endpoints.create.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  create(@Req() request: Request, @Body() raw: unknown) { return this.consume("create", request, raw); }
  @Post(endpoints.creation.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  creation(@Req() request: Request, @Body() raw: unknown) { return this.consume("creation", request, raw); }
  @Post(endpoints.execute.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  execute(@Req() request: Request, @Body() raw: unknown) { return this.consume("execute", request, raw); }
  @Post(endpoints.result.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  result(@Req() request: Request, @Body() raw: unknown) { return this.consume("result", request, raw); }
}

const publicationOperations = {
  read: { method: "GET", path: `/${publicationPath}`, response: TransportPublicationView, summary: "读取货主查运工具发布" },
  save: { method: "POST", path: `/${publicationPath}`, body: TransportPublicationSave, response: TransportPublicationReceipt, summary: "发布或撤回货主查运工具" },
  operation: { method: "POST", path: `/${publicationPath}/operation`, body: TransportPublicationOperation,
    response: z.object({ operationId: uuid, receipt: TransportPublicationReceipt.nullable(), retryable: z.literal(false) }).strict(),
    summary: "按原号核对查运工具发布结果" }
} as const;
const publicationRoute = (method: string, path: string) => Object.values(publicationOperations).some(route =>
  route.method === (method.toUpperCase() === "HEAD" ? "GET" : method.toUpperCase()) && route.path === matchableRequestPath(path));

@Controller(publicationPath)
class TransportPublicationController {
  constructor(@Inject(publicationToken) private readonly publication: ReturnType<typeof createTransportPublication>) {}
  private async consume(work: () => Promise<unknown>) {
    try { return await work(); } catch (error) { throw httpError(error); }
  }
  @Get() @Header("Cache-Control", "no-store")
  read() { return this.consume(this.publication.read); }
  @Post() @HttpCode(200) @Header("Cache-Control", "no-store")
  save(@Body() raw: unknown) { return this.consume(() => this.publication.save(raw)); }
  @Post("operation") @HttpCode(200) @Header("Cache-Control", "no-store")
  operation(@Body() raw: unknown) { return this.consume(() => this.publication.operation(raw)); }
}

@Module({})
class CustomerTransportTaskModule {}

/** Routes, request and response shapes share the actual guarded controller declarations. */
export function customerTransportTaskExtension(): MultimodalClientTaskExtension {
  const routes = [], paths: Record<string, Record<string, unknown>> = {};
  for (const [action, route] of Object.entries(endpoints)) {
    const id = `customer-transport-task-${action}`, permission = { resource: "orders", action: "self" };
    routes.push(CoreHttpRouteSchema.parse({ id, path: `/${route.path}`, method: "POST", audiences: ["client"],
      permissions: [permission], purpose: route.purpose, startsNewBusiness: false }));
    paths[`/api/cores/multimodal/${route.path}`] = { post: { operationId: `multimodal.${id}`, summary: route.summary,
      security: [{ bearerAuth: [] }], "x-core-permissions": ["multimodal:orders:self"], "x-core-audiences": ["client"],
      "x-core-purpose": route.purpose, "x-core-starts-new-business": false,
      requestBody: { required: true, content: { "application/json": { schema: coreOpenApiSchema(route.body) } } },
      responses: { 200: { description: "原请求、任务回执或原成果", content: { "application/json": { schema: { type: "object",
        required: ["data", "requestId"], properties: { data: coreOpenApiSchema(route.response), requestId: { type: "string" } } } } } },
      400: { description: "原参数无效" }, 401: { description: "原会话失效" }, 403: { description: "权限、权益或发布不足" },
      409: { description: "原依据已变化或结果只能查原号" }, 503: { description: "原权威或固定数据不可用" } } } };
  }
  const openApi = CoreOpenApiContributionSchema.parse({ paths, schemas: {} });
  return { routes, openApi, operatorHttp(original) {
    return { registered: (method, path, audience) => audience === "operator" && publicationRoute(method, path)
      || original.registered(method, path, audience),
    async authorize(method, path) {
      if (!publicationRoute(method, path)) return original.authorize(method, path);
      try { assertTransportPublicationManager(); } catch (error) { throw httpError(error); }
    } };
  }, operatorOpenApi(original) {
    const result = structuredClone(original);
    for (const [name, route] of Object.entries(publicationOperations)) {
      const path = `/api${route.path}`, method = route.method.toLowerCase(), pathItem = result.paths[path] ??= {};
      if (Object.hasOwn(pathItem, method)) throw new Error("查运工具发布路由与公共入口重叠");
      pathItem[method] = { operationId: `multimodal.transport-publication.${name}`, summary: route.summary, security: [{ bearerAuth: [] }],
        "x-platform-permission": "system:params:manage",
        ...("body" in route ? { requestBody: { required: true, content: { "application/json": { schema: coreOpenApiSchema(route.body) } } } } : {}),
        responses: { 200: { description: "当前政策或原操作结果", content: { "application/json": { schema: { type: "object",
          required: ["data", "requestId"], properties: { data: coreOpenApiSchema(route.response), requestId: { type: "string" } } } } } },
        400: { description: "参数无效" }, 401: { description: "原会话失效" }, 403: { description: "缺少租户设置权限" },
        409: { description: "发布版本已变更或只可核对原号" }, 503: { description: "固定选装数据不可用" } } };
    }
    return result;
  }, register(options) {
    return { module: CustomerTransportTaskModule, imports: options.imports, controllers: [CustomerTransportTaskController, TransportPublicationController],
      providers: [{ provide: token, inject: [PlatformDatabaseClient, options.assembly, PlatformClientAuthService, SecretBox, SubscriptionService],
        useFactory: (database: PlatformDatabaseClient, assembly: ReturnType<typeof composeMultimodalApplication>,
          auth: PlatformClientAuthService, secrets: SecretBox, subscriptions: SubscriptionService) => {
          if (!assembly.clientAiData) throw new Error("货主任务缺少正式选装数据观察");
          // The same pool passed the selected schema and delegate check in the host assembly.
          return createCustomerTransportTaskRequests({ database: database as unknown as SelectedTransportTaskDatabase,
            clientAiData: assembly.clientAiData, core: assembly.multimodal, auth, secrets, subscriptions });
        } }, { provide: publicationToken, inject: [PlatformDatabaseClient, options.assembly],
        useFactory: (database: PlatformDatabaseClient, assembly: ReturnType<typeof composeMultimodalApplication>) => {
          if (!assembly.clientAiData) throw new Error("查运工具发布缺少正式选装数据观察");
          return createTransportPublication({ database: database as unknown as Parameters<typeof createTransportPublication>[0]["database"],
            principals: assembly.multimodal.principals, assertAvailableIn: assembly.clientAiData.assertAvailableIn });
        } }] };
  } };
}
