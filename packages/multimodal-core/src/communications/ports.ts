/** 同一Core事务的消息及客服参加者。外部业务的对象权威由其原模块提供，缺源拒绝，不自建权限或事件账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest } from "../service";
import type { CommunicationAudience, CommunicationEvent, CommunicationPermission, CommunicationReceipt, MessageQuery, MessageSubscription, SupportCase, SupportEntry, SupportQuery } from "./contracts";
export type CommunicationAccess = EnterpriseAccess & { communicationPermissions: readonly CommunicationPermission[] };
export type CommunicationStore = EnterpriseRepository & { communications: CommunicationRepository };
export interface CommunicationContext { store: CommunicationStore; access: CommunicationAccess; principal: CorePrincipal }
export interface CommunicationExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: CommunicationPermission }, work: (store: CommunicationStore, access: CommunicationAccess) => Promise<T>): Promise<T>;
}
export interface StoredCommunicationReceipt extends CommunicationReceipt { actorId: string; fingerprint: string }
export interface InboxRecord {
  id: string; userId: string; audience: CommunicationAudience; event: CoreEventEnvelope; revision: number;
  receivedAt: string; readAt: string | null; archivedAt: string | null; clearedAt: string | null;
}
export interface CommunicationRepository {
  newsRecipients(categoryId: string): Promise<Array<{ userId: string; audience: CommunicationAudience }>>;
  support(id: string): Promise<SupportCase | undefined>;
  supportVersion(id: string, revision: number): Promise<SupportCase | undefined>;
  supportCandidates(query: SupportQuery): Promise<SupportCase[]>;
  entries(caseId: string): Promise<SupportEntry[]>;
  saveSupport(value: SupportCase, expectedRevision: number, entry?: SupportEntry): Promise<void>;
  subscriptions(userId: string, audience: CommunicationAudience): Promise<MessageSubscription[]>;
  saveSubscription(userId: string, audience: CommunicationAudience, value: MessageSubscription, expectedRevision: number): Promise<void>;
  inbox(userId: string, audience: CommunicationAudience, query: MessageQuery): Promise<InboxRecord[]>;
  message(userId: string, audience: CommunicationAudience, id: string): Promise<InboxRecord | undefined>;
  saveMessage(value: InboxRecord, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredCommunicationReceipt }>;
  saveReceipt(value: StoredCommunicationReceipt): Promise<void>;
  /** 只参加本次原事务，执行边界退出前必须完成原handoff；失败向业务传播。 */
  stageEvent(value: CommunicationEvent): Promise<void>;
}
export interface CommunicationSources {
  governance?: {
    prepareIn(context: CommunicationContext, input: import("./governance-intake/ports").CreateAssignedGovernanceSupport): Promise<import("./governance-contracts").GovernanceSupportReference>;
    /** 原已提交材料每次读取都重核当前对象及字段；不能凭原草稿或待接手关系释放权限。 */
    readIn(context: CommunicationContext, value: SupportCase): Promise<import("./governance-contracts").GovernanceSupportView>;
    assignmentIn(context: CommunicationContext, value: SupportCase, target: { enterpriseId: string | null; assignedUserId: string | null }): Promise<void>;
  };
  publishedMessage?(context: CommunicationContext, event: CoreEventEnvelope): Promise<import("./publishing/contracts").PublishedMessage | undefined>;
  /** 真实订单／服务当前范围；客户成员关系不能代替对象权威。 */
  business?(context: CommunicationContext, enterpriseId: string, customerId: string | null, source: NonNullable<SupportCase["source"]>): Promise<void>;
  event?(context: CommunicationContext, event: CoreEventEnvelope): Promise<void>;
  /** 文件ID仍须原文件／对象ACL核权，不接任意URL或把文本当附件已上传。 */
  attachments?(context: CommunicationContext, value: SupportCase, fileIds: readonly string[]): Promise<void>;
  assignee?(context: CommunicationContext, enterpriseId: string | null, userId: string): Promise<void>;
  /** 当前原业务的争议/退款事实；只有完整读取才能表示无阻断，不返回资金明细。 */
  closure?(context: CommunicationContext, value: SupportCase): Promise<{ complete: boolean; disputed: boolean; refundPending: boolean }>;
}
export function communicationAuditProjection(receipt: StoredCommunicationReceipt | import("./publishing/ports").StoredPublishingReceipt) {
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    targetType: `multimodal-${receipt.communications.kind}`, targetId: receipt.communications.id, revision: receipt.communications.revision,
    fingerprint: receipt.fingerprint, state: receipt.communications.action };
}
