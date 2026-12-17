/** 承运商 R0/R1 Task 选装 HTTP 入口；复用原 operator Guard、OpenAPI 与选装数据观察，不开放 R2 模型执行。 */
import { Body, Controller, Header, HttpCode, HttpException, Inject, Module, Post, Req } from "@nestjs/common";
import { CoreOpenApiContributionSchema, coreOpenApiSchema } from "@rental-os/core-contracts";
import { AiTaskRepositoryError } from "@rental-os/ai-native-server/task-errors";
import { PlatformDatabaseClient } from "@rental-os/platform-api/database";
import { SecretBox, SubscriptionService } from "@rental-os/platform-server";
import { PlatformAuthService } from "@rental-os/platform-server/auth";
import { matchableRequestPath } from "@rental-os/platform-server/request-path";
import { MultimodalError } from "@rental-os/multimodal-core/contracts";
import { ZodError } from "zod";
import type { MultimodalClientTaskExtension } from "./app.module";
import type { composeMultimodalApplication } from "./assembly";
import { TransportTaskOutcomeUnknown } from "./client-ai-transport";
import {
  OPERATOR_TRANSPORT_TASK_PATHS as paths,
  OperatorTransportTaskCreated,
  OperatorTransportTaskCreation,
  OperatorTransportTaskPrepare,
  OperatorTransportTaskPrepared,
  OperatorTransportTaskPreparationReceipt,
  OperatorTransportTaskReference,
  OperatorTransportTaskRunObservation,
  assertCarrierTaskActor,
  createOperatorTransportTaskRequests,
  type SelectedOperatorTransportTaskDatabase
} from "./operator-ai-transport";

const token = Symbol("multimodal.operator.transport.tasks");
const controllerPrefix = "platform/multimodal/carrier-tasks";
const endpoints = {
  prepare: { segment: "prepare", path: paths.prepare, summary: "登记承运商运输原请求", body: OperatorTransportTaskPrepare, response: OperatorTransportTaskPrepared },
  preparation: { segment: "preparation-receipt", path: paths.preparation, summary: "按原操作号核对承运商原请求", body: OperatorTransportTaskPreparationReceipt, response: OperatorTransportTaskPrepared },
  create: { segment: "create", path: paths.create, summary: "从承运商原请求创建持久任务", body: OperatorTransportTaskCreation, response: OperatorTransportTaskCreated },
  creation: { segment: "creation-receipt", path: paths.creation, summary: "核对承运商原任务创建结果", body: OperatorTransportTaskCreation, response: OperatorTransportTaskCreated },
  execute: { segment: "execute", path: paths.execute, summary: "执行承运商任务首个运行", body: OperatorTransportTaskReference, response: OperatorTransportTaskRunObservation },
  recover: { segment: "recover", path: paths.recover, summary: "恢复未知或中断的承运商任务", body: OperatorTransportTaskReference, response: OperatorTransportTaskRunObservation },
  result: { segment: "result", path: paths.result, summary: "读取承运商任务原成果", body: OperatorTransportTaskReference, response: OperatorTransportTaskRunObservation }
} as const;

type Action = keyof typeof endpoints;
type Request = {
  headers: { authorization?: unknown };
  aborted?: boolean;
  once?(event: "aborted", callback: () => void): unknown;
  removeListener?(event: "aborted", callback: () => void): unknown;
  res?: { once(event: "close", callback: () => void): unknown; removeListener(event: "close", callback: () => void): unknown };
};
type Requests = ReturnType<typeof createOperatorTransportTaskRequests>;

const registered = (method: string, path: string) =>
  method.toUpperCase() === "POST" && Object.values(endpoints).some(route => route.path === matchableRequestPath(path));

function httpError(error: unknown) {
  if (error instanceof ZodError) return new HttpException({ code: "AI_INVALID_INPUT", message: "请核对原操作号、工具与输入参数" }, 400);
  if (error instanceof TransportTaskOutcomeUnknown) return new HttpException({ code: error.code, message: "请按原号或任务编号核对处理结果", retryable: false }, 409);
  if (error instanceof AiTaskRepositoryError) {
    if (error.code === "AI_ACCESS_DENIED") return new HttpException({ code: error.code, message: "当前身份或工具发布权限不足" }, 403);
    if (error.code === "AI_REVISION_CONFLICT") return new HttpException({ code: error.code, message: "原版本、发布政策或依据已变更" }, 409);
    if (error.code === "AI_INVALID_INPUT") return new HttpException({ code: error.code, message: "承运任务输入不符" }, 400);
  }
  if (error instanceof MultimodalError) {
    if (error.code === "denied") return new HttpException({ code: error.code, message: "当前企业、对象或工具范围不可访问" }, 403);
    if (error.code === "state_conflict" || error.code === "revision_conflict" || error.code === "operation_conflict")
      return new HttpException({ code: error.code, message: error.message }, 409);
    if (error.code === "not_found") return new HttpException({ code: error.code, message: error.message }, 404);
  }
  return new HttpException({ code: "AI_RESOURCE_UNAVAILABLE", message: "承运任务服务暂不可用" }, 503);
}

@Controller(controllerPrefix)
class OperatorTransportTaskController {
  constructor(@Inject(token) private readonly requests: Requests) {}

  private async consume(action: Action, request: Request, raw: unknown) {
    const cancellation = new AbortController(), abort = () => cancellation.abort();
    if (request.aborted) abort();
    request.once?.("aborted", abort);
    request.res?.once("close", abort);
    try {
      return await this.requests.consume(action, request, raw, AbortSignal.any([cancellation.signal, AbortSignal.timeout(60000)]));
    } catch (error) {
      throw httpError(error);
    } finally {
      request.removeListener?.("aborted", abort);
      request.res?.removeListener("close", abort);
    }
  }

  @Post(endpoints.prepare.segment) @HttpCode(200) @Header("Cache-Control", "no-store")
  prepare(@Req() request: Request, @Body() raw: unknown) { return this.consume("prepare", request, raw); }
  @Post(endpoints.preparation.segment) @HttpCode(200) @Header("Cache-Control", "no-store")
  preparation(@Req() request: Request, @Body() raw: unknown) { return this.consume("preparation", request, raw); }
  @Post(endpoints.create.segment) @HttpCode(200) @Header("Cache-Control", "no-store")
  create(@Req() request: Request, @Body() raw: unknown) { return this.consume("create", request, raw); }
  @Post(endpoints.creation.segment) @HttpCode(200) @Header("Cache-Control", "no-store")
  creation(@Req() request: Request, @Body() raw: unknown) { return this.consume("creation", request, raw); }
  @Post(endpoints.execute.segment) @HttpCode(200) @Header("Cache-Control", "no-store")
  execute(@Req() request: Request, @Body() raw: unknown) { return this.consume("execute", request, raw); }
  @Post(endpoints.recover.segment) @HttpCode(200) @Header("Cache-Control", "no-store")
  recover(@Req() request: Request, @Body() raw: unknown) { return this.consume("recover", request, raw); }
  @Post(endpoints.result.segment) @HttpCode(200) @Header("Cache-Control", "no-store")
  result(@Req() request: Request, @Body() raw: unknown) { return this.consume("result", request, raw); }
}

@Module({})
class OperatorTransportTaskModule {}

export function operatorTransportTaskExtension(): MultimodalClientTaskExtension {
  return {
    routes: [],
    openApi: CoreOpenApiContributionSchema.parse({ paths: {}, schemas: {} }),
    operatorHttp(original) {
      return {
        registered: (method, path, audience) => audience === "operator" && registered(method, path) || original.registered(method, path, audience),
        async authorize(method, path) {
          if (!registered(method, path)) return original.authorize(method, path);
          try { assertCarrierTaskActor(); } catch (error) { throw httpError(error); }
        }
      };
    },
    operatorOpenApi(original) {
      const result = structuredClone(original);
      for (const [name, route] of Object.entries(endpoints)) {
        const fullPath = `/api${route.path}`, item = result.paths[fullPath] ??= {};
        if (Object.hasOwn(item, "post")) throw new Error("承运商任务路由与现有入口重叠");
        item.post = {
          operationId: `multimodal.carrier-task-${name}`,
          summary: route.summary,
          security: [{ bearerAuth: [] }],
          "x-platform-permission": "multimodal:enterprise:read",
          requestBody: { required: true, content: { "application/json": { schema: coreOpenApiSchema(route.body) } } },
          responses: {
            200: { description: "原请求、任务回执或原成果", content: { "application/json": { schema: { type: "object",
              required: ["data", "requestId"], properties: { data: coreOpenApiSchema(route.response), requestId: { type: "string" } } } } } },
            400: { description: "参数或工具输入无效" },
            401: { description: "原会话失效" },
            403: { description: "权限、权益或工具发布不足" },
            409: { description: "原版本已变、状态冲突或只能核对原号" },
            503: { description: "固定选装数据或依赖服务未装配" }
          }
        };
      }
      return result;
    },
    register(options) {
      type Assembly = ReturnType<typeof composeMultimodalApplication>;
      return {
        module: OperatorTransportTaskModule,
        imports: options.imports,
        controllers: [OperatorTransportTaskController],
        providers: [{
          provide: token,
          inject: [PlatformDatabaseClient, options.assembly, PlatformAuthService, SecretBox, SubscriptionService],
          useFactory: (database: PlatformDatabaseClient, assembly: Assembly, auth: PlatformAuthService,
            secrets: SecretBox, subscriptions: SubscriptionService) => {
            if (!assembly.clientAiData) throw new Error("承运商任务缺少正式选装数据观察");
            return createOperatorTransportTaskRequests({
              database: database as unknown as SelectedOperatorTransportTaskDatabase,
              clientAiData: assembly.clientAiData,
              core: assembly.multimodal,
              auth, secrets, subscriptions
            });
          }
        }]
      };
    }
  };
}
