/** 票据模块入口；原Execution统一审核占用、真实票登记及账簿匹配，无自动开票或模型执行器。 */
import { InvoiceContextRunner } from "./context";
import { InvoiceRegistryService } from "./registry";
import { InvoiceRequestService } from "./requests";
import { InvoiceCorrectionService } from "./corrections";
import { InvoiceCorrectedMatchService } from "./corrected-match";
import { InvoiceCustomerService } from "./customer";
import { InvoiceTranscriptionService } from "./transcriptions";
import { InvoiceBasisService } from "./basis";
import { InvoiceExternalImportService } from "./external-import/service";
import type { InvoiceQuotaReadSources } from "./quota-read";
import type { InvoiceAccess, InvoiceEnterpriseReader, InvoiceExecution, InvoiceSources, InvoiceStore, InvoiceStoredReceipt } from "./ports";
export class MultimodalInvoiceService {
  readonly requests: InvoiceRequestService;
  readonly registry: InvoiceRegistryService;
  readonly corrections: InvoiceCorrectionService;
  readonly correctedMatches: InvoiceCorrectedMatchService;
  readonly customer: InvoiceCustomerService;
  readonly transcriptions: InvoiceTranscriptionService;
  readonly basis: InvoiceBasisService;
  readonly externalImport: InvoiceExternalImportService;
  private readonly runner: InvoiceContextRunner;
  constructor(execution: InvoiceExecution, visible: InvoiceEnterpriseReader, sources: Partial<InvoiceSources> = {}, clock: () => Date = () => new Date(),
    quotaSources: InvoiceQuotaReadSources = {}) {
    this.runner = new InvoiceContextRunner(execution, visible, sources, clock);
    this.basis = new InvoiceBasisService(this.runner);
    this.externalImport = new InvoiceExternalImportService(execution, visible, sources, clock);
    this.corrections = new InvoiceCorrectionService(this.runner);
    this.correctedMatches = new InvoiceCorrectedMatchService(this.runner);
    this.transcriptions = new InvoiceTranscriptionService(this.runner);
    this.requests = new InvoiceRequestService(this.runner, this.corrections, quotaSources); this.registry = new InvoiceRegistryService(this.runner);
    this.customer = new InvoiceCustomerService(this.runner, this.requests, quotaSources);
  }
  assertReceipt(store: InvoiceStore, access: InvoiceAccess, receipt: InvoiceStoredReceipt) { return this.runner.assertReceipt(store, access, receipt); }
}
