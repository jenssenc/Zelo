/** 将同一物流权威与原MM20来源组合；不创建事务、客服状态或争议/退款事实。 */
import type { CommunicationContext, CommunicationSources } from "../../communications/ports";
import type { CarrierManagementContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { CarrierLogisticsOptions } from "./ports";
import type { createCarrierLogisticsSources } from "./source";
import { createCarrierDelegatedSupportSource } from "./support-sources";
import { createCarrierSupportClosure } from "./support-closure";
import { createCarrierExchangeIntake } from "./intake";

export interface CarrierLogisticsSupportHost<Native extends CarrierSourceNative> {
  sources: CommunicationSources;
  /** 原执行边界提供当前完整权限及同一仓储，不能从客服权限合成运输权限。 */
  joinIn(context: CommunicationContext): Promise<CarrierManagementContext<Native>>;
  joinCommunicationIn(context: CarrierManagementContext<Native>, write: boolean): Promise<CommunicationContext & { native: Native }>;
  /** 原最终MM20实例的唯一创建号读取；原样传给关闭来源，缺源继续待核。 */
  supportCreationIn?: Parameters<typeof createCarrierSupportClosure<Native>>[0]["supportCreationIn"];
  /** 受托责任方原争议/退款权威；未提供时交换核齐也不能关闭工单。 */
  delegatedBusinessClosure?: NonNullable<CommunicationSources["closure"]>;
}
export function createCarrierLogisticsSupportParticipants<Native extends CarrierSourceNative>(options: {
  logistics: CarrierLogisticsOptions<Native>;
  prepared: ReturnType<typeof createCarrierLogisticsSources<Native>>;
  closure: NonNullable<CarrierLogisticsOptions<Native>["closure"]>;
  host: CarrierLogisticsSupportHost<Native>;
}) {
  const { logistics, prepared, closure, host } = options;
  const delegated = createCarrierDelegatedSupportSource({ logistics, sources: host.sources, joinIn: host.joinIn, base: prepared });
  const sources = createCarrierSupportClosure({ sources: delegated.sources, authority: prepared.logisticsAuthority, closure, logistics,
    joinIn: host.joinIn, assertDelegatedBasisIn: delegated.assertBasisIn, supportCreationIn: host.supportCreationIn,
    delegatedBusinessClosure: host.delegatedBusinessClosure });
  const discrepancy = createCarrierExchangeIntake({ sources, closure: sources.closure, joinIn: host.joinCommunicationIn,
    assertDelegatedBasisIn: delegated.assertBasisIn });
  // 普通MM20与差异受理必须消费此同一sources，不能只给受理实例加关闭门槛。
  return { sources, discrepancy, assertBasisIn: delegated.assertBasisIn };
}
