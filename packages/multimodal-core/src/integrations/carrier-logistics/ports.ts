/** 只连接原Native、原仓储及MM20唯一生产者；本模块没有业务写库、调度或外部请求。 */
import type { CarrierSourceNative, CarrierSourceOptions, CarrierSourceRepositories } from "../carrier-sources/ports";
import type { CarrierContext, CarrierManagementContext } from "../carriers/ports";
import type { TransportPlansRepository } from "../../transport-plans/ports";
import type { WaybillsRepository } from "../../waybills/ports";
import type { HandoversRepository } from "../../handovers/ports";
import type { ContainersRepository } from "../../handovers/containers/ports";
import type { CommunicationReceipt } from "../../communications/contracts";
import type { ExchangeIntake, ExchangeReview, LogisticsAnchor } from "./contracts";
import type { z } from "zod";
/** 仅由当前合同/委托权威生成，客服来源不依赖对外获权字段是否包含order_id。 */
export interface ExchangeIntakeBasis {
  anchor: LogisticsAnchor;
  source: { kind: "order" | "service"; id: string };
}
export interface LogisticsRepositories<Native> extends CarrierSourceRepositories<Native> {
  plans: Pick<TransportPlansRepository, "get" | "version" | "operation" | "page" | "projects">;
  /** 关联范围由同Native有界索引读取，内容及当前修订回到原version/get复核。 */
  waybills: Pick<WaybillsRepository, "get" | "version" | "operation">;
  handovers: Pick<HandoversRepository, "get" | "version" | "operation">;
  containers: Pick<ContainersRepository, "get" | "version" | "operation">;
}
export interface CarrierLogisticsOptions<Native extends CarrierSourceNative> extends CarrierSourceOptions<Native> {
  repositoriesIn(context: CarrierContext<Native>): Promise<LogisticsRepositories<Native>>;
  /** 读取原出站权威已经持久的远端和本地收据；缺失则保留unavailable，不调用厂商。 */
  outboundResultIn?(context: CarrierContext<Native>, outbox: import("../carriers/contracts").CarrierOutbox, operationId: string): Promise<import("./outbound-evidence").PersistedOutboundResult | undefined>;
  /** 原作业结果引用尚未写回时，只从同一持久出站/执行绑定找回原号，不能猜号或重发。 */
  outboundResultForIn?(context: CarrierContext<Native>, outbox: import("../carriers/contracts").CarrierOutbox): Promise<import("./outbound-evidence").PersistedOutboundResult | undefined>;
  /** 尚无观察或作业结果时，从发送前原请求读取准确原号；不代表已发送或业务成功。 */
  outboundRequestIn?(context: CarrierContext<Native>, outbox: import("../carriers/contracts").CarrierOutbox): Promise<import("../carrier-outbound-results/contracts").PreparedOutboundEvent | undefined>;
  /** 命令历史枚举原准备请求及旧结果；未接入或源缺失不能作为完整空窗口。 */
  commandResultsIn?(context: CarrierContext<Native>, connectionId: string, from: string, cutoffAt: string): Promise<import("../carrier-outbound-results/contracts").OutboundCommandWindow>;
  commandResultIn?(context: CarrierContext<Native>, connectionId: string, operationId: string): Promise<import("../carrier-outbound-results/contracts").OutboundCommandResult | undefined>;
  /** 关闭核原事件及其直接后继的原命令；缺源不能把未决命令当成空集合。 */
  commandResultsForEventIn?(context: CarrierContext<Native>, connectionId: string, eventId: string, cutoffAt: string): Promise<import("../carrier-outbound-results/contracts").OutboundCommandWindow>;
  closure?: {
    readIn(context: CarrierContext<Native>, connection: import("../carriers/contracts").CarrierConnection, userId: string,
      query: import("zod").infer<typeof import("./closure-contracts").ExchangeClosureRequest>): Promise<import("./closure-contracts").ExchangeClosure>;
  };
  /** 原MM20须核材料释放和责任、保存工单/事件/唯一收据。不得把普通createSupport另开事务冒充同Native。 */
  discrepancy?: {
    readinessIn(context: CarrierManagementContext<Native>, enterpriseId: string, basis: ExchangeIntakeBasis): Promise<"available" | "not_connected">;
    acceptIn(context: CarrierManagementContext<Native>, input: z.infer<typeof ExchangeIntake>, review: ExchangeReview, basis: ExchangeIntakeBasis): Promise<CommunicationReceipt>;
    originalIn(context: CarrierManagementContext<Native>, operationId: string): Promise<CommunicationReceipt | undefined>;
  };
}
export async function logisticsRepositoriesIn<Native extends CarrierSourceNative>(options: CarrierLogisticsOptions<Native>, context: CarrierContext<Native>) {
  const source = await options.repositoriesIn(context);
  if (!context.native || "$transaction" in context.native || source.native !== context.native || source.tenantId !== context.tenantId) throw new Error("carrier_logistics_requires_original_native");
  return source;
}
