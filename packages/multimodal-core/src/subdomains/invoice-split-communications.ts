/** 分票消息参加调用方原仓储和Native；只装配原票族读权与handoff，不创建服务、事务或消息账。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { MultimodalError } from "../contracts";
import type { CommunicationSources, CommunicationStore } from "../communications/ports";
import { createInvoiceSplitAfterSplitIn, createInvoiceSplitCommunicationSource, createInvoiceSplitFamilyReadPort, createInvoiceSplitMessageSource,
  type InvoiceSplitCommunicationBindings } from "../invoice-split-communications";
import type { InvoiceStore } from "../invoices/ports";
import type { InvoiceRequestSplitOptions } from "../invoices/request-splits/ports";
import type { InvoiceRequestSplitService } from "../invoices/request-splits/service";
import { multimodalNative, type MultimodalSqlTransaction } from "../postgres";
import type { MultimodalRepository } from "../service";

type FamilyReader = Pick<InvoiceRequestSplitService, "assertFamilyReadIn">;
type StageIn = (native: MultimodalSqlTransaction, event: CoreEventEnvelope, receiptReference: string) => Promise<void>;

function bindingsFor(store: InvoiceStore | CommunicationStore, version: string,
  reader: InvoiceSplitCommunicationBindings["assertFamilyReadIn"]): InvoiceSplitCommunicationBindings {
  const original = store as MultimodalRepository, native = multimodalNative(original);
  return { version, assertFamilyReadIn: reader,
    nativeIn: value => multimodalNative(value as MultimodalRepository),
    repository(requestedNative, tenantId) {
      // 每次调用只捕获本次原store，不跨请求缓存或按租户另造仓储。
      if (requestedNative !== native || multimodalNative(original) !== native
        || !original.invoiceRequestSplits || original.invoiceRequestSplits.native !== native || original.invoiceRequestSplits.tenantId !== tenantId)
        throw new MultimodalError("denied", "分票消息必须保留调用方同一原仓储、Native及租户");
      return original;
    }
  };
}

export function createInvoiceSplitCommunicationReader(version: string, service: FamilyReader): NonNullable<CommunicationSources["event"]> {
  const reader = createInvoiceSplitFamilyReadPort(service);
  return async (context, event) => {
    await createInvoiceSplitCommunicationSource(bindingsFor(context.store, version, reader.assertFamilyReadIn))(context, event);
  };
}

export function createInvoiceSplitCommunicationMessageSource(version: string, service: FamilyReader): NonNullable<CommunicationSources["messageSource"]> {
  const reader = createInvoiceSplitFamilyReadPort(service);
  return async (context, event) => createInvoiceSplitMessageSource(bindingsFor(context.store, version, reader.assertFamilyReadIn))(context, event);
}

export function createInvoiceSplitCommunicationAfterSplitIn(version: string, service: FamilyReader,
  stageIn: StageIn): InvoiceRequestSplitOptions["afterSplitIn"] {
  const reader = createInvoiceSplitFamilyReadPort(service);
  return async (context, receipt) => {
    await createInvoiceSplitAfterSplitIn({ ...bindingsFor(context.store, version, reader.assertFamilyReadIn), stageIn })(context, receipt);
  };
}
