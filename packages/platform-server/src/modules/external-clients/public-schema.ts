/** 公开合同只接受有界JSON；页面由已登记组件渲染，不接受开放对象或非JSON类型。 */
import { z } from "zod";
export function assertPublicJsonSchema(schema: z.ZodTypeAny, label: string): void {
  const seen = new Set<z.ZodTypeAny>();
  const visit = (value: z.ZodTypeAny, depth: number) => {
    if (depth > 16) throw new Error(`${label}合同嵌套过深`);
    if (seen.has(value)) return;
    seen.add(value);
    if (value instanceof z.ZodObject) {
      const fields = Object.values(value.shape) as z.ZodTypeAny[];
      if (value._def.unknownKeys !== "strict" || !(value._def.catchall instanceof z.ZodNever) || fields.length > 200)
        throw new Error(`${label}须使用封闭对象合同`);
      fields.forEach(field => visit(field, depth + 1));
    } else if (value instanceof z.ZodArray) {
      if (!value._def.maxLength || value._def.maxLength.value > 1000) throw new Error(`${label}数组必须有明确上限`);
      visit(value.element, depth + 1);
    } else if (value instanceof z.ZodString) {
      if (!value._def.checks.some(check => check.kind === "max" && check.value <= 100_000))
        throw new Error(`${label}文本必须有明确上限`);
    } else if (value instanceof z.ZodNumber) {
      if (!value._def.checks.some(check => check.kind === "min") || !value._def.checks.some(check => check.kind === "max"))
        throw new Error(`${label}数值必须声明有效范围`);
    } else if (value instanceof z.ZodBoolean || value instanceof z.ZodNull) return;
    else if (value instanceof z.ZodLiteral) {
      if (!["string", "number", "boolean"].includes(typeof value.value) && value.value !== null)
        throw new Error(`${label}常量必须是JSON值`);
    } else if (value instanceof z.ZodEnum || value instanceof z.ZodNativeEnum) return;
    else if (value instanceof z.ZodOptional || value instanceof z.ZodNullable) visit(value.unwrap(), depth + 1);
    else if (value instanceof z.ZodDefault) visit(value.removeDefault(), depth + 1);
    else if (value instanceof z.ZodEffects) {
      if (value._def.effect.type !== "refinement") throw new Error(`${label}不能转换成未声明的输出类型`);
      visit(value.innerType(), depth + 1);
    }
    else if (value instanceof z.ZodUnion) value.options.forEach((option: z.ZodTypeAny) => visit(option, depth + 1));
    else if (value instanceof z.ZodDiscriminatedUnion) value.options.forEach((option: z.ZodTypeAny) => visit(option, depth + 1));
    else throw new Error(`${label}不能包含任意值、开放字典或非JSON类型`);
  };
  visit(schema, 0);
}
export function boundedPublicJson(value: unknown, bytes = 1024 * 1024): boolean {
  try {
    const seen = new Set<object>();
    let nodes = 0;
    const visit = (item: unknown, depth: number): boolean => {
      if (++nodes > 20_000 || depth > 16) return false;
      if (item === null || typeof item === "boolean" || typeof item === "string") return true;
      if (typeof item === "number") return Number.isFinite(item);
      if (typeof item !== "object" || seen.has(item)) return false;
      const proto = Object.getPrototypeOf(item);
      if (!Array.isArray(item) && proto !== Object.prototype && proto !== null || Object.getOwnPropertySymbols(item).length) return false;
      seen.add(item);
      const descriptors = Object.getOwnPropertyDescriptors(item);
      const entries = Object.entries(descriptors).filter(([key]) => !Array.isArray(item) || key !== "length");
      if (entries.length > (Array.isArray(item) ? 1000 : 200)) return false;
      const valid = entries.every(([, field]) => "value" in field && (field.value === undefined && !Array.isArray(item) || visit(field.value, depth + 1)));
      seen.delete(item);
      return valid;
    };
    if (!visit(value, 0)) return false;
    const text = JSON.stringify(value);
    return text !== undefined && Buffer.byteLength(text, "utf8") <= bytes;
  } catch { return false; }
}
