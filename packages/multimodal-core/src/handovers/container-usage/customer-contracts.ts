/** 本合同实际装箱与已接受条款所允许的用箱资料；不返回箱主内部经办、金额、其他合同或轨迹。 */
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import { ContractContainerReturnTerm } from "../../orders/contracts";
import { TransportRevision } from "../../transport-resources/contracts";
import { ContainerSchema } from "../container-contracts";
import { ContainerCondition, ContainerUsageState } from "./contracts";

const At = z.string().datetime();
const Fact = z.object({ occurredAt: At, condition: ContainerCondition }).strict();
export const CustomerContainerUsageRow = z.object({ id: Id, revision: TransportRevision, state: ContainerUsageState,
  box: ContainerSchema.pick({ registry: true, identifier: true, containerType: true }).strict(), term: ContractContainerReturnTerm,
  returnStation: z.string().trim().min(1).max(160), issued: Fact, dueAt: At, freeUntil: At.nullable(), presentation: Fact.nullable(),
  decision: Fact.extend({ result: z.enum(["receive", "reject"]) }).strict().nullable() }).strict();
export type CustomerContainerUsageRow = z.infer<typeof CustomerContainerUsageRow>;
export const CustomerContainerUsage = z.object({ orderId: Id, orderRevision: TransportRevision,
  delivery: z.enum(["not_confirmed", "partially_delivered", "delivered"]),
  status: z.enum(["not_agreed", "awaiting_original_records", "available"]), rows: z.array(CustomerContainerUsageRow) }).strict();
export type CustomerContainerUsage = z.infer<typeof CustomerContainerUsage>;
