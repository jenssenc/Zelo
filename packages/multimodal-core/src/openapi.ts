import { RefundChangeApprovalReceipt } from "./settlements/refund-change-approvals/contracts";
import { RevenueStageApprovalReceipt } from "./settlements/revenue-stage-approvals/contracts";
import { ProcurementReceivableReceipt } from "./settlements/procurement-receivables/contracts";
import { AdditionalChargeReceipt } from "./settlements/additional-charge-bases/contracts";
import { AttachmentUploadReceipt, AttachmentUploadLookup } from "./attachments/http";
/** API说明与受控路由使用同一schema；信封沿原平台。 */
import { coreOpenApiSchema, CoreOpenApiContributionSchema, type CoreOpenApiContribution } from "@rental-os/core-contracts";
import { MULTIMODAL_HTTP, multimodalHttpRouteId } from "./http";
import { MULTIMODAL_SUBDOMAIN_MODULES, multimodalSubdomainOpenApiSchema } from "./subdomains/registry";
import { appendSubdomainServiceOpenApi } from "./subdomains/service-openapi";
import { z } from "zod";
import { CarrierReceipt, CarrierBusinessOutcome, CarrierDomainScope, CarrierQueryResult } from "./integrations/carriers/contracts";
import { MULTIMODAL_CARRIERS_SERVICE_HTTP } from "./integrations/carriers/participants";
import { CARRIER_READ_CAPABILITIES, CARRIER_READ_INPUT_SCHEMAS } from "./integrations/carrier-sources/queries";
import { LogisticsQuery } from "./integrations/carrier-logistics/contracts";
import { PaymentIntegrationReceipt } from "./integrations/payments/contracts";
import { MerchantVerificationReceipt, MerchantEvidenceReference, MerchantEvidenceReferences, MerchantEvidenceDownload } from "./integrations/merchant-verification/contracts";
import { BusinessScopes, DateOnly } from "./directory-contracts";
import { OperationReceiptLookup, ReceiptLookup, ReceiptSchema, CarrierConnectionScopePublicReceipt } from "./contracts";
import { QuoteNegotiationReceipt } from "./quote-negotiation/contracts";
import { TransportReceiptSchema } from "./transport-resources/contracts";
import { BillingCalculatedLine, BillingCalculationSchema } from "./billing/contracts";
import { billingOpenApiSchema } from "./billing/openapi";
import { SafetyReceiptSchema } from "./resource-safety/contracts";
import { CommunicationReceipt } from "./communications/contracts";
import { SupportReplyDraftReceipt } from "./communications/support-drafts/contracts";
import { OperationsCaseDraftReceipt } from "./reporting/operations-cases/contracts";
import { benefitsOpenApiSchema } from "./benefits/openapi";
import { ordersOpenApiSchema } from "./orders/openapi";
import { OrdersReceiptSchema } from "./orders/contracts";
import { PlansReceiptSchema } from "./transport-plans/contracts";
import { ProjectPlansReceiptSchema } from "./transport-plans/project-contracts";
import { waybillsOpenApiSchema } from "./waybills/openapi";
import { plansOpenApiSchema } from "./transport-plans/openapi";
import { WaybillReceiptSchema } from "./waybills/contracts";
import { BookingPreviewQuery } from "./waybills/booking-contracts";
import { ContainerReceiptSchema } from "./handovers/containers/contracts";
import { HandoversReceiptSchema, SaveHandover } from "./handovers/contracts";
import { SaveStationStay } from "./handovers/station-contracts";
import { HandoverExecutionReference } from "./handovers/execution-contracts";
import { PublishingReceipt, NotificationContent } from "./communications/publishing/contracts";
import { PortalReceipt, PortalRevision } from "./portal/contracts";
import { MULTIMODAL_PORTAL_PUBLIC_HTTP } from "./portal/http";
import { ProfileReceipt } from "./customer-profile/contracts";
import { profileOpenApiInput, profileOpenApiRefinements } from "./customer-profile/openapi";
import { handoversOpenApiSchema } from "./handovers/openapi";
import { PreviewInvoiceImport } from "./invoices/external-import/contracts";
import { RefundApplicationReceiptView } from "./settlements/refund-applications/contracts";
import { DecideStatementLines, StatementDisputePublicReceipt } from "./settlements/statement-disputes/contracts";
import { PrepaidReceipt } from "./settlements/prepaid-balances/contracts";
import { ExceptionsReceiptSchema } from "./exceptions/contracts";
import { ConfirmDirectCostBasis, DirectCostBasisReceipt } from "./settlements/direct-cost-basis/contracts";
import { ReverseCost } from "./settlements/cost-reversals/contracts";
import { ClaimAccountingReceipt, ConfirmClaimAccounting } from "./settlements/claim-accounting/contracts";
import { chargeAdjustmentOpenApiSchema } from "./settlements/http";
import { TransportEventDraftReceipt } from "./waybills/event-drafts/contracts";

/** 公共转换器不解释任意refine；这里只显式投影本Core已知约束，运行时仍使用原schema完整校验。 */
function multimodalOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const subdomain = multimodalSubdomainOpenApiSchema(schema);
  if (subdomain) return subdomain;
  if (schema === AttachmentUploadReceipt || schema === AttachmentUploadLookup) {
    const value = coreOpenApiSchema(AttachmentUploadReceipt.omit({ uploadHeaders: true }));
    (value.properties as Record<string, unknown>).uploadHeaders = { type: "object", additionalProperties: { type: "string" } };
    return schema === AttachmentUploadLookup ? { anyOf: [value, { type: "null" }] } : value;
  }
  // 预检必须接收未校验的原始行，逐项返回问题；保存仍使用完整票据schema。
  if (schema === PreviewInvoiceImport) return { type: "object", additionalProperties: false, required: ["rows"],
    properties: { rows: { type: "array", minItems: PreviewInvoiceImport.shape.rows._def.minLength!.value,
      maxItems: PreviewInvoiceImport.shape.rows._def.maxLength!.value,
      items: { description: "待逐行校验的原始JSON；错误行返回预检问题，不作为真实票据保存。" } } } };
  // 原正向与逆向接收依据使用各自严格合同；此可选字段仅作显式文档投影。
  if (schema === SaveHandover || schema === SaveStationStay) {
    const value = coreOpenApiSchema(schema === SaveHandover ? SaveHandover.omit({ receiverExecution: true }) : SaveStationStay.omit({ receiverExecution: true }));
    (value.properties as Record<string, unknown>).receiverExecution = { anyOf: HandoverExecutionReference.options.map(option => coreOpenApiSchema(option)) };
    return value;
  }
  const waybills = waybillsOpenApiSchema(schema);
  if (waybills) return waybills;
  const handovers = handoversOpenApiSchema(schema);
  if (handovers) return handovers;
  const billing = billingOpenApiSchema(schema);
  if (billing) return billing;
  const benefits = benefitsOpenApiSchema(schema);
  if (benefits) return benefits;
  const orders = ordersOpenApiSchema(schema);
  if (orders) return orders;
  const plans = plansOpenApiSchema(schema);
  if (plans) return plans;
  const chargeAdjustment = chargeAdjustmentOpenApiSchema(schema);
  if (chargeAdjustment) return chargeAdjustment;
  if (schema === OperationReceiptLookup) {
    const lookup = multimodalOpenApiSchema(ReceiptLookup);
    const recorded = (lookup.oneOf as Array<{ properties: Record<string, unknown> }>)[0];
    recorded.properties.receipt = { anyOf: [multimodalOpenApiSchema(CarrierReceipt), coreOpenApiSchema(PaymentIntegrationReceipt), coreOpenApiSchema(MerchantVerificationReceipt), multimodalOpenApiSchema(ReceiptSchema), coreOpenApiSchema(TransportReceiptSchema), coreOpenApiSchema(SafetyReceiptSchema), coreOpenApiSchema(CommunicationReceipt), coreOpenApiSchema(OrdersReceiptSchema), coreOpenApiSchema(PlansReceiptSchema), coreOpenApiSchema(ProjectPlansReceiptSchema), coreOpenApiSchema(WaybillReceiptSchema), coreOpenApiSchema(HandoversReceiptSchema), coreOpenApiSchema(ContainerReceiptSchema), multimodalOpenApiSchema(ProfileReceipt), multimodalOpenApiSchema(PortalReceipt), multimodalOpenApiSchema(PublishingReceipt), multimodalOpenApiSchema(SupportReplyDraftReceipt), multimodalOpenApiSchema(OperationsCaseDraftReceipt), coreOpenApiSchema(RefundApplicationReceiptView), multimodalOpenApiSchema(PrepaidReceipt), multimodalOpenApiSchema(StatementDisputePublicReceipt), multimodalOpenApiSchema(ExceptionsReceiptSchema), multimodalOpenApiSchema(ClaimAccountingReceipt), multimodalOpenApiSchema(TransportEventDraftReceipt), multimodalOpenApiSchema(CarrierConnectionScopePublicReceipt), multimodalOpenApiSchema(DirectCostBasisReceipt), multimodalOpenApiSchema(ProcurementReceivableReceipt), multimodalOpenApiSchema(AdditionalChargeReceipt), multimodalOpenApiSchema(RefundChangeApprovalReceipt), coreOpenApiSchema(QuoteNegotiationReceipt), multimodalOpenApiSchema(RevenueStageApprovalReceipt)] };
    return lookup;
  }
  const refinements = new Map<z.ZodTypeAny, Record<string, unknown>>([
    [BookingPreviewQuery, { description: "关联干线合同与合同修订必须同时提供或同时省略。", "x-multimodal-paired-fields": ["orderId", "orderRevision"] }],
    [CarrierBusinessOutcome, { description: "业务受理须原对象和受理时间；完成须原记录和完成时间，且不得早于受理。技术ACK不表示业务完成。", "x-multimodal-original-business-result": true }],
    [CarrierDomainScope, { description: "MULTI_DIRECT必须指向原项目及服务份额，范围由原领域对象回读。", "x-multimodal-domain-scope": true }],
    [MerchantEvidenceReference.shape.purposes, { uniqueItems: true }],
    [MerchantEvidenceReferences, { "x-multimodal-unique-by": "fileId", description: "核验材料按原文件ID去重，不能重复引用同一文件。" }],
    [MerchantEvidenceDownload.shape.downloadUrl, { pattern: "^https://", "x-multimodal-no-userinfo-or-fragment": true,
      description: "由原文件ACL签发的HTTPS短时引用，不允许用户名、密码或片段。" }],
    ...profileOpenApiRefinements(),
    [NotificationContent, { description: "validUntil为空或严格晚于validFrom；运行时校验两个完整时间值。", "x-multimodal-end-after-start": true }],
    [BusinessScopes, { uniqueItems: true }], [DateOnly, { format: "date", description: "有效公历日期，格式YYYY-MM-DD" }]
  ]);
  const project = (value: z.ZodTypeAny): z.ZodTypeAny => {
    // 仅移除原HTTP数字字符串归一；公开版本仍沿同一个非负安全整数合同。
    if (value === MULTIMODAL_PORTAL_PUBLIC_HTTP.target.params.shape.revision
      || value === MULTIMODAL_HTTP.portalClientMedia.params.shape.revision) return PortalRevision;
    // 本域指纹只含ASCII十六进制；文档用等价无flags模式，运行时保留原schema。
    if (value === DecideStatementLines.shape.sourceFingerprint || value === ConfirmClaimAccounting.shape.sourceFingerprint
      || value === ConfirmDirectCostBasis.shape.sourceFingerprint || value === ReverseCost.shape.sourceFingerprint)
      return z.string().regex(/^[a-f0-9]{64}$/);
    const profile = profileOpenApiInput(value); if (profile) return profile;
    if (value === BillingCalculatedLine) return BillingCalculatedLine.options[0];
    if (refinements.has(value) && value instanceof z.ZodEffects) return project(value.innerType());
    if (value instanceof z.ZodObject) return value.extend(Object.fromEntries(Object.entries(value.shape)
      .map(([key, child]) => [key, project(child as z.ZodTypeAny)])));
    if (value instanceof z.ZodUnion) return new z.ZodUnion({ ...value._def, options: value.options.map((child: z.ZodTypeAny) => project(child)) });
    if (value instanceof z.ZodArray) return new z.ZodArray({ ...value._def, type: project(value.element) });
    if (value instanceof z.ZodOptional) return new z.ZodOptional({ ...value._def, innerType: project(value.unwrap()) });
    if (value instanceof z.ZodNullable) return new z.ZodNullable({ ...value._def, innerType: project(value.unwrap()) });
    if (value instanceof z.ZodDefault) return new z.ZodDefault({ ...value._def, innerType: project(value._def.innerType) });
    if (value instanceof z.ZodDiscriminatedUnion) {
      const options = value.options.map((option: z.ZodTypeAny) => project(option)) as
        [z.ZodDiscriminatedUnionOption<string>, ...z.ZodDiscriminatedUnionOption<string>[]];
      const result = z.discriminatedUnion(value.discriminator, options);
      return value.description ? result.describe(value.description) : result;
    }
    return value; // 未登记的effect仍交公共转换器报错，不能静默丢失语义。
  };
  const result = coreOpenApiSchema(project(schema));
  const annotate = (value: z.ZodTypeAny, target: Record<string, unknown>) => {
    if (value === BillingCalculatedLine) {
      const line = ((billingOpenApiSchema(BillingCalculationSchema)!.properties as Record<string, unknown>).lines as { items: Record<string, unknown> }).items;
      for (const key of Object.keys(target)) delete target[key]; Object.assign(target, line); return;
    }
    const annotation = refinements.get(value);
    if (annotation) {
      if (value instanceof z.ZodEffects) annotate(value.innerType(), target);
      Object.assign(target, annotation); return;
    }
    if (value instanceof z.ZodOptional || value instanceof z.ZodNullable) { annotate(value.unwrap(), target); return; }
    if (value instanceof z.ZodDefault) { annotate(value._def.innerType, target); return; }
    if (value instanceof z.ZodObject) {
      const properties = target.properties as Record<string, Record<string, unknown>>;
      for (const [key, child] of Object.entries(value.shape)) annotate(child as z.ZodTypeAny, properties[key]);
    } else if (value instanceof z.ZodArray) annotate(value.element, target.items as Record<string, unknown>);
    else if (value instanceof z.ZodUnion) value.options.forEach((option: z.ZodTypeAny, index: number) => annotate(option, (target.anyOf as Array<Record<string, unknown>>)[index]));
    else if (value instanceof z.ZodDiscriminatedUnion) value.options.forEach((option: z.ZodTypeAny, index: number) =>
      annotate(option, (target.oneOf as Array<Record<string, unknown>>)[index]));
  };
  annotate(schema, result); return result;
}
/** 仅归并生成后的复合schema；保留原约束、nullable及业务示例，避免每个收据重复展开全部领域。 */
function sharedSchemas(schemas: CoreOpenApiContribution["schemas"]) {
  const names = new Map<string, string>();
  const share = (schema: Record<string, unknown>): Record<string, unknown> => {
    const result = { ...schema };
    if (schema.properties) result.properties = Object.fromEntries(Object.entries(schema.properties as Record<string, Record<string, unknown>>)
      .map(([name, value]) => [name, share(value)]));
    for (const key of ["items", "additionalProperties", "not"] as const) {
      const value = schema[key];
      if (value && typeof value === "object" && !Array.isArray(value)) result[key] = share(value as Record<string, unknown>);
    }
    for (const key of ["allOf", "anyOf", "oneOf"] as const) {
      const values = schema[key] as Array<Record<string, unknown>> | undefined;
      if (values) result[key] = values.map(share);
    }
    // 只走schema位置，不能将default/example/enum里的业务对象改成文档引用。
    const composite = schema.type === "object" || schema.type === "array" || schema.allOf || schema.anyOf || schema.oneOf || schema.not;
    if (!composite || schema.$ref) return result;
    const identity = JSON.stringify(result);
    let name = names.get(identity);
    if (!name) {
      name = `multimodal.shared.Schema${names.size + 1}`;
      names.set(identity, name); schemas[name] = result;
    }
    return { $ref: `#/components/schemas/${name}` };
  };
  return share;
}
export function createMultimodalOpenApi(): CoreOpenApiContribution {
  const paths: CoreOpenApiContribution["paths"] = {}, schemas: CoreOpenApiContribution["schemas"] = {};
  const share = sharedSchemas(schemas);
  const content = (name: string) => ({ "application/json": { schema: { $ref: `#/components/schemas/${name}` } } });
  for (const [id, route] of Object.entries(MULTIMODAL_HTTP)) {
    const name = `multimodal.${id}`, parameters: unknown[] = [];
    schemas[`${name}.Response`] = { type: "object", required: ["data", "requestId"], properties: {
      data: share(multimodalOpenApiSchema(route.response)), requestId: { type: "string" } } };
    const operation: Record<string, unknown> = { operationId: `multimodal.${multimodalHttpRouteId(id)}`, summary: route.summary, security: [{ bearerAuth: [] }],
      "x-core-permissions": [`multimodal:${route.permission}`], "x-core-audiences": ["audience" in route ? route.audience : "operator"],
      "x-core-purpose": route.purpose, "x-core-starts-new-business": route.startsNewBusiness,
      description: "按登记的原身份受众、Core授权及绑定逐对象复权。政府读取不授予企业经营权；客户仅办理本人获权业务。写入失应答须按原键读取收据。",
      responses: { 200: { description: "当前受权结果或原收据", content: content(`${name}.Response`) },
        400: { description: "输入无效" }, 401: { description: "原会话无效" }, 403: { description: "授权不足" },
        404: { description: "对象不存在或不可见" }, 409: { description: "修订、状态或操作键冲突" },
        500: { description: "结果未知，核对原收据" } } };
    if ("delivery" in route && route.delivery === "host_file_stream") {
      (operation.responses as Record<string, unknown>)["200"] = { description: "当前授权的原冻结文件字节；private, no-store，不重定向对象地址", content: {
        "application/octet-stream": { schema: { type: "string", format: "binary" } } } };
      operation["x-core-delivery"] = "host_file_stream";
      delete schemas[`${name}.Response`];
    }
    if ("body" in route && route.body) { schemas[`${name}.Request`] = share(multimodalOpenApiSchema(route.body));
      operation.requestBody = { required: true, content: content(`${name}.Request`) }; }
    for (const kind of ["params", "query"] as const) {
      const schema = kind === "params" && "params" in route ? route.params : kind === "query" && "query" in route ? route.query : undefined;
      if (!schema) continue;
      const converted = multimodalOpenApiSchema(schema), required = new Set(converted.required as string[] | undefined);
      if (schema === BookingPreviewQuery) {
        operation["x-multimodal-paired-query-fields"] = ["orderId", "orderRevision"];
        operation.description += " 关联干线合同orderId与合同修订orderRevision须同时提供或同时省略。";
      }
      for (const [key, value] of Object.entries(converted.properties as Record<string, unknown>))
        parameters.push({ name: key, in: kind === "params" ? "path" : "query", required: kind === "params" || required.has(key), schema: share(value as Record<string, unknown>) });
    }
    if (parameters.length) operation.parameters = parameters;
    const path = `/api/cores/multimodal/${route.path.replace(/:([a-zA-Z]+)/g, "{$1}")}`;
    paths[path] ??= {}; paths[path][route.method.toLowerCase()] = operation;
  }
  return CoreOpenApiContributionSchema.parse({ paths, schemas });
}

/** 服务凭据路由由公共身份模块挂载，不能混入operator/client的Core HTTP登记。 */
export function createMultimodalServiceOpenApi<T extends { paths: Record<string, Record<string, unknown>> }>(document: T): T {
  const result = structuredClone(document), route = MULTIMODAL_CARRIERS_SERVICE_HTTP.query;
  const channelPath = "cores/multimodal/" + MULTIMODAL_PORTAL_PUBLIC_HTTP.channel.path;
  if (result.paths["/api/" + channelPath]) throw new Error("multimodal_channel_openapi_path_conflict");
  result.paths["/api/" + channelPath] = { get: {
    operationId: "multimodalPublicWebsiteChannel", summary: "读取本站已发布的官网渠道", security: [],
    responses: { "200": { description: "公开配置", content: { "application/json": { schema: { type: "object",
      required: ["data","requestId"], properties: { data: coreOpenApiSchema(MULTIMODAL_PORTAL_PUBLIC_HTTP.channel.response), requestId: { type: "string" } } } } } },
      "400": { description: "不接受查询参数" }, "429": { description: "读取过于频繁" }, "503": { description: "站点不可用" } }
  } };
  if (result.paths[route.path]) throw new Error("multimodal_service_openapi_path_conflict");
  const records = CarrierQueryResult.shape.records, record = records.element, values = record.shape.values;
  // 仅投影本已知Record和null标量；运行时继续使用原严格输出合同。
  const response = coreOpenApiSchema(CarrierQueryResult.omit({ records: true })), item = coreOpenApiSchema(record.omit({ values: true }));
  (item.properties as Record<string, unknown>).values = { type: "object", "x-property-name-schema": coreOpenApiSchema(values.keySchema),
    additionalProperties: { anyOf: values.valueSchema.options.map(value => value instanceof z.ZodNull
      ? { type: "string", nullable: true, enum: [null] } : coreOpenApiSchema(value)) } };
  item.required = [...item.required as string[], "values"];
  (response.properties as Record<string, unknown>).records = { type: "array", items: item, maxItems: records._def.maxLength!.value };
  response.required = [...response.required as string[], "records"];
  const requests = CARRIER_READ_CAPABILITIES.map(value => coreOpenApiSchema(route.body.extend({
    capability: route.body.shape.capability.extend({ id: z.literal(value.operation), version: z.literal(value.version) }),
    payload: CARRIER_READ_INPUT_SCHEMAS[value.operation]
  })));
  for (const mode of ["current", "history"] as const) {
    requests.push(coreOpenApiSchema(route.body.extend({
      capability: route.body.shape.capability.extend({ id: z.literal(`logistics.${mode}.read`), version: z.literal(1) }),
      payload: LogisticsQuery.extend({ mode: z.literal(mode) })
    })));
  }
  result.paths[route.path] = { post: { operationId: "multimodal.service.carrier.query.v1", tags: ["ServiceIdentity"],
    summary: "查询本方合同、项目摘要、订单结果和运输当前或历史记录", security: [{ bearerAuth: [] }], "x-audience": "service",
    description: "须使用原服务身份凭据及所选连接，逐对象、版本和字段复权；不授予企业写操作。",
    parameters: [{ name: "x-zelo-tenant", in: "header", required: true, schema: { type: "string", minLength: 1, maxLength: 191 } }],
    requestBody: { required: true, content: { "application/json": { schema: { oneOf: requests } } } },
    responses: { 201: { description: "原响应信封与当前获权投影", content: { "application/json": { schema: {
      type: "object", required: ["data", "requestId"], properties: { data: response, requestId: { type: "string" } } } } } },
      400: { description: "输入不符合原合同" }, 401: { description: "原服务凭据无效" }, 403: { description: "当前Core、负责人、连接、对象或字段未获权" },
      409: { description: "映射或原版本已变化" }, 503: { description: "正式能力或权益未就绪" } } } };
  return appendSubdomainServiceOpenApi(result, MULTIMODAL_SUBDOMAIN_MODULES);
}
