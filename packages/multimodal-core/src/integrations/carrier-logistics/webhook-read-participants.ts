/** 成组消费标准Webhook原结果、历史及内部源收据；不创建服务身份、权威、事务或关闭材料。
 * 宿主供给同一已安装连接器、Native接点和真实企业范围生产者，普通办理人仍由原会话独立复权。 */
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import { createEnterpriseScopedCarrierWebhookManagement } from "../carrier-webhook-management/enterprise-scope";
import { createCarrierWebhookResultReader } from "../carrier-webhook-results/service";
import type { CarrierWebhookManagementOptions } from "../carrier-webhook-management/ports";
import type { CarrierWebhookResultOptions } from "../carrier-webhook-results/ports";
import { createCarrierWebhookHistoryReader } from "./webhook-history";
import { createCarrierWebhookOperatorHistoryReader, type CarrierWebhookOperatorHistoryOptions } from "./webhook-history-operator";
import { createCarrierWebhookSourceReceiptReader } from "./webhook-source-receipt";
import { createCarrierWebhookOperatorSourceReceiptReader } from "./webhook-source-receipt-operator";

export type CarrierWebhookReadParticipantOptions<Native extends CarrierSourceNative> = CarrierWebhookOperatorHistoryOptions<Native>;

export function createCarrierWebhookReadParticipants<Native extends CarrierSourceNative>(options: CarrierWebhookReadParticipantOptions<Native>) {
  if (!options || typeof options.contextIn !== "function" || typeof options.principals?.current !== "function"
    || typeof options.principals?.lock !== "function" || typeof options.services?.withConnection !== "function"
    || typeof options.authentication?.findUserByIdInPostgresTransaction !== "function"
    || typeof options.communication?.assertEvent !== "function" || typeof options.connectionScopes?.readIn !== "function"
    || typeof options.source?.joinIn !== "function" || typeof options.source?.connector?.project !== "function"
    || options.plans !== undefined && typeof options.plans.assertReadIn !== "function")
    return fail("state_conflict", "标准Webhook读取参加者缺少真实宿主、原服务租约或企业范围来源");
  // 固定装配方法与实例，当前权限、配置、grant及历史范围仍由这些原端口逐次读取，不复制成授权快照。
  const source: CarrierWebhookResultOptions<Native> = { connector: options.source.connector, joinIn: options.source.joinIn };
  const connectionScopes = { readIn: options.connectionScopes.readIn.bind(options.connectionScopes) };
  const shared: Omit<CarrierWebhookManagementOptions<Native>, "results"> = {
    principals: { current: options.principals.current.bind(options.principals), lock: options.principals.lock.bind(options.principals) },
    authentication: options.authentication, contextIn: options.contextIn,
    services: { withConnection: options.services.withConnection.bind(options.services) },
    communication: { assertEvent: options.communication.assertEvent.bind(options.communication) }
  };
  const plans = options.plans ? { assertReadIn: options.plans.assertReadIn.bind(options.plans) } : undefined;
  const result = createCarrierWebhookResultReader(source), history = createCarrierWebhookHistoryReader(source);
  const ordinary = createEnterpriseScopedCarrierWebhookManagement({ ...shared, connectionScopes, results: result });
  const ordinaryHistory = createCarrierWebhookOperatorHistoryReader({ ...shared, connectionScopes, source, plans });
  const sourceReceipt = createCarrierWebhookSourceReceiptReader(source);
  const ordinarySourceReceipt = createCarrierWebhookOperatorSourceReceiptReader({ ...shared, connectionScopes, source });
  return {
    /** 普通原结果和整窗历史先核当前人类，再消费同一真实连接企业范围及公共服务租约。 */
    operator: { originalIn: ordinary.readIn.bind(ordinary), historyIn: ordinaryHistory.readIn.bind(ordinaryHistory) },
    /** 只消费宿主已取得且仍在原Native内的真实服务租约，不由本组签发或替换主体。 */
    service: { originalIn: result.readIn.bind(result), historyIn: history.readIn.bind(history) },
    /** 原actor／企业／指纹仅供服务器内部核依据，不登记普通或服务HTTP返回，也不作远端完成结论。 */
    sourceReceipt: { operatorIn: ordinarySourceReceipt.readIn.bind(ordinarySourceReceipt), serviceIn: sourceReceipt.readIn.bind(sourceReceipt) }
  };
}

export type CarrierWebhookReadParticipants<Native extends CarrierSourceNative> = ReturnType<typeof createCarrierWebhookReadParticipants<Native>>;
