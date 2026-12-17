/** 原工具DTO的文档映射。仅补Core转换器未支持的联合/null；未认识的语义校验继续报错，不移除运行时校验。 */
import { z } from "zod";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { profileOpenApiInput } from "../../src/customer-profile/openapi";
export function transportToolInputSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  // 地址引用UUID仍由MM12规范化，沿其具名文档映射，不能复制字段或移除运行时转换。
  const profile = profileOpenApiInput(schema); if (profile) return transportToolInputSchema(profile);
  if (schema instanceof z.ZodNull) return { type: "string", nullable: true, enum: [null] };
  if (schema instanceof z.ZodUnion) return { anyOf: schema.options.map(transportToolInputSchema), ...(schema.description ? { description: schema.description } : {}) };
  if (schema instanceof z.ZodDiscriminatedUnion) return { oneOf: schema.options.map(transportToolInputSchema), discriminator: { propertyName: schema.discriminator } };
  if (schema instanceof z.ZodOptional) return transportToolInputSchema(schema.unwrap());
  if (schema instanceof z.ZodNullable) {
    const result = transportToolInputSchema(schema.unwrap()); return { ...result, nullable: true, ...(Array.isArray(result.enum) ? { enum: [...result.enum, null] } : {}) };
  }
  if (schema instanceof z.ZodDefault) return { ...transportToolInputSchema(schema._def.innerType), default: schema._def.defaultValue() };
  if (schema instanceof z.ZodArray) {
    const result = coreOpenApiSchema(z.array(z.string()));
    return { ...result, items: transportToolInputSchema(schema.element), ...(schema._def.minLength ? { minItems: schema._def.minLength.value } : {}),
      ...(schema._def.maxLength ? { maxItems: schema._def.maxLength.value } : {}),
      ...(schema._def.exactLength ? { minItems: schema._def.exactLength.value, maxItems: schema._def.exactLength.value } : {}) };
  }
  if (schema instanceof z.ZodObject) {
    if (schema._def.unknownKeys !== "strict" || !(schema._def.catchall instanceof z.ZodNever)) throw new Error("运输工具输入必须闭合");
    const entries = Object.entries(schema.shape) as Array<[string, z.ZodTypeAny]>;
    const optional = (value: z.ZodTypeAny): boolean => value instanceof z.ZodOptional || value instanceof z.ZodDefault
      || value instanceof z.ZodNullable && optional(value.unwrap());
    return { type: "object", additionalProperties: false, properties: Object.fromEntries(entries.map(([name, value]) => [name, transportToolInputSchema(value)])),
      required: entries.filter(([, value]) => !optional(value)).map(([name]) => name), ...(schema.description ? { description: schema.description } : {}) };
  }
  return coreOpenApiSchema(schema);
}
