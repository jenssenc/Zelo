/** 承运物流的静态子域贡献；只组合原服务和接口，不创建身份、业务实例提供器或执行环境。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { CarrierQueryResult } from "../carriers/contracts";
import { ExchangeReview, LogisticsOriginal, LogisticsPage, LogisticsRecord } from "./contracts";
import { MULTIMODAL_CARRIER_LOGISTICS_HTTP } from "./http";
import { CarrierLogisticsController } from "./nest";
import { CARRIER_LOGISTICS_SERVICE_HTTP, CARRIER_LOGISTICS_OUTBOUND_SERVICE_HTTP } from "./participants";
import { createCarrierLogisticsServices, type CarrierLogisticsModuleContext, type CarrierLogisticsModuleServices } from "./services";
export type { CarrierLogisticsModuleContext, CarrierLogisticsModuleServices } from "./services";

function logisticsRecordOpenApiSchema(): Record<string, unknown> {
  const record = coreOpenApiSchema(LogisticsRecord.omit({ values: true })), values = LogisticsRecord.shape.values;
  // 只投影原获权字段字典及四种标量；未知schema继续由公共转换器拒绝。
  (record.properties as Record<string, unknown>).values = { type: "object", "x-property-name-schema": coreOpenApiSchema(values.keySchema),
    additionalProperties: { anyOf: values.valueSchema.options.map(value => value instanceof z.ZodNull
      ? { type: "string", nullable: true, enum: [null] } : coreOpenApiSchema(value)) } };
  record.required = [...record.required as string[], "values"];
  return record;
}
function carrierLogisticsOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  if (schema === LogisticsRecord) return logisticsRecordOpenApiSchema();
  if (schema === CarrierQueryResult) {
    const records = new z.ZodArray({ ...CarrierQueryResult.shape.records._def, type: LogisticsRecord.omit({ values: true }) });
    const result = coreOpenApiSchema(CarrierQueryResult.extend({ records }));
    (result.properties as Record<string, { items: Record<string, unknown> }>).records.items = logisticsRecordOpenApiSchema();
    return result;
  }
  if (schema === ExchangeReview) {
    const result = coreOpenApiSchema(ExchangeReview.extend({ original: LogisticsOriginal.omit({ rows: true }) }));
    (result.properties as Record<string, unknown>).original = carrierLogisticsOpenApiSchema(LogisticsOriginal);
    return result;
  }
  if (schema === CARRIER_LOGISTICS_OUTBOUND_SERVICE_HTTP.response)
    return { anyOf: CARRIER_LOGISTICS_OUTBOUND_SERVICE_HTTP.response.options.map(option => coreOpenApiSchema(option)) };
  const response = schema === LogisticsPage ? LogisticsPage : schema === LogisticsOriginal ? LogisticsOriginal : undefined;
  if (!response) return undefined;
  const rows = new z.ZodArray({ ...response.shape.rows._def, type: LogisticsRecord.omit({ values: true }) });
  const result = coreOpenApiSchema(response.extend({ rows }));
  const properties = result.properties as Record<string, { items: Record<string, unknown> }>;
  properties.rows.items = logisticsRecordOpenApiSchema();
  return result;
}

export const carrierLogisticsModule = {
  id: "carrier-logistics",
  createServices: createCarrierLogisticsServices,
  http: MULTIMODAL_CARRIER_LOGISTICS_HTTP,
  serviceHttp: {
    carrierLogisticsOriginalService: { ...CARRIER_LOGISTICS_SERVICE_HTTP, operation: "carrier.logistics.original", version: 1,
      summary: "读取获权原运输操作与准确版本",
      description: "使用原服务身份及连接，逐对象、历史版本和字段复权；仅回读原领域收据，缺依据保持不可用，读取前后复核当前租约。" },
    carrierLogisticsOutboundService: { ...CARRIER_LOGISTICS_OUTBOUND_SERVICE_HTTP, operation: "carrier.logistics.outbound", version: 1,
      summary: "核对获权原出站事件、命令与双方业务结果",
      description: "只发布result投影，沿原事件或命令号读取有界历史及原AsyncJob；不外发、不重试，技术ACK或作业成功不能替代业务终态，当前连接和服务租约即时复核。" }
  },
  // carrier-integrations:read/operate已经由原承运商贡献登记，不重复新增权限。
  permissions: [],
  openApiSchema: carrierLogisticsOpenApiSchema,
  controllers: [CarrierLogisticsController],
  providers: [],
  adminEntry: "admin/integrations/carriers/logistics/index.tsx",
  assets: ["src/integrations/carrier-logistics/nest.ts", "src/integrations/carrier-logistics/module.ts", "src/integrations/carrier-logistics/services.ts"]
} as const satisfies SubdomainModuleContribution<CarrierLogisticsModuleContext, CarrierLogisticsModuleServices, typeof MULTIMODAL_CARRIER_LOGISTICS_HTTP>;
