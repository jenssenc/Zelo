/** 原受理与客户成交是两笔历史事实；读取不产生第二次接单，不判断签署、付款或运输就绪。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { TransportRevision } from "../transport-resources/contracts";
import { OrderSchema } from "./contracts";

export const OrderAcceptanceParams = z.object({ enterpriseId: Id, id: Id }).strict();
export const OrderAcceptanceQuery = z.object({ expectedOrderRevision: TransportRevision }).strict();
export const EnterpriseReceiveReference = z.object({ operationId: Id, receivedAt: z.string().datetime(),
  inquiryId: Id, inquiryRevision: TransportRevision, orderRevision: z.literal(1) }).strict();
export const CustomerAcceptReference = z.object({ operationId: Id, acceptedAt: z.string().datetime(),
  quoteId: Id, quoteRevision: TransportRevision, quoteVersion: TransportRevision, orderRevision: TransportRevision }).strict();
const basis = z.object({ enterpriseId: Id, orderId: Id, orderRevision: TransportRevision, state: OrderSchema.shape.state,
  businessEffect: z.literal("none") }).strict();
export const OrderAcceptanceView = z.discriminatedUnion("status", [
  basis.extend({ status: z.literal("recorded"), stage: z.enum(["awaiting_customer", "already_in_original_flow", "cancelled"]),
    received: EnterpriseReceiveReference, confirmed: CustomerAcceptReference.nullable() }).strict(),
  basis.extend({ status: z.literal("unavailable"), reason: z.enum(["source_not_connected", "receipt_missing", "history_missing"]) }).strict()
]);
export type OrderAcceptanceView = z.infer<typeof OrderAcceptanceView>;
