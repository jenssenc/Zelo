/** 有限自动化管理HTTP与Guard/OpenAPI同源。没有发事件、任意任务/SQL/URL或动态动作注册入口。 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, Inject, Module, Param, Post, Put, Query,
  type DynamicModule, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import { AUTOMATION_REQUEST_SCHEMAS, AutomationRuleIdSchema, AutomationExecutionIdSchema, AutomationRuleDisabledSchema,
  automationOpenApiSchema } from "@rental-os/core-contracts/automation/http";
import { PLATFORM_AUTOMATION_PATH, PLATFORM_AUTOMATION_PERMISSION } from "@rental-os/platform-contracts/automation";
import { AutomationEventEnvelopeSchema } from "@rental-os/core-contracts/platform-events";
import { AutomationRuleSuggestionSchema } from "@rental-os/core-contracts/automation";
import type { RegisteredCoreHttpAccess } from "../../platform-auth.guard";
import { indexHttpOperations, normalizeHttpReadMethod } from "../../common/http-operation-index";
import { getRequestIdentity } from "../../common/request-identity";
import { hasEffectivePermission } from "../../permission-match";
import type { PlatformAutomationRuntime } from "./runtime";
import type { AutomationIdentityTransaction } from "./authority";

export interface PlatformAutomationHttpApplication {
  rules: Pick<PlatformAutomationRuntime["rules"], "list" | "read" | "validate" | "save" | "publish" | "disable" | "previewSchedule" | "execution" | "cancel" | "reconcile">;
  controls: Pick<PlatformAutomationRuntime["controls"], "state" | "pause" | "advance" | "resume" | "reprocess" | "readReprocess" | "prune">;
  observations: Pick<PlatformAutomationRuntime["observations"], "events" | "executions" | "inbox">;
  catalog: PlatformAutomationRuntime["catalog"];
}

export const PLATFORM_AUTOMATION = Symbol("platform.automation.runtime");
export interface PlatformHostAutomation {
  readonly runtime: DynamicModule;
  readonly token: typeof PLATFORM_AUTOMATION;
}
const parse = <T>(schema: { parse(value: unknown): T }, value: unknown): T => {
  try { return schema.parse(value); } catch { throw new BadRequestException("自动化输入不符合当前正式合同，请读取同版本接口说明"); }
};
const ruleId = (id: string) => parse(AutomationRuleIdSchema, id);
const executionId = (id: string) => parse(AutomationExecutionIdSchema, id);
const body = <K extends keyof typeof AUTOMATION_REQUEST_SCHEMAS>(key: K, value: unknown): ReturnType<typeof AUTOMATION_REQUEST_SCHEMAS[K]["parse"]> =>
  parse(AUTOMATION_REQUEST_SCHEMAS[key], value ?? {}) as ReturnType<typeof AUTOMATION_REQUEST_SCHEMAS[K]["parse"]>;

@Controller(PLATFORM_AUTOMATION_PATH)
export class AutomationController {
  constructor(@Inject(PLATFORM_AUTOMATION) private readonly application: PlatformAutomationHttpApplication) {}
  @Get("catalog") catalog() { return this.application.catalog(); }
  @Get("state") state() { return this.application.controls.state(); }
  @Get("rules") rules(@Query() query: unknown) { return this.application.rules.list(body("RulesQuery", query).cursor ?? null); }
  @Get("rules/:id") readRule(@Param("id") id: string) { return this.application.rules.read(ruleId(id)); }
  @Post("rules/validate") validate(@Body() input: unknown) { return this.application.rules.validate(body("Create", input).definition); }
  @Post("rules") create(@Body() input: unknown) { return this.application.rules.save(body("Create", input)); }
  @Put("rules/:id") update(@Param("id") id: string, @Body() input: unknown) { return this.application.rules.save({ id: ruleId(id), ...body("Update", input) }); }
  @Post("rules/:id/publish") publish(@Param("id") id: string, @Body() input: unknown) {
    const request = body("Publish", input); return this.application.rules.publish(ruleId(id), request.revision, request.hash);
  }
  @Post("rules/:id/disable") disable(@Param("id") id: string, @Body() input: unknown) {
    return this.application.rules.disable(ruleId(id), body("Disable", input).revision);
  }
  @Post("schedule/preview") preview(@Body() input: unknown) {
    const request = body("Preview", input); return this.application.rules.previewSchedule(request.schedule, request.after, request.through);
  }
  @Get("events") events(@Query() query: unknown) { return this.application.observations.events(body("EventsQuery", query).cursor); }
  @Get("executions") executions(@Query() query: unknown) {
    const request = body("ExecutionsQuery", query); return this.application.observations.executions(request.cursor, request.ruleId ?? null);
  }
  @Get("executions/:id") execution(@Param("id") id: string) { return this.application.rules.execution(executionId(id)); }
  @Post("executions/:id/cancel") cancel(@Param("id") id: string, @Body() input: unknown) {
    body("Empty", input); return this.application.rules.cancel(executionId(id));
  }
  @Post("executions/:id/reconcile") reconcile(@Param("id") id: string, @Body() input: unknown) {
    body("Empty", input); return this.application.rules.reconcile(executionId(id));
  }
  @Post("executions/:id/resume") resume(@Param("id") id: string, @Body() input: unknown) {
    body("Empty", input); return this.application.controls.resume(executionId(id));
  }
  @Post("executions/:id/reprocess") reprocess(@Param("id") id: string, @Body() input: unknown) {
    return this.application.controls.reprocess(executionId(id), body("Reprocess", input));
  }
  @Post("executions/:id/reprocess-result") readReprocess(@Param("id") id: string, @Body() input: unknown) {
    return this.application.controls.readReprocess(executionId(id), body("Reprocess", input));
  }
  @Get("inbox") inbox(@Query() query: unknown) { return this.application.observations.inbox(body("InboxQuery", query).cursor); }
  @Post("pause") pause(@Body() input: unknown) { return this.application.controls.pause(body("Pause", input).paused); }
  @Post("advance") advance(@Body() input: unknown) { return this.application.controls.advance(body("Advance", input).limit); }
  @Post("retention/prune") prune(@Body() input: unknown) { body("Empty", input); return this.application.controls.prune(); }
}

@Module({})
export class PlatformAutomationModule {
  static register<Tx extends AutomationIdentityTransaction>(options: { imports?: ModuleMetadata["imports"]; provider: FactoryProvider<PlatformAutomationRuntime<Tx>> }): DynamicModule {
    return { module: PlatformAutomationModule, imports: options.imports, controllers: [AutomationController], providers: [
      { ...options.provider, provide: PLATFORM_AUTOMATION },
      { provide: "platform.automation.worker", inject: [PLATFORM_AUTOMATION], useFactory: (runtime: PlatformAutomationRuntime<Tx>) => runtime.worker }
    ], exports: [PLATFORM_AUTOMATION] };
  }
}

type Operation = { method: "GET" | "POST" | "PUT"; path: string; id: string; request?: keyof typeof AUTOMATION_REQUEST_SCHEMAS;
  query?: keyof typeof AUTOMATION_REQUEST_SCHEMAS; summary: string };
export const AUTOMATION_HTTP_OPERATIONS: readonly Operation[] = [
  { method: "GET", path: "/catalog", id: "catalog", summary: "读取当前获权事件、动作与配置建议目录" },
  { method: "GET", path: "/state", id: "state", summary: "读取当前worker及停派发状态" },
  { method: "GET", path: "/rules", id: "rules", query: "RulesQuery", summary: "分页读取规则元数据" },
  { method: "GET", path: "/rules/:id", id: "readRule", summary: "读取当前受权规则草稿" },
  { method: "POST", path: "/rules/validate", id: "validate", request: "Create", summary: "校验规则并生成发布摘要" },
  { method: "POST", path: "/rules", id: "create", request: "Create", summary: "保存停用的规则草稿" },
  { method: "PUT", path: "/rules/:id", id: "update", request: "Update", summary: "按修订保存草稿" },
  { method: "POST", path: "/rules/:id/publish", id: "publish", request: "Publish", summary: "以本人为委托发布不可变规则版本" },
  { method: "POST", path: "/rules/:id/disable", id: "disable", request: "Disable", summary: "停止新派发并保留原事实" },
  { method: "POST", path: "/schedule/preview", id: "preview", request: "Preview", summary: "预览时区夏令时和有限补跑政策" },
  { method: "GET", path: "/events", id: "events", query: "EventsQuery", summary: "读取当前对象ACL内的事件元数据" },
  { method: "GET", path: "/executions", id: "executions", query: "ExecutionsQuery", summary: "读取受权实例元数据" },
  { method: "GET", path: "/executions/:id", id: "execution", summary: "读取原版本原动作与结果引用" },
  { method: "POST", path: "/executions/:id/cancel", id: "cancel", request: "Empty", summary: "请求取消原实例，已提交事实不回滚" },
  { method: "POST", path: "/executions/:id/reconcile", id: "reconcile", request: "Empty", summary: "安排只读核对原动作结果" },
  { method: "POST", path: "/executions/:id/resume", id: "resume", request: "Empty", summary: "继续未派发的原实例" },
  { method: "POST", path: "/executions/:id/reprocess", id: "reprocess", request: "Reprocess", summary: "明确请求按新规则版重新处理已终结事件" },
  { method: "POST", path: "/executions/:id/reprocess-result", id: "readReprocess", request: "Reprocess", summary: "只读同一新版本请求的原实例定位，不重派发" },
  { method: "GET", path: "/inbox", id: "inbox", query: "InboxQuery", summary: "读取本人当前仍受权的站内通知" },
  { method: "POST", path: "/pause", id: "pause", request: "Pause", summary: "显式设置本租户停派发" },
  { method: "POST", path: "/advance", id: "advance", request: "Advance", summary: "推进本租户一轮有界计划与执行" },
  { method: "POST", path: "/retention/prune", id: "prune", request: "Empty", summary: "有限清理90天前已终结记录" }
];
const indexedAutomationOperations = indexHttpOperations(AUTOMATION_HTTP_OPERATIONS, PLATFORM_AUTOMATION_PATH);
export function platformAutomationHttpPolicy(method: string, path: string) {
  const operation = indexedAutomationOperations(normalizeHttpReadMethod(method), path);
  return operation && { ...operation, access: "tenant" as const, permission: PLATFORM_AUTOMATION_PERMISSION };
}
export function withPlatformAutomationHttpAccess(previous: RegisteredCoreHttpAccess): RegisteredCoreHttpAccess {
  return { registered: (method, path, audience) => Boolean(platformAutomationHttpPolicy(method, path)) || previous.registered(method, path, audience),
    async authorize(method, path) {
      if (!platformAutomationHttpPolicy(method, path)) return previous.authorize(method, path);
      const identity = getRequestIdentity();
      if (!identity || identity.audience !== "operator" || identity.isSaasAdmin
        || !hasEffectivePermission(identity.permissions ?? [], PLATFORM_AUTOMATION_PERMISSION)) throw new ForbiddenException("需要当前租户自动化管理权限");
    } };
}
let cachedAutomationOpenApi: { schemas: Record<string, unknown>; paths: Record<string, Record<string, unknown>> } | undefined;
function buildAutomationOpenApi() {
  if (cachedAutomationOpenApi) return cachedAutomationOpenApi;
  const schemas: Record<string, unknown> = {
    "Automation.RuleDisabled": automationOpenApiSchema(AutomationRuleDisabledSchema),
    "Automation.EventEnvelope": automationOpenApiSchema(AutomationEventEnvelopeSchema),
    "Automation.RuleSuggestion": automationOpenApiSchema(AutomationRuleSuggestionSchema),
  };
  for (const [name, schema] of Object.entries(AUTOMATION_REQUEST_SCHEMAS)) {
    schemas[`Automation.${name}`] = automationOpenApiSchema(schema);
  }
  const ruleIdOpenApi = automationOpenApiSchema(AutomationRuleIdSchema);
  const executionIdOpenApi = automationOpenApiSchema(AutomationExecutionIdSchema);
  const paths: Record<string, Record<string, unknown>> = {};
  for (const operation of AUTOMATION_HTTP_OPERATIONS) {
    const path = `/api${PLATFORM_AUTOMATION_PATH}${operation.path.replace(":id", "{id}")}`, method = operation.method.toLowerCase();
    paths[path] ??= {};
    const querySchema = operation.query ? schemas[`Automation.${operation.query}`] as { properties?: Record<string, unknown> } : null;
    paths[path][method] = { operationId: `automation_${operation.id}`, summary: operation.summary,
      tags: ["Automation"], security: [{ bearerAuth: [] }], "x-permissions": [PLATFORM_AUTOMATION_PERMISSION], "x-requiredPermissions": [PLATFORM_AUTOMATION_PERMISSION],
      parameters: [...(operation.path.includes(":id") ? [{ name: "id", in: "path", required: true,
        schema: operation.path.startsWith("/rules") ? ruleIdOpenApi : executionIdOpenApi }] : []),
        ...Object.entries(querySchema?.properties ?? {}).map(([name, schema]) => ({ name, in: "query", required: false, schema }))],
      ...(operation.request ? { requestBody: { required: true, content: { "application/json": {
        schema: { $ref: `#/components/schemas/Automation.${operation.request}` } } } } } : {}),
      responses: { [operation.method === "POST" ? "201" : "200"]: { description: "原响应信封。列表只含当前受权元数据，执行详情保持原动作键和原结果引用。",
        ...(operation.id === "catalog" ? { content: { "application/json": { schema: { type: "object", required: ["data", "requestId"],
          properties: { data: { type: "object", properties: { suggestions: { type: "array", maxItems: 12,
            description: "受信宿主静态登记并按当前权限筛选；旧宿主可省略。选择仅填草稿，不保存或发布。",
            items: { $ref: "#/components/schemas/Automation.RuleSuggestion" } } } }, requestId: { type: "string", format: "uuid" } } } } } } : {}),
        ...(operation.id === "disable" ? { content: { "application/json": { schema: { type: "object", required: ["data", "requestId"],
          properties: { data: { $ref: "#/components/schemas/Automation.RuleDisabled" }, requestId: { type: "string", format: "uuid" } } } } } } : {}),
        ...(operation.id === "execution" ? { content: { "application/json": { schema: { type: "object", required: ["data", "requestId"],
          properties: { data: { type: "object", required: ["delegateUserId"], properties: {
            delegateUserId: { type: "string", description: "原执行绑定的不可变发布版委托账号，不取当前草稿、当前发布版或查看者。旧宿主可能省略此字段。" }
          } }, requestId: { type: "string", format: "uuid" } } } } } } : {}) },
        "400": { description: "合同或计划输入无效" }, "401": { description: "原会话无效" },
        "403": { description: "当前权限、Core或对象不可用" }, "409": { description: "修订/摘要冲突或原动作待核" } } };
  }
  cachedAutomationOpenApi = { schemas, paths };
  return cachedAutomationOpenApi;
}
export function createPlatformAutomationOpenApi<T extends { paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> } }>(document: T): T {
  const result = structuredClone(document);
  const fragment = buildAutomationOpenApi();
  for (const [key, schema] of Object.entries(fragment.schemas)) {
    if (result.components.schemas[key]) throw new Error("automation_openapi_schema_conflict");
    result.components.schemas[key] = structuredClone(schema);
  }
  for (const [path, methods] of Object.entries(fragment.paths)) {
    result.paths[path] ??= {};
    for (const [method, spec] of Object.entries(methods)) {
      if (result.paths[path][method]) throw new Error("automation_openapi_path_conflict");
      result.paths[path][method] = structuredClone(spec);
    }
  }
  return result;
}
