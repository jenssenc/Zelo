/** 分票实际独立收据参加原红冲观察；私有写围栏与同Native复核原号，不伪造legacy收据或执行税务。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { InvoiceContext } from "../context";
import type { InvoiceEnterpriseReader, InvoiceExecution, InvoiceSources } from "../ports";
import { confirmedSalesChargeIds } from "../red-correction-tasks/changes";
import type { InvoiceRedTaskRepository } from "../red-correction-tasks/ports";
import { InvoiceRedCorrectionTaskService } from "../red-correction-tasks/service";
import { assertStoredInvoiceRequestSplit } from "./integrity";
import type { StoredInvoiceRequestSplitReceipt } from "./contracts";
import type { InvoiceRequestSplitContext, InvoiceRequestSplitOptions, InvoiceRequestSplitRepository } from "./ports";

export interface InvoiceSplitRedObservationOptions {
  execution: InvoiceExecution;
  visible: InvoiceEnterpriseReader;
  sources: Partial<InvoiceSources>;
  clock: () => Date;
  nativeIn(context: InvoiceContext): MultimodalSqlTransaction;
  /** 只能由原分票工厂的活动write/operationId围栏确认，原收据读取不建立此围栏。 */
  assertActiveIn(context: InvoiceRequestSplitContext, native: MultimodalSqlTransaction, receipt: StoredInvoiceRequestSplitReceipt): Promise<void>;
}
type Active = { context: InvoiceRequestSplitContext; native: MultimodalSqlTransaction;
  receipt: StoredInvoiceRequestSplitReceipt; resultFingerprint: string; chargeIds: ReadonlySet<string> };

export function createInvoiceSplitRedObservation(options: InvoiceSplitRedObservationOptions): InvoiceRequestSplitOptions["afterSplitIn"] {
  const active = new WeakMap<InvoiceContext, Active>();
  const repositories = (context: InvoiceContext, native: MultimodalSqlTransaction) => {
    const store = context.store as typeof context.store & { invoiceRedTasks?: InvoiceRedTaskRepository; invoiceRequestSplits?: InvoiceRequestSplitRepository };
    if (!native || "$transaction" in native || native !== options.nativeIn(context) || !store.invoiceRedTasks || !store.invoiceRequestSplits
      || store.invoiceRequestSplits.native !== native || store.invoiceRequestSplits.tenantId !== context.access.tenantId)
      throw new MultimodalError("denied", "分票红冲观察缺少原同Native的待办及独立收据仓储");
    return { native, tenantId: context.access.tenantId, store, tasks: store.invoiceRedTasks, splits: store.invoiceRequestSplits };
  };
  const assertStored = async (context: InvoiceContext, native: MultimodalSqlTransaction, origin: Active) => {
    if (origin.context !== context || origin.native !== native || context.write !== true || context.access.supervisionRead || context.access.operationsRead
      || origin.receipt.actorId !== context.access.userId || origin.receipt.enterpriseId !== context.enterprise.id
      || origin.receipt.tenantId !== context.access.tenantId || context.access.principal?.audience !== "operator"
      || context.access.principal.subjectId !== context.access.userId || context.access.principal.tenantId !== context.access.tenantId)
      throw new MultimodalError("denied", "分票红冲观察没有当前原办理人、企业或写入范围");
    await options.assertActiveIn(origin.context, native, origin.receipt);
    const original = await repositories(context, native).splits.operation(origin.receipt.operationId);
    if (original.status !== "recorded") throw new MultimodalError("operation_conflict", "分票红冲观察没有已保存的独立原收据");
    const stored = assertStoredInvoiceRequestSplit(original.receipt);
    if (stored.operationId !== origin.receipt.operationId || stored.actorId !== context.access.userId
      || stored.enterpriseId !== context.enterprise.id || stored.tenantId !== context.access.tenantId
      || stored.fingerprint !== origin.receipt.fingerprint || requestFingerprint(stored) !== origin.resultFingerprint)
      throw new MultimodalError("operation_conflict", "分票红冲观察与本次原号、办理人或不可变结果不一致");
  };
  const redTasks = new InvoiceRedCorrectionTaskService<MultimodalSqlTransaction>({ execution: options.execution, visible: options.visible,
    sources: options.sources, clock: options.clock, nativeIn: options.nativeIn,
    repositoriesIn: async (context, native) => repositories(context, native),
    async assertOriginIn(context, native, origin) {
      const current = active.get(context);
      if (!current || current.receipt.operationId !== origin.operationId || !current.chargeIds.has(origin.chargeId))
        throw new MultimodalError("denied", "原红冲观察不能借分票查看其他费用或重放原动作");
      await assertStored(context, native, current);
    } });
  return async (context, input) => {
    if (active.has(context)) throw new MultimodalError("state_conflict", "同一分票红冲观察不能重入");
    const receipt = assertStoredInvoiceRequestSplit(input), native = options.nativeIn(context);
    await options.assertActiveIn(context, native, receipt);
    const selected = await confirmedSalesChargeIds(context, options.sources, receipt.original.lines.map(line => line.chargeId));
    const origin: Active = { context, native, receipt, resultFingerprint: requestFingerprint(receipt), chargeIds: new Set(selected) };
    await assertStored(context, native, origin);
    active.set(context, origin);
    try {
      for (const chargeId of selected) await redTasks.observeIn(context, chargeId, receipt.operationId);
      await assertStored(context, native, origin);
    } finally { active.delete(context); }
  };
}
