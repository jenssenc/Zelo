/** 连接两处原结果解析器与正式读者；执行仍沿原授权，源事件收据不混入出站命令结果。 */
import { createCarrierOutboundDomainReader } from "../carrier-outbound-results/original-domain";
import { createCarrierOutboundEventOriginalReader } from "../carrier-outbound-results/event-original";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import type { AutomationIdentityTransaction, AutomationTransaction } from "@rental-os/platform-server/automation";
import type { MultimodalSqlTransaction } from "../../postgres";
import { CarrierReference } from "../carriers/contracts";
import type { CarrierOutboundAuthority } from "../carriers/outbound";
import type { LogisticsAuthority } from "./authority";
import { createCarrierOriginalReceiptContext } from "./outbound-original-context";
import { createCarrierOriginalDispatchLoader } from "./outbound-original-dispatch";
import { createCarrierOriginalPhaseAuthority } from "./outbound-original-phase-load";
import { createCarrierOutboundOriginalResolvers } from "./outbound-original-resolvers";

type OriginalNative = CarrierSourceNative & AutomationTransaction;
type OriginalResolverOptions<Native extends OriginalNative> = Parameters<typeof createCarrierOutboundOriginalResolvers<Native>>[0];
export type CarrierOutboundOriginalReadersOptions<Native extends OriginalNative> =
  Omit<OriginalResolverOptions<Native>, "logistics" | "executeContextIn"> & {
    logistics: LogisticsAuthority<Native>;
    executeContextIn: NonNullable<OriginalResolverOptions<Native>["executeContextIn"]>;
  };

export function createCarrierOutboundOriginalReaders<Native extends OriginalNative>(options: CarrierOutboundOriginalReadersOptions<Native>) {
  if (typeof options.executeContextIn !== "function") return fail("state_conflict", "缺原执行阶段的同 Native 当前主体上下文");
  const resolvers = createCarrierOutboundOriginalResolvers<Native>(options);
  const recoverIn = createCarrierOutboundDomainReader<Native>({ authority: options.logistics, resolveIn: resolvers.resolveCommandIn });
  const executeIn = createCarrierOutboundDomainReader<Native>({ authority: options.logistics, resolveIn: resolvers.resolveExecutionCommandIn });
  const readSourceEventIn = createCarrierOutboundEventOriginalReader<Native>({ authority: options.logistics, resolveIn: resolvers.resolveEventIn });
  return Object.freeze({
    withCurrentAuthority: resolvers.withCurrentAuthority,
    /** 接原 domain.readOriginalIn；原执行与原号恢复分别消费各自读者。 */
    readOriginalIn: resolvers.bindReceiptReads({ executeIn, recoverIn }),
    /** 只在原 read_original_result 回调内调用，保留事件、源操作与出站操作各自的号。 */
    readSourceEventIn
  });
}

type HostNative = CarrierSourceNative & AutomationIdentityTransaction & MultimodalSqlTransaction;
type PhaseAuthority<Native extends HostNative> = Pick<CarrierOutboundAuthority<Native>, "loadIn" | "withCurrentAuthority">;
export type CarrierOutboundOriginalParticipantOptions<Native extends HostNative> = {
  authority: PhaseAuthority<Native>;
  scope: Parameters<typeof createCarrierOriginalReceiptContext<Native>>[0];
  logistics: LogisticsAuthority<Native>;
  commands: NonNullable<OriginalResolverOptions<Native>["commands"]>;
};

/** 宿主先核原权威，再在其 Native 内打开对应的真实委托上下文；只返回原结果读取的装配入口。 */
export function createCarrierOutboundOriginalParticipant<Native extends HostNative>(options: CarrierOutboundOriginalParticipantOptions<Native>) {
  const { authority, scope, logistics, commands } = options;
  if (!commands.length) return fail("state_conflict", "缺少宿主静态核定的原承运动作映射");
  const { delegation } = scope, action = Object.freeze(CarrierReference.parse({ id: delegation.actionId, version: delegation.version }));
  const context = createCarrierOriginalReceiptContext<Native>(scope);
  const withAuthority = authority.withCurrentAuthority.bind(authority);
  const delegated: PhaseAuthority<Native> = {
    withCurrentAuthority(request, stage, work) {
      return withAuthority(request, stage, native => {
        if (stage === "prepare") return work(native);
        if (stage === "execute") return context.executeIn(native, request, work);
        return context.readIn(native, request, work);
      });
    },
    loadIn: authority.loadIn.bind(authority)
  };
  const loadOriginalDispatchIn = createCarrierOriginalDispatchLoader<Native>({ action, invocationContextIn: context.invocationContextIn, logistics });
  const phase = createCarrierOriginalPhaseAuthority<Native>({ authority: delegated, loadOriginalDispatchIn });
  const readers = createCarrierOutboundOriginalReaders<Native>({ authority: phase, logistics, commands,
    contextIn: context.contextIn, executeContextIn: context.executeContextIn });
  return Object.freeze({ action,
    authority: Object.freeze({ withCurrentAuthority: readers.withCurrentAuthority, loadIn: phase.loadIn }),
    readOriginalIn: readers.readOriginalIn,
    /** 独立回读源事件收据；不得交给 domain.readOriginalIn 作为本次出站结果。 */
    readSourceEventIn: readers.readSourceEventIn });
}
