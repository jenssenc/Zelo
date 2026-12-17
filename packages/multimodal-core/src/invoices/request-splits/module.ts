/** 分票子域贡献；根只组合原执行器、来源、独立收据、领域观察及资产，不复制业务判定。 */
import { z } from "zod";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { InvoiceDisputeQuotaSchema } from "../quota-read-contracts";
import { CommitInvoiceRequestSplit, PrepareInvoiceRequestSplit, InvoiceSplitParts, InvoiceRequestSplitPreparation, StoredInvoiceRequestSplitReceipt } from "./contracts";
import { INVOICE_REQUEST_SPLIT_HTTP } from "./http";
import { INVOICE_REQUEST_SPLIT_SERVICE, InvoiceRequestSplitController } from "./nest";
import { createInvoiceRequestSplitServices, type InvoiceRequestSplitModuleContext, type InvoiceRequestSplitModuleServices } from "./services";

const files = ["contracts", "http", "index", "integrity", "module", "mysql", "nest", "operations", "ports", "selection", "service", "services", "client", "red-observer"];
export const invoiceRequestSplitModule = {
  id: "finance-invoice-request-splits", createServices: createInvoiceRequestSplitServices,
  http: INVOICE_REQUEST_SPLIT_HTTP as typeof INVOICE_REQUEST_SPLIT_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema(schema) {
    // 公开文档沿原字段合同投影；跨子申请的200行约束仍由原运行时refine执行。
    const fingerprint = z.string().regex(/^[a-f0-9]{64}$/), parts = InvoiceSplitParts.innerType();
    const originalQuotas = InvoiceRequestSplitPreparation.shape.quotas,
      quotaLine = originalQuotas.element.extend({ dispute: InvoiceDisputeQuotaSchema.extend({ sourceFingerprint: fingerprint }) }),
      quotas = new z.ZodArray({ ...originalQuotas._def, type: quotaLine });
    const projected = schema === PrepareInvoiceRequestSplit ? PrepareInvoiceRequestSplit.extend({ parts })
      : schema === CommitInvoiceRequestSplit ? CommitInvoiceRequestSplit.extend({ parts, sourceFingerprint: fingerprint })
      : schema === InvoiceRequestSplitPreparation ? InvoiceRequestSplitPreparation.extend({ parts, sourceFingerprint: fingerprint, quotas }) : undefined;
    if (projected) {
      const result = coreOpenApiSchema(projected), properties = result.properties as Record<string, Record<string, unknown>>;
      Object.assign(properties.parts, { description: "所有子申请的费用分摊行合计最多200行，服务端逐费用核对价税守恒。",
        "x-multimodal-total-lines-maximum": 200 });
      return result;
    }
    if ([CommitInvoiceRequestSplit.shape.sourceFingerprint, InvoiceRequestSplitPreparation.shape.sourceFingerprint,
      StoredInvoiceRequestSplitReceipt.shape.fingerprint, InvoiceDisputeQuotaSchema.shape.sourceFingerprint].some(value => value === schema))
      return { type: "string", pattern: "^[a-f0-9]{64}$" };
    return undefined;
  }, controllers: [InvoiceRequestSplitController], providers: [{ provide: INVOICE_REQUEST_SPLIT_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: InvoiceRequestSplitModuleServices) {
      if (!service.invoiceRequestSplits) throw new Error("原企业服务尚未装配分票子域"); return service.invoiceRequestSplits;
    } }], adminEntry: "admin/invoices/request-splits.tsx",
  assets: ["admin/invoices/request-splits.tsx", "src/invoices/request-splits/README.md", "src/invoices/request-splits/schema.sql",
    ...files.flatMap(name => [`src/invoices/request-splits/${name}.ts`, `dist/invoices/request-splits/${name}.js`, `dist/invoices/request-splits/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<InvoiceRequestSplitModuleContext, InvoiceRequestSplitModuleServices, typeof INVOICE_REQUEST_SPLIT_HTTP>;
