/** 结单明细只参加原事务和当前业务读取；不创建履约、票据或完整义务证明。 */
import type { ExceptionsContext } from "../../exceptions/ports";
import type { MultimodalExceptionsService } from "../../exceptions/service";
import type { InvoiceContextRunner } from "../../invoices/context";
import type { InvoiceAccess, InvoiceStore } from "../../invoices/ports";
import type { InvoiceQuotaReadSources } from "../../invoices/quota-read";
import type { MultimodalOrdersService } from "../../orders/service";
import type { MultimodalAccess } from "../../service";
import type { MultimodalTransportPlansService } from "../../transport-plans/service";
import type { MultimodalWaybillsService } from "../../waybills/service";
import type { BusinessReference, CloseoutDetails } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementAccess, SettlementSources, SettlementStore } from "../ports";

export type CloseoutDetailsContext = ExceptionsContext & {
  store: ExceptionsContext["store"] & SettlementStore & InvoiceStore;
  access: ExceptionsContext["access"] & SettlementAccess & InvoiceAccess & Pick<MultimodalAccess, "revalidate">;
};
export interface CloseoutDetailsOptions<Native extends object> {
  runner: SettlementContextRunner;
  invoiceRunner: InvoiceContextRunner;
  invoiceQuotaSources: InvoiceQuotaReadSources;
  nativeIn(context: Pick<SettlementContext, "store" | "access">): Native;
  contextIn(store: SettlementStore, access: SettlementAccess): CloseoutDetailsContext;
  orders(): Pick<MultimodalOrdersService, "assertReadIn">;
  plans(): Pick<MultimodalTransportPlansService, "assertReadIn">;
  waybills(): Pick<MultimodalWaybillsService, "assertReadIn">;
  exceptions(): Pick<MultimodalExceptionsService, "assertReadIn" | "fulfillmentIn" | "cargo">;
}
export interface CloseoutDetailsParticipant {
  assertReadIn: NonNullable<SettlementSources["closeoutDetailsRead"]>;
  readIn(context: SettlementContext, business: BusinessReference): Promise<{
    details: CloseoutDetails; reasons: string[];
  } | undefined>;
  wrapCloseoutSource(original: SettlementSources["closeout"]): SettlementSources["closeout"];
}
