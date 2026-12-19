/** 客户咨询、投诉、建议与原共享历史；奖励显示原只读投影并导航原详情，业务办理仍走各原动作。 */
import { z } from "zod";
import { ClientError, type ClientDestination, type ClientItem, type ClientPageRequest, type ClientRoute, type ClientScope, type ClientLifetime } from "@rental-os/platform-client-contracts";
import type { suggestionRewardDestination } from "../../benefits/client";
import { customerSuggestionRewardItems } from "../../benefits/customer-rewards/client";
import { CustomerCreateSupport, CustomerSubject, CustomerSubjectPage, CustomerSupportDetail, CustomerSupportPage, CustomerSupportQuery,
  CustomerSupportResponse, CustomerSupportSubject } from "./contracts";
import { CUSTOMER_COMMUNICATION_ROUTES as routes, current, idOf, label, offsetOf, pagination, type CustomerCommunicationTransport } from "./client-common";
/** 根仅在本端对应读取页已登记时注入正式目的地；未接入不生成可点击入口。 */
export interface CustomerSupportNavigation {
  suggestionRewardDestination?(input: Parameters<typeof suggestionRewardDestination>[0]): ReturnType<typeof suggestionRewardDestination> | undefined;
  statementDestination?(input: { enterpriseId: string; customerId: string; id: string }): ClientDestination | undefined;
  supportAttachmentDestination?(input: { caseId: string; fileId?: string }): ClientDestination | undefined;
}
const categories = { consultation: "咨询", complaint: "投诉", suggestion: "建议" } as const;
const states = { open: "待受理", processing: "处理中", awaiting_customer: "待您补充或反馈", resolved: "已有处理结果", closed: "已关闭" } as const;
const entryKinds = { reply: "答复", assignment: "请求转交", assignment_accepted: "确认接手", assignment_rejected: "未接手并说明原因", resolution: "处理结果", follow_up: "电话回访", closure: "确认关闭", reopen: "重新开启", suggestion_decision: "建议审核" } as const;
const responses = { reply: "补充说明或回复", close: "确认处理结果并关闭", reopen: "补充异议并重开" } as const;
const Basis = z.object({ id: z.string().uuid(), revision: z.number().int().min(1), action: CustomerSupportResponse.shape.action,
  attachmentsStatus: CustomerSupportDetail.shape.attachmentsStatus }).strict();
const parseAttachments = (raw?: string) => {
  const rows = (raw ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (rows.length > 10 || new Set(rows).size !== rows.length) throw new ClientError("unavailable");
  return rows;
};
const CreateBasis = z.object({ subject: CustomerSupportSubject, subjectRevision: z.string().min(1),
  category: CustomerCreateSupport.shape.category, severity: CustomerCreateSupport.shape.severity }).strict();
const categoryOf = (request: ClientPageRequest) => CustomerCreateSupport.shape.category.parse(request.params.category);
function choices(request: ClientPageRequest) {
  const category = categoryOf(request), severity = CustomerCreateSupport.shape.severity.parse(request.params.severity ?? "ordinary");
  if (category !== "complaint" && severity !== "ordinary") throw new ClientError("denied");
  return { category, severity };
}
function subjectOf(request: ClientPageRequest) { return CustomerSupportSubject.parse(JSON.parse(request.params.subject ?? "null")); }
const field = (name: string, title: string, maxLength: number, required = true, multiline = false) => ({ name, label: label(title),
  kind: multiline ? "textarea" as const : "text" as const, maxLength, required });
export function customerSupportRoutes(port: CustomerCommunicationTransport, navigation: CustomerSupportNavigation = {}): ClientRoute[] {
  const detail = async (request: ClientPageRequest, scope: ClientScope, life: ClientLifetime) => {
    const id = idOf(request), result = CustomerSupportDetail.parse(await port.read(`support/${id}`, scope, life));
    if (result.value.id !== id || result.value.tenantId !== scope.principal.tenantId || result.value.requesterUserId !== scope.principal.subjectId) throw new ClientError("denied");
    const rewards = result.suggestionRewards;
    if ((result.rewardStatus === "available") !== Boolean(rewards)) throw new ClientError("unavailable");
    if (rewards && (result.value.category !== "suggestion" || rewards.enterpriseId !== result.value.enterpriseId
      || rewards.customerId !== result.value.customerId || rewards.userId !== scope.principal.subjectId || rewards.suggestion.id !== id))
      throw new ClientError("denied");
    if (rewards && (rewards.suggestion.revision !== result.value.revision || rewards.suggestion.decision !== result.value.suggestionDecision
      || rewards.suggestion.sourceUpdatedAt !== result.value.updatedAt)) throw new ClientError("stale");
    return result;
  };
  const subject = async (request: ClientPageRequest, scope: ClientScope, life: ClientLifetime) => {
    const reference = subjectOf(request), result = CustomerSubject.parse(await port.read("support-subject", scope, life, { reference: JSON.stringify(reference) }));
    if (JSON.stringify(reference) !== JSON.stringify(result.reference)) throw new ClientError("unavailable"); return result;
  };
  const responseRoutes: ClientRoute[] = CustomerSupportResponse.shape.action.options.map(action => ({ id: routes[action], label: label(responses[action]),
    async load(request, scope, life) {
      const result = await detail(request, scope, life); if (!result.allowedActions.includes(action)) throw new ClientError("unavailable");
      return { title: responses[action], description: action === "close" ? "确认您已核对处理结果；关闭不会自动退款、开票或发放奖励。"
        : action === "reopen" ? result.attachmentsStatus === "available"
          ? "说明您的异议或新证据，可附带已归档的工单原文件，沿原工单继续办理。"
          : "说明您的异议或新证据，沿原工单继续办理。"
        : result.attachmentsStatus === "available"
          ? "说明及附带的已归档原文件会成为原工单的对客共享记录。"
          : "说明会成为原工单的对客共享记录。附件上传尚未接入，请勿填写文件链接冒充已上传。",
      items: [{ id: "case", title: result.value.title, detail: result.value.id }, { id: "state", title: "当前进度", detail: states[result.value.state] },
        { id: "resolution", title: "原处理结论", detail: result.value.resolution ?? "尚未登记处理结论" }], emptyText: "原工单当前不可办理。",
      actionBasis: JSON.stringify({ id: result.value.id, revision: result.value.revision, action, attachmentsStatus: result.attachmentsStatus }) };
    }, actions: [{ id: action, label: label(responses[action]), fields: action === "close"
      ? [field("text", "补充内容或确认说明", 2000, true, true)]
      : [field("text", "补充内容或确认说明", 2000, true, true), field("attachments", "证据附件原文件 ID（选填，每行一个 file_*）", 2000, false, true)],
      readReceipt: port.readReceipt,
      prepare: port.prepare(routes[action], action, async (request, values, scope, life, operationId) => {
        const basis = Basis.parse(JSON.parse(request.actionBasis ?? "null")), result = await detail(request, scope, life);
        if (basis.id !== result.value.id || basis.revision !== result.value.revision || basis.action !== action
          || basis.attachmentsStatus !== result.attachmentsStatus || !result.allowedActions.includes(action)) throw new ClientError("unavailable");
        const attachments = action === "close" ? [] : parseAttachments(values.attachments);
        if (attachments.length && result.attachmentsStatus !== "available") throw new ClientError("unavailable");
        return { path: `support/${result.value.id}/responses`, targetId: result.value.id,
          body: CustomerSupportResponse.parse({ operationId, expectedRevision: result.value.revision, action, text: values.text, attachments }) };
      }) }] }));
  return [
    { id: routes.support, label: label("咨询投诉建议"), navigation: true, searchable: true, async load(request, scope, life) {
      const offset = offsetOf(request), query = CustomerSupportQuery.parse({ offset, limit: 20, category: request.params.category,
        state: request.params.state, search: request.search || request.params.search || undefined });
      const page = CustomerSupportPage.parse(await port.read("support", scope, life, query));
      const params: Record<string, string> = { ...(query.category ? { category: query.category } : {}), ...(query.state ? { state: query.state } : {}), ...(query.search ? { search: query.search } : {}) };
      const items: ClientItem[] = [{ id: "new", title: "新建咨询、投诉或建议", destination: { routeId: routes.choose } },
        { id: "all", title: "全部本人工单", destination: { routeId: routes.support } },
        ...Object.entries(categories).map(([category, title]) => ({ id: `category-${category}`, title, destination: { routeId: routes.support, params: { category } } })),
        ...Object.entries(states).map(([state, title]) => ({ id: `state-${state}`, title, destination: { routeId: routes.support, params: { ...params, state } } }))];
      for (const row of page.rows) {
        if (row.tenantId !== scope.principal.tenantId || row.requesterUserId !== scope.principal.subjectId) throw new ClientError("denied");
        items.push({ id: row.id, title: row.title, detail: `${categories[row.category]} · ${row.updatedAt}`, status: states[row.state],
          destination: { routeId: routes.detail, params: { id: row.id } } });
      }
      if (!page.rows.length) items.push({ id: "empty", title: "当前条件下没有本人工单" });
      pagination(items, routes.support, params, offset, page.total);
      return { title: "咨询投诉建议", description: `共 ${page.total} 条当前可读工单；可在原工单追加说明并查看进度。`, items, emptyText: "暂无本人可读工单。" };
    } },
    { id: routes.detail, label: label("客服进度与处理结果"), async load(request, scope, life) {
      const result = await detail(request, scope, life), value = result.value;
      const items: ClientItem[] = [{ id: "id", title: "工单号", detail: value.id }, { id: "category", title: "事项类型", detail: categories[value.category] },
        { id: "description", title: "原问题描述", detail: value.description }, { id: "state", title: "当前办理进度", detail: states[value.state], status: result.overdue ? "已超响应期限" : undefined },
        { id: "responsibility", title: "受理安排", detail: value.responsibility === "handoff_pending" ? "正在转交，原受理方继续负责跟进" : value.responsibility === "assigned" ? "客服已分配处理人" : "待客服明确处理人" },
        { id: "due", title: "响应期限", detail: value.dueAt ?? "待客服明确" },
        { id: "resolution", title: "处理结论", detail: value.resolution ?? "尚未登记处理结论" },
        { id: "follow-up", title: "电话回访", detail: result.followUpStatus === "completed" ? "已登记实际接通结果" : result.followUpStatus === "pending" ? "待继续回访；未接通不代表办结" : "当前无必需回访" }];
      if (value.source?.kind === "statement" && value.enterpriseId && value.customerId) {
        let statementLink: ClientDestination | undefined;
        if (navigation.statementDestination) {
          current(scope, life);
          const target = Object.freeze({ enterpriseId: value.enterpriseId, customerId: value.customerId, id: value.source.id });
          statementLink = navigation.statementDestination(target); current(scope, life);
          if (statementLink && (statementLink.routeId !== "finance-statement" || !statementLink.params
            || statementLink.params.enterpriseId !== target.enterpriseId || statementLink.params.customerId !== target.customerId
            || statementLink.params.id !== target.id || Object.keys(statementLink.params).length !== 3))
            throw new ClientError("unavailable");
        }
        items.push({ id: "source-statement", title: "关联对账单", detail: value.source.id, ...(statementLink ? { destination: statementLink } : {}) });
      }
      let attachmentListLink: ClientDestination | undefined;
      if (result.attachmentsStatus === "available" && navigation.supportAttachmentDestination) {
        current(scope, life);
        attachmentListLink = navigation.supportAttachmentDestination(Object.freeze({ caseId: value.id })); current(scope, life);
        if (attachmentListLink && (attachmentListLink.routeId !== "multimodal.attachment-files" || !attachmentListLink.params
          || attachmentListLink.params.attachmentScene !== "support_case" || attachmentListLink.params.attachmentTargetId !== value.id
          || Object.keys(attachmentListLink.params).length !== 2))
          throw new ClientError("unavailable");
      }
      items.push(result.attachmentsStatus === "available"
        ? { id: "attachments", title: "工单附件", detail: "已接入原受控附件；可在补充说明中上传并附带证据，或查看本工单已归档文件。",
          ...(attachmentListLink ? { destination: attachmentListLink } : {}) }
        : { id: "attachments", title: "附件", detail: "客户附件上传和读取来源尚未接入。现有附件保留在原工单，当前不提供文件定位。" });
      if (value.category === "suggestion") {
        items.push({ id: "suggestion", title: "建议审核", detail: ({ pending: "待审核", approved: "已采纳", revoked: "采纳已撤回" })[value.suggestionDecision] });
        if (result.suggestionRewards) items.push(...customerSuggestionRewardItems(result.suggestionRewards));
        else items.push({ id: "suggestion-rewards-status", title: "奖励结果",
          detail: !value.enterpriseId || !value.customerId ? "本工单未具备准确企业客户关系，当前无法核对奖励。"
            : result.rewardStatus === "not_connected" ? "本工单的奖励读取尚未接入，请从原奖励入口查询。"
            : "当前无法核对本工单奖励，请刷新或从原奖励入口查询。" });
        let destination: ReturnType<typeof suggestionRewardDestination> | undefined;
        if (value.enterpriseId && value.customerId && navigation.suggestionRewardDestination) {
          current(scope, life);
          const target = Object.freeze({ enterpriseId: value.enterpriseId, customerId: value.customerId, suggestionId: value.id });
          destination = navigation.suggestionRewardDestination(target); current(scope, life);
          if (value.tenantId !== scope.principal.tenantId || value.requesterUserId !== scope.principal.subjectId) throw new ClientError("denied");
          if (destination && (destination.routeId !== "finance-suggestion-rewards" || !destination.params
            || destination.params.enterpriseId !== target.enterpriseId || destination.params.customerId !== target.customerId
            || destination.params.suggestionId !== target.suggestionId || Object.keys(destination.params).length !== 3))
            throw new ClientError("unavailable");
        }
        items.push(destination ? { id: "reward", title: "查看建议奖励记录", detail: "实发、撤回及当前积分／券以原奖励页为准；采纳不代表已到账。", destination }
          : { id: "reward", title: "实际奖励", detail: !value.enterpriseId || !value.customerId
            ? "本工单未具备准确企业客户关系，奖励读取当前不可用；采纳不代表已到账。"
            : "原奖励详情入口尚未接入；建议采纳不代表积分或券已到账。" });
      }
      if (value.state === "resolved" && result.closure.status !== "ready") items.push({ id: "closure", title: "关闭前待办", detail: result.closure.reasons.map(reason => ({
        resolution_required: "待登记处理结论", assignment_pending: "待新责任方确认接手", follow_up_pending: "待回访接通", business_dispute: "关联账单仍有争议",
        refund_pending: "关联退款尚未处理完毕", business_unavailable: "关联业务结果尚待核实" })[reason]).join("；") });
      for (const entry of [...result.entries].sort((a, b) => a.revision - b.revision)) {
        const attachmentNote = !entry.attachmentCount ? ""
          : result.attachmentsStatus === "available" ? `\n已附原文件：${entry.attachments.join("、")}` : `\n原记录有 ${entry.attachmentCount} 个附件，当前文件来源未接入。`;
        items.push({ id: entry.id,
          title: `${entry.author === "me" ? "本人" : "客服"} · ${entryKinds[entry.kind]}`,
          detail: `${entry.occurredAt}\n${entry.text}${entry.evidence !== entry.text ? `\n办理依据：${entry.evidence}` : ""}${attachmentNote}`,
          status: entry.phoneOutcome ? entry.phoneOutcome === "reached" ? "实际接通" : "未接通，待跟进" : undefined });
        if (result.attachmentsStatus === "available" && navigation.supportAttachmentDestination) {
          for (const fileId of entry.attachments) {
            current(scope, life);
            const fileLink = navigation.supportAttachmentDestination(Object.freeze({ caseId: value.id, fileId })); current(scope, life);
            if (!fileLink) continue;
            if (fileLink.routeId !== "multimodal.attachment-file" || !fileLink.params
              || fileLink.params.attachmentScene !== "support_case" || fileLink.params.attachmentTargetId !== value.id
              || fileLink.params.fileId !== fileId || Object.keys(fileLink.params).length !== 3)
              throw new ClientError("unavailable");
            items.push({ id: `entry-attachment-${entry.id}-${fileId}`, title: `查看工单附件 ${fileId}`, detail: `关联记录修订 #${entry.revision}`, destination: fileLink });
          }
        }
      }
      for (const action of result.allowedActions) items.push({ id: `action-${action}`, title: responses[action], destination: { routeId: routes[action], params: { id: value.id } } });
      return { title: value.title, description: "展示原文、共享答复及办理记录。客户未回复不视为接受；退款、发票及奖励以对应业务实际结果为准。", items, emptyText: "工单当前不可读。" };
    } },
    { id: routes.choose, label: label("选择客服事项"), async load(request, scope, life) {
      // 页准入读取原本人入口；不能仅凭静态选项获得业务权限。
      await port.read("support", scope, life, { offset: 0, limit: 1 });
      if (!request.params.category) return { title: "选择事项类型", emptyText: "请选择事项类型。", items: Object.entries(categories).map(([category, title]) => ({ id: category, title,
        destination: { routeId: routes.choose, params: { category } } })) };
      const category = categoryOf(request);
      if (category === "complaint" && !request.params.severity) return { title: "投诉严重程度", emptyText: "请选择严重程度。", items: [
        { id: "ordinary", title: "普通投诉", destination: { routeId: routes.choose, params: { category, severity: "ordinary" } } },
        { id: "serious", title: "严重投诉", detail: "须由客服登记真实电话回访；未接通保持待跟进。", destination: { routeId: routes.choose, params: { category, severity: "serious" } } }] };
      const params = choices(request);
      return { title: `新建${categories[category]}：选择关联范围`, emptyText: "请选择平台问题或原业务。", items: [
        { id: "platform", title: "平台使用问题", destination: { routeId: routes.create, params: { ...params, subject: JSON.stringify({ kind: "platform" }) } } },
        { id: "business", title: "本人的订单或服务", destination: { routeId: routes.subjects, params: { ...params, kind: "business" } } },
        { id: "statement", title: "本人的费用对账单", destination: { routeId: routes.subjects, params: { ...params, kind: "statement" } } },
        { id: "customer", title: "当前获权客户组织", destination: { routeId: routes.subjects, params: { ...params, kind: "customer" } } }] };
    } },
    { id: routes.subjects, label: label("选择原客服业务对象"), searchable: true, async load(request, scope, life) {
      const params = choices(request), offset = offsetOf(request), kind = z.enum(["business", "customer", "statement"]).parse(request.params.kind);
      const search = request.search || request.params.search || undefined;
      const page = CustomerSubjectPage.parse(await port.read("support-subjects", scope, life, { kind, offset, limit: 20, search }));
      const items: ClientItem[] = page.rows.map(row => ({ id: JSON.stringify(row.reference), title: row.label,
        destination: { routeId: routes.create, params: { ...params, subject: JSON.stringify(row.reference) } } }));
      pagination(items, routes.subjects, { ...params, kind, ...(search ? { search } : {}) }, offset, page.total);
      return { title: kind === "statement" ? "本人费用对账单" : kind === "business" ? "本人订单或服务" : "当前客户组织", description: page.status === "not_connected" ? "原对象选择来源尚未接入，当前不能从此入口关联。" : `共 ${page.total} 个当前获权对象；提交时再次核对。`,
        items, emptyText: page.status === "not_connected" ? "对象来源未接入。" : "当前没有可选对象。" };
    } },
    { id: routes.create, label: label("填写咨询投诉建议"), async load(request, scope, life) {
      const selected = await subject(request, scope, life), selectedChoices = choices(request);
      return { title: `提交${categories[selectedChoices.category]}`, description: "填写问题及方便回访的联系方式；提交生成原工单后，可在原工单补充说明并附带受控证据文件。",
        items: [{ id: "subject", title: "关联对象", detail: selected.label }, { id: "severity", title: "严重程度", detail: selectedChoices.severity === "serious" ? "严重投诉，须真实电话回访" : "普通" }], emptyText: "所选对象当前不可用。",
        actionBasis: JSON.stringify({ subject: selected.reference, subjectRevision: selected.revision, ...selectedChoices }) };
    }, actions: [{ id: "create-support", label: label("提交客服事项"), fields: [field("title", "问题标题", 160), field("description", "问题描述", 1700, true, true),
      field("contact", "方便回访的联系方式（选填）", 200, false)], readReceipt: port.readReceipt,
      prepare: port.prepare(routes.create, "create-support", async (request, values, scope, life, operationId) => {
        const basis = CreateBasis.parse(JSON.parse(request.actionBasis ?? "null")), selected = await subject(request, scope, life), selectedChoices = choices(request);
        if (JSON.stringify(basis.subject) !== JSON.stringify(selected.reference) || basis.subjectRevision !== selected.revision
          || basis.category !== selectedChoices.category || basis.severity !== selectedChoices.severity) throw new ClientError("unavailable");
        const contact = z.string().trim().max(200).parse(values.contact ?? ""), description = z.string().trim().min(1).max(1700).parse(values.description);
        return { path: "support", targetId: "new-support", body: CustomerCreateSupport.parse({ operationId, subject: selected.reference, ...selectedChoices,
          title: values.title, description: `${description}${contact ? `\n回访联系方式：${contact}` : ""}` }) };
      }) }] }, ...responseRoutes
  ];
}
