/** 原Native内的独立分票收据与关系；不创建申请账、执行税务或升级外部只读事务。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { InvoiceAccess, InvoiceExecution, InvoiceStore } from "../ports";
import type { InvoiceContext, InvoiceContextRunner } from "../context";
import type { InvoiceRequestService } from "../requests";
import type { InvoiceQuotaReadSources } from "../quota-read";
import type { StoredInvoiceRequestSplitReceipt } from "./contracts";

export interface InvoiceRequestSplitRepository {
  readonly native: MultimodalSqlTransaction;
  readonly tenantId: string;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredInvoiceRequestSplitReceipt }>;
  parentOperation(enterpriseId: string, parentRequestId: string): Promise<string | undefined>;
  links(enterpriseId: string, operationId: string): Promise<Array<{ childRequestId: string; parentRequestId: string; ordinal: number }>>;
  saveReceipt(receipt: StoredInvoiceRequestSplitReceipt): Promise<void>;
}
export interface InvoiceRequestSplitContext extends InvoiceContext { principal: CorePrincipal }
export interface InvoiceRequestSplitOptions {
  execution: InvoiceExecution;
  runner: InvoiceContextRunner;
  requests: Pick<InvoiceRequestService, "saveIn" | "decideIn">;
  quotaSources: InvoiceQuotaReadSources;
  nativeIn(context: InvoiceRequestSplitContext): MultimodalSqlTransaction;
  repositoryIn(context: InvoiceRequestSplitContext, native: MultimodalSqlTransaction): InvoiceRequestSplitRepository;
  assertWriteIn(context: InvoiceRequestSplitContext, native: MultimodalSqlTransaction, operationId: string): Promise<void>;
  /** 唯一已保存分票结果的同事务领域观察／事件；不能伪造legacy收据、外发或另起事务。 */
  afterSplitIn(context: InvoiceRequestSplitContext, receipt: StoredInvoiceRequestSplitReceipt): Promise<void>;
}
export interface InvoiceRequestSplitJoined { native: MultimodalSqlTransaction; repository: InvoiceRequestSplitRepository }
export type InvoiceRequestSplitAccess = InvoiceAccess;
export type InvoiceRequestSplitStore = InvoiceStore;
