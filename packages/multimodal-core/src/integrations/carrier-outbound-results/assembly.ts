/** 成组组合原出站动作、请求、结果读取及保留参加者；不创建权威、业务替身、规则、worker或发送器。 */
import type { CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import type { AutomationEventRetention, AutomationExecutionRetention, AutomationTransaction } from "@rental-os/platform-server/automation";
import { createCarrierAutomationParticipant, type CarrierOutboundAuthority, type CarrierVendorAdapter } from "../carriers/outbound";
import { fail } from "../carriers/rules";
import type { OutboundResultOptions } from "./ports";
import { createCarrierOutboundResults } from "./service";

type Producer<Native extends AutomationTransaction> = ReturnType<typeof createCarrierOutboundResults<Native>>;
const logisticsKeys = ["outboundResultIn", "outboundResultForIn", "outboundRequestIn", "commandResultsIn", "commandResultIn", "commandResultsForEventIn"] as const;
const recoveryKeys = ["commandRequestIn", "eventRequestIn"] as const;
// 仅识别本工厂返回的直接写入函数，防止把观察生产者当作原领域而递归办理；不代替宿主核定真实领域。
const composedWriters = new WeakSet<object>();

export type CarrierOutboundLogisticsReaders<Native extends AutomationTransaction> = Readonly<Pick<Producer<Native>, typeof logisticsKeys[number]>>;
export type CarrierOutboundRecoveryReaders<Native extends AutomationTransaction> = Readonly<Pick<Producer<Native>, typeof recoveryKeys[number]>>;
export type CarrierOutboundAssemblyOptions<Native extends AutomationTransaction> = Readonly<OutboundResultOptions<Native>> & {
  readonly authority: CarrierOutboundAuthority<Native>;
  readonly adapters: readonly CarrierVendorAdapter[];
};
/** 宿主从实际注册集合和消费入口回读这些引用；传入一份计划不能证明已安装或业务已完成。 */
export interface CarrierOutboundAssemblyInstallation<Native extends AutomationTransaction> {
  actions?: readonly CoreAutomationActionParticipant<Native>[];
  logistics?: Partial<CarrierOutboundLogisticsReaders<Native>>;
  recovery?: Partial<CarrierOutboundRecoveryReaders<Native>>;
  eventRetentions?: readonly AutomationEventRetention<Native>[];
  executionRetentions?: readonly AutomationExecutionRetention<Native>[];
}
export type CarrierOutboundAssemblyGap = "automation.action" | "automation.eventRetention" | "automation.executionRetention"
  | `logistics.${typeof logisticsKeys[number]}` | `recovery.${typeof recoveryKeys[number]}`;
export interface CarrierOutboundAssembly<Native extends AutomationTransaction> {
  readonly actionId: string;
  readonly version: number;
  readonly authority: Readonly<CarrierOutboundAuthority<Native>>;
  readonly action: Readonly<CoreAutomationActionParticipant<Native>>;
  readonly logistics: CarrierOutboundLogisticsReaders<Native>;
  readonly recovery: CarrierOutboundRecoveryReaders<Native>;
  readonly eventRetention: Readonly<AutomationEventRetention<Native>>;
  readonly executionRetention: Readonly<AutomationExecutionRetention<Native>>;
  installationGaps(installed: CarrierOutboundAssemblyInstallation<Native>): readonly CarrierOutboundAssemblyGap[];
}

type AssemblyWriterOptions<Native extends AutomationTransaction> = Omit<CarrierOutboundAssemblyOptions<Native>, "domain"> & {
  domain: Pick<OutboundResultOptions<Native>["domain"], "applyResultIn"> & Partial<Pick<OutboundResultOptions<Native>["domain"], "readOriginalIn">>;
};
export function createCarrierOutboundAssembly<Native extends AutomationTransaction>(options: CarrierOutboundAssemblyOptions<Native>): CarrierOutboundAssembly<Native>;
export function createCarrierOutboundAssembly<Native extends AutomationTransaction>(options: AssemblyWriterOptions<Native>,
  readOriginalIn: OutboundResultOptions<Native>["domain"]["readOriginalIn"]): CarrierOutboundAssembly<Native>;
export function createCarrierOutboundAssembly<Native extends AutomationTransaction>(options: AssemblyWriterOptions<Native>,
  originalReader?: OutboundResultOptions<Native>["domain"]["readOriginalIn"]): CarrierOutboundAssembly<Native> {
  const readOriginalIn = originalReader ?? options?.domain?.readOriginalIn;
  if (!options || !options.authority || !options.domain || !Array.isArray(options.adapters) || !options.adapters.length
    || [options.authority.withCurrentAuthority, options.authority.loadIn, options.authority.applyResultIn,
      options.joinIn, options.domain.applyResultIn, readOriginalIn].some(value => typeof value !== "function")
    || options.authority.recordPreparedIn != null && typeof options.authority.recordPreparedIn !== "function"
    || options.repositoryIn != null && typeof options.repositoryIn !== "function"
    || options.adapters.some(adapter => !adapter || !Array.isArray(adapter.capabilities)
      || typeof adapter.send !== "function" || typeof adapter.readOriginal !== "function"))
    return fail("state_conflict", "缺少原出站权威、同Native来源、领域办理/收据或静态适配器");
  if (composedWriters.has(options.domain.applyResultIn) || composedWriters.has(options.authority.applyResultIn))
    return fail("state_conflict", "原领域不能使用已经装配的出站结果生产者");

  const { actionId, version } = options;
  // 显式读者可来自同一原委托；先核未包装的领域写入函数，再绑定真实原领域，避免遮蔽生产者递归检查。
  const domain = Object.freeze({ applyResultIn: options.domain.applyResultIn.bind(options.domain), readOriginalIn: readOriginalIn!.bind(options.domain) });
  const producer = createCarrierOutboundResults<Native>({ actionId, version, domain, joinIn: options.joinIn.bind(options),
    repositoryIn: options.repositoryIn?.bind(options) });
  const authority = producer.composeAuthority(options.authority), originalPreparedIn = options.authority.recordPreparedIn?.bind(options.authority);
  if (originalPreparedIn) {
    const recordPreparedIn = authority.recordPreparedIn!;
    // 原权威可能已有必要的准备参加者；与原请求登记同Native完成，任一失败交原事务整体回滚。
    authority.recordPreparedIn = async (...args) => { await originalPreparedIn(...args); await recordPreparedIn(...args); };
  }
  composedWriters.add(authority.applyResultIn);
  Object.freeze(authority);

  const adapters = options.adapters.map((adapter: CarrierVendorAdapter) => Object.freeze({ target: Object.freeze({ ...adapter.target }),
    capabilities: Object.freeze(adapter.capabilities.map(capability => Object.freeze({ ...capability, fields: Object.freeze([...capability.fields]),
      responsibility: capability.responsibility ? Object.freeze({ ...capability.responsibility }) : undefined }))),
    send: adapter.send.bind(adapter), readOriginal: adapter.readOriginal.bind(adapter), query: adapter.query?.bind(adapter) }));
  const action = Object.freeze(createCarrierAutomationParticipant<Native>({ actionId, version, authority, adapters }));
  const logistics: CarrierOutboundLogisticsReaders<Native> = Object.freeze({ outboundResultIn: producer.outboundResultIn,
    outboundResultForIn: producer.outboundResultForIn, outboundRequestIn: producer.outboundRequestIn,
    commandResultsIn: producer.commandResultsIn, commandResultIn: producer.commandResultIn, commandResultsForEventIn: producer.commandResultsForEventIn });
  const recovery = Object.freeze({ commandRequestIn: producer.commandRequestIn, eventRequestIn: producer.eventRequestIn });
  const eventRetention = Object.freeze(producer.eventRetention), executionRetention = Object.freeze(producer.executionRetention);

  return Object.freeze({ actionId, version, authority, action, logistics, recovery, eventRetention, executionRetention,
    installationGaps(installed: CarrierOutboundAssemblyInstallation<Native>): readonly CarrierOutboundAssemblyGap[] {
      const gaps: CarrierOutboundAssemblyGap[] = [];
      if (!installed.actions?.includes(action)) gaps.push("automation.action");
      for (const key of logisticsKeys) if (installed.logistics?.[key] !== logistics[key]) gaps.push(`logistics.${key}`);
      for (const key of recoveryKeys) if (installed.recovery?.[key] !== recovery[key]) gaps.push(`recovery.${key}`);
      if (!installed.eventRetentions?.includes(eventRetention)) gaps.push("automation.eventRetention");
      if (!installed.executionRetentions?.includes(executionRetention)) gaps.push("automation.executionRetention");
      return Object.freeze(gaps);
    } });
}
