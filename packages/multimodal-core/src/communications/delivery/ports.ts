/** 宿主只注入原事务、当前业务/手机号/许可及公共运行。缺口保持具名，不另设身份、配置库或调度器。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import type { NotificationTemplateSummary } from "@rental-os/platform-contracts/notifications";
import type { SecretBox } from "@rental-os/platform-server/secret-box";
import type { TenantIntegrationRuntimeService } from "@rental-os/platform-server/integration-sms";
import type { NotificationDeliveryQueryResult, NotificationSmsResult } from "@rental-os/platform-server/notification-delivery";
import type { CommunicationAccess, CommunicationContext, CommunicationStore } from "../ports";
import type { MultimodalCommunicationService } from "../service";
import type { ExecutionRequest } from "../../service";
import type { SmsBasis, SmsBinding, SmsConfiguration, SmsOutcome, SmsReason, SmsReceipt, SmsRecipient, SmsRecord } from "./contracts";
export type SmsStore = CommunicationStore & { smsDelivery: SmsRepository };
export interface SmsContext extends CommunicationContext { store: SmsStore }
export interface SmsExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: "messages:read" | "messages:manage" }, work: (store: SmsStore, access: CommunicationAccess) => Promise<T>): Promise<T>;
}
export interface StoredSmsReceipt extends SmsReceipt { actorId: string; fingerprint: string }
export interface SmsOperations {
  operation(id: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredSmsReceipt }>;
  saveReceipt(receipt: StoredSmsReceipt): Promise<void>;
}
export interface SmsRepository extends SmsOperations {
  event(id: string): Promise<{ event: CoreEventEnvelope; state: string; receiptReference: string | null } | undefined>;
  template(code: string): Promise<NotificationTemplateSummary | undefined>;
  recipients(eventId: string): Promise<SmsRecipient[]>;
  read(id: string): Promise<SmsRecord | undefined>;
  forEvent(eventId: string): Promise<SmsRecord[]>;
  insert(record: SmsRecord): Promise<void>;
  replacePreparation(record: SmsRecord, previous: SmsRecord): Promise<void>;
  update(binding: SmsBinding, outcome: SmsOutcome, expectedRevision: number): Promise<void>;
}
export type SmsResolution = { status: "ready"; basis: Omit<SmsBasis, "contact"> & { contact: { reference: string; revision: string } }; phone: string }
  | { status: "not_connected" | "not_configured" | "blocked"; reason: SmsReason };
export interface SmsSources {
  /** 原业务对象及字段读权，可供监管观察；不得据此调用发送。 */
  assertObserverIn(context: SmsContext, event: CoreEventEnvelope): Promise<void>;
  /** 当前原企业办理岗位/公共运营范围。政府全量读不允许代企业发短信。 */
  assertSenderIn(context: SmsContext, event: CoreEventEnvelope): Promise<void>;
  /** 当前原事件的有限接收关系；不能从HTTP号码、企业ID或用户列表自行授权。 */
  recipientsIn(context: SmsContext, event: CoreEventEnvelope): Promise<readonly SmsRecipient[]>;
  /** 原client/operator身份及对象/字段复权，返回同Native事务内的当前身份。 */
  recipientIn(context: SmsContext, event: CoreEventEnvelope, recipient: SmsRecipient, purpose: "business" | "original_receipt"): Promise<CommunicationContext | null>;
  /** 原手机号权威、SMS订阅/退订黑名单、内容过滤、逐主体配置和服务商批准模板映射；只读本Native，不联网。 */
  resolveIn(context: SmsContext, event: CoreEventEnvelope, recipient: SmsRecipient): Promise<SmsResolution>;
  /** 原持久限频/预算占用，绑定本次原投递键；不能用内存计数或另建配额账。 */
  reserveIn(context: SmsContext, binding: SmsBinding): Promise<void>;
}
export type SmsSecrets = Pick<SecretBox, "encrypt" | "decrypt" | "fingerprint">;
export type PublicSmsRuntime = Pick<TenantIntegrationRuntimeService, "sendNotificationSms" | "queryNotificationDelivery">;
export interface SmsConfigurationFence {
  /** 必须锁定准确原配置身份/版本且复核当前业务许可直到这次调用；不能仅在调用前比较默认provider。 */
  withOriginalConfiguration<T>(input: { principal: CorePrincipal; binding: SmsBinding; configuration: SmsConfiguration; purpose: "dispatch" | "original_receipt" }, call: () => Promise<T>): Promise<T>;
}
export interface SmsTransport {
  readonly connected: boolean;
  readonly unavailableReason: "dispatch_fence_missing" | "public_runtime_missing" | null;
  send(principal: CorePrincipal, binding: SmsBinding, phone: string, variables: Record<string, string>): Promise<NotificationSmsResult>;
  query(principal: CorePrincipal, binding: SmsBinding, phone: string, providerMessageId: string, sentAt: string): Promise<NotificationDeliveryQueryResult>;
}
export type SmsAuthority = Pick<MultimodalCommunicationService, "assertEvent">;
export function smsAuditProjection(receipt: StoredSmsReceipt) {
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    targetType: "multimodal-sms-delivery", targetId: receipt.communications.id, fingerprint: receipt.fingerprint, state: receipt.communications.action };
}
