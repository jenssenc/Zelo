/** 本片原交接DTO与双磅的显式OpenAPI入口；保留运行时联合和严格字段，不改公共转换器。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import { HandoverRecordSchema, HandoversPage, SaveHandover } from "../contracts";
import { HandoverExecutionReference } from "../execution-contracts";
import { handoversOpenApiSchema } from "../openapi";
import { HandoverWeighingPreview } from "./contracts";

export function handoverWeighingOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === HandoverWeighingPreview) return coreOpenApiSchema(schema);
  if (schema === SaveHandover) {
    // 原接收引用含正向／逆向联合；与原根投影一致，新增原发字段仍完整保留。
    const value = coreOpenApiSchema(SaveHandover.omit({ receiverExecution: true }));
    (value.properties as Record<string, unknown>).receiverExecution = { anyOf: HandoverExecutionReference.options.map(option => coreOpenApiSchema(option)) };
    return value;
  }
  if (schema === HandoverRecordSchema || schema === HandoversPage) return handoversOpenApiSchema(schema);
}
