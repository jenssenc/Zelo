/** 根据实际HTTP合同生成OpenAPI贡献，不复制第三份请求字段或声明未实现的路由。 */
import { CoreOpenApiContributionSchema, coreOpenApiSchema, type CoreOpenApiContribution } from "@rental-os/core-contracts";
import { z } from "zod";
import { AI_TASK_METADATA_SCHEMAS, AI_TASK_PARTICIPANT_SCHEMAS } from "@rental-os/platform-contracts";
import { AI_GATEWAY_MODEL_OBSERVATION_SCHEMA } from "@rental-os/platform-contracts/ai-gateway";
import { AI_GOAL_VERIFICATION_SCHEMAS } from "@rental-os/platform-contracts/ai-goal-verification";
import { CRM_HTTP, CRM_HTTP_BASE, CrmErrorBodySchema, crmHttpActionId } from "./http";
import { CrmTimeZoneSchema, CrmSettingsSchema, CrmPipelineSchema } from "./contracts";
import { CrmDuplicateQuerySchema } from "./duplicate-contracts";
import { CrmOutreachControlsInputSchema } from "./outreach-delivery-contracts";
import { CrmOutreachPendingSchema } from "./outreach-feedback-pending-contracts";
import { CrmLeadOutreachPendingSchema } from "./lead-outreach-feedback-contracts";
import { CrmDiscoveryFieldsSchema } from "./acquisition-discovery-contracts";

/** 公共转换器故意拒绝 Effects；只显式记录 CRM 已知校验，不静默丢掉未来的新约束。 */
function crmOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  // 此处直接使用工作台同一份任务列表合同，避免分页、搜索与权限期限字段分叉。
  if (schema === CRM_HTTP.renewalTaskList.body.shape.filter) return {
    ...structuredClone(AI_TASK_METADATA_SCHEMAS.AiTaskMetadataQueryDraft),
    "x-crm-runtime-validation": "默认仅本人发起，participant 单独核对限时只读关系，状态与多状态互斥，搜索场景须有查询词，开始时间须早于截止时间"
  };
  if (schema === CRM_HTTP.renewalTaskList.response) return structuredClone(AI_TASK_METADATA_SCHEMAS.AiTaskMetadataPageDraft);
  if (schema === CRM_HTTP.renewalShareRead.body.shape.query) return structuredClone(AI_TASK_PARTICIPANT_SCHEMAS.AiTaskParticipantQuery);
  if (schema === CRM_HTTP.renewalShareRead.response) return structuredClone(AI_TASK_PARTICIPANT_SCHEMAS.AiTaskParticipantObservation);
  if (schema === CRM_HTTP.renewalShareReplace.body.shape.command) return structuredClone(AI_TASK_PARTICIPANT_SCHEMAS.AiTaskParticipantCommand);
  if (schema === CRM_HTTP.renewalShareOperation.body.shape.query) return structuredClone(AI_TASK_PARTICIPANT_SCHEMAS.AiTaskParticipantOperationQuery);
  if (schema === CRM_HTTP.renewalShareOperation.response) return structuredClone(AI_TASK_PARTICIPANT_SCHEMAS.AiTaskParticipantOperation);
  if (schema === CRM_HTTP.renewalPlan.response) return { $ref: "#/components/schemas/crm.AiTaskPlanObservationDraft" };
  if (schema === CRM_HTTP.renewalVerification.response) return { $ref: "#/components/schemas/crm.AiTaskGoalVerificationDraft" };
  // 方案、审批和专业分析复用同一原网关投影。仅识别该字段的校验器，其他自定义校验仍须登记。
  if (schema === CRM_HTTP.renewalResult.response.shape.actualModel.unwrap()) return structuredClone(AI_GATEWAY_MODEL_OBSERVATION_SCHEMA);
  if (schema instanceof z.ZodOptional) return crmOpenApiSchema(schema.unwrap());
  if (schema instanceof z.ZodNullable) {
    const value: Record<string, unknown> = { ...crmOpenApiSchema(schema.unwrap()), nullable: true };
    if (Array.isArray(value.enum)) value.enum = [...value.enum, null];
    return value;
  }
  if (schema instanceof z.ZodRecord && schema.keySchema instanceof z.ZodString && schema.keySchema._def.checks.length === 0)
    return { type: "object", additionalProperties: crmOpenApiSchema(schema.valueSchema) };
  if (schema instanceof z.ZodEffects) {
    const rule = schema === CrmTimeZoneSchema ? "有效 IANA 时区，由服务端 Intl.DateTimeFormat 验证"
      : schema === CrmSettingsSchema ? "来源 id 唯一，defaultSourceId 指向 active 来源"
      : schema === CrmPipelineSchema ? "流程内阶段 id 唯一，阶段进入条件不得重复"
      : schema === CrmDuplicateQuerySchema ? "名称或至少一个联系方式必填；联系值沿原联系点规范化规则验证"
      : schema === CrmOutreachControlsInputSchema ? "已启用安静时段的开始与结束分钟不得相同；跨午夜按原CRM时区解释"
      : schema === CrmOutreachPendingSchema || schema === CrmLeadOutreachPendingSchema ? "linked状态必须包含原关联结果；pending状态不得包含关联结果"
      : schema === CrmDiscoveryFieldsSchema ? "查询必须包含名称且字段不得重复" : undefined;
    if (!rule || schema._def.effect.type !== "refinement") throw new Error("CRM OpenAPI 存在未登记的运行时转换或校验");
    return { ...crmOpenApiSchema(schema.innerType()), "x-crm-runtime-validation": rule };
  }
  if (schema instanceof z.ZodObject) {
    if (schema._def.unknownKeys !== "strict" || !(schema._def.catchall instanceof z.ZodNever))
      throw new Error("CRM OpenAPI 对象必须显式禁止未知字段");
    const entries = Object.entries(schema.shape) as Array<[string, z.ZodTypeAny]>;
    return { type: "object", additionalProperties: false,
      properties: Object.fromEntries(entries.map(([name, value]) => [name, crmOpenApiSchema(value)])),
      required: entries.filter(([, value]) => !value.isOptional()).map(([name]) => name) };
  }
  if (schema instanceof z.ZodArray) {
    const structural = new z.ZodArray({ ...schema._def, type: z.string() });
    return { ...coreOpenApiSchema(structural), items: crmOpenApiSchema(schema.element) };
  }
  if (schema instanceof z.ZodDiscriminatedUnion)
    return { oneOf: schema.options.map((option: z.ZodTypeAny) => crmOpenApiSchema(option)), discriminator: { propertyName: schema.discriminator } };
  // 普通联合使用标准 anyOf，允许重叠备选；每个分支仍完整经过原结构/运行校验转换。
  if (schema instanceof z.ZodUnion)
    return { anyOf: schema.options.map((option: z.ZodTypeAny) => crmOpenApiSchema(option)) };
  return coreOpenApiSchema(schema);
}

/** 将公共计划合同的本地引用放在 CRM 命名空间内，兼容 OpenAPI 3.0 的 nullable 表示。 */
function renewalPlanSchemas() {
  const result: CoreOpenApiContribution["schemas"] = {};
  const needed = new Set(["AiTaskPlanObservationDraft", "AiTaskGoalVerificationDraft"]);
  const prefix = "#/components/schemas/";
  for (const name of needed) {
    const original = AI_GOAL_VERIFICATION_SCHEMAS[name];
    if (!original) throw new Error("CRM 计划合同缺少引用的公共结构");
    result["crm." + name] = JSON.parse(JSON.stringify(original, (key, value) => {
      if (key === "$ref") {
        if (typeof value !== "string" || !value.startsWith(prefix)) throw new Error("CRM 计划合同仅接受本地引用");
        const target = value.slice(prefix.length);
        needed.add(target);
        return prefix + "crm." + target;
      }
      if (value?.type === "null") return { type: "object", nullable: true, enum: [null] };
      if (Array.isArray(value?.type) && value.type.length === 2 && value.type[1] === "null")
        return { ...value, type: value.type[0], nullable: true };
      return value;
    }));
  }
  return result;
}

export function createCrmOpenApi(): CoreOpenApiContribution {
  const paths: CoreOpenApiContribution["paths"] = {}, schemas = renewalPlanSchemas();
  const json = (name: string) => ({ "application/json": { schema: { $ref: `#/components/schemas/${name}` } } });
  schemas["crm.Error"] = coreOpenApiSchema(CrmErrorBodySchema);
  for (const [action, definition] of Object.entries(CRM_HTTP)) {
    const name = `crm.${action}`, parameters: unknown[] = [];
    const path = `/api/${CRM_HTTP_BASE}/${definition.path.replace(/:([a-zA-Z]+)/g, "{$1}")}`;
    const binary = "binaryResponse" in definition;
    if ("response" in definition) schemas[`${name}.Response`] = { type: "object", required: ["data", "requestId"], properties: {
      data: crmOpenApiSchema(definition.response), requestId: { type: "string" }
    } };
    const operation: Record<string, unknown> = {
      operationId: `crm.${crmHttpActionId(action as keyof typeof CRM_HTTP)}`, summary: definition.summary, security: [{ bearerAuth: [] }],
      "x-core-permissions": [`crm:${definition.resource}:${definition.permission}`],
      "x-core-audiences": ["operator"], "x-core-purpose": definition.purpose, "x-core-starts-new-business": definition.startsNewBusiness,
      description: binary ? "当前操作人须通过租户Core及对象权限检查。返回获权的完整文件字节，不支持 Range。" :
        "需要原operator会话、当前租户Core授权、成员分配及本动作权限。租户不从请求读取；读取范围由当前角色决定。响应沿原平台{data,requestId}信封，正文schema放在data内。",
      responses: {
        200: binary ? { description: "当前获权附件字节", content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } } } :
          { description: "当前读取结果或原操作收据", content: json(`${name}.Response`) },
        400: { description: "输入不符合业务schema", content: json("crm.Error") },
        401: { description: "原宿主会话缺失或失效，按平台统一认证错误返回" },
        403: { description: "当前Core/成员/业务授权不足", content: json("crm.Error") },
        404: { description: "对象不存在或不在当前可读范围", content: json("crm.Error") },
        409: { description: "修订、状态或原操作键冲突；核对原操作，不自动换键重做", content: json("crm.Error") },
        500: { description: "存储或宿主执行失败；写入结果未明时按原操作键核对，不能自动换键重发" },
        503: { description: "当前宿主、数据或所需文件/执行能力不可用；已保存的原操作和结果仍按所属读取入口核对" }
      }
    };
    if ("body" in definition) {
      schemas[`${name}.Request`] = crmOpenApiSchema(definition.body);
      operation.requestBody = { required: true, content: json(`${name}.Request`) };
    }
    if ("params" in definition) {
      const converted = coreOpenApiSchema(definition.params);
      for (const [key, value] of Object.entries(converted.properties as Record<string, unknown>))
        parameters.push({ name: key, in: "path", required: true, schema: value });
    }
    if (parameters.length) operation.parameters = parameters;
    paths[path] ??= {};
    paths[path][definition.method.toLowerCase()] = operation;
  }
  return CoreOpenApiContributionSchema.parse({ paths, schemas });
}
