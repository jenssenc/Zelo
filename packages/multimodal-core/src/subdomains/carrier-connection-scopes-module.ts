/** 人工企业范围的根静态贡献；复用宿主装配的唯一服务，公共Webhook仍持有连接、租约和投递账。 */
import { z } from "zod";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { SubdomainModuleContribution } from "./contracts";
import { CarrierConnectionScopesController, type CarrierConnectionScopeModuleServices } from "./carrier-connection-scopes-nest";
import { CARRIER_CONNECTION_SCOPE_HTTP } from "../integrations/carrier-webhook-management/connection-scopes/http";
import { CarrierConnectionScopeSelection, CarrierConnectionScopeRecord, CarrierConnectionScopeState,
  CarrierConnectionScopePreparation, CarrierConnectionScopeMutation, CarrierConnectionScopeReceipt,
  CarrierConnectionScopeLookup } from "../integrations/carrier-webhook-management/connection-scopes/contracts";
import { CarrierConnectionScopePublicReceipt } from "../contracts";

const domain = "integrations/carrier-webhook-management/connection-scopes";
const files = ["contracts", "http", "index", "ports", "sdk", "service", "services", "storage"];
const rootFiles = ["carrier-connection-scopes-receipts", "carrier-connection-scopes-services", "carrier-connection-scopes-nest", "carrier-connection-scopes-module"];
const managementFiles = ["contracts", "ports", "service", "source", "enterprise-scope"];
const enterprises = CarrierConnectionScopeSelection.shape.enterpriseIds.innerType();
const record = CarrierConnectionScopeRecord.extend({ approvals: CarrierConnectionScopeRecord.shape.approvals.innerType() });
const receipt = CarrierConnectionScopeReceipt.omit({ enterpriseId: true });
const nullEnterprise = (value: Record<string, unknown>) => {
  (value.properties as Record<string, unknown>).enterpriseId = { type: "string", nullable: true, enum: [null] };
  value.required = [...((value.required as string[] | undefined) ?? []), "enterpriseId"];
};
const schemas = new Map<z.ZodTypeAny, z.ZodTypeAny>([
  [CARRIER_CONNECTION_SCOPE_HTTP.carrierConnectionScopePrepare.body,
    CARRIER_CONNECTION_SCOPE_HTTP.carrierConnectionScopePrepare.body.extend({ enterpriseIds: enterprises })],
  [CARRIER_CONNECTION_SCOPE_HTTP.carrierConnectionScopeConfirm.body,
    CARRIER_CONNECTION_SCOPE_HTTP.carrierConnectionScopeConfirm.body.extend({ enterpriseIds: enterprises })],
  [CarrierConnectionScopeState, CarrierConnectionScopeState.extend({ record: record.nullable() })],
  [CarrierConnectionScopePreparation, CarrierConnectionScopePreparation.extend({ enterpriseIds: enterprises, current: record.nullable() })],
  [CarrierConnectionScopeMutation, CarrierConnectionScopeMutation.extend({ record, receipt })],
  [CarrierConnectionScopeLookup, z.discriminatedUnion("status", [
    CarrierConnectionScopeLookup.options[0].extend({ receipt }), CarrierConnectionScopeLookup.options[1]
  ])]
]);
export const carrierConnectionScopesModule = {
  id: "carrier-connection-scopes", createServices: (context: CarrierConnectionScopeModuleServices) => context,
  http: CARRIER_CONNECTION_SCOPE_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
    if (schema === CarrierConnectionScopeReceipt || schema === CarrierConnectionScopePublicReceipt) {
      const projectedReceipt = schema === CarrierConnectionScopeReceipt
        ? CarrierConnectionScopeReceipt.omit({ enterpriseId: true })
        : CarrierConnectionScopePublicReceipt.omit({ enterpriseId: true });
      const result = coreOpenApiSchema(projectedReceipt);
      // 公共转换器不支持独立ZodNull；这个域的企业索引始终且仅为null，运行时不允许字符串。
      nullEnterprise(result);
      return result;
    }
    const projected = schemas.get(schema);
    if (!projected) return;
    // 只投影原两类企业集合的已知去重；运行时仍保留原strict及refine，不忽略其他未知约束。
    const result = coreOpenApiSchema(projected), properties = (result.properties ?? {}) as Record<string, Record<string, unknown>>;
    if (properties.enterpriseIds) properties.enterpriseIds.uniqueItems = true;
    const annotateRecord = (value: Record<string, unknown>) => {
      const nested = value.properties as Record<string, Record<string, unknown>> | undefined;
      if (nested?.approvals) nested.approvals["x-multimodal-unique-by"] = "enterpriseId";
      for (const key of ["oneOf", "anyOf"]) for (const option of (value[key] as Record<string, unknown>[] | undefined) ?? []) annotateRecord(option);
    };
    if (properties.record) annotateRecord(properties.record);
    if (properties.current) annotateRecord(properties.current);
    if (schema === CarrierConnectionScopeMutation) nullEnterprise(properties.receipt);
    if (schema === CarrierConnectionScopeLookup) {
      const recorded = (result.oneOf as { properties: Record<string, Record<string, unknown>> }[])[0];
      nullEnterprise(recorded.properties.receipt);
    }
    return result;
  }, controllers: [CarrierConnectionScopesController], providers: [], adminEntry: "admin/integrations/carriers/index.tsx",
  assets: [`src/${domain}/README.md`, `src/${domain}/schema.sql`, `src/${domain}/confirmation.tsx`,
    "src/integrations/carrier-webhook-management/README.md",
    ...managementFiles.flatMap(file => [`src/integrations/carrier-webhook-management/${file}.ts`, `dist/integrations/carrier-webhook-management/${file}.js`, `dist/integrations/carrier-webhook-management/${file}.d.ts`]),
    ...files.flatMap(file => [`src/${domain}/${file}.ts`, `dist/${domain}/${file}.js`, `dist/${domain}/${file}.d.ts`]),
    ...rootFiles.flatMap(file => [`src/subdomains/${file}.ts`, `dist/subdomains/${file}.js`, `dist/subdomains/${file}.d.ts`])]
} as const satisfies SubdomainModuleContribution<CarrierConnectionScopeModuleServices, CarrierConnectionScopeModuleServices, typeof CARRIER_CONNECTION_SCOPE_HTTP>;
