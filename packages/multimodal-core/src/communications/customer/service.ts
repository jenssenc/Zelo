/** 客户办理门面：写入全部委托原CommunicationService；读取采用客户投影及原操作复权，不新增消息或工单账。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { CommunicationReceipt, CommunicationReceiptLookup, type CommunicationPermission, type SupportCase, type SupportEntry } from "../contracts";
import type { CommunicationContext, CommunicationExecution } from "../ports";
import type { MultimodalCommunicationService } from "../service";
import { CustomerChangeMessages, CustomerCreateSupport, CustomerMessageTopic, CustomerSaveSubscription, CustomerSubject,
  CustomerSubjectPage, CustomerSubjectQuery, CustomerSubscriptions, CustomerSupportCase, CustomerSupportDetail, CustomerSupportEntry,
  CustomerSupportPage, CustomerSupportQuery, CustomerSupportResponse, CustomerSupportSubject } from "./contracts";
import type { CustomerCommunicationSources } from "./sources";
const Id = z.string().uuid();
const denied = (): never => { throw new MultimodalError("denied", "该入口仅供当前客户办理本人消息与客服事项"); };
function client(principal: CorePrincipal) { if (principal.audience !== "client") denied(); }
function caseProjection(principal: CorePrincipal, value: SupportCase) {
  if (value.tenantId !== principal.tenantId || value.requesterUserId !== principal.subjectId || value.requesterAudience !== "client") denied();
  return CustomerSupportCase.parse({ ...CustomerSupportCase.omit({ responsibility: true }).strip().parse(value),
    responsibility: value.pendingAssignment ? "handoff_pending" : value.assignedUserId ? "assigned" : "awaiting_assignment" });
}
function entryProjection(principal: CorePrincipal, entry: SupportEntry) {
  return CustomerSupportEntry.parse({ ...CustomerSupportEntry.omit({ author: true, attachmentCount: true }).strip().parse(entry),
    author: entry.audience === "client" && entry.actorId === principal.subjectId ? "me" : "service", attachmentCount: entry.attachments.length });
}
export class MultimodalCustomerCommunicationService {
  constructor(private readonly original: MultimodalCommunicationService, private readonly execution: CommunicationExecution,
    private readonly sources: CustomerCommunicationSources = {}) {}
  private read<T>(principal: CorePrincipal, permission: CommunicationPermission, work: (context: CommunicationContext) => Promise<T>, originalReceipt = false) {
    client(principal);
    return this.execution.run({ principal, permission, targetAudience: "client", purpose: originalReceipt ? "original_receipt" : "business" }, async (store, access) => {
      if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId || !access.communicationPermissions.includes(permission)) denied();
      return work({ store, access, principal });
    });
  }
  messages(principal: CorePrincipal, input: unknown) { client(principal); return this.original.messages(principal, input); }
  message(principal: CorePrincipal, id: string) { client(principal); return this.original.message(principal, Id.parse(id)); }
  changeMessages(principal: CorePrincipal, input: unknown) { client(principal); return this.original.changeMessages(principal, CustomerChangeMessages.parse(input)); }
  async subscriptions(principal: CorePrincipal) {
    client(principal); const result = await this.original.subscriptions(principal);
    return CustomerSubscriptions.parse({ channels: result.channels, rows: CustomerMessageTopic.options.map(topic => {
      const row = result.rows.find(value => value.topic === topic);
      // 原communication platform默认接收业务事件；新闻仍由独立分类订阅入口办理。
      return { topic, enabled: row ? row.enabled && row.channels.includes("in_app") : true, revision: row?.revision ?? 0,
        inherited: !row, updatedAt: row?.updatedAt ?? null };
    }) });
  }
  subscribe(principal: CorePrincipal, input: unknown) { client(principal); return this.original.subscribe(principal, CustomerSaveSubscription.parse(input)); }
  async supportPage(principal: CorePrincipal, input: unknown) {
    client(principal); const page = await this.original.supportPage(principal, CustomerSupportQuery.parse(input));
    return CustomerSupportPage.parse({ total: page.total, rows: page.rows.map(value => caseProjection(principal, value)) });
  }
  async supportDetail(principal: CorePrincipal, id: string) {
    client(principal); const detail = await this.original.supportDetail(principal, Id.parse(id));
    const canRespond = await this.read(principal, "support:read", async context => context.access.communicationPermissions.includes("support:create"));
    const allowedActions: Array<z.infer<typeof CustomerSupportResponse>["action"]> = !canRespond ? [] : detail.value.state === "closed" ? ["reopen"] : ["reply"];
    if (canRespond && detail.value.state === "resolved") {
      allowedActions.push("reopen"); if (detail.closure.status === "ready") allowedActions.push("close");
    }
    return CustomerSupportDetail.parse({ value: caseProjection(principal, detail.value),
      entries: detail.entries.filter(entry => entry.visibility === "shared").map(entry => entryProjection(principal, entry)),
      followUpStatus: detail.followUpStatus, closure: detail.closure, overdue: detail.overdue, allowedActions, attachmentsStatus: "not_connected", rewardStatus: "not_connected" });
  }
  createSupport(principal: CorePrincipal, input: unknown) {
    client(principal); const { subject, ...command } = CustomerCreateSupport.parse(input);
    // 用户只提交明确平台/客户/原业务引用；原createSupport在写事务内重新核客户成员和业务对象。
    return this.original.createSupport(principal, { ...command, enterpriseId: subject.kind === "platform" ? null : subject.enterpriseId,
      customerId: subject.kind === "platform" ? null : subject.customerId, source: subject.kind === "business" ? subject.source : null });
  }
  respond(principal: CorePrincipal, id: string, input: unknown) {
    client(principal); const command = CustomerSupportResponse.parse(input);
    return this.original.actSupport(principal, Id.parse(id), { ...command, evidence: command.text, visibility: "shared", attachments: [] }, true);
  }
  private async organization(context: CommunicationContext, reference: Extract<CustomerSupportSubject, { kind: "customer" }>) {
    const enterprise = await context.store.find(reference.enterpriseId), party = await context.store.directory.party(reference.enterpriseId, reference.customerId);
    const members = await context.store.directory.customerMembers(reference.enterpriseId, reference.customerId);
    if (!enterprise || enterprise.tenantId !== context.access.tenantId || !["active", "suspended"].includes(enterprise.state)
      || !party || party.tenantId !== context.access.tenantId || party.enterpriseId !== enterprise.id || party.kind !== "customer"
      || party.entityKind !== "organization" || party.state === "deleted" || !members.some(row => row.active && row.userId === context.access.userId)) denied();
    return CustomerSubject.parse({ reference, label: party!.legalName, revision: String(party!.revision) });
  }
  async subjectPage(principal: CorePrincipal, input: unknown) {
    const query = CustomerSubjectQuery.parse(input);
    await this.read(principal, "support:read", async () => undefined);
    if (query.kind === "business") return this.sources.businesses
      ? CustomerSubjectPage.parse({ status: "available", ...await this.sources.businesses(principal, query) })
      : CustomerSubjectPage.parse({ status: "not_connected", rows: [], total: 0 });
    return this.read(principal, "support:read", async context => {
      if (!this.sources.organizationsIn) return CustomerSubjectPage.parse({ status: "not_connected", rows: [], total: 0 });
      const candidates = await this.sources.organizationsIn(context), rows = [], seen = new Set<string>();
      for (const candidate of candidates) {
        const reference = CustomerSupportSubject.options[1].parse({ kind: "customer", ...candidate }), key = JSON.stringify(reference);
        if (seen.has(key)) continue; seen.add(key);
        try { const row = await this.organization(context, reference); if (!query.search || row.label.includes(query.search)) rows.push(row); }
        catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
      }
      return CustomerSubjectPage.parse({ status: "available", rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length });
    });
  }
  async subject(principal: CorePrincipal, input: unknown) {
    const reference = CustomerSupportSubject.parse(input);
    if (reference.kind === "business") {
      await this.read(principal, "support:create", async () => undefined);
      if (!this.sources.business) throw new MultimodalError("state_conflict", "原订单或服务选择接点尚未接入");
      // 原订单服务拥有其读取边界，不在消息Native回调内嵌套另一个执行入口。
      return CustomerSubject.parse(await this.sources.business(principal, reference));
    }
    return this.read(principal, "support:create", async context => {
      if (reference.kind === "platform") return CustomerSubject.parse({ reference, label: "平台使用问题", revision: "platform" });
      return this.organization(context, reference);
    });
  }
  receipt(principal: CorePrincipal, id: string, kind: CommunicationReceipt["communications"]["kind"]) {
    Id.parse(id);
    return this.read(principal, kind === "support" ? "support:read" : "messages:read", async context => {
      const result = await context.store.communications.operation(id);
      if (result.status !== "recorded" || result.receipt.communications.kind !== kind) return CommunicationReceiptLookup.parse({ status: "unavailable" });
      await this.original.assertReceipt(context, result.receipt);
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = result.receipt;
      return CommunicationReceiptLookup.parse({ status: "recorded", receipt });
    }, true);
  }
}
