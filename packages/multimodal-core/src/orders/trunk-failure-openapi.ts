/** 原解除只记录待核退款义务；文档显式保留amount只能为null，不放宽公共转换器或运行时合同。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { z } from "zod";
import { CustomerConditionalRelease } from "./projections";
import { TrunkFailureRelease, TrunkTransportRelease } from "./trunk-failure-contracts";

export function trunkFailureOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema !== TrunkFailureRelease && schema !== CustomerConditionalRelease) return undefined;
  const result = coreOpenApiSchema(schema === TrunkFailureRelease ? TrunkFailureRelease.omit({ refundObligation: true, transport: true })
    : CustomerConditionalRelease.omit({ refundObligation: true }));
  if (schema === TrunkFailureRelease) {
    const transport = TrunkTransportRelease.innerType();
    // 文档保留互斥的实物分支；准确原收据和去重仍由运行时schema及原服务执行。
    (result.properties as Record<string, unknown>).transport = { oneOf: [
      coreOpenApiSchema(transport.omit({ originReturns: true }).extend({ physicalDisposition: z.literal("unstarted_no_custody") })),
      coreOpenApiSchema(transport.extend({ physicalDisposition: z.literal("origin_returned_before_departure"), originReturns: transport.shape.originReturns.unwrap() })),
    ] };
    result.required = [...result.required as string[], "transport"];
  }
  const obligation = coreOpenApiSchema(TrunkFailureRelease.shape.refundObligation.omit({ amount: true }));
  (obligation.properties as Record<string, unknown>).amount = { nullable: true, enum: [null], description: "原支付尚未核实；不表示零金额或已经退款。" };
  obligation.required = [...obligation.required as string[], "amount"];
  (result.properties as Record<string, unknown>).refundObligation = obligation;
  result.required = [...result.required as string[], "refundObligation"];
  return result;
}
