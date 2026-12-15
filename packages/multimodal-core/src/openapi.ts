/** API说明与受控路由使用同一schema；信封沿原平台。 */
import { coreOpenApiSchema, CoreOpenApiContributionSchema, type CoreOpenApiContribution } from "@rental-os/core-contracts";
import { MULTIMODAL_HTTP, multimodalHttpRouteId } from "./http";
import { z } from "zod";
import { BusinessScopes, DateOnly } from "./directory-contracts";
import { OperationReceiptLookup, ReceiptLookup, ReceiptSchema } from "./contracts";
import { TransportReceiptSchema } from "./transport-resources/contracts";
import { BillingCalculatedLine, BillingCalculationSchema } from "./billing/contracts";
import { billingOpenApiSchema } from "./billing/openapi";
import { SafetyReceiptSchema } from "./resource-safety/contracts";
import { CommunicationReceipt } from "./communications/contracts";
import { SupportReplyDraftReceipt } from "./communications/support-drafts/contracts";
import { OperationsCaseDraftReceipt } from "./reporting/operations-cases/contracts";
import { benefitsOpenApiSchema } from "./benefits/openapi";
import { ordersOpenApiSchema } from "./orders/openapi";
import { OrdersReceiptSchema } from "./orders/contracts";
import { PlansReceiptSchema } from "./transport-plans/contracts";
import { ProjectPlansReceiptSchema } from "./transport-plans/project-contracts";
import { waybillsOpenApiSchema } from "./waybills/openapi";
import { plansOpenApiSchema } from "./transport-plans/openapi";
import { WaybillReceiptSchema } from "./waybills/contracts";
import { ContainerReceiptSchema } from "./handovers/containers/contracts";
import { HandoversReceiptSchema } from "./handovers/contracts";
import { PublishingReceipt, NotificationContent } from "./communications/publishing/contracts";
import { PortalReceipt } from "./portal/contracts";
import { ProfileReceipt } from "./customer-profile/contracts";
import { profileOpenApiInput, profileOpenApiRefinements } from "./customer-profile/openapi";
import { handoversOpenApiSchema } from "./handovers/openapi";

/** 公共转换器不解释任意refine；这里只显式投影本Core已知约束，运行时仍使用原schema完整校验。 */
function multimodalOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const waybills = waybillsOpenApiSchema(schema);
  if (waybills) return waybills;
  const handovers = handoversOpenApiSchema(schema);
  if (handovers) return handovers;
  const billing = billingOpenApiSchema(schema);
  if (billing) return billing;
  const benefits = benefitsOpenApiSchema(schema);
  if (benefits) return benefits;
  const orders = ordersOpenApiSchema(schema);
  if (orders) return orders;
  const plans = plansOpenApiSchema(schema);
  if (plans) return plans;
  if (schema === OperationReceiptLookup) {
    const lookup = multimodalOpenApiSchema(ReceiptLookup);
    const recorded = (lookup.oneOf as Array<{ properties: Record<string, unknown> }>)[0];
    recorded.properties.receipt = { anyOf: [multimodalOpenApiSchema(ReceiptSchema), coreOpenApiSchema(TransportReceiptSchema), coreOpenApiSchema(SafetyReceiptSchema), coreOpenApiSchema(CommunicationReceipt), coreOpenApiSchema(OrdersReceiptSchema), coreOpenApiSchema(PlansReceiptSchema), coreOpenApiSchema(ProjectPlansReceiptSchema), coreOpenApiSchema(WaybillReceiptSchema), coreOpenApiSchema(HandoversReceiptSchema), coreOpenApiSchema(ContainerReceiptSchema), multimodalOpenApiSchema(ProfileReceipt), multimodalOpenApiSchema(PortalReceipt), multimodalOpenApiSchema(PublishingReceipt), multimodalOpenApiSchema(SupportReplyDraftReceipt), multimodalOpenApiSchema(OperationsCaseDraftReceipt)] };
    return lookup;
  }
  const refinements = new Map<z.ZodTypeAny, Record<string, unknown>>([
    ...profileOpenApiRefinements(),
    [NotificationContent, { description: "validUntil为空或严格晚于validFrom；运行时校验两个完整时间值。", "x-multimodal-end-after-start": true }],
    [BusinessScopes, { uniqueItems: true }], [DateOnly, { format: "date", description: "有效公历日期，格式YYYY-MM-DD" }]
  ]);
  const project = (value: z.ZodTypeAny): z.ZodTypeAny => {
    const profile = profileOpenApiInput(value); if (profile) return profile;
    if (value === BillingCalculatedLine) return BillingCalculatedLine.options[0];
    if (refinements.has(value) && value instanceof z.ZodEffects) return project(value.innerType());
    if (value instanceof z.ZodObject) return value.extend(Object.fromEntries(Object.entries(value.shape)
      .map(([key, child]) => [key, project(child as z.ZodTypeAny)])));
    if (value instanceof z.ZodUnion) return new z.ZodUnion({ ...value._def, options: value.options.map((child: z.ZodTypeAny) => project(child)) });
    if (value instanceof z.ZodArray) return new z.ZodArray({ ...value._def, type: project(value.element) });
    if (value instanceof z.ZodOptional) return new z.ZodOptional({ ...value._def, innerType: project(value.unwrap()) });
    if (value instanceof z.ZodNullable) return new z.ZodNullable({ ...value._def, innerType: project(value.unwrap()) });
    if (value instanceof z.ZodDefault) return new z.ZodDefault({ ...value._def, innerType: project(value._def.innerType) });
    if (value instanceof z.ZodDiscriminatedUnion) {
      const options = value.options.map((option: z.ZodTypeAny) => project(option)) as
        [z.ZodDiscriminatedUnionOption<string>, ...z.ZodDiscriminatedUnionOption<string>[]];
      const result = z.discriminatedUnion(value.discriminator, options);
      return value.description ? result.describe(value.description) : result;
    }
    return value; // 未登记的effect仍交公共转换器报错，不能静默丢失语义。
  };
  const result = coreOpenApiSchema(project(schema));
  const annotate = (value: z.ZodTypeAny, target: Record<string, unknown>) => {
    if (value === BillingCalculatedLine) {
      const line = ((billingOpenApiSchema(BillingCalculationSchema)!.properties as Record<string, unknown>).lines as { items: Record<string, unknown> }).items;
      for (const key of Object.keys(target)) delete target[key]; Object.assign(target, line); return;
    }
    const annotation = refinements.get(value);
    if (annotation) {
      if (value instanceof z.ZodEffects) annotate(value.innerType(), target);
      Object.assign(target, annotation); return;
    }
    if (value instanceof z.ZodOptional || value instanceof z.ZodNullable) { annotate(value.unwrap(), target); return; }
    if (value instanceof z.ZodDefault) { annotate(value._def.innerType, target); return; }
    if (value instanceof z.ZodObject) {
      const properties = target.properties as Record<string, Record<string, unknown>>;
      for (const [key, child] of Object.entries(value.shape)) annotate(child as z.ZodTypeAny, properties[key]);
    } else if (value instanceof z.ZodArray) annotate(value.element, target.items as Record<string, unknown>);
    else if (value instanceof z.ZodUnion) value.options.forEach((option: z.ZodTypeAny, index: number) => annotate(option, (target.anyOf as Array<Record<string, unknown>>)[index]));
    else if (value instanceof z.ZodDiscriminatedUnion) value.options.forEach((option: z.ZodTypeAny, index: number) =>
      annotate(option, (target.oneOf as Array<Record<string, unknown>>)[index]));
  };
  annotate(schema, result); return result;
}
/** 仅归并生成后的复合schema；保留原约束、nullable及业务示例，避免每个收据重复展开全部领域。 */
function sharedSchemas(schemas: CoreOpenApiContribution["schemas"]) {
  const names = new Map<string, string>();
  const share = (schema: Record<string, unknown>): Record<string, unknown> => {
    const result = { ...schema };
    if (schema.properties) result.properties = Object.fromEntries(Object.entries(schema.properties as Record<string, Record<string, unknown>>)
      .map(([name, value]) => [name, share(value)]));
    for (const key of ["items", "additionalProperties", "not"] as const) {
      const value = schema[key];
      if (value && typeof value === "object" && !Array.isArray(value)) result[key] = share(value as Record<string, unknown>);
    }
    for (const key of ["allOf", "anyOf", "oneOf"] as const) {
      const values = schema[key] as Array<Record<string, unknown>> | undefined;
      if (values) result[key] = values.map(share);
    }
    // 只走schema位置，不能将default/example/enum里的业务对象改成文档引用。
    const composite = schema.type === "object" || schema.type === "array" || schema.allOf || schema.anyOf || schema.oneOf || schema.not;
    if (!composite || schema.$ref) return result;
    const identity = JSON.stringify(result);
    let name = names.get(identity);
    if (!name) {
      name = `multimodal.shared.Schema${names.size + 1}`;
      names.set(identity, name); schemas[name] = result;
    }
    return { $ref: `#/components/schemas/${name}` };
  };
  return share;
}
export function createMultimodalOpenApi(): CoreOpenApiContribution {
  const paths: CoreOpenApiContribution["paths"] = {}, schemas: CoreOpenApiContribution["schemas"] = {};
  const share = sharedSchemas(schemas);
  const content = (name: string) => ({ "application/json": { schema: { $ref: `#/components/schemas/${name}` } } });
  for (const [id, route] of Object.entries(MULTIMODAL_HTTP)) {
    const name = `multimodal.${id}`, parameters: unknown[] = [];
    schemas[`${name}.Response`] = { type: "object", required: ["data", "requestId"], properties: {
      data: share(multimodalOpenApiSchema(route.response)), requestId: { type: "string" } } };
    const operation: Record<string, unknown> = { operationId: `multimodal.${multimodalHttpRouteId(id)}`, summary: route.summary, security: [{ bearerAuth: [] }],
      "x-core-permissions": [`multimodal:${route.permission}`], "x-core-audiences": ["audience" in route ? route.audience : "operator"],
      "x-core-purpose": route.purpose, "x-core-starts-new-business": route.startsNewBusiness,
      description: "按登记的原身份受众、Core授权及绑定逐对象复权。政府读取不授予企业经营权；客户仅办理本人获权业务。写入失应答须按原键读取收据。",
      responses: { 200: { description: "当前受权结果或原收据", content: content(`${name}.Response`) },
        400: { description: "输入无效" }, 401: { description: "原会话无效" }, 403: { description: "授权不足" },
        404: { description: "对象不存在或不可见" }, 409: { description: "修订、状态或操作键冲突" },
        500: { description: "结果未知，核对原收据" } } };
    if ("body" in route && route.body) { schemas[`${name}.Request`] = share(multimodalOpenApiSchema(route.body));
      operation.requestBody = { required: true, content: content(`${name}.Request`) }; }
    for (const kind of ["params", "query"] as const) {
      const schema = kind === "params" && "params" in route ? route.params : kind === "query" && "query" in route ? route.query : undefined;
      if (!schema) continue;
      const converted = multimodalOpenApiSchema(schema), required = new Set(converted.required as string[] | undefined);
      for (const [key, value] of Object.entries(converted.properties as Record<string, unknown>))
        parameters.push({ name: key, in: kind === "params" ? "path" : "query", required: kind === "params" || required.has(key), schema: share(value as Record<string, unknown>) });
    }
    if (parameters.length) operation.parameters = parameters;
    const path = `/api/cores/multimodal/${route.path.replace(/:([a-zA-Z]+)/g, "{$1}")}`;
    paths[path] ??= {}; paths[path][route.method.toLowerCase()] = operation;
  }
  return CoreOpenApiContributionSchema.parse({ paths, schemas });
}
