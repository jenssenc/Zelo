/** 仅声明本模块具名refine的文档约束；运行时仍用原字段和对象校验，未知effect不得静默展开。 */
import { z } from "zod";
import { Address, AddressBook, AddressFields, SaveAccountProfile } from "./contracts";
export function profileOpenApiInput(schema: z.ZodTypeAny): z.ZodTypeAny | undefined {
  // UUID的接受范围不变，规范化小写是存储行为，不能删除运行时toLowerCase。
  if (schema === Address.shape.id) return z.string().uuid().describe("UUID；服务端规范为小写保存");
  // 三个具名字段的模式仅含ASCII字符；文档去掉JS的u标志，原验证规则保持。
  if (schema === AddressBook.shape.id) return z.string().regex(/^[a-f0-9]{64}$/);
  if (schema === AddressFields.shape.countryCode) return z.string().regex(/^[A-Z]{2}$/);
  if (schema === AddressFields.shape.contactPhone.innerType()) return z.string().trim().min(5).max(40).regex(/^\+?[\d ()-]+$/);
}
export function profileOpenApiRefinements(): ReadonlyMap<z.ZodTypeAny, Record<string, unknown>> {
  const result = new Map<z.ZodTypeAny, Record<string, unknown>>();
  const register = (schema: z.ZodTypeAny, annotation: Record<string, unknown>) => {
    if (schema instanceof z.ZodOptional) schema = schema.unwrap();
    while (schema instanceof z.ZodEffects) { result.set(schema, annotation); schema = schema.innerType(); }
  };
  const control = { pattern: "^[^\\u0000-\\u001f\\u007f]*$" };
  for (const [name, field] of Object.entries(AddressFields.shape)) register(field, name === "contactPhone"
    ? { pattern: "^(?=(?:\\D*\\d){5})\\+?[\\d ()-]+$" }
    : { ...control, ...(name === "contactName" ? { minLength: 1 } : name === "street" ? { minLength: 2 } : {}) });
  const changes = SaveAccountProfile.shape.changes;
  register(changes, { minProperties: 1 });
  for (const field of Object.values(changes.innerType().shape)) register(field, control);
  return result;
}
