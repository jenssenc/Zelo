/** 同一原委托组合出站准备、原领域收据及持久结果参加者；宿主仍提供真实写入权威和静态适配器。 */
import type { AutomationIdentityTransaction } from "@rental-os/platform-server/automation";
import type { MultimodalSqlTransaction } from "../../postgres";
import { createCarrierOutboundAssembly, type CarrierOutboundAssembly, type CarrierOutboundAssemblyOptions } from "../carrier-outbound-results/assembly";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import { createCarrierOutboundOriginalParticipant, type CarrierOutboundOriginalParticipantOptions } from "./outbound-original-readers";

type OriginalNative = CarrierSourceNative & AutomationIdentityTransaction & MultimodalSqlTransaction;
type OriginalParticipant<Native extends OriginalNative> = ReturnType<typeof createCarrierOutboundOriginalParticipant<Native>>;
export type CarrierOutboundOriginalAssemblyOptions<Native extends OriginalNative> =
  Omit<CarrierOutboundAssemblyOptions<Native>, "actionId" | "version" | "domain"> &
  Omit<CarrierOutboundOriginalParticipantOptions<Native>, "authority"> & {
    /** 原领域执行必须加入本次 Native；原结果读取由同一委托参加者提供，不能用观察生产者替代领域。 */
    domain: Pick<CarrierOutboundAssemblyOptions<Native>["domain"], "applyResultIn">;
  };
export interface CarrierOutboundOriginalAssembly<Native extends OriginalNative> extends CarrierOutboundAssembly<Native> {
  /** 独立源事件收据，只在本实例原号授权回调内读取；不作为本次出站业务结果。 */
  readonly readSourceEventIn: OriginalParticipant<Native>["readSourceEventIn"];
}

export function createCarrierOutboundOriginalAssembly<Native extends OriginalNative>(
  options: CarrierOutboundOriginalAssemblyOptions<Native>
): CarrierOutboundOriginalAssembly<Native> {
  if (!options?.authority || !options.scope || !options.logistics || !options.domain
    || !Array.isArray(options.commands) || !options.commands.length || !Array.isArray(options.adapters) || !options.adapters.length
    || [options.authority.withCurrentAuthority, options.authority.loadIn, options.authority.applyResultIn,
      options.domain.applyResultIn, options.joinIn].some(value => typeof value !== "function")
    || options.authority.recordPreparedIn != null && typeof options.authority.recordPreparedIn !== "function"
    || options.repositoryIn != null && typeof options.repositoryIn !== "function")
    return fail("state_conflict", "缺少原承运委托、领域写入、同Native来源或静态适配器");

  const original = createCarrierOutboundOriginalParticipant<Native>(options);
  const assembly = createCarrierOutboundAssembly<Native>({
    actionId: original.action.id, version: original.action.version,
    authority: {
      withCurrentAuthority: original.authority.withCurrentAuthority, loadIn: original.authority.loadIn,
      applyResultIn: options.authority.applyResultIn,
      ...(options.authority.recordPreparedIn ? { recordPreparedIn: options.authority.recordPreparedIn.bind(options.authority) } : {})
    },
    joinIn: options.joinIn.bind(options), repositoryIn: options.repositoryIn?.bind(options), adapters: options.adapters,
    domain: options.domain
  }, original.readOriginalIn);
  // action、查询及保留参加者保持成组工厂的同一实例，installationGaps仍由宿主实际登记集合核定。
  return Object.freeze({ ...assembly, readSourceEventIn: original.readSourceEventIn });
}
