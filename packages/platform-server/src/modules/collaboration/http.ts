/** 可选协作HTTP管理；沿原Guard/会话，业务投影继续经过两个Core的当前权威。 */
import { BadRequestException, Body, Controller, ForbiddenException, Get, Inject, Module, Param, Post, Query,
  type DynamicModule, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import { CollaborationCandidateSchema, CollaborationIdSchema } from "@rental-os/core-contracts/collaboration";
import { COLLABORATION_HTTP_PATH, COLLABORATION_PERMISSION, COLLABORATION_REQUESTS,
  CollaborationMappingRejectionSchema, collaborationOpenApiSchema } from "@rental-os/core-contracts/collaboration/http";
import type { RegisteredCoreHttpAccess } from "../../platform-auth.guard";
import { indexHttpOperations, normalizeHttpReadMethod } from "../../common/http-operation-index";
import { getRequestIdentity } from "../../common/request-identity";
import { hasEffectivePermission } from "../../permission-match";
import type { AutomationIdentityTransaction } from "../automation/authority";
import type { PlatformCollaborationRuntime } from "./runtime";

export const PLATFORM_COLLABORATION = Symbol("platform.collaboration.runtime");
const parse = <T>(schema: { parse(value: unknown): T }, value: unknown): T => {
  try { return schema.parse(value); } catch { throw new BadRequestException("协作请求不符合当前合同"); }
};
@Controller(COLLABORATION_HTTP_PATH)
export class CollaborationController {
  constructor(@Inject(PLATFORM_COLLABORATION) private readonly runtime: PlatformCollaborationRuntime) {}
  @Get("catalog") catalog() { return this.runtime.catalog(); }
  @Post("mappings/candidate") candidate(@Body() value: unknown) {
    return this.runtime.mappings.candidate(parse(COLLABORATION_REQUESTS.Candidate, value));
  }
  @Post("mappings/query") mappings(@Body() value: unknown) { return this.runtime.mappings.list(parse(COLLABORATION_REQUESTS.MappingQuery, value)); }
  @Post("mappings") save(@Body() value: unknown) { return this.runtime.mappings.save(parse(COLLABORATION_REQUESTS.Save, value)); }
  @Get("mappings/:id") mapping(@Param("id") id: string, @Query() query: unknown) {
    return this.runtime.mappings.read(parse(CollaborationIdSchema, id), parse(COLLABORATION_REQUESTS.Read, query).purpose);
  }
  @Post("mappings/:id/history") history(@Param("id") id: string, @Body() value: unknown) {
    return this.runtime.mappings.history(parse(CollaborationIdSchema, id), parse(COLLABORATION_REQUESTS.History, value ?? {}).beforeRevision);
  }
  @Get("mapping-operations/:id") receipt(@Param("id") id: string) { return this.runtime.mappings.receipt(parse(CollaborationIdSchema, id)); }
  @Get("runs") runs(@Query() query: unknown) { return this.runtime.list(parse(COLLABORATION_REQUESTS.Cursor, query).cursor); }
  @Get("runs/:id") run(@Param("id") id: string) { return this.runtime.detail(parse(CollaborationIdSchema, id)); }
  @Post("runs/:id/mapping") select(@Param("id") id: string, @Body() value: unknown) {
    return this.runtime.selectMapping(parse(CollaborationIdSchema, id), parse(COLLABORATION_REQUESTS.SelectMapping, value));
  }
  @Post("runs/:id/step") step(@Param("id") id: string, @Body() value: unknown) {
    const command = parse(COLLABORATION_REQUESTS.Step, value);
    return this.runtime.stepControl(parse(CollaborationIdSchema, id), command.stepId, command.action);
  }
}
@Module({})
export class PlatformCollaborationModule {
  static register<Tx extends AutomationIdentityTransaction>(options: { imports?: ModuleMetadata["imports"];
    provider: FactoryProvider<PlatformCollaborationRuntime<Tx>> }): DynamicModule {
    return { module: PlatformCollaborationModule, imports: options.imports, controllers: [CollaborationController],
      providers: [{ ...options.provider, provide: PLATFORM_COLLABORATION }], exports: [PLATFORM_COLLABORATION] };
  }
}
const operations = [
  { method: "GET", path: "/catalog", id: "catalog", summary: "读取当前双Core获权协作目录" },
  { method: "POST", path: "/mappings/candidate", id: "candidate", request: "Candidate", summary: "按两个明确定位核对尚未建立关联的候选依据" },
  { method: "POST", path: "/mappings/query", id: "mappings", request: "MappingQuery", summary: "按明确来源分页查询获权映射" },
  { method: "POST", path: "/mappings", id: "save", request: "Save", summary: "沿原键建立或修正显式映射" },
  { method: "GET", path: "/mappings/:id", id: "mapping", query: "Read", summary: "读取双方受权字段投影" },
  { method: "POST", path: "/mappings/:id/history", id: "history", request: "History", summary: "按当前双边权限读取原映射历史" },
  { method: "GET", path: "/mapping-operations/:id", id: "receipt", summary: "只读原映射操作结果" },
  { method: "GET", path: "/runs", id: "runs", query: "Cursor", summary: "分页读取获权协作" },
  { method: "GET", path: "/runs/:id", id: "run", summary: "读取原步骤结果与部分完成状态" },
  { method: "POST", path: "/runs/:id/mapping", id: "select", request: "SelectMapping", summary: "为未派发协作明确选择当前唯一映射" },
  { method: "POST", path: "/runs/:id/step", id: "step", request: "Step", summary: "继续未派发原步骤或安排原结果核对" }
] as const;
const indexedCollaborationOperations = indexHttpOperations(operations, COLLABORATION_HTTP_PATH);
export function platformCollaborationHttpPolicy(method: string, path: string) {
  const operation = indexedCollaborationOperations(normalizeHttpReadMethod(method), path);
  return operation && { ...operation, access: "tenant" as const, permission: COLLABORATION_PERMISSION };
}
export function withPlatformCollaborationHttpAccess(previous: RegisteredCoreHttpAccess): RegisteredCoreHttpAccess {
  return { registered: (method, path, audience) => Boolean(platformCollaborationHttpPolicy(method, path)) || previous.registered(method, path, audience),
    async authorize(method, path) {
      if (!platformCollaborationHttpPolicy(method, path)) return previous.authorize(method, path);
      const identity = getRequestIdentity();
      if (!identity || identity.audience !== "operator" || identity.isSaasAdmin
        || !hasEffectivePermission(identity.permissions ?? [], COLLABORATION_PERMISSION)) throw new ForbiddenException("需要当前租户协作管理权限");
    } };
}
let cachedCollaborationOpenApi: { schemas: Record<string, unknown>; paths: Record<string, Record<string, unknown>> } | undefined;
function buildCollaborationOpenApi() {
  if (cachedCollaborationOpenApi) return cachedCollaborationOpenApi;
  const schemas: Record<string, unknown> = {
    "Collaboration.CandidateResult": collaborationOpenApiSchema(CollaborationCandidateSchema),
    "Collaboration.MappingRejection": collaborationOpenApiSchema(CollaborationMappingRejectionSchema),
  };
  for (const [name, schema] of Object.entries(COLLABORATION_REQUESTS)) {
    schemas[`Collaboration.${name}`] = collaborationOpenApiSchema(schema);
  }
  const idSchema = collaborationOpenApiSchema(CollaborationIdSchema);
  const paths: Record<string, Record<string, unknown>> = {};
  for (const operation of operations) {
    const path = `/api${COLLABORATION_HTTP_PATH}${operation.path.replace(":id", "{id}")}`, method = operation.method.toLowerCase();
    paths[path] ??= {};
    const query = "query" in operation ? schemas[`Collaboration.${operation.query}`] as { properties?: Record<string, unknown> } : null;
    paths[path][method] = { operationId: `collaboration_${operation.id}`, summary: operation.summary,
      tags: ["Collaboration"], security: [{ bearerAuth: [] }], "x-permissions": [COLLABORATION_PERMISSION], "x-requiredPermissions": [COLLABORATION_PERMISSION],
      parameters: [...(operation.path.includes(":id") ? [{ name: "id", in: "path", required: true, schema: idSchema }] : []),
        ...Object.entries(query?.properties ?? {}).map(([name, schema]) => ({ name, in: "query", required: false, schema }))],
      ...("request" in operation ? { requestBody: { required: true, content: { "application/json": {
        schema: { $ref: `#/components/schemas/Collaboration.${operation.request}` } } } } } : {}),
      responses: { [operation.method === "POST" ? "201" : "200"]: { description: "原响应信封；业务字段仅按当前双Core投影释放",
        ...(operation.id === "candidate" ? { content: { "application/json": { schema: { $ref: "#/components/schemas/Collaboration.CandidateResult" } } } } : {}) },
        "400": { description: "输入不符合合同" }, "401": { description: "原会话无效" }, "403": { description: "当前一方权限不足" },
        "409": { description: "映射/对象变化或原结果待核" }, "503": { description: "所选Core版本或权威缺失" },
        ...(operation.id === "save" ? Object.fromEntries([403, 404, 409].map(status => [String(status), {
          description: "仅含not_submitted及本次operationId的同源证明可纠错；普通拒绝仍须保留原键核对",
          content: { "application/json": { schema: { anyOf: [{ $ref: "#/components/schemas/Collaboration.MappingRejection" },
            { type: "object", description: "普通会话/权限/原键拒绝，不证明未提交" }] } } }
        }])) : {}) } };
  }
  cachedCollaborationOpenApi = { schemas, paths };
  return cachedCollaborationOpenApi;
}
export function createPlatformCollaborationOpenApi<T extends { paths: Record<string, Record<string, unknown>>;
  components: { schemas: Record<string, unknown> } }>(document: T): T {
  const result = structuredClone(document);
  const fragment = buildCollaborationOpenApi();
  for (const [key, schema] of Object.entries(fragment.schemas)) {
    if (result.components.schemas[key]) throw new Error("collaboration_openapi_schema_conflict");
    result.components.schemas[key] = structuredClone(schema);
  }
  for (const [path, methods] of Object.entries(fragment.paths)) {
    result.paths[path] ??= {};
    for (const [method, spec] of Object.entries(methods)) {
      if (result.paths[path][method]) throw new Error("collaboration_openapi_path_conflict");
      result.paths[path][method] = structuredClone(spec);
    }
  }
  return result;
}
