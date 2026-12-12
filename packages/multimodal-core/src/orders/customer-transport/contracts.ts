/** 货主本合同的计划、运单进度及可选唯一项目余额；不投影企业保管明细或采购资料。 */
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import { TransportMode, TransportRevision } from "../../transport-resources/contracts";
import type { Waybill } from "../../waybills/contracts";
import { CargoBalance } from "../../transport-plans/contracts";

const At = z.string().datetime(), title = z.string().min(1).max(160);
export const CustomerTransportOrderParams = z.object({ id: Id }).strict();
export const CustomerTransportQuery = z.object({ expectedOrderRevision: TransportRevision,
  // 明确请求原项目实物；旧合同与未装配来源不能填零或借当前企业读取。
  expectedProjectRevision: TransportRevision.optional(),
  offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(50).default(20) }).strict();
const Segment = z.object({ id: Id, title, mode: TransportMode, departureFrom: At, departureUntil: At, arrivalUntil: At }).strict();
const progressStates = ["planned", "loaded", "departed", "arrived", "handover", "completed", "cancelled"] as const satisfies readonly Waybill["state"][];
const WaybillProgress = z.object({ id: Id, number: title, state: z.enum(progressStates), planId: Id, planVersion: TransportRevision,
  segmentId: Id, segmentTitle: title, mode: TransportMode, loadedAt: At.nullable(), departedAt: At.nullable(), arrivedAt: At.nullable() }).strict();
/** 仅原货主项目的唯一余额，不暴露企业位置、经办人或采购资料。 */
export const CustomerProjectCargo = z.object({ projectId: Id, projectRevision: TransportRevision,
  balances: z.array(CargoBalance).min(1).max(100), quantityBasis: z.literal("original_project_physical_ledger") }).strict();
export type CustomerProjectCargo = z.infer<typeof CustomerProjectCargo>;
export const CustomerTransportProgress = z.object({ orderId: Id, orderRevision: TransportRevision,
  currentPlan: z.object({ id: Id, version: TransportRevision, segments: z.array(Segment).min(1).max(100) }).strict().nullable(),
  waybills: z.array(WaybillProgress).max(50), totalWaybills: z.number().int().nonnegative(), projectCargo: CustomerProjectCargo.optional() }).strict();
export type CustomerTransportProgress = z.infer<typeof CustomerTransportProgress>;
