/** 短信服务只消费根已创建的消息权威与真实宿主窄口；全部业务来源取得同一Native，缺运行或固定围栏不发送。 */
import { multimodalNative, type MultimodalSqlTransaction } from "../../postgres";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import { createPublicSmsTransport } from "./platform";
import type { PublicSmsRuntime, SmsAuthority, SmsConfigurationFence, SmsContext, SmsSecrets, SmsSources } from "./ports";
import { MultimodalSmsService } from "./service";
import { createMessageSmsSources } from "./sources";

type WithNative<Method> = Method extends (...args: infer Args) => infer Result
  ? (native: MultimodalSqlTransaction, ...args: Args) => Result : never;
export type SmsDeliveryHostSources = {
  [Key in keyof Omit<SmsSources, "recipientsIn">]: WithNative<SmsSources[Key]>;
};
export interface SmsDeliveryHost {
  readonly sources: SmsDeliveryHostSources;
  readonly secrets: SmsSecrets;
  readonly runtime?: PublicSmsRuntime;
  readonly configurationFence?: SmsConfigurationFence;
}
export function createSmsDeliveryServices(input: {
  execution: MultimodalExecution; authority: SmsAuthority; host?: SmsDeliveryHost; clock: () => Date;
}): { smsDelivery: MultimodalSmsService | undefined } {
  const host = input.host;
  if (!host) return { smsDelivery: undefined };
  // 仓储必须是原执行器登记的实例；不能从宿主返回值或客户端字段补一个事务句柄。
  const native = (context: SmsContext) => multimodalNative(context.store as MultimodalRepository);
  const sources = createMessageSmsSources({
    assertObserverIn: (context, event) => host.sources.assertObserverIn(native(context), context, event),
    assertSenderIn: (context, event) => host.sources.assertSenderIn(native(context), context, event),
    recipientIn: (context, event, recipient, purpose) => host.sources.recipientIn(native(context), context, event, recipient, purpose),
    resolveIn: (context, event, recipient) => host.sources.resolveIn(native(context), context, event, recipient),
    reserveIn: (context, binding) => host.sources.reserveIn(native(context), context, binding)
  });
  return { smsDelivery: new MultimodalSmsService(input.execution, input.authority, sources, host.secrets,
    createPublicSmsTransport(host.runtime, host.configurationFence), input.clock) };
}
