/** 子域复用原请求保存／审批实现和同Native来源；没有第二执行器，写围栏只接受本次真实人工分票。 */
import { MultimodalError } from "../../contracts";
import { multimodalNative, type MultimodalSqlTransaction } from "../../postgres";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import { InvoiceContextRunner, type InvoiceContext } from "../context";
import { InvoiceCorrectionService } from "../corrections";
import { InvoiceRequestService } from "../requests";
import type { InvoiceEnterpriseReader, InvoiceExecution, InvoiceSources } from "../ports";
import type { InvoiceQuotaReadSources } from "../quota-read";
import type { InvoiceRequestSplitContext, InvoiceRequestSplitOptions, InvoiceRequestSplitRepository } from "./ports";
import { InvoiceRequestSplitService } from "./service";
import { createInvoiceSplitRedObservation } from "./red-observer";

export interface InvoiceRequestSplitModuleContext {
  execution: MultimodalExecution;
  visibleEnterprise: InvoiceEnterpriseReader;
  invoiceSources: Partial<InvoiceSources>;
  quotaSources: InvoiceQuotaReadSources;
  clock?: () => Date;
  afterSplitIn: InvoiceRequestSplitOptions["afterSplitIn"];
}
export interface InvoiceRequestSplitModuleServices { invoiceRequestSplits: InvoiceRequestSplitService }
export function createInvoiceRequestSplitServices(options: InvoiceRequestSplitModuleContext): InvoiceRequestSplitModuleServices {
  if (typeof options.afterSplitIn !== "function") throw new MultimodalError("state_conflict", "分票原结果的同事务领域观察尚未装配");
  const writes = new WeakMap<object, { principal: CorePrincipal; permission: string; write: boolean; operationId?: string }>();
  const execution: InvoiceExecution = { run(request, work) {
    return options.execution.run(request, async (store, access) => {
      if (writes.has(store)) throw new MultimodalError("state_conflict", "分票办理不能重入原事务");
      writes.set(store, { principal: request.principal, permission: request.permission, write: request.write === true });
      try { return await work(store, access); } finally { writes.delete(store); }
    });
  } };
  const clock = options.clock ?? (() => new Date());
  const runner = new InvoiceContextRunner(execution, options.visibleEnterprise, options.invoiceSources, clock),
    requests = new InvoiceRequestService(runner, new InvoiceCorrectionService(runner), options.quotaSources);
  const nativeIn = (context: InvoiceContext) => multimodalNative(context.store as MultimodalRepository);
  const assertWriteIn = async (context: InvoiceRequestSplitContext, native: MultimodalSqlTransaction, operationId: string) => {
    const origin = writes.get(context.store), principal = context.principal;
    if (!origin?.write || origin.permission !== "invoices:review" || origin.principal.audience !== "operator" || principal.audience !== "operator"
      || origin.principal.tenantId !== principal.tenantId || origin.principal.subjectId !== principal.subjectId
      || native !== nativeIn(context) || origin.operationId && origin.operationId !== operationId)
      throw new MultimodalError("denied", "分票缺少原人工操作、当前写权或同Native围栏");
    origin.operationId = operationId;
  };
  const observeRedIn = createInvoiceSplitRedObservation({ execution, visible: options.visibleEnterprise, sources: options.invoiceSources, clock, nativeIn,
    async assertActiveIn(context, native, receipt) {
      const origin = writes.get(context.store);
      if (!origin?.write || origin.operationId !== receipt.operationId) throw new MultimodalError("denied", "原收据读取不能启动分票财务观察");
      await assertWriteIn(context, native, receipt.operationId);
      await runner.authorize(context, "invoices:prepare", true); await runner.authorize(context, "invoices:review", true);
    } });
  const invoiceRequestSplits = new InvoiceRequestSplitService({ execution, runner, requests, quotaSources: options.quotaSources,
    nativeIn,
    repositoryIn(context, native) {
      const store = context.store as typeof context.store & { invoiceRequestSplits?: InvoiceRequestSplitRepository };
      if (native !== multimodalNative(context.store as MultimodalRepository) || !store.invoiceRequestSplits)
        throw new MultimodalError("state_conflict", "原Native分票独立仓储尚未登记");
      return store.invoiceRequestSplits;
    }, assertWriteIn, async afterSplitIn(context, receipt) {
      await observeRedIn(context, receipt); await options.afterSplitIn(context, receipt);
    } });
  return { invoiceRequestSplits };
}
