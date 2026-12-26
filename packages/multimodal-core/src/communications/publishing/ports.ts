/** 原 createPostgresMultimodalExecution 的同事务参加者；宿主提供身份、来源、C05 与作业连接，缺接点不能产生成功结果。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { AiProposalPayloadDraft } from "@rental-os/platform-contracts";
import type { ExecutionRequest } from "../../service";
import type { CommunicationAudience } from "../contracts";
import type { CommunicationAccess, CommunicationStore } from "../ports";
import type { ReportQuery } from "../../reporting/contracts";
import type { GeneratedReport, NotificationDraft, NotificationQuery, NotificationVersionPage, NotificationVersionQuery, NotificationRecipient, NotificationSelection, NotificationSource,
  NotificationSourceSnapshot, PublishingCatalog, PublishingEvent, PublishingPermission, PublishingReceipt, ReportCalendarWindow, ReportDeliveryQuery, ReportJobBinding, ReportRun, ReportSubscription, ReportSubscriptionCriteria, ReportSubscriptionCatalog, SendNotification, NewsSubscription } from "./contracts";
export interface PublishingAccess extends CommunicationAccess { publishingPermissions: readonly PublishingPermission[] }
export type PublishingStore = CommunicationStore & { publishing: PublishingRepository };
export interface PublishingContext { store: PublishingStore; access: PublishingAccess; principal: CorePrincipal }
export interface PublishingExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: PublishingPermission }, work: (store: PublishingStore, access: PublishingAccess) => Promise<T>): Promise<T>;
}
export interface StoredPublishingReceipt extends PublishingReceipt { actorId: string; fingerprint: string }
export type ReportSchedule = { next: string; occurrences: string[]; issue?: never }
  | { next: null; occurrences: []; issue: "rule_unverified" | "rule_disabled" | "tenant_paused" | "no_next_time" };
export interface PublishingOperationPort {
  operation(operationId: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredPublishingReceipt }>;
  /** 中心以 PublishingReceipt 扩原 communications_result 解码和原审计，不能另外插入操作账。 */
  saveReceipt(receipt: StoredPublishingReceipt): Promise<void>;
  /** 必须同步参加原 handoff；随后核原接收行，不能仅入队便称站内已记录。 */
  append(event: PublishingEvent): Promise<void>;
}
export interface PublishingApprovalBinding {
  principal: CorePrincipal; command: SendNotification; previewHash: string; inputHash: string;
}
/** 与 createPublicAiApprovalPersistence().attachEffect 的真实返回值同形。必须由原持久批准附着，HTTP/模型不能填写。 */
export interface PublishingApprovalEffect<Tx> {
  authorize(binding: PublishingApprovalBinding): Promise<void>;
  recover(binding: PublishingApprovalBinding): Promise<string | null>;
  replay(binding: PublishingApprovalBinding, resultRef: string): Promise<void>;
  prepare(native: Tx, binding: PublishingApprovalBinding): Promise<void>;
  commit(native: Tx, binding: PublishingApprovalBinding, resultRef: string): Promise<void>;
}
export interface PublishingApprovedCall {
  /** 由原 C05 消费器核 exact task/run/step/action/lease/input，再进入同一 Native 事务。 */
  context: AiExecutionContext;
  proposal: AiProposalPayloadDraft<string, string>;
  command: SendNotification;
  /** 仅沿原 C05 持久批准回读已提交引用，不能准备或执行。 */
  readCommitted(binding: PublishingApprovalBinding): Promise<string | null>;
  /** 原结果回读与首次执行分开。结果已提交时，适配只能调用只读入口。 */
  inTransaction<T>(repository: PublishingRepository, binding: PublishingApprovalBinding, work: {
    assertCanExecute(): void;
    readOriginal(): Promise<{ value: T; resultRef: string }>;
    execute(): Promise<{ value: T; resultRef: string }>;
  }): Promise<T>;
}
type NotificationDeliveryReference = { notificationId: string; enterpriseId: string | null; revision: number; operationId: string };
export type NotificationDeliveryMatch = { status: "recorded"; reference: NotificationDeliveryReference }
  | { status: "unconfirmed"; reference?: NotificationDeliveryReference };

export interface PublishingRepository extends PublishingOperationPort {
  notification(id: string): Promise<NotificationDraft | undefined>;
  notificationVersion(id: string, revision: number): Promise<NotificationDraft | undefined>;
  /** 原版本表按当前修订有界倒序分页；权限及历史来源由同一Publishing服务核对。 */
  notificationVersions(id: string, query: NotificationVersionQuery): Promise<Pick<NotificationVersionPage, "rows" | "total">>;
  /** 原不可变版本中的撤回覆盖此前发布；后续更正版不能重新开放已撤回正文。 */
  notificationWasWithdrawn(id: string, publicationRevision: number): Promise<boolean>;
  notifications(query: NotificationQuery): Promise<NotificationDraft[]>;
  saveNotification(value: NotificationDraft, expectedRevision: number): Promise<void>;
  /** 查原发版及收据。发现旧投递证据不全也要阻止新投递，定位须由服务按当前读权投影。 */
  notificationDeliveryOperation(source: NotificationSourceSnapshot, templateId: string, recipients: readonly NotificationRecipient[]): Promise<NotificationDeliveryMatch | undefined>;
  subscription(id: string): Promise<ReportSubscription | undefined>;
  /** 原版本表的同Native读取；供原号及投递证明核不可变设置，不以当前订阅替代旧版本。 */
  subscriptionVersion(id: string, revision: number): Promise<ReportSubscription | undefined>;
  /** 核原不可变周期规则；生成或回读投递时另核原计划时刻，按需绑定稳定期间操作号。 */
  assertOriginalReportJob(subscription: ReportSubscription, occurrence?: { scheduledFor: string; operationId?: string }): Promise<void>;
  subscriptions(userId: string, audience: "operator" | "client"): Promise<ReportSubscription[]>;
  saveReportSubscription(value: ReportSubscription, expectedRevision: number): Promise<void>;
  newsSubscription(userId: string, audience: "operator" | "client"): Promise<NewsSubscription | undefined>;
  saveNewsSubscription(userId: string, audience: "operator" | "client", value: NewsSubscription, expectedRevision: number): Promise<void>;
  newsSubscribers(categoryId: string): Promise<NotificationRecipient[]>;
  reportPeriodOperation(subscriptionId: string, from: string, until: string): Promise<string | undefined>;
  reportSchedule(subscription: ReportSubscription, now: Date, range?: ReportCalendarWindow): Promise<ReportSchedule>;
  latestReportDeliveries(userId: string, audience: CommunicationAudience): Promise<Map<string, { operationId: string; generatedAt: string }>>;
  /** 只从唯一操作账读取本人周期报告候选；原收据、当前报告权和实际收件由同一服务逐份核对。 */
  reportDeliveryOperations(subscriptionId: string, userId: string, audience: CommunicationAudience, query: ReportDeliveryQuery): Promise<string[]>;
  /** 在原交接后核持久事件、原操作证明和接收行的精确集合；个人清空不移除原证据。 */
  assertReceived(eventId: string, recipients: readonly NotificationRecipient[]): Promise<void>;
}
export interface PublishingSources {
  newsCategories?(context: PublishingContext): Promise<Array<{ id: string; label: string }>>;
  /** 人工公告候选逐人消费原当前身份与主体范围；候选ID和已存订阅不授予通知正文或发送权。 */
  noticeRecipient?(context: PublishingContext, recipient: NotificationRecipient, enterpriseId: string | null): Promise<void>;
  catalog?(context: PublishingContext, enterpriseId: string | null): Promise<PublishingCatalog>;
  /** 当前对象和投影；历史版本保留但撤回/权限失效不能继续给出旧正文。 */
  source?(context: PublishingContext, enterpriseId: string | null, source: NotificationSource): Promise<NotificationSourceSnapshot>;
  /** 依据真实对象关系与原身份权威生成候选；传入ID只缩小集合，不能使其获权。 */
  recipients?(context: PublishingContext, selection: NotificationSelection, source: NotificationSourceSnapshot): Promise<NotificationRecipient[]>;
  /** 每一接收人按其自己的当前身份取得该原版本的可见字段投影。必须与本次正文相同，否则拆分通知；发布者不能替接收人授权。 */
  recipient?(context: PublishingContext, recipient: NotificationRecipient, enterpriseId: string | null, source: NotificationSourceSnapshot): Promise<NotificationSourceSnapshot>;
}
export interface ReportingSources {
  /** 原来源缺省只支持operator。client须显式声明真实客户范围/字段投影；声明本身不授予报告权限。 */
  audiences?: readonly CommunicationAudience[];
  catalogIn?(context: PublishingContext): Promise<ReportSubscriptionCatalog>;
  authorizeSubscriptionIn(context: PublishingContext, criteria: ReportSubscriptionCriteria): Promise<void>;
  /** 原 MM13 同 Native 生成且核持久对象；不调用会另起事务的 saveReport，不在此重算金额。 */
  generateIn(context: PublishingContext, input: { operationId: string; subscription: ReportSubscription; query: ReportQuery }): Promise<GeneratedReport>;
  /** 读取同一已持久报告的当前字段投影；服务只展示与原投递相同的可见字段。撤权或字段收窄须拒绝。 */
  readIn(context: PublishingContext, report: GeneratedReport): Promise<GeneratedReport>;
}
export interface ReportJobs {
  /** 原自动化 schedule→AsyncJob；绑定当前订阅者、版本、受控模板和稳定原操作。 */
  confirmIn(context: PublishingContext, subscription: ReportSubscription): Promise<ReportJobBinding>;
  pauseIn(context: PublishingContext, subscription: ReportSubscription): Promise<void>;
  authorizeRunIn(context: PublishingContext, subscription: ReportSubscription, run: ReportRun): Promise<void>;
}
