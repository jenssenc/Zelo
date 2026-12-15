/** 客户咨询、投诉、建议与原共享历史；正文只交原客服动作，不允许内部回复、指派、奖励或代客户经营。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientPageRequest, type ClientRoute, type ClientScope, type ClientLifetime } from "@rental-os/platform-client-contracts";
import { CustomerCreateSupport, CustomerSubject, CustomerSubjectPage, CustomerSupportDetail, CustomerSupportPage, CustomerSupportQuery,
  CustomerSupportResponse, CustomerSupportSubject } from "./contracts";
import { CUSTOMER_COMMUNICATION_ROUTES as routes, idOf, label, offsetOf, pagination, type CustomerCommunicationTransport } from "./client-common";
const categories = { consultation: "咨询", complaint: "投诉", suggestion: "建议" } as const;
const states = { open: "待受理", processing: "处理中", awaiting_customer: "待您补充或反馈", resolved: "已有处理结果", closed: "已关闭" } as const;
const entryKinds = { reply: "答复", assignment: "请求转交", assignment_accepted: "确认接手", assignment_rejected: "未接手并说明原因", resolution: "处理结果", follow_up: "电话回访", closure: "确认关闭", reopen: "重新开启", suggestion_decision: "建议审核" } as const;
const responses = { reply: "补充说明或回复", close: "确认处理结果并关闭", reopen: "补充异议并重开" } as const;
const Basis = z.object({ id: z.string().uuid(), revision: z.number().int().min(1), action: CustomerSupportResponse.shape.action }).strict();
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
export function customerSupportRoutes(port: CustomerCommunicationTransport): ClientRoute[] {
  const detail = async (request: ClientPageRequest, scope: ClientScope, life: ClientLifetime) => {
    const id = idOf(request), result = CustomerSupportDetail.parse(await port.read(`support/${id}`, scope, life));
    if (result.value.id !== id || result.value.tenantId !== scope.principal.tenantId || result.value.requesterUserId !== scope.principal.subjectId) throw new ClientError("denied");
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
        : action === "reopen" ? "说明您的异议或新证据，沿原工单继续办理。" : "说明会成为原工单的对客共享记录。附件上传尚未接入，请勿填写文件链接冒充已上传。",
      items: [{ id: "case", title: result.value.title, detail: result.value.id }, { id: "state", title: "当前进度", detail: states[result.value.state] },
        { id: "resolution", title: "原处理结论", detail: result.value.resolution ?? "尚未登记处理结论" }], emptyText: "原工单当前不可办理。",
      actionBasis: JSON.stringify({ id: result.value.id, revision: result.value.revision, action }) };
    }, actions: [{ id: action, label: label(responses[action]), fields: [field("text", "补充内容或确认说明", 2000, true, true)], readReceipt: port.readReceipt,
      prepare: port.prepare(routes[action], action, async (request, values, scope, life, operationId) => {
        const basis = Basis.parse(JSON.parse(request.actionBasis ?? "null")), result = await detail(request, scope, life);
        if (basis.id !== result.value.id || basis.revision !== result.value.revision || basis.action !== action || !result.allowedActions.includes(action)) throw new ClientError("unavailable");
        return { path: `support/${result.value.id}/responses`, targetId: result.value.id,
          body: CustomerSupportResponse.parse({ operationId, expectedRevision: result.value.revision, action, text: values.text }) };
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
        { id: "follow-up", title: "电话回访", detail: result.followUpStatus === "completed" ? "已登记实际接通结果" : result.followUpStatus === "pending" ? "待继续回访；未接通不代表办结" : "当前无必需回访" },
        { id: "attachments", title: "附件", detail: "客户附件上传和读取来源尚未接入。现有附件保留在原工单，当前不提供文件定位。" }];
      if (value.category === "suggestion") items.push({ id: "suggestion", title: "建议审核", detail: ({ pending: "待审核", approved: "已采纳", revoked: "采纳已撤回" })[value.suggestionDecision] },
        { id: "reward", title: "实际奖励", detail: "本工单奖励结果来源尚未接入；建议采纳不代表积分或券已到账。" });
      if (value.state === "resolved" && result.closure.status !== "ready") items.push({ id: "closure", title: "关闭前待办", detail: result.closure.reasons.map(reason => ({
        resolution_required: "待登记处理结论", assignment_pending: "待新责任方确认接手", follow_up_pending: "待回访接通", business_dispute: "关联账单仍有争议",
        refund_pending: "关联退款尚未处理完毕", business_unavailable: "关联业务结果尚待核实" })[reason]).join("；") });
      for (const entry of [...result.entries].sort((a, b) => a.revision - b.revision)) items.push({ id: entry.id,
        title: `${entry.author === "me" ? "本人" : "客服"} · ${entryKinds[entry.kind]}`,
        detail: `${entry.occurredAt}\n${entry.text}${entry.evidence !== entry.text ? `\n办理依据：${entry.evidence}` : ""}${entry.attachmentCount ? `\n原记录有 ${entry.attachmentCount} 个附件，当前文件来源未接入。` : ""}`,
        status: entry.phoneOutcome ? entry.phoneOutcome === "reached" ? "实际接通" : "未接通，待跟进" : undefined });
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
        { id: "customer", title: "当前获权客户组织", destination: { routeId: routes.subjects, params: { ...params, kind: "customer" } } }] };
    } },
    { id: routes.subjects, label: label("选择原客服业务对象"), searchable: true, async load(request, scope, life) {
      const params = choices(request), offset = offsetOf(request), kind = z.enum(["business", "customer"]).parse(request.params.kind);
      const search = request.search || request.params.search || undefined;
      const page = CustomerSubjectPage.parse(await port.read("support-subjects", scope, life, { kind, offset, limit: 20, search }));
      const items: ClientItem[] = page.rows.map(row => ({ id: JSON.stringify(row.reference), title: row.label,
        destination: { routeId: routes.create, params: { ...params, subject: JSON.stringify(row.reference) } } }));
      pagination(items, routes.subjects, { ...params, kind, ...(search ? { search } : {}) }, offset, page.total);
      return { title: kind === "business" ? "本人订单或服务" : "当前客户组织", description: page.status === "not_connected" ? "原对象选择来源尚未接入，当前不能从此入口关联。" : `共 ${page.total} 个当前获权对象；提交时再次核对。`,
        items, emptyText: page.status === "not_connected" ? "对象来源未接入。" : "当前没有可选对象。" };
    } },
    { id: routes.create, label: label("填写咨询投诉建议"), async load(request, scope, life) {
      const selected = await subject(request, scope, life), selectedChoices = choices(request);
      return { title: `提交${categories[selectedChoices.category]}`, description: "填写问题及方便回访的联系方式。当前附件上传未接入；成功后可在原工单补充文字说明。",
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
