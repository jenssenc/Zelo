/** 只读维护 HTTP 和同源文档。宿主显式登记至原 Guard，不新增 Auth/Token 或匿名详细状态。 */
import { BadRequestException, Controller, ForbiddenException, Get, Inject, Module, Query,
  type DynamicModule, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import { PLATFORM_DIAGNOSTICS_PATH, PLATFORM_DIAGNOSTICS_PERMISSION, PLATFORM_DIAGNOSTIC_SCHEMAS } from "@rental-os/platform-contracts/diagnostics";
import type { RegisteredCoreHttpAccess } from "../platform-auth.guard";
import { normalizeHttpReadMethod } from "../common/http-operation-index";
import { getRequestIdentity } from "../common/request-identity";
import { hasEffectivePermission } from "../permission-match";
import { PlatformDiagnosticsApplication } from "./application";

export const PLATFORM_DIAGNOSTICS_APPLICATION = Symbol("platform.diagnostics.application");
/** 同一静态宿主的唯一Recorder注入点；模块不得另建实例或运行时登记操作码。 */
export const PLATFORM_DIAGNOSTIC_RECORDER = Symbol("platform.diagnostics.recorder");
export interface PlatformHostDiagnostics {
  readonly runtime: DynamicModule;
  readonly recorderToken: typeof PLATFORM_DIAGNOSTIC_RECORDER;
}
@Controller(PLATFORM_DIAGNOSTICS_PATH)
export class PlatformDiagnosticsController {
  constructor(@Inject(PLATFORM_DIAGNOSTICS_APPLICATION) private readonly application: Pick<PlatformDiagnosticsApplication, "read">) {}
  @Get()
  read(@Query() query: Record<string, unknown>) {
    if (Object.keys(query).some(key => key !== "limit") || query.limit !== undefined
      && (typeof query.limit !== "string" || !/^[1-9][0-9]{0,2}$/u.test(query.limit) || Number(query.limit) > 200))
      throw new BadRequestException("诊断仅接受 1-200 的 limit");
    return this.application.read(query.limit === undefined ? 100 : Number(query.limit));
  }
}
@Module({})
export class PlatformDiagnosticsModule {
  static register(options: { imports?: ModuleMetadata["imports"]; provider: FactoryProvider<Pick<PlatformDiagnosticsApplication, "read">> }): DynamicModule {
    return { module: PlatformDiagnosticsModule, imports: options.imports, controllers: [PlatformDiagnosticsController],
      providers: [{ ...options.provider, provide: PLATFORM_DIAGNOSTICS_APPLICATION }] };
  }
}
export function platformDiagnosticsHttpPolicy(method: string, path: string) {
  return normalizeHttpReadMethod(method) === "GET" && path === PLATFORM_DIAGNOSTICS_PATH
    ? { access: "saas" as const, permission: PLATFORM_DIAGNOSTICS_PERMISSION } : undefined;
}
export function withPlatformDiagnosticsHttpAccess(previous: RegisteredCoreHttpAccess): RegisteredCoreHttpAccess {
  return {
    registered: (method, path, audience) => Boolean(platformDiagnosticsHttpPolicy(method, path)) || previous.registered(method, path, audience),
    async authorize(method, path) {
      if (!platformDiagnosticsHttpPolicy(method, path)) return previous.authorize(method, path);
      const identity = getRequestIdentity();
      if (!identity?.isSaasAdmin || !hasEffectivePermission(identity.permissions ?? [], PLATFORM_DIAGNOSTICS_PERMISSION))
        throw new ForbiddenException("诊断需要当前 SaaS 维护权限");
      // 实际读口还会锁定原会话/角色并在返回前复验，Guard摘要不是最终授权。
    }
  };
}
const toOpenApi = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(toOpenApi);
  if (!value || typeof value !== "object") return value;
  const schema = value as Record<string, unknown>, choices = schema.oneOf;
  if (Array.isArray(choices) && choices.length === 2 && choices[1]?.type === "null")
    return { ...toOpenApi(choices[0]) as object, nullable: true };
  return Object.fromEntries(Object.entries(schema).map(([key, item]) => [key, toOpenApi(item)]));
};
let cachedDiagnosticSchemas: Record<string, Record<string, unknown>> | undefined;
export function createPlatformDiagnosticsOpenApi<T extends { paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> } }>(document: T): T {
  const result = structuredClone(document);
  const path = `/api${PLATFORM_DIAGNOSTICS_PATH}`;
  if (result.paths[path]) throw new Error("diagnostic_openapi_path_conflict");
  // 公共文档为 OpenAPI 3.0：JSON Schema 的 null 分支投影成 nullable，验证仍用原同源合同。
  cachedDiagnosticSchemas ??= Object.fromEntries(
    Object.entries(PLATFORM_DIAGNOSTIC_SCHEMAS).map(([name, schema]) => [`Diagnostics.${name}`, toOpenApi(schema) as Record<string, unknown>])
  );
  for (const [key, schema] of Object.entries(cachedDiagnosticSchemas)) {
    if (result.components.schemas[key]) throw new Error("diagnostic_openapi_schema_conflict");
    result.components.schemas[key] = structuredClone(schema);
  }
  result.paths[path] = { get: { operationId: "readPlatformDiagnostics", summary: "读取当前维护权限下的脱敏分层状态和有界采样",
    tags: ["Diagnostics"], security: [{ bearerAuth: [] }], "x-permissions": [PLATFORM_DIAGNOSTICS_PERMISSION], "x-requiredPermissions": [PLATFORM_DIAGNOSTICS_PERMISSION],
    parameters: [{ name: "limit", in: "query", required: false, schema: { type: "integer", minimum: 1, maximum: 200, default: 100 } }],
    responses: { "200": { description: "原信封；未知不证明未执行，关联不授予历史读取或执行权",
      content: { "application/json": { schema: { type: "object", required: ["data", "requestId"], properties: {
        data: { $ref: "#/components/schemas/Diagnostics.PlatformDiagnosticSnapshot" }, requestId: { type: "string" }
      } } } } }, "401": { description: "当前会话无效" }, "403": { description: "缺少当前 SaaS 维护权限" } } } };
  return result;
}
