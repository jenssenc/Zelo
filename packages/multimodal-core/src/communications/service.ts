/** 客服、订阅和收件状态的唯一写入者。领域写入、原收据、原事件在同一事务；没有短信或电话成功替身。 */
import { createHash, randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { ChangeMessages, CommunicationEvent, CommunicationReceipt, CreateSupportCase, Message, MessageQuery, MessageSubscription, SaveMessageSubscription,
  OperatorSupportQuery, RedeliverReport, ReportInbox, ReportRedeliveryQuery, parseReportRedeliveryPage,
  SupportAction, SupportCase, SupportClosure, SupportEntry, type SupportListItem, SupportQuery, type CommunicationPermission } from "./contracts";
import { communicationEvents, communicationEventType } from "./events";
import type { CommunicationAccess, CommunicationContext, CommunicationExecution, CommunicationSources, CommunicationStore, InboxRecord, StoredCommunicationReceipt } from "./ports";
import type { CreateAssignedGovernanceSupport } from "./governance-intake/ports";
import { GovernanceReportQuery } from "./governance-contracts";
const denied = (message = "当前身份无权办理该消息或客服事项"): never => { throw new MultimodalError("denied", message); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const expected = (actual: number, input: number) => { if (actual !== input) throw new MultimodalError("revision_conflict", "资料已变化，请刷新后重新办理"); };
/** 补录的早期电话不能覆盖较晚的实际联系结果；未接通保持待跟进。 */
export function supportFollowUpStatus(value: SupportCase, entries: readonly SupportEntry[]) {
  const latest = entries.filter(entry => entry.kind === "follow_up").sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt) || b.revision - a.revision)[0];
  return latest?.phoneOutcome === "reached" ? "completed" as const
    : latest || value.severity === "serious" ? "pending" as const : "not_required" as const;
}

export class MultimodalCommunicationService {
  constructor(private readonly execution: CommunicationExecution, readonly sources: CommunicationSources = {}, private readonly clock: () => Date = () => new Date()) {}
  private context(principal: CorePrincipal, store: CommunicationStore, access: CommunicationAccess): CommunicationContext {
    if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !["operator", "client"].includes(principal.audience)) denied();
    return { principal, store, access };
  }
  private require(context: CommunicationContext, permission: CommunicationPermission) {
    if (!context.access.communicationPermissions.includes(permission)) denied();
  }
  private audience(context: CommunicationContext) { return context.principal.audience === "client" ? "client" as const : "operator" as const; }
  private async enterprise(context: CommunicationContext, id: string, write: boolean) {
    const value = await context.store.find(id);
    if (!value || value.tenantId !== context.access.tenantId) denied();
    const { access } = context;
    if (write && access.supervisionRead) denied("政府监管身份不能代责任企业回复或办理工单");
    if (!write && access.supervisionRead && access.dataScope === "all") return value!;
    const inScope = access.dataScope === "all" || access.dataScope === "own" && value!.createdBy === access.userId
      || access.dataScope === "organization" && access.organizationId !== null && value!.organizationId === access.organizationId;
    const member = (await context.store.members(id)).find(row => row.active && row.userId === access.userId);
    if (!inScope || !member || write && !["administrator", "business", "operations"].includes(member.role)) denied();
    if (write && !["active", "suspended"].includes(value!.state)) conflict("责任企业尚未开通");
    return value!;
  }
  /** 待接手只给目标方查看共享材料和确认权，不能借此办理原责任企业的业务。 */
  async assertAssignmentTargetIn(context: CommunicationContext, value: SupportCase) {
    const target = value.pendingAssignment;
    if (value.tenantId !== context.access.tenantId || !target || context.principal.audience !== "operator" || context.access.supervisionRead
      || target.assignedUserId && target.assignedUserId !== context.access.userId) denied();
    this.require(context, "support:read"); this.require(context, "support:manage");
    if (value.governance) {
      if (!this.sources.governance) conflict("原治理材料读取权威尚未装配");
      await this.sources.governance!.readIn(context, value);
    }
    if (target!.enterpriseId) {
      const enterprise = await this.enterprise(context, target!.enterpriseId, true);
      if (enterprise.state !== "active") denied("待接手企业当前不可受理新责任");
    } else if (context.access.dataScope !== "all" || !context.access.communicationPermissions.includes("support:assign")) denied();
    if (!this.sources.assignee) conflict("原受权客服人员核验接点尚未装配");
    await this.sources.assignee!(context, target!.enterpriseId, context.access.userId);
  }
  async assertSupport(context: CommunicationContext, value: SupportCase, write = false) {
    return (await this.supportAccess(context, value, write)).role;
  }
  private async supportAccess(context: CommunicationContext, value: SupportCase, write = false) {
    this.require(context, "support:read");
    if (value.tenantId !== context.access.tenantId) denied();
    if (value.governance && !this.sources.governance) return conflict("原治理材料读取权威尚未装配");
    const governance = value.governance ? await this.sources.governance!.readIn(context, value) : null;
    return { role: await this.supportRole(context, value, write), governance };
  }
  private async supportRole(context: CommunicationContext, value: SupportCase, write: boolean) {
    // 治理发起人是经原运营/客服岗位受理的工作人员，不能因同为requester而误入客户确认分支。
    const own = !value.governance && value.requesterUserId === context.access.userId && value.requesterAudience === this.audience(context);
    if (own) {
      if (value.customerId) {
        if (!value.enterpriseId) denied();
        const party = await context.store.directory.party(value.enterpriseId!, value.customerId);
        const members = await context.store.directory.customerMembers(value.enterpriseId!, value.customerId);
        if (!party || party.kind !== "customer" || party.state === "deleted" || !members.some(member => member.active && member.userId === context.access.userId)) denied();
      }
      if (value.source) {
        if (!value.enterpriseId || !this.sources.business) denied("原订单或服务的当前访问权威尚未接入");
        await this.sources.business!(context, value.enterpriseId!, value.customerId, value.source);
      }
      return "requester" as const;
    }
    if (context.principal.audience !== "operator") denied();
    // 公共运营只因明确的转交权限取得跨责任方读取；企业答复仍须原企业关系。
    const operational = !value.governance || this.governanceOperator(context);
    if (!write && operational && context.access.dataScope === "all" && context.access.communicationPermissions.includes("support:assign")) return "staff" as const;
    if (!write && !value.governance && context.access.supervisionRead && context.access.dataScope === "all") return "supervisor" as const;
    try {
      if (value.enterpriseId) await this.enterprise(context, value.enterpriseId, write);
      else if (!operational || context.access.dataScope !== "all" || !context.access.communicationPermissions.includes("support:assign")) denied();
    } catch (error) {
      if (write || !value.pendingAssignment || !(error instanceof MultimodalError) || error.code !== "denied") throw error;
      await this.assertAssignmentTargetIn(context, value); return "handoff" as const;
    }
    if (write) this.require(context, "support:manage");
    return "staff" as const;
  }
  private governanceOperator({ principal, access }: CommunicationContext) {
    return principal.audience === "operator" && access.dataScope === "all" && access.operationsRead
      && access.operationsPermissions?.includes("platform-operations:read") && access.communicationPermissions.includes("support:assign");
  }
  private read<T>(principal: CorePrincipal, permission: CommunicationPermission, work: (context: CommunicationContext) => Promise<T>) {
    return this.execution.run({ principal, permission, purpose: "business", targetAudience: principal.audience === "client" ? "client" : "operator" }, (store, access) => work(this.context(principal, store, access)));
  }
  private change<T extends { operationId: string }>(principal: CorePrincipal, permission: CommunicationPermission, action: string, input: T,
    work: (context: CommunicationContext) => Promise<CommunicationReceipt>, startsNewBusiness = false) {
    const fingerprint = createHash("sha256").update(JSON.stringify([principal, permission, action, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness, targetAudience: principal.audience === "client" ? "client" : "operator" }, async (store, access) => {
      const context = this.context(principal, store, access); this.require(context, permission);
      const previous = await store.communications.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status === "other" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "操作号已用于其他办理，请核对原结果");
        await this.assertReceipt(context, previous.receipt);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return receipt;
      }
      const receipt = CommunicationReceipt.parse(await work(context));
      await store.communications.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  private receipt(context: CommunicationContext, operationId: string, enterpriseId: string | null, kind: CommunicationReceipt["communications"]["kind"],
    id: string, revision: number, action: string, targets: Array<{ id: string; revision: number }> = []): CommunicationReceipt {
    return { operationId, tenantId: context.access.tenantId, enterpriseId, communications: { kind, id, revision, action, actorAudience: this.audience(context), targets } };
  }
  async assertReceipt(context: CommunicationContext, receipt: StoredCommunicationReceipt) {
    if (receipt.tenantId !== context.access.tenantId || receipt.actorId !== context.access.userId || receipt.communications.actorAudience !== this.audience(context)) denied();
    const result = receipt.communications;
    if (result.action === "report.redelivered" || result.redelivery) {
      if (!result.redelivery) return conflict("报告重送收据缺少原投递号");
      // 后续阅读、归档或再次重送不能覆盖之前的收据。每次核对仍须有原报告和原消息读权。
      const inbox = await this.reportInboxIn(context, result.redelivery.deliveryOperationId);
      this.redeliveryRow(context, inbox, receipt);
      return;
    }
    if (receipt.communications.kind === "support") {
      const value = await context.store.communications.support(receipt.communications.id); if (!value) denied();
      const original = await context.store.communications.supportVersion(receipt.communications.id, receipt.communications.revision);
      if (!original || original.tenantId !== receipt.tenantId || original.enterpriseId !== receipt.enterpriseId) denied();
      if (receipt.communications.action === "reject_assignment") {
        const before = await context.store.communications.supportVersion(receipt.communications.id, receipt.communications.revision - 1);
        if (!before) denied(); await this.assertAssignmentTargetIn(context, before!); return;
      }
      await this.assertSupport(context, value!);
    } else {
      this.require(context, "messages:read");
      if (receipt.communications.kind === "messages") for (const target of receipt.communications.targets) {
        const row = await context.store.communications.message(context.access.userId, this.audience(context), target.id);
        if (!row) denied(); await this.assertMessage(context, row!);
      }
    }
  }
  subscriptions(principal: CorePrincipal) {
    return this.read(principal, "messages:read", async context => ({
      rows: await context.store.communications.subscriptions(context.access.userId, this.audience(context)),
      channels: [{ id: "in_app", status: "available" }, { id: "sms", status: "not_connected" }, { id: "email", status: "not_connected" }, { id: "app_push", status: "not_connected" }]
    }));
  }
  subscribe(principal: CorePrincipal, input: unknown) {
    const parsed = SaveMessageSubscription.parse(input);
    if (parsed.topic === "supervision" && principal.audience !== "operator") denied();
    return this.change(principal, "messages:manage", "subscribe", parsed, async context => {
      if (parsed.enabled !== (parsed.channels.length === 1)) conflict("订阅启用时须选择站内渠道，停用时须清空渠道");
      const existing = (await context.store.communications.subscriptions(context.access.userId, this.audience(context))).find(row => row.topic === parsed.topic);
      expected(existing?.revision ?? 0, parsed.expectedRevision);
      const value = MessageSubscription.parse({ topic: parsed.topic, enabled: parsed.enabled, channels: parsed.channels,
        ...(parsed.topic === "news" ? { categoryIds: existing?.categoryIds ?? null } : {}),
        revision: parsed.expectedRevision + 1, updatedAt: this.clock().toISOString() });
      await context.store.communications.saveSubscription(context.access.userId, this.audience(context), value, parsed.expectedRevision);
      return this.receipt(context, parsed.operationId, null, "subscription", parsed.topic, value.revision, "subscribe");
    });
  }
  async assertMessage(context: CommunicationContext, row: InboxRecord) {
    this.require(context, "messages:read");
    if (row.userId !== context.access.userId || row.audience !== this.audience(context) || row.event.tenantId !== context.access.tenantId || row.event.coreId !== "multimodal") denied();
    await this.assertEvent(context, row.event);
  }
  async assertEvent(context: CommunicationContext, event: InboxRecord["event"]) {
    this.require(context, "messages:read");
    if (event.tenantId !== context.access.tenantId || event.coreId !== "multimodal") denied();
    if (event.object.objectType === "support") {
      const value = await context.store.communications.support(event.object.objectId); if (!value) denied();
      await this.assertSupport(context, value!);
    } else { if (!this.sources.event) denied("该业务的当前消息访问权威尚未接入"); await this.sources.event!(context, event); }
  }
  private async projection(context: CommunicationContext, row: InboxRecord) {
    const publication = await this.sources.publishedMessage?.(context, row.event);
    if (publication) return Message.parse({ id: row.id, eventId: row.event.id, title: publication.title, text: publication.text, state: publication.state, category: publication.category, importance: publication.importance,
      topic: publication.topic, revision: row.revision, source: publication.source ?? { kind: row.event.object.objectType === "report-subscription" ? "report_subscription" : row.event.object.objectType, id: row.event.object.objectId, revision: Number(row.event.object.revision) },
      enterpriseId: row.event.payload.enterpriseId, occurredAt: row.event.occurredAt, receivedAt: row.receivedAt, readAt: row.readAt, archivedAt: row.archivedAt, delivery: "in_app_recorded" });
    const type = communicationEventType(row.event.type); if (!type) throw new Error("原消息类型未登记");
    const definition = communicationEvents[type];
    return Message.parse({ id: row.id, eventId: row.event.id, title: definition.title, topic: definition.topic, revision: row.revision,
      source: { kind: definition.kind, id: row.event.object.objectId, revision: Number(row.event.object.revision) }, enterpriseId: row.event.payload.enterpriseId,
      occurredAt: row.event.occurredAt, receivedAt: row.receivedAt, readAt: row.readAt, archivedAt: row.archivedAt, delivery: "in_app_recorded" });
  }
  messages(principal: CorePrincipal, input: unknown) {
    const query = MessageQuery.parse(input);
    return this.read(principal, "messages:read", async context => {
      const rows = await context.store.communications.inbox(context.access.userId, this.audience(context), query), visible: Message[] = [];
      for (const row of rows) {
        try { await this.assertMessage(context, row); }
        catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
        const value = await this.projection(context, row);
        if ((!query.topic || query.topic === value.topic) && (!query.search || value.title.includes(query.search))) visible.push(value);
      }
      return { rows: visible.slice(query.offset, query.offset + query.limit), total: visible.length };
    });
  }
  message(principal: CorePrincipal, id: string) {
    return this.read(principal, "messages:read", async context => {
      const row = await context.store.communications.message(context.access.userId, this.audience(context), id);
      if (!row || row.id !== id || row.clearedAt) throw new MultimodalError("not_found", "消息不存在或已个人清空");
      const store = context.store, access = context.access, originalPrincipal = context.principal;
      const identity = requestFingerprint({ principal: originalPrincipal, access, event: row.event });
      await this.assertMessage(context, row);
      const value = await this.projection(context, row);
      const locatable = value.source.kind === "invoice_request_split" || value.source.kind === "waybill" && row.event.object.objectType === "waybill";
      if (originalPrincipal.audience !== "client" || !locatable || !this.sources.messageSource) return value;
      const located = await this.sources.messageSource(context, row.event);
      const source = Message.shape.source.parse(located.source);
      if (located.enterpriseId !== value.enterpriseId || source.kind !== value.source.kind || source.id !== value.source.id
        || source.revision !== value.source.revision
        || (source.kind === "invoice_request_split" ? !source.customerId : source.kind === "waybill" ? !source.orderId || source.orderId !== row.event.payload.orderId : true))
        denied("原消息的企业、对象版本或本人业务定位不一致");
      // 只给已核原消息加定位；释放前仍走原消息读权，不能借预览、用户ID或回调替换主体。
      await this.assertMessage(context, row);
      if (context.store !== store || context.access !== access || context.principal !== originalPrincipal || row.id !== id || row.clearedAt
        || requestFingerprint({ principal: originalPrincipal, access, event: row.event }) !== identity) denied("原消息读取范围已变化");
      return Message.parse({ ...value, source });
    });
  }
  private async reportMessageIn(context: CommunicationContext, deliveryOperationId: string) {
    this.require(context, "messages:read");
    if (context.principal.audience !== "operator") return denied();
    if (!this.sources.reportDelivery) return conflict("原周期报告投递核对尚未接入");
    const { eventId, reportId } = await this.sources.reportDelivery(context, deliveryOperationId);
    const row = await context.store.communications.messageByEvent(context.access.userId, "operator", eventId);
    if (!row || row.event.id !== eventId || row.event.type !== "report.ready" || row.event.payload.operationId !== deliveryOperationId
      || row.event.tenantId !== context.access.tenantId || row.event.coreId !== "multimodal" || row.userId !== context.access.userId || row.audience !== "operator")
      return conflict("原报告与本人站内接收记录不符");
    return { row, reportId };
  }
  private async reportInboxIn(context: CommunicationContext, deliveryOperationId: string) {
    const { row, reportId } = await this.reportMessageIn(context, deliveryOperationId);
    return ReportInbox.parse({ deliveryOperationId, reportId, messageId: row.id, revision: row.revision, receivedAt: row.receivedAt,
      state: row.clearedAt ? "cleared" : row.archivedAt ? "archived" : row.readAt ? "read" : "unread" });
  }
  private redeliveryRow(context: CommunicationContext, inbox: ReportInbox, receipt: StoredCommunicationReceipt) {
    const { operationId, communications: result } = receipt, { redelivery, targets } = result;
    if (receipt.tenantId !== context.access.tenantId || receipt.actorId !== context.access.userId || result.actorAudience !== "operator") return denied();
    if (!redelivery || result.action !== "report.redelivered" || result.kind !== "messages" || receipt.enterpriseId !== null
      || targets.length !== 1 || targets[0].id !== result.id || targets[0].revision !== result.revision
      || inbox.deliveryOperationId !== redelivery.deliveryOperationId || inbox.reportId !== redelivery.reportId || inbox.messageId !== result.id
      || result.revision < 2 || result.revision > inbox.revision || result.revision === inbox.revision && redelivery.receivedAt !== inbox.receivedAt)
      return conflict("报告重送收据与当前接收记录不符，请保留原操作号");
    return { operationId, revision: result.revision, previousReceivedAt: redelivery.previousReceivedAt, receivedAt: redelivery.receivedAt };
  }
  reportInbox(principal: CorePrincipal, deliveryOperationId: string) {
    return this.read(principal, "messages:read", context => this.reportInboxIn(context, deliveryOperationId));
  }
  reportRedeliveries(principal: CorePrincipal, deliveryOperationId: string, input: unknown) {
    const query = ReportRedeliveryQuery.parse(input);
    return this.read(principal, "messages:read", async context => {
      const inbox = await this.reportInboxIn(context, deliveryOperationId);
      expected(inbox.revision, query.currentRevision);
      const page = await context.store.communications.reportRedeliveries(context.access.userId, deliveryOperationId, query);
      const rows = page.rows.map(receipt => this.redeliveryRow(context, inbox, receipt));
      return parseReportRedeliveryPage(inbox, query, { deliveryOperationId, reportId: inbox.reportId, messageId: inbox.messageId,
        revision: inbox.revision, rows, total: page.total });
    });
  }
  redeliverReport(principal: CorePrincipal, deliveryOperationId: string, input: unknown) {
    const command = RedeliverReport.parse(input);
    return this.change(principal, "messages:manage", "report.redelivered", { ...command, deliveryOperationId }, async context => {
      const { row, reportId } = await this.reportMessageIn(context, deliveryOperationId);
      if (command.reportId !== reportId || command.messageId !== row.id) return conflict("请选择原报告对应的收件记录");
      expected(row.revision, command.expectedRevision);
      const receivedAt = this.clock().toISOString(), revision = row.revision + 1;
      // 仅本人明确请求才能恢复已清空的原件。沿用原收件唯一键，不触发生成、事件或外部投递。
      await context.store.communications.saveMessage({ ...row, revision, receivedAt, readAt: null, archivedAt: null, clearedAt: null }, row.revision);
      const receipt = this.receipt(context, command.operationId, null, "messages", row.id, revision, "report.redelivered", [{ id: row.id, revision }]);
      receipt.communications.redelivery = { deliveryOperationId, reportId, previousReceivedAt: row.receivedAt, receivedAt };
      return receipt;
    });
  }
  changeMessages(principal: CorePrincipal, input: unknown) {
    const parsed = ChangeMessages.parse(input);
    return this.change(principal, "messages:manage", "message-state", parsed, async context => {
      if (new Set(parsed.items.map(item => item.id)).size !== parsed.items.length) conflict("消息不能重复选择");
      const targets = [], now = this.clock().toISOString();
      for (const item of parsed.items) {
        const row = await context.store.communications.message(context.access.userId, this.audience(context), item.id);
        if (!row || row.clearedAt) throw new MultimodalError("not_found", "消息不存在或已清空");
        await this.assertMessage(context, row); expected(row.revision, item.expectedRevision);
        const value = { ...row, revision: row.revision + 1, ...(parsed.action === "read" ? { readAt: now } : parsed.action === "unread" ? { readAt: null }
          : parsed.action === "archive" ? { archivedAt: now } : parsed.action === "restore" ? { archivedAt: null } : { clearedAt: now }) };
        await context.store.communications.saveMessage(value, row.revision); targets.push({ id: row.id, revision: value.revision });
      }
      return this.receipt(context, parsed.operationId, null, "messages", targets[0].id, targets[0].revision, parsed.action, targets);
    });
  }
  supportPage(principal: CorePrincipal, input: unknown) {
    const operator = principal.audience === "operator";
    const query: OperatorSupportQuery = operator ? OperatorSupportQuery.parse(input) : SupportQuery.parse(input);
    if (query.from && query.until && Date.parse(query.from) > Date.parse(query.until)) conflict("查询结束时间不能早于开始时间");
    if ((query.governanceCategory || query.dataset) && query.origin !== "governance") conflict("问题类型和原业务范围仅用于运营治理事项");
    if (query.origin === "governance" && query.category) conflict("治理事项请按原问题类型查询");
    return this.read(principal, "support:read", async context => {
      const candidates = await context.store.communications.supportCandidates(query, operator ? context.access.userId : undefined);
      const rows: SupportListItem[] = [];
      for (const value of candidates) {
        try {
          const { governance } = await this.supportAccess(context, value);
          if (query.governanceCategory && governance?.category !== query.governanceCategory) continue;
          // 只有显式选择新来源视图的后台收到问题类型。旧版严格解析的原工单仍按原结构返回。
          rows.push(query.origin && governance ? { ...value, governanceCategory: governance.category } : value);
        }
        catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
      }
      return { rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length };
    });
  }
  governanceReports(principal: CorePrincipal, id: string, input: unknown) {
    const query = GovernanceReportQuery.parse(input);
    return this.read(principal, "support:read", async context => {
      const value = await context.store.communications.support(id);
      if (!value?.governance || principal.audience !== "operator") return denied();
      await this.assertSupport(context, value);
      if (!this.sources.governance?.reportsIn) return conflict("治理报告读取接点尚未装配");
      return this.sources.governance.reportsIn(context, value, query);
    });
  }
  supportDetail(principal: CorePrincipal, id: string) {
    return this.read(principal, "support:read", async context => {
      const value = await context.store.communications.support(id); if (!value) throw new MultimodalError("not_found", "客服工单不存在或不可见");
      const { role, governance } = await this.supportAccess(context, value), entries = await context.store.communications.entries(id);
      const visible: SupportEntry[] = [];
      for (const entry of entries) {
        if (entry.visibility === "shared") { visible.push(entry); continue; }
        if (role === "requester" || role === "handoff") continue;
        // 内部意见留在发表时的责任范围；交给另一企业不会顺带释放旧企业内部材料。
        const enterpriseId = entry.responsibilityEnterpriseId !== undefined ? entry.responsibilityEnterpriseId
          : (await context.store.communications.supportVersion(id, entry.revision))?.enterpriseId;
        if (enterpriseId === undefined) continue;
        try {
          if (enterpriseId) await this.enterprise(context, enterpriseId, false);
          else if (context.access.dataScope !== "all" || !context.access.communicationPermissions.includes("support:assign")) continue;
          visible.push(entry);
        } catch (error) { if (!(error instanceof MultimodalError) || error.code !== "denied") throw error; }
      }
      let assignmentDecisionAllowed = false;
      if (value.pendingAssignment && role !== "requester") {
        try { await this.assertAssignmentTargetIn(context, value); assignmentDecisionAllowed = true; }
        catch (error) { if (!(error instanceof MultimodalError) || !["denied", "state_conflict"].includes(error.code)) throw error; }
      }
      const governanceReview = value.governance && this.governanceOperator(context)
        ? await this.sources.governance?.reviewIn?.(context, value) : undefined;
      return { value, entries: visible, access: role, assignmentDecisionAllowed, closure: await this.closureIn(context, value, entries),
        ...(governanceReview ? { governanceReview } : {}),
        governance,
        followUpStatus: supportFollowUpStatus(value, entries),
        overdue: Boolean(value.dueAt && !["resolved", "closed"].includes(value.state) && Date.parse(value.dueAt) < this.clock().getTime()),
        attachmentsStatus: this.sources.attachments ? "available" as const : "not_connected" as const };
    });
  }
  async closureIn(context: CommunicationContext, value: SupportCase, entries: readonly SupportEntry[]): Promise<SupportClosure> {
    const reasons: SupportClosure["reasons"] = [];
    if (value.state !== "resolved" || !value.resolution) reasons.push("resolution_required");
    if (value.pendingAssignment) reasons.push("assignment_pending");
    if (supportFollowUpStatus(value, entries) === "pending") reasons.push("follow_up_pending");
    if (value.source) {
      const facts = this.sources.closure && await this.sources.closure(context, value);
      if (!facts?.complete) reasons.push("business_unavailable");
      if (facts?.disputed) reasons.push("business_dispute");
      if (facts?.refundPending) reasons.push("refund_pending");
    }
    return SupportClosure.parse({ status: reasons.includes("business_unavailable") ? "unavailable" : reasons.length ? "blocked" : "ready", reasons });
  }
  createSupport(principal: CorePrincipal, input: unknown) {
    const parsed = CreateSupportCase.parse(input);
    return this.change(principal, "support:create", "create-support", parsed, async context => {
      if (parsed.customerId && !parsed.enterpriseId || parsed.source && !parsed.enterpriseId) conflict("客户或业务引用须有明确责任企业");
      if (parsed.enterpriseId) {
        const enterprise = await context.store.find(parsed.enterpriseId);
        if (!enterprise || enterprise.tenantId !== context.access.tenantId || !["active", "suspended"].includes(enterprise.state)) denied("所选企业尚未具备客服受理关系");
        if (context.principal.audience === "operator") await this.enterprise(context, parsed.enterpriseId, false);
      }
      const { operationId: _operation, ...fields } = parsed;
      const now = this.clock().toISOString(), value = SupportCase.parse({ ...fields, id: randomUUID(), tenantId: context.access.tenantId,
        requesterUserId: context.access.userId, requesterAudience: this.audience(context), state: "open", revision: 1, dueAt: null, assignedUserId: null,
        resolution: null, suggestionDecision: "pending", decisionEvidence: null, createdAt: now, updatedAt: now, updatedBy: context.access.userId });
      await this.assertSupport(context, value); await context.store.communications.saveSupport(value, 0);
      await this.supportEvent(context, parsed.operationId, value, "support_opened", value.description);
      return this.receipt(context, parsed.operationId, value.enterpriseId, "support", value.id, value.revision, "create");
    }, true);
  }
  /** 治理草稿提交参加同一Native，保存唯一原工单/版本/收据；未接手前仍保留平台原受理责任。 */
  async createAssignedSupportIn(context: CommunicationContext, input: CreateAssignedGovernanceSupport): Promise<CommunicationReceipt> {
    this.context(context.principal, context.store, context.access);
    this.require(context, "support:read"); this.require(context, "support:manage"); this.require(context, "support:assign");
    if (context.principal.audience !== "operator" || context.access.dataScope !== "all") denied();
    const fingerprint = requestFingerprint({ principal: context.principal, action: "governance-support-create-assign", command: input.command });
    if (fingerprint !== input.fingerprint) throw new MultimodalError("operation_conflict", "原治理提交摘要不符");
    const previous = await context.store.communications.operation(input.command.operationId);
    if (previous.status !== "absent") {
      if (previous.status !== "recorded" || previous.receipt.actorId !== context.access.userId || previous.receipt.fingerprint !== fingerprint)
        throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
      await this.assertReceipt(context, previous.receipt);
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return receipt;
    }
    if (!this.sources.governance) conflict("原治理材料和责任权威尚未装配");
    const governance = await this.sources.governance!.prepareIn(context, input), { current, target } = input.authority.responsibility;
    const now = this.clock().toISOString(), value = SupportCase.parse({ id: randomUUID(), tenantId: context.access.tenantId,
      enterpriseId: current.enterpriseId, assignedUserId: current.assignedUserId, dueAt: current.dueAt,
      requesterUserId: context.access.userId, requesterAudience: "operator", customerId: null, source: null,
      category: input.draft.category === "complaint" ? "complaint" : "suggestion", title: input.draft.title, description: input.draft.description,
      severity: "ordinary", state: "processing", revision: 1, resolution: null, suggestionDecision: "pending", decisionEvidence: null,
      pendingAssignment: { ...target, requestedBy: context.access.userId, requestedAt: now }, governance,
      createdAt: now, updatedAt: now, updatedBy: context.access.userId });
    const entry = SupportEntry.parse({ id: randomUUID(), caseId: value.id, revision: 1, actorId: context.access.userId, audience: "operator",
      kind: "assignment", responsibilityEnterpriseId: current.enterpriseId, visibility: "shared", text: input.draft.requirement,
      evidence: input.draft.evidence, occurredAt: now, recordedAt: now, phoneOutcome: null, attachments: [] });
    await context.store.communications.saveSupport(value, 0, entry);
    const receipt = this.receipt(context, input.command.operationId, current.enterpriseId, "support", value.id, 1, "create_assign");
    await context.store.communications.saveReceipt({ ...receipt, actorId: context.access.userId, fingerprint });
    await this.supportEvent(context, input.command.operationId, value, "support_assigned", input.draft.evidence);
    return receipt;
  }
  private async supportEvent(context: CommunicationContext, operationId: string, value: SupportCase, type: CommunicationEvent["type"], evidence: string) {
    await this.appendIn(context, { tenantId: value.tenantId, enterpriseId: value.enterpriseId, operationId, type, requesterUserId: value.requesterUserId,
      record: { kind: "support", id: value.id, revision: value.revision, state: value.state }, evidence, occurredAt: value.updatedAt });
  }
  async appendIn(context: Pick<CommunicationContext, "store" | "access">, event: CommunicationEvent) {
    const parsed = CommunicationEvent.parse(event);
    if (parsed.tenantId !== context.access.tenantId) denied();
    await context.store.communications.stageEvent(parsed);
  }
  actSupport(principal: CorePrincipal, id: string, input: unknown, requesterAction = false) {
    const parsed = SupportAction.parse(input), requested = requesterAction ? "support:create" : parsed.action === "assign" || parsed.reviewVersion ? "support:assign" : "support:manage";
    return this.change(principal, requested, `support-${id}`, parsed, context => this.actSupportIn(context, id, parsed, requesterAction));
  }
  /** 同一原事务的客服动作主体。草稿发送复用此处，操作收据与提交仍由调用者的原执行器负责。 */
  async actSupportIn(context: CommunicationContext, id: string, input: unknown, requesterAction = false): Promise<CommunicationReceipt> {
    return this.applyActionIn(context, id, input, requesterAction);
  }
  /** 在岗交接只转交本人的当前责任。已撤销成员可补办移交，不改变责任企业或原期限。 */
  async handoffMemberIn(context: CommunicationContext, enterpriseId: string, command: {
    caseId: string; operationId: string; expectedRevision: number; departedId: string; departedRevision: number;
    successorId: string; successorRevision: number; preDeparture?: true;
  }) {
    const { principal, store, access } = context;
    this.context(principal, store, access);
    if (principal.audience !== "operator" || !access.membersRead || access.supervisionRead) denied();
    const members = await store.members(enterpriseId);
    const member = (id: string) => members.find(m => m.enterpriseId === enterpriseId && m.userId === id);
    const admin = member(access.userId), former = member(command.departedId), successor = member(command.successorId);
    if (!admin?.active || admin.role !== "administrator" || !former || former.active !== (command.preDeparture === true)
      || former.revision !== command.departedRevision || former.userId === command.successorId
      || !successor?.active || successor.revision !== command.successorRevision
      || !["administrator", "business", "operations"].includes(successor.role)) denied("请核对原岗位状态及接手人的当前任职");
    const current = await store.communications.support(command.caseId);
    if (!current || current.tenantId !== access.tenantId || current.enterpriseId !== enterpriseId) return denied();
    expected(current.revision, command.expectedRevision);
    const before = current.pendingAssignment ?? current;
    if (command.preDeparture && current.pendingAssignment || before.enterpriseId !== enterpriseId || before.assignedUserId !== command.departedId)
      return conflict("该工单的责任人或待接手人已有变化，请重新核对");
    return this.applyActionIn(context, current.id, {
      action: "assign", operationId: command.operationId, expectedRevision: current.revision,
      enterpriseId, assignedUserId: command.successorId, dueAt: before.dueAt,
      text: "责任企业内部转交，待新负责人确认接手", evidence: command.preDeparture ? "原工单及本企业在岗责任交接" : "原工单及本企业成员变更记录"
    }, false, true);
  }
  private async applyActionIn(context: CommunicationContext, id: string, input: unknown, requesterAction: boolean,
    internalHandoff = false): Promise<CommunicationReceipt> {
    this.context(context.principal, context.store, context.access);
    const parsed = SupportAction.parse(input), permission = parsed.action === "assign" && !internalHandoff ? "support:assign" : "support:manage";
    if (parsed.action !== "reply" && parsed.visibility !== "shared") conflict("责任、处理结果及回访必须可向提交人回读，内部意见请追加内部答复");
    if (parsed.action !== "assign" && [parsed.enterpriseId, parsed.assignedUserId, parsed.dueAt].some(value => value !== undefined)) conflict("仅转交动作可以变更责任及响应期限");
    if (parsed.action !== "follow_up" && (parsed.occurredAt !== undefined || parsed.phoneOutcome !== undefined)) conflict("实际电话时间与接通结果仅用于回访登记");
    // 客户追加与确认沿本人的受权入口，不能据此取得企业客服管理权。
    if (requesterAction && (!["reply", "close", "reopen"].includes(parsed.action) || parsed.visibility !== "shared")) denied();
    const requested = requesterAction ? "support:create" : permission;
    this.require(context, requested);
    const previous = await context.store.communications.support(id); if (!previous) throw new MultimodalError("not_found", "客服工单不存在或不可见");
    const assigning = parsed.action === "assign";
    const deciding = parsed.action === "accept_assignment" || parsed.action === "reject_assignment";
    const notifying = parsed.action === "request_recalculation";
    if (notifying !== Boolean(parsed.report) || notifying && !previous.governance) return conflict("仅重算通知须指定关联治理报告");
    const reviewing = !!previous.governance && (parsed.action === "close" || parsed.action === "reopen" || notifying);
    if (reviewing !== Boolean(parsed.reviewVersion) || reviewing && requesterAction) denied("请从原治理事项核对复核版本");
    if (previous.governance && assigning && !internalHandoff) {
      if (!this.governanceOperator(context) || !context.access.communicationPermissions.includes("support:manage")) denied();
      if (!parsed.enterpriseId || !parsed.assignedUserId || !parsed.dueAt) conflict("治理转交须指定责任企业、接手人和期限");
    }
    if (assigning && (context.principal.audience !== "operator" || !internalHandoff && context.access.dataScope !== "all")) denied();
    if (deciding) await this.assertAssignmentTargetIn(context, previous);
    // 运营复核只核原工单、来源和企业答复，不能借跨企业读权代企业登记结果。
    const role = deciding ? "handoff" : await this.assertSupport(context, previous, !reviewing && (!assigning || internalHandoff));
    expected(previous.revision, parsed.expectedRevision);
    let governanceReview: SupportEntry["governanceReview"];
    if (reviewing) {
      if (!this.governanceOperator(context) || role !== "staff") denied();
      const review = await this.sources.governance?.reviewIn?.(context, previous);
      if (!review) return denied("当前没有可复核的企业处理结果");
      if (parsed.reviewVersion !== review.version) throw new MultimodalError("revision_conflict", "治理原业务已变化，请重新核对后复核");
      if (parsed.action === "close" && review.correctionRequired) conflict("原数据尚未更正，请退回责任方补充");
      governanceReview = { version: review.version, sources: review.sources.map(({ enterpriseId, dataset, id, revision, sourceVersion }) =>
        ({ enterpriseId, dataset, id, revision, sourceVersion })) };
      if (notifying) {
        if (previous.state !== "closed" || !parsed.report || !this.sources.governance?.noticeIn) return conflict("须先复核关闭，再通知责任企业重算");
        governanceReview.reportNoticeKey = await this.sources.governance.noticeIn(context, previous, review, parsed.report);
      }
    }
    if (previous.governance && !assigning && !deciding && !reviewing && previous.assignedUserId !== context.access.userId)
      denied("须由工单当前责任人答复或登记处理结果");
    if (previous.governance && parsed.action === "resolve" && !previous.enterpriseId) denied("须由已接手的企业责任人登记处理结果");
    if (previous.governance && ["approve_suggestion", "revoke_suggestion"].includes(parsed.action)) denied("运营治理事项须沿原复核流程办理");
    if (previous.governance && previous.state === "resolved" && !reviewing && parsed.action !== "follow_up")
      conflict("企业已提交处理结果，须由运营复核或退补");
    const own = role === "requester";
    if (requesterAction && !own) denied("该入口仅办理本人发起的工单");
    if (own && !["reply", "close", "reopen"].includes(parsed.action) || context.principal.audience === "client" && parsed.visibility !== "shared") denied();
    if (previous.state === "closed" && parsed.action !== "reopen" && !notifying) conflict("已关闭工单须先重新开启");
    const now = this.clock().toISOString(), occurredAt = parsed.occurredAt ?? now;
    if (Date.parse(occurredAt) > this.clock().getTime() || Date.parse(occurredAt) < Date.parse(previous.createdAt)) conflict("实际办理时间不能早于工单或位于未来");
    let value: SupportCase = { ...previous, revision: previous.revision + 1, updatedAt: now, updatedBy: context.access.userId };
    let type: CommunicationEvent["type"] = "support_replied", kind: SupportEntry["kind"] = "reply";
    if (parsed.action === "assign") {
      if (!internalHandoff && context.access.dataScope !== "all" || context.principal.audience !== "operator" || own) denied();
      if (parsed.enterpriseId === undefined || parsed.assignedUserId === undefined || parsed.dueAt === undefined) conflict("转交须明确责任企业、负责人及响应期限");
      if (parsed.enterpriseId) {
        const target = await context.store.find(parsed.enterpriseId);
        if (!target || target.tenantId !== context.access.tenantId || target.state !== "active") denied("目标责任企业不可用");
      }
      if (previous.source && parsed.enterpriseId !== previous.enterpriseId || previous.customerId && parsed.enterpriseId !== previous.enterpriseId)
        conflict("关联客户或订单的责任企业不能由工单转交改写");
      if (parsed.assignedUserId) {
        if (!this.sources.assignee) conflict("原受权客服人员核验接点尚未装配");
        await this.sources.assignee!(context, parsed.enterpriseId!, parsed.assignedUserId);
      }
      if (!internalHandoff && parsed.dueAt && Date.parse(parsed.dueAt) <= Date.parse(now)) conflict("转交响应期限须晚于当前时间");
      if (previous.governance) await this.sources.governance!.assignmentIn(context, previous,
        { enterpriseId: parsed.enterpriseId!, assignedUserId: parsed.assignedUserId! });
      value = { ...value, pendingAssignment: { enterpriseId: parsed.enterpriseId!, assignedUserId: parsed.assignedUserId!, dueAt: parsed.dueAt!,
        requestedBy: context.access.userId, requestedAt: now }, state: "processing", resolution: null };
      kind = "assignment"; type = "support_assigned";
    } else if (deciding) {
      const target = previous.pendingAssignment!;
      if (parsed.action === "accept_assignment") {
        value = { ...value, enterpriseId: target.enterpriseId, assignedUserId: context.access.userId, dueAt: target.dueAt };
        kind = "assignment_accepted"; type = "support_assignment_accepted";
      } else { kind = "assignment_rejected"; type = "support_assignment_rejected"; }
      value = { ...value, pendingAssignment: null, state: "processing", resolution: null };
    } else if (parsed.action === "resolve") {
      if (previous.pendingAssignment) conflict("转交尚未确认接手，原责任方须继续协调");
      value = { ...value, state: "resolved", resolution: parsed.text }; kind = "resolution"; type = "support_resolved";
    }
    else if (parsed.action === "follow_up") {
      if (!parsed.occurredAt || !parsed.phoneOutcome || parsed.visibility !== "shared") conflict("电话回访须填写实际时间、接通结果及可回读依据");
      kind = "follow_up"; type = "support_followed_up";
    } else if (notifying) {
      kind = "recalculation_requested"; type = "support_recalculation_requested";
    } else if (parsed.action === "close") {
      const closure = await this.closureIn(context, previous, await context.store.communications.entries(id));
      if (closure.status !== "ready") conflict("处理结果、接手、回访或关联争议退款尚未核清，不能关闭工单");
      value.state = "closed"; kind = "closure"; type = "support_closed";
    } else if (parsed.action === "reopen") { if (!["resolved", "closed"].includes(previous.state)) conflict("当前工单仍在办理"); value.state = "processing"; value.resolution = null; kind = "reopen"; type = "support_reopened"; }
    else if (["approve_suggestion", "revoke_suggestion"].includes(parsed.action)) {
      if (previous.category !== "suggestion") conflict("仅建议工单可以登记采纳决定");
      value.suggestionDecision = parsed.action === "approve_suggestion" ? "approved" : "revoked"; value.decisionEvidence = parsed.evidence;
      kind = "suggestion_decision"; type = "suggestion_decided";
    } else if (parsed.visibility === "shared") { value.state = own || previous.governance ? "processing" : "awaiting_customer"; value.resolution = null; }
    if (parsed.attachments.length) {
      if (!this.sources.attachments) conflict("原文件与客服对象权限接点尚未装配");
      await this.sources.attachments!(context, previous, parsed.attachments);
    }
    const entry = SupportEntry.parse({ id: randomUUID(), caseId: id, revision: value.revision, actorId: context.access.userId, audience: this.audience(context),
      responsibilityEnterpriseId: previous.enterpriseId,
      ...(governanceReview ? { governanceReview } : {}),
      kind, visibility: parsed.visibility, text: parsed.text, evidence: parsed.evidence, occurredAt, recordedAt: now,
      phoneOutcome: parsed.phoneOutcome ?? null, attachments: parsed.attachments });
    await context.store.communications.saveSupport(SupportCase.parse(value), previous.revision, entry);
    if (parsed.visibility === "shared") await this.supportEvent(context, parsed.operationId, value, type, parsed.evidence);
    return this.receipt(context, parsed.operationId, value.enterpriseId, "support", id, value.revision, parsed.action);
  }
}
