/** 工作能力企业管理的唯一HTTP合同；只投影模板元数据，不发送schema对象或可执行函数。
 * 特有集合/记录约束在本转换器显式描述，不放宽通用OpenAPI转换器。 */
import { z } from "zod";
import { CoreIdSchema } from "./manifest";
import { CoreAiPresetSchema, CoreAiCapabilityReferenceSchema, CoreAiPresetReferenceSchema, ChangeCoreAiTenantConfigurationSchema,
  CoreAiTenantConfigurationSchema, CoreAiConfigurationOperationQuerySchema, CoreAiConfigurationObservationSchema,
  CoreAiConfigurationListQuerySchema, CoreAiConfigurationListSchema } from "./ai";
import { coreOpenApiSchema } from "./schema";
import type { CoreOpenApiContribution } from "./openapi";

export const CORE_AI_CONFIGURATION_HTTP_BASE = "platform/core-host/ai-configuration";
/** 管理页需要知道工具影响和原结果依赖，不接收schema、执行器或任意URL。 */
export const CoreAiConfigurationCapabilitySchema = CoreAiCapabilityReferenceSchema.extend({
  effectLevel: z.enum(["read", "simulate", "draft", "commit"]),
  approvalPolicy: z.enum(["none", "policy_conditional", "mandatory_proposal"]),
  reconcileRead: CoreAiCapabilityReferenceSchema.optional(),
}).strict();
/** 员工只读本人获分配且当前可用的配置；不返回其他成员、管理员配置或执行票据。 */
export const CORE_AI_MEMBER_CAPABILITIES_HTTP = {
  method: "POST", path: "platform/core-host/ai-capabilities/read", summary: "读取本人已启用并获分配的Core工作能力",
  request: z.object({ coreId: CoreIdSchema }).strict(),
  response: z.object({
    tenantId: z.string().min(1).max(191), subjectId: z.string().min(1).max(191), coreId: CoreIdSchema,
    capabilities: z.array(CoreAiPresetReferenceSchema.extend({
      title: CoreAiPresetSchema.shape.title, description: CoreAiPresetSchema.shape.description,
      goal: CoreAiPresetSchema.shape.goal, requiredPages: CoreAiPresetSchema.shape.requiredPages,
      permissions: CoreAiPresetSchema.shape.permissions,
      conversationScene: CoreAiPresetSchema.shape.conversationScene,
      configurationRevision: CoreAiTenantConfigurationSchema.shape.revision,
      templateDigest: CoreAiTenantConfigurationSchema.shape.templateDigest,
      tools: z.array(CoreAiConfigurationCapabilitySchema.extend({ requiresApproval: z.boolean() }).strict()).min(1).max(128),
      state: z.literal("configured"), executionGranted: z.literal(false),
    }).strict()).max(64),
  }).strict(),
} as const;
export type CoreAiMemberCapabilities = z.infer<typeof CORE_AI_MEMBER_CAPABILITIES_HTTP.response>;
export const CORE_AI_CONFIGURATION_HTTP = {
  list: { method: "POST", path: "configurations/read", summary: "分页读取本租户已有工作能力配置，保留撤下的模板版本",
    request: CoreAiConfigurationListQuerySchema, response: CoreAiConfigurationListSchema },
  templates: { method: "POST", path: "templates/read", summary: "读取本租户已开通Core的标准工作能力模板",
    request: z.object({ coreId: CoreIdSchema }).strict(), response: z.array(z.object({ coreId: CoreIdSchema,
      template: CoreAiPresetSchema, templateDigest: CoreAiTenantConfigurationSchema.shape.templateDigest,
      capabilities: z.array(CoreAiConfigurationCapabilitySchema).min(1).max(128) }).strict()).max(64) },
  read: { method: "POST", path: "read", summary: "读取当前租户的工作能力配置及修订",
    request: CoreAiPresetReferenceSchema, response: CoreAiConfigurationObservationSchema },
  change: { method: "POST", path: "change", summary: "在标准模板上限内配置本租户工作能力及成员分配",
    request: ChangeCoreAiTenantConfigurationSchema, response: CoreAiTenantConfigurationSchema },
  readOperation: { method: "POST", path: "operations/read", summary: "按原键核对本人的工作能力配置操作",
    request: CoreAiConfigurationOperationQuerySchema, response: CoreAiConfigurationObservationSchema },
} as const;

const configurationRoutes = new Set(Object.values(CORE_AI_CONFIGURATION_HTTP).map(item =>
  item.method + " /" + CORE_AI_CONFIGURATION_HTTP_BASE + "/" + item.path));

export function coreAiConfigurationHttpPolicy(method: string, path: string) {
  return configurationRoutes.has(method.toUpperCase() + " " + path)
    ? { audience: "tenant" as const, permission: "system:user:manage" as const } : undefined;
}

function schema(value: z.ZodTypeAny): Record<string, unknown> {
  if (value instanceof z.ZodEffects) {
    const original = value.innerType();
    if (original instanceof z.ZodArray) return { ...schema(original), uniqueItems: true,
      description: "集合不得重复；非空、精确版本引用及模板上限由服务端正式合同核验。" };
    if (original instanceof z.ZodRecord) return { ...schema(original), maxProperties: 32 };
    throw new Error("AI配置OpenAPI出现未登记的运行校验");
  }
  if (value instanceof z.ZodRecord) return { type: "object", additionalProperties: schema(value._def.valueType),
    "x-key-schema": coreOpenApiSchema(value._def.keyType) };
  if (value instanceof z.ZodUnion) return { anyOf: (value.options as z.ZodTypeAny[]).map(schema) };
  if (value instanceof z.ZodOptional) return schema(value.unwrap());
  if (value instanceof z.ZodNullable) return { anyOf: [schema(value.unwrap()), { type: "null" }] };
  if (value instanceof z.ZodObject) {
    if (!(value._def.catchall instanceof z.ZodNever) || value._def.unknownKeys !== "strict") throw new Error("AI配置对象须为严格合同");
    const fields = Object.entries(value.shape) as Array<[string, z.ZodTypeAny]>;
    return { type: "object", additionalProperties: false,
      properties: Object.fromEntries(fields.map(([key, item]) => [key, schema(item)])),
      required: fields.filter(([, item]) => !(item instanceof z.ZodOptional)).map(([key]) => key) };
  }
  if (value instanceof z.ZodArray) return { type: "array", items: schema(value.element),
    ...(value._def.minLength ? { minItems: value._def.minLength.value } : {}),
    ...(value._def.maxLength ? { maxItems: value._def.maxLength.value } : {}) };
  if (value instanceof z.ZodDiscriminatedUnion) return { oneOf: value.options.map((option: z.ZodTypeAny) => schema(option)),
    discriminator: { propertyName: value.discriminator } };
  return coreOpenApiSchema(value);
}

export function createCoreAiConfigurationOpenApi(): CoreOpenApiContribution {
  const paths: CoreOpenApiContribution["paths"] = {}, schemas: CoreOpenApiContribution["schemas"] = {};
  const json = (name: string) => ({ "application/json": { schema: { $ref: `#/components/schemas/${name}` } } });
  for (const [key, declaration] of Object.entries(CORE_AI_CONFIGURATION_HTTP)) {
    const prefix = `PlatformCoreAi.${key}`;
    schemas[`${prefix}.Request`] = schema(declaration.request);
    schemas[`${prefix}.Response`] = { type: "object", required: ["data", "requestId"], properties: {
      data: schema(declaration.response), requestId: { type: "string" } } };
    paths[`/api/${CORE_AI_CONFIGURATION_HTTP_BASE}/${declaration.path}`] = { post: {
      operationId: `platformCoreAi_${key}`, summary: declaration.summary, tags: ["Platform Core AI"], security: [{ bearerAuth: [] }],
      "x-requiredPermissions": ["system:user:manage"], "x-core-management-audience": "tenant",
      description: "租户由原operator会话确定。管理员可启停、分配和收紧标准模板；配置不授予业务执行权。未知应答只查原操作。",
      requestBody: { required: true, content: json(`${prefix}.Request`) }, responses: {
        200: { description: "当前管理事实或原操作结果", content: json(`${prefix}.Response`) },
        400: { description: "请求、模板引用或收紧约束无效" }, 401: { description: "会话无效" },
        403: { description: "当前租户管理权或分配对象无效" }, 409: { description: "修订、模板内容或原操作冲突" },
        503: { description: "模板或原配置不可核定" }, 500: { description: "保存结果未确定，按原键核对" },
      },
    } };
  }
  const member = CORE_AI_MEMBER_CAPABILITIES_HTTP, prefix = "PlatformCoreAi.memberCapabilities";
  schemas[`${prefix}.Request`] = schema(member.request);
  schemas[`${prefix}.Response`] = { type: "object", required: ["data", "requestId"], properties: {
    data: schema(member.response), requestId: { type: "string" } } };
  paths[`/api/${member.path}`] = { post: {
    operationId: "platformCoreAi_memberCapabilities", summary: member.summary, tags: ["Platform Core AI"], security: [{ bearerAuth: [] }],
    "x-core-member-audience": "operator", "x-requiredPermissions": [],
    description: "身份沿原会话。只返回本人当前启用、明确分配、业务权限与Core准入共同允许的模板；配置不代表工具、模型或执行已就绪。",
    requestBody: { required: true, content: json(`${prefix}.Request`) }, responses: {
      200: { description: "本人工作能力配置目录；空集合不代表有执行许可", content: json(`${prefix}.Response`) },
      400: { description: "Core引用无效" }, 401: { description: "会话无效" },
      403: { description: "当前成员或Core准入无效" }, 503: { description: "原配置或部署不可核定" },
    },
  } };
  return { paths, schemas };
}
