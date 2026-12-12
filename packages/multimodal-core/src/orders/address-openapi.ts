/** 地址快照只映射MM12已声明的原refine；未知语义仍交公共转换器拒绝，不改变运行时schema。 */
import { z } from "zod";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { profileOpenApiInput, profileOpenApiRefinements } from "../customer-profile/openapi";
import { DemandAddressSnapshots } from "./address-selection";
export function demandAddressSnapshotsOpenApi() {
  const refinements = profileOpenApiRefinements();
  const project = (schema: z.ZodTypeAny): z.ZodTypeAny => {
    const replacement = profileOpenApiInput(schema); if (replacement) return replacement;
    if (schema instanceof z.ZodEffects && refinements.has(schema)) return project(schema.innerType());
    if (schema instanceof z.ZodOptional) return project(schema.unwrap()).optional();
    if (schema instanceof z.ZodNullable) return project(schema.unwrap()).nullable();
    if (schema instanceof z.ZodObject) return schema.extend(Object.fromEntries(Object.entries(schema.shape).map(([key, value]) => [key, project(value as z.ZodTypeAny)])));
    if (schema instanceof z.ZodDiscriminatedUnion) return z.discriminatedUnion(schema.discriminator, schema.options.map((value: z.ZodTypeAny) => project(value)) as [z.ZodDiscriminatedUnionOption<string>, ...z.ZodDiscriminatedUnionOption<string>[]]);
    return schema;
  };
  const result = coreOpenApiSchema(project(DemandAddressSnapshots));
  const annotate = (schema: z.ZodTypeAny, target: Record<string, unknown>) => {
    if (schema instanceof z.ZodEffects && refinements.has(schema)) {
      annotate(schema.innerType(), target); Object.assign(target, refinements.get(schema)); return;
    }
    if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) { annotate(schema.unwrap(), target); return; }
    if (schema instanceof z.ZodObject) for (const [key, value] of Object.entries(schema.shape))
      annotate(value as z.ZodTypeAny, (target.properties as Record<string, Record<string, unknown>>)[key]);
    if (schema instanceof z.ZodDiscriminatedUnion) schema.options.forEach((value: z.ZodTypeAny, index: number) => annotate(value, (target.oneOf as Array<Record<string, unknown>>)[index]));
  };
  // 原MM12的电话描述已同时包含ASCII格式和最少五位数字，作为一个pattern保留。
  annotate(DemandAddressSnapshots, result); return result;
}
