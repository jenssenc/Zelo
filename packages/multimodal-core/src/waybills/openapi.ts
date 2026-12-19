/** 仅展开直接合同运单必为null的委托字段；运行时继续沿闭合原schema，不修改公共转换器。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import { CommissionWaybillSchema, DirectContractTaskSchema, DirectContractWaybillSchema, ReverseWaybillSchema, ReverseWaybillTaskSchema, SaveWaybill, WaybillExecutionTaskSchema, WaybillRecordSchema, WaybillSchema, WaybillsPage } from "./contracts";
function required(target: Record<string, unknown>, key: string, value: Record<string, unknown>) {
  (target.properties as Record<string, unknown>)[key] = value;
  target.required = [...target.required as string[] ?? [], key]; return target;
}
const noCommission = { nullable: true, enum: [null], description: "原直接合同或已确认逆向履约，没有采购委托；不能伪建委托号。" };
export function waybillsOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === CommissionWaybillSchema) return coreOpenApiSchema(CommissionWaybillSchema.omit({ reverseExecution: true }));
  if (schema === DirectContractWaybillSchema) {
    const result = coreOpenApiSchema(DirectContractWaybillSchema.omit({ commissionId: true, commissionVersion: true, reverseExecution: true }));
    required(result, "commissionId", noCommission); return required(result, "commissionVersion", noCommission);
  }
  if (schema === ReverseWaybillSchema) {
    const result = coreOpenApiSchema(ReverseWaybillSchema.omit({ commissionId: true, commissionVersion: true, projectExecution: true }));
    required(result, "commissionId", noCommission); return required(result, "commissionVersion", noCommission);
  }
  if (schema === DirectContractTaskSchema || schema === ReverseWaybillTaskSchema) {
    const result = coreOpenApiSchema(schema === DirectContractTaskSchema ? DirectContractTaskSchema.omit({ commissionId: true, commissionVersion: true, commissionRevision: true })
      : ReverseWaybillTaskSchema.omit({ commissionId: true, commissionVersion: true, commissionRevision: true }));
    for (const key of ["commissionId", "commissionVersion", "commissionRevision"]) required(result, key, noCommission); return result;
  }
  if (schema === SaveWaybill.options[0]) return coreOpenApiSchema(SaveWaybill.options[0].omit({ reverseExecution: true }));
  if (schema === SaveWaybill.options[1]) return required(coreOpenApiSchema(SaveWaybill.options[1].omit({ commissionId: true, reverseExecution: true })), "commissionId", noCommission);
  if (schema === SaveWaybill.options[2]) return required(coreOpenApiSchema(SaveWaybill.options[2].omit({ commissionId: true, projectExecution: true })), "commissionId", noCommission);
  if (schema === WaybillSchema || schema === SaveWaybill || schema === WaybillExecutionTaskSchema) {
    const options = schema === WaybillSchema ? WaybillSchema.options
      : schema === SaveWaybill ? SaveWaybill.options : WaybillExecutionTaskSchema.options;
    return { oneOf: options.map(option => waybillsOpenApiSchema(option) ?? coreOpenApiSchema(option)) };
  }
  if (schema === WaybillRecordSchema) return { discriminator: { propertyName: "kind" }, oneOf: WaybillRecordSchema.options.map(option => {
    const envelope: z.AnyZodObject = option;
    return required(coreOpenApiSchema(envelope.omit({ value: true })), "value", waybillsOpenApiSchema(option.shape.value) ?? coreOpenApiSchema(option.shape.value));
  }) };
  if (schema === WaybillsPage) return required(coreOpenApiSchema(WaybillsPage.omit({ rows: true })), "rows", { type: "array", items: waybillsOpenApiSchema(WaybillRecordSchema) });
}
