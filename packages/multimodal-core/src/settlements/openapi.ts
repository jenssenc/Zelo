/** 账务合同显式复用计费行的null金额OpenAPI映射；运行时保留原严格schema，未知校验仍拒绝。 */
import { z } from "zod";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { BillingCalculatedLine, BillingCalculationSchema } from "../billing/contracts";
import { billingOpenApiSchema } from "../billing/openapi";
export function settlementOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  let mapped = false;
  const project = (value: z.ZodTypeAny): z.ZodTypeAny => {
    if (value === BillingCalculatedLine) { mapped = true; return BillingCalculatedLine.options[0]; }
    if (value instanceof z.ZodObject) return value.extend(Object.fromEntries(Object.entries(value.shape).map(([key, child]) => [key, project(child as z.ZodTypeAny)])));
    if (value instanceof z.ZodArray) return new z.ZodArray({ ...value._def, type: project(value.element) });
    if (value instanceof z.ZodOptional || value instanceof z.ZodNullable || value instanceof z.ZodDefault) {
      const innerType = project(value._def.innerType);
      return value instanceof z.ZodOptional ? new z.ZodOptional({ ...value._def, innerType }) : value instanceof z.ZodNullable ? new z.ZodNullable({ ...value._def, innerType }) : new z.ZodDefault({ ...value._def, innerType });
    }
    if (value instanceof z.ZodDiscriminatedUnion) return z.discriminatedUnion(value.discriminator, value.options.map((option: z.ZodTypeAny) => project(option)) as [z.ZodDiscriminatedUnionOption<string>, ...z.ZodDiscriminatedUnionOption<string>[]]);
    return value;
  };
  const projected = project(schema); if (!mapped) return;
  const result = coreOpenApiSchema(projected);
  const lineSchema = ((billingOpenApiSchema(BillingCalculationSchema)!.properties as Record<string, unknown>).lines as { items: Record<string, unknown> }).items;
  const annotate = (value: z.ZodTypeAny, target: Record<string, unknown>) => {
    if (value === BillingCalculatedLine) { for (const key of Object.keys(target)) delete target[key]; Object.assign(target, lineSchema); return; }
    if (value instanceof z.ZodObject) for (const [key, child] of Object.entries(value.shape)) annotate(child as z.ZodTypeAny, (target.properties as Record<string, Record<string, unknown>>)[key]);
    else if (value instanceof z.ZodArray) annotate(value.element, target.items as Record<string, unknown>);
    else if (value instanceof z.ZodOptional || value instanceof z.ZodNullable || value instanceof z.ZodDefault) annotate(value._def.innerType, target);
    else if (value instanceof z.ZodDiscriminatedUnion) value.options.forEach((option: z.ZodTypeAny, index: number) => annotate(option, (target.oneOf as Array<Record<string, unknown>>)[index]));
  };
  annotate(schema, result); return result;
}
