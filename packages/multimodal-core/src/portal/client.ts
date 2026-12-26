/** 正式client贡献适配，复用宿主HTTP、ClientSession/Access及原操作存储；不含Node服务端实现。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientOperationResult, type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { parseClientRichText, type ClientRichTextNode } from "@rental-os/platform-contracts/rich-text";
export { parseClientRichText, type ClientRichTextNode } from "@rental-os/platform-contracts/rich-text";
import type { OrdersClientRequest } from "../orders/client";
import { ChangeCooperation, ModeratePortalComment, PortalComment, PortalCooperation, PortalCooperationProgress, PortalPage, PortalPreference, PortalReceipt, CooperationTask, PortalReceiptLookup, PublicPortalCategory, PublicPortalComments,
  PublicPortalContent, PublicPortalPage, RecordPortalRead, ReportPortalComment, SavePortalPreference, SubmitCooperation, SubmitPortalComment } from "./contracts";
export const PORTAL_CLIENT_ROUTES = { content: "portal-content", article: "portal-article", comments: "portal-comments", comment: "portal-comment", myComments: "portal-my-comments", ownComment: "portal-own-comment", reports: "portal-my-reports", preferences: "portal-preferences",
  application: "portal-cooperation-request", applications: "portal-cooperations", cooperation: "portal-cooperation", task: "portal-cooperation-task" } as const;
const Basis = z.object({ id: z.string(), revision: z.number().int().min(0), materialNames: z.array(z.string()).optional(), taskId: z.string().uuid().optional(),
  preference: PortalPreference.pick({ enabled: true, categoryIds: true }).optional(),
  progress: CooperationTask.pick({ files: true, completionEvidence: true, delayReason: true }).optional() }).strict();
const actionKinds: Record<string, string> = { "record-read": "record_read", "submit-comment": "submit_comment", "report-comment": "report_comment", "withdraw-comment": "moderate_comment", "save-preferences": "save_preference",
  "submit-cooperation": "submit_cooperation", "supplement-cooperation": "cooperation_supplement", "feedback-cooperation": "cooperation_feedback", "withdraw-cooperation": "cooperation_withdraw", "progress-cooperation": "cooperation_task_progress" };
const receiptActions: Record<string, readonly string[]> = { [PORTAL_CLIENT_ROUTES.article]: ["record-read"], [PORTAL_CLIENT_ROUTES.comments]: ["submit-comment"],
  [PORTAL_CLIENT_ROUTES.comment]: ["submit-comment", "report-comment"], [PORTAL_CLIENT_ROUTES.ownComment]: ["withdraw-comment"], [PORTAL_CLIENT_ROUTES.preferences]: ["save-preferences"],
  [PORTAL_CLIENT_ROUTES.application]: ["submit-cooperation"], [PORTAL_CLIENT_ROUTES.cooperation]: ["supplement-cooperation", "feedback-cooperation", "withdraw-cooperation"], [PORTAL_CLIENT_ROUTES.task]: ["progress-cooperation"] };
const stateLabels: Record<string, string> = { submitted: "已提交", reviewing: "受理中", needs_materials: "待补件", accepted: "已受理", rejected: "已拒绝", agreement: "协议阶段", implementing: "实施中", completed: "已完成", withdrawn: "已撤回", pending: "待审核", approved: "已通过", resolved: "已处理", dismissed: "已驳回" };
function current(scope: ClientScope, lifetime: ClientLifetime) { lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied"); }
function basis(request: ClientPageRequest) {
  if (!request.actionBasis) throw new ClientError("unavailable"); const value = Basis.parse(JSON.parse(request.actionBasis));
  if (request.params.id && request.params.id !== value.id) throw new ClientError("unavailable"); return value;
}
const split = (value = "") => value.split("\n").map(v => v.trim()).filter(Boolean);
/** 文本表单用名称：说明逐行录入；文件仍走原ACL文件标识，不接受URL。 */
function materials(values: Readonly<Record<string, string>>) {
  const attachments = split(values.files).map(line => { const [name, fileId, version, caption] = line.split(" | ").map(value => value.trim()); if (!name || !fileId || !version || !caption) throw new Error("文件请逐行填写：材料名称 | 原文件标识 | 原版本 | 说明"); return { name, file: { fileId, version, caption, kind: "document" as const } }; });
  const result = split(values.materials).map(line => { const index = line.indexOf("："); if (index <= 0 || index === line.length - 1) throw new Error("材料请逐行填写：材料名称：说明");
    const name = line.slice(0, index); return { name, description: line.slice(index + 1), files: attachments.filter(item => item.name === name).map(item => item.file) }; });
  if (attachments.some(file => !result.some(material => material.name === file.name))) throw new Error("文件所属材料名称须与已填写材料一致");
  return result;
}
function plain(body: string) {
  const text = (nodes: ClientRichTextNode[]): string => nodes.map(n => n.type === "text" ? n.text : text(n.children)).join("\n");
  const nodes = parseClientRichText(body); return nodes ? text(nodes) : body;
}
function rejected(error: unknown) { const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied" || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? ""); }
export function createPortalClientPort(http: OrdersClientRequest) {
  const routes = PORTAL_CLIENT_ROUTES;
  const read = async (path: string, scope: ClientScope, lifetime: ClientLifetime, query?: Record<string, unknown>) => { current(scope, lifetime); const result = await http.request(path, { method: "get", query }, lifetime); current(scope, lifetime); return result; };
  const receiptResult = (input: unknown, reference: ClientOperationReference, scope: ClientScope): ClientOperationResult => {
    const receipt = PortalReceipt.parse(input);
    if (receipt.operationId !== reference.operationKey || receipt.tenantId !== scope.principal.tenantId || receipt.actorAudience !== "client" || receipt.action !== actionKinds[reference.actionId]) throw new ClientError("unavailable");
    const kind = reference.actionId === "record-read" ? "content" : reference.actionId === "report-comment" ? "report"
      : reference.actionId === "save-preferences" ? "preference" : reference.actionId.endsWith("-comment") ? "comment" : "cooperation";
    const [record] = receipt.records;
    if (receipt.records.length !== 1 || record.kind !== kind || (!["submit-comment", "report-comment", "submit-cooperation", "save-preferences"].includes(reference.actionId)
      && record.id !== reference.targetId)) throw new ClientError("unavailable");
    const message = kind === "content" ? receipt.readCounted === true ? "已记录本次阅读。" : "已核对原阅读记录。"
      : kind === "cooperation" ? "合作申请号 " + record.id + " · 版本 " + record.revision + "。请在我的合作申请中查看进度。"
      : kind === "preference" ? "兴趣设置已记录，请重新读取当前偏好。"
      : (kind === "comment" ? "评论" : "举报") + "编号 " + record.id + " · 版本 " + record.revision + "。请在本人记录中核对处理结果。";
    return { status: "recorded", reference, message };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    current(scope, lifetime); if (reference.coreId !== "multimodal" || !receiptActions[reference.routeId]?.includes(reference.actionId)) throw new ClientError("denied");
    const result = PortalReceiptLookup.parse(await read(`/my/portal/operations/${z.string().uuid().parse(reference.operationKey)}`, scope, lifetime));
    return result.status === "recorded" ? receiptResult(result.receipt, reference, scope) : { status: "unknown", reference };
  };
  const prepare = (routeId: string, actionId: string, build: (request: ClientPageRequest, values: Readonly<Record<string, string>>, operationId: string) => { path: string; body: unknown }): ClientAction["prepare"] => async (request, values, scope, lifetime) => {
    current(scope, lifetime); const operationId = crypto.randomUUID(), command = build(request, values, operationId), captured = JSON.parse(JSON.stringify(command.body));
    const reference: ClientOperationReference = Object.freeze({ operationKey: operationId, coreId: "multimodal", routeId, actionId, targetId: request.params.id ?? "preferences" });
    let attempted = false;
    return { reference, execute: async active => {
      current(scope, active); if (attempted) return readReceipt(reference, scope, active); attempted = true;
      try { const value = await http.request(command.path, { method: "post", body: captured, retryAuthentication: false }, active); current(scope, active); return receiptResult(value, reference, scope); }
      catch (error) { current(scope, active); return rejected(error) ? { status: "rejected", reference, message: "当前版本或业务条件已变化，请重新读取后办理。" } : { status: "unknown", reference }; }
    } };
  };
  const pageItems = (items: ClientItem[], request: ClientPageRequest, routeId: string, total: number) => {
    const offset = Number(request.params.offset ?? 0); if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId, params: { ...request.params, offset: String(Math.max(0, offset - 20)) } } });
    if (offset + 20 < total) items.push({ id: "next", title: "下一页", destination: { routeId, params: { ...request.params, offset: String(offset + 20) } } }); return items;
  };
  const content: ClientRoute["load"] = async (request, scope, lifetime) => {
    const result = PublicPortalPage.parse(await read("/my/portal/content", scope, lifetime, { offset: Number(request.params.offset ?? 0), limit: 20, search: request.search,
      ...(request.params.categoryId ? { categoryId: request.params.categoryId } : {}), sort: request.params.sort ?? "interest" }));
    const orderItems: ClientItem[] = [{ id: "sort-public", title: "公共顺序", destination: { routeId: routes.content, params: { ...request.params, offset: "0", sort: "public" } } },
      { id: "sort-interest", title: "按已启用兴趣排序", destination: { routeId: routes.content, params: { ...request.params, offset: "0", sort: "interest" } } },
      { id: "sort-latest", title: "最新发布", destination: { routeId: routes.content, params: { ...request.params, offset: "0", sort: "latest" } } },
      { id: "sort-popular", title: "过去 7 天热门", destination: { routeId: routes.content, params: { ...request.params, offset: "0", sort: "popular" } } }];
    return { title: "新闻与公开内容", description: result.window ? `热门统计窗口 ${result.window.from} 至 ${result.window.until}` : "采用当前公开内容和您获权的客户内容。",
      items: [...orderItems, ...pageItems(result.rows.map(row => ({ id: row.id, title: row.title, detail: `${row.categoryName} · ${row.sourceName} · ${row.publishedAt}\n${row.summary}\n${row.recommendation}`, destination: { routeId: routes.article, params: { id: row.id, revision: String(row.revision) } } })), request, routes.content, result.total)], emptyText: "暂无当前可见内容。" };
  };
  const article: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = z.string().uuid().parse(request.params.id), value = PublicPortalContent.parse(await read(`/my/portal/content/${id}`, scope, lifetime)); if (value.id !== id || request.params.revision !== undefined && String(value.revision) !== request.params.revision) throw new ClientError("unavailable");
    const items: ClientItem[] = [{ id: "source", title: value.sourceName, detail: `来源 ${value.sourceObservedAt} · 首次发布 ${value.originalPublishedAt} · 版本 ${value.revision}` }, { id: "body", title: value.title, detail: plain(value.body) },
      ...value.details.map((item, index) => ({ id: `detail-${index}`, title: item.label, detail: item.value }))];
    if (value.commentsEnabled) items.push({ id: "comments", title: "评论与回复", destination: { routeId: routes.comments, params: { id, revision: String(value.revision) } } });
    if (value.opportunity) items.push(value.archived || Date.parse(value.opportunity.deadline) <= Date.now()
      ? { id: "closed", title: "本期合作申请已截止", detail: value.opportunity.deadline }
      : { id: "apply", title: "申请本合作机会", destination: { routeId: routes.application, params: { id, revision: String(value.revision) } } });
    if (value.serviceRequest && !value.archived) items.push({ id: "service", title: "填写服务需求", destination: { routeId: value.serviceRequest.routeId,
      params: { targetEnterpriseId: value.serviceRequest.enterpriseId, contentId: id, contentRevision: String(value.revision) } } });
    items.push({ id: "subscriptions", title: "分类订阅与渠道状态", destination: { routeId: "message-news-subscription", params: { categoryId: value.categoryId } } });
    return { title: value.title, description: value.summary, items, emptyText: "内容当前不可用。", actionBasis: JSON.stringify({ id, revision: value.revision }) };
  };
  const comments: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = z.string().uuid().parse(request.params.id), content = PublicPortalContent.parse(await read(`/my/portal/content/${id}`, scope, lifetime));
    if (content.id !== id || !content.commentsEnabled || request.params.revision !== undefined && String(content.revision) !== request.params.revision) throw new ClientError("unavailable");
    const values = PublicPortalComments.parse(await read(`/my/portal/content/${id}/comments`, scope, lifetime));
    return { title: `${content.title} · 评论`, items: values.map(value => ({ id: value.id, title: `${value.author}${value.parentId ? "的回复" : "的评论"}`, detail: value.body, status: stateLabels[value.state],
      destination: { routeId: routes.comment, params: { id, commentId: value.id, revision: String(content.revision) } } })), emptyText: "暂无通过审核的评论。", actionBasis: JSON.stringify({ id, revision: content.revision }) };
  };
  const comment: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = z.string().uuid().parse(request.params.id), commentId = z.string().uuid().parse(request.params.commentId), content = PublicPortalContent.parse(await read(`/my/portal/content/${id}`, scope, lifetime));
    if (content.id !== id || !content.commentsEnabled || request.params.revision !== undefined && String(content.revision) !== request.params.revision) throw new ClientError("unavailable");
    const values = PublicPortalComments.parse(await read(`/my/portal/content/${id}/comments`, scope, lifetime)), selected = values.find(value => value.id === commentId);
    if (!selected) throw new ClientError("unavailable");
    return { title: "回复与举报", items: [{ id: selected.id, title: selected.author, detail: selected.body, status: stateLabels[selected.state] }], emptyText: "评论已不可见。", actionBasis: JSON.stringify({ id, revision: content.revision }) };
  };
  const preferences: ClientRoute["load"] = async (_request, scope, lifetime) => {
    const value = z.object({ preference: PortalPreference.nullable() }).parse(await read("/my/portal/preferences", scope, lifetime));
    if (value.preference && (value.preference.userId !== scope.principal.subjectId || value.preference.tenantId !== scope.principal.tenantId)) throw new ClientError("unavailable");
    const categories = z.object({ rows: z.array(PublicPortalCategory), total: z.number() }).parse(await read("/my/portal/categories", scope, lifetime));
    return { title: "兴趣排序设置", description: "关闭后回到公共排序。阅读习惯不自动推断敏感兴趣。", items: [{ id: "current", title: value.preference?.enabled ? "兴趣排序已启用" : "使用公共排序", detail: value.preference?.categoryIds.length ? "已选 " + value.preference.categoryIds.length + " 个分类" : "尚未选择分类" },
      ...categories.rows.map(category => ({ id: category.id, title: category.name, detail: category.id }))], emptyText: "暂无分类。", actionBasis: JSON.stringify({ id: value.preference?.id ?? "preferences", revision: value.preference?.revision ?? 0,
        preference: { enabled: value.preference?.enabled ?? false, categoryIds: value.preference?.categoryIds ?? [] } }) };
  };
  const ownList = (kind: "comment" | "report"): ClientRoute["load"] => async (request, scope, lifetime) => {
    const result = PortalPage.parse(await read(`/my/portal/records/${kind}`, scope, lifetime, { offset: Number(request.params.offset ?? 0), limit: 20 }));
    const items: ClientItem[] = result.rows.map(row => {
      if (row.tenantId !== scope.principal.tenantId || row.kind === "comment" && row.authorId !== scope.principal.subjectId || row.kind === "report" && row.reporterId !== scope.principal.subjectId || row.kind !== kind) throw new ClientError("unavailable");
      if (row.kind === "comment") return { id: row.id, title: row.body, status: stateLabels[row.state], detail: row.moderationNote ?? "等待审核", destination: { routeId: routes.ownComment, params: { id: row.id } } };
      if (row.kind === "report") return { id: row.id, title: row.reason, status: stateLabels[row.state], detail: row.resolution ?? "等待处理" };
      throw new ClientError("unavailable");
    }); return { title: kind === "comment" ? "我的评论" : "我的举报", items: pageItems(items, request, kind === "comment" ? routes.myComments : routes.reports, result.total), emptyText: "暂无办理记录。" };
  };
  const ownComment: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = z.string().uuid().parse(request.params.id), value = PortalComment.parse(await read(`/my/portal/records/comment/${id}`, scope, lifetime));
    if (value.id !== id || value.tenantId !== scope.principal.tenantId || value.authorId !== scope.principal.subjectId) throw new ClientError("unavailable");
    return { title: "本人评论与审核", items: [{ id, title: value.body, detail: value.moderationNote ?? "暂无审核意见", status: stateLabels[value.state] }], emptyText: "原评论不可用。",
      availableActionIds: ["pending", "approved"].includes(value.state) ? ["withdraw-comment"] : [], actionBasis: JSON.stringify({ id, revision: value.revision }) };
  };
  const application: ClientRoute["load"] = async (request, scope, lifetime) => {
    const id = z.string().uuid().parse(request.params.id), value = PublicPortalContent.parse(await read(`/my/portal/content/${id}`, scope, lifetime));
    if (value.id !== id || !value.opportunity || String(value.revision) !== request.params.revision) throw new ClientError("unavailable");
    const closed = value.archived || Date.parse(value.opportunity.deadline) <= Date.now();
    return { title: `申请合作 · ${value.title}`, description: closed ? "该机会已截止，请在我的合作申请中查看原申请。" : "一次申请保留原编号，补件和面谈均在原申请中办理。",
      availableActionIds: closed ? [] : ["submit-cooperation"], items: [{ id: "requirements", title: "本期必需材料", detail: value.opportunity.requiredMaterials.join("、") || "本期未指定必需材料" },
        ...value.details.map((row, index) => ({ id: String(index), title: row.label, detail: row.value }))],
      emptyText: "合作机会不可用。", actionBasis: JSON.stringify({ id, revision: value.revision, materialNames: value.opportunity.requiredMaterials }) };
  };
  const applications: ClientRoute["load"] = async (request, scope, lifetime) => {
    const result = PortalPage.parse(await read("/my/portal/records/cooperation", scope, lifetime, { offset: Number(request.params.offset ?? 0), limit: 20, search: request.search }));
    const items = result.rows.map(row => { if (row.kind !== "cooperation" || row.tenantId !== scope.principal.tenantId || row.requesterUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
      return { id: row.id, title: row.opportunitySnapshot.title, detail: `${row.companyName} · 申请号 ${row.id}`, status: stateLabels[row.state], destination: { routeId: routes.cooperation, params: { id: row.id } } }; });
    return { title: "我的合作申请", items: pageItems(items, request, routes.applications, result.total), emptyText: "尚无合作申请。" };
  };
  const getCooperation = async (request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) => {
    const id = z.string().uuid().parse(request.params.id), value = PortalCooperation.parse(await read(`/my/portal/records/cooperation/${id}`, scope, lifetime));
    if (value.id !== id || value.requesterUserId !== scope.principal.subjectId || value.tenantId !== scope.principal.tenantId) throw new ClientError("unavailable"); return value;
  };
  const cooperation: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await getCooperation(request, scope, lifetime), progress = PortalCooperationProgress.parse(await read(`/my/portal/cooperation/${value.id}/progress`, scope, lifetime));
    if (progress.id !== value.id || progress.revision !== value.revision) throw new ClientError("unavailable");
    const availableActionIds: string[] = [];
    if (value.state === "needs_materials") availableActionIds.push("supplement-cooperation");
    if (["agreement", "implementing", "completed"].includes(value.state)) availableActionIds.push("feedback-cooperation");
    if (!["completed", "rejected", "withdrawn", "implementing"].includes(value.state) && value.agreement?.state !== "signed") availableActionIds.push("withdraw-cooperation");
    const items: ClientItem[] = [{ id: "progress", title: "实施汇总", detail: `计划 ${progress.planned} 项 · 完成 ${progress.completed} 项 · 逾期 ${progress.overdue} 项 · 待解决 ${progress.unresolved} 项\n统计时间 ${progress.observedAt}` }, { id: "application", title: value.companyName, detail: "申请号 " + value.id + " · 版本 " + value.revision, status: stateLabels[value.state] },
      { id: "opportunity", title: "原合作要求", detail: value.opportunitySnapshot.requirements },
      { id: "background", title: "申请背景与合作需求", detail: value.background + "\n" + value.needs },
      { id: "proposal", title: "原合作方案", detail: value.proposal },
      { id: "contact", title: `受理部门 · ${value.opportunitySnapshot.department}`, detail: `对接人 ${value.opportunitySnapshot.contact.name}\n${value.opportunitySnapshot.contact.phone}\n${value.opportunitySnapshot.contact.email ?? ""}\n${value.opportunitySnapshot.contact.address}` },
      { id: "review", title: "受理意见", detail: value.reviewNote ?? "待受理" }, { id: "materials", title: "待补材料", detail: value.requestedMaterials.join("\n") || "当前无待补材料" },
      ...value.materials.map((m, i) => ({ id: `material-${i}`, title: m.name, detail: [m.description, ...m.files.map(file => file.caption + " · 版本 " + file.version)].join("\n") })),
      ...value.interviews.map(i => ({ id: i.id, title: `面谈 ${i.scheduledAt}`, detail: `${i.participants.join("、")}\n${i.minutes}\n${i.nextSteps}` }))];
    if (value.agreement) items.push({ id: "agreement", title: value.agreement.state === "signed" ? "已登记签署协议" : "协议草稿", detail: `${value.agreement.parties.join("、")}\n责任：${value.agreement.responsibilities}\n收益分配：${value.agreement.benefits}\n标准：${value.agreement.standards}\n有效期：${value.agreement.validFrom} 至 ${value.agreement.validUntil}\n${value.agreement.evidenceNote}` });
    items.push(...value.tasks.map(task => ({ id: task.id, title: task.title, detail: `负责人 ${task.ownerName} · 截止 ${task.dueAt}\n资源 ${task.resources}\n培训 ${task.training}\n${task.completionEvidence}\n${task.delayReason}`, status: { pending: "待实施", working: "实施中", completed: "已交付" }[task.state],
      ...(value.state === "implementing" && task.state !== "completed" && task.responsibleParty === "applicant" ? { destination: { routeId: routes.task, params: { id: value.id, taskId: task.id } } } : {}) })),
      ...value.feedback.map(f => ({ id: f.id, title: f.resolved ? "已处理反馈" : "反馈处理中", detail: `${f.text}\n${f.reply ?? "待回复"}` })),
      ...value.entries.map(entry => ({ id: `entry-${entry.revision}`, title: `${entry.occurredAt} · ${entry.action}`, detail: entry.note })));
    return { title: value.opportunitySnapshot.title, items, availableActionIds, emptyText: "暂无处理记录。", actionBasis: JSON.stringify({ id: value.id, revision: value.revision, materialNames: value.requestedMaterials }) };
  };
  const task: ClientRoute["load"] = async (request, scope, lifetime) => { const value = await getCooperation(request, scope, lifetime), task = value.tasks.find(t => t.id === request.params.taskId && t.responsibleParty === "applicant");
    if (!task) throw new ClientError("unavailable");
    const { completionEvidence, delayReason, files } = task;
    return { title: task.title, availableActionIds: value.state === "implementing" && task.state !== "completed" ? ["progress-cooperation"] : [],
      items: [{ id: task.id, title: task.ownerName, detail: ["截止 " + task.dueAt, task.resources, task.training, completionEvidence, delayReason,
        ...files.map(file => file.caption + " · 版本 " + file.version)].filter(Boolean).join("\n") },
        { id: "application", title: "查看原合作申请", destination: { routeId: routes.cooperation, params: { id: value.id } } }],
      emptyText: "任务不可用。", actionBasis: JSON.stringify({ id: value.id, revision: value.revision, taskId: task.id, progress: { completionEvidence, delayReason, files } }) };
  };
  const change = (actionId: string, action: "supplement" | "feedback" | "withdraw" | "task_progress", build: (value: z.infer<typeof Basis>, fields: Readonly<Record<string, string>>) => Record<string, unknown>) => prepare(action === "task_progress" ? routes.task : routes.cooperation, actionId, (request, fields, operationId) => {
    const value = basis(request);
    if (action === "task_progress" && (!value.taskId || value.taskId !== request.params.taskId || !value.progress)) throw new ClientError("unavailable");
    return { path: `/my/portal/cooperation/${value.id}`, body: ChangeCooperation.parse({ operationId, expectedRevision: value.revision, action, note: fields.note, ...build(value, fields) }) }; });
  return { content, article, comments, comment, myComments: ownList("comment"), reports: ownList("report"), ownComment, preferences, application, applications, cooperation, task, readReceipt,
    prepareCommentWithdraw: prepare(routes.ownComment, "withdraw-comment", (request, fields, operationId) => { const value = basis(request); return { path: `/my/portal/comments/${value.id}/withdraw`, body: ModeratePortalComment.parse({ operationId, expectedRevision: value.revision, decision: "withdraw", note: fields.note }) }; }),
    prepareRead: prepare(routes.article, "record-read", (request, _fields, operationId) => { const value = basis(request); return { path: "/my/portal/reads", body: RecordPortalRead.parse({ operationId, contentId: value.id, expectedContentRevision: value.revision }) }; }),
    prepareComment: (reply: boolean): ClientAction["prepare"] => prepare(reply ? routes.comment : routes.comments, "submit-comment", (request, fields, operationId) => { const value = basis(request); return { path: "/my/portal/comments", body: SubmitPortalComment.parse({ operationId, contentId: value.id, expectedContentRevision: value.revision, parentId: reply ? request.params.commentId : null, body: fields.body }) }; }),
    prepareReport: prepare(routes.comment, "report-comment", (request, fields, operationId) => ({ path: "/my/portal/reports", body: ReportPortalComment.parse({ operationId, commentId: request.params.commentId, reason: fields.reason }) })),
    preparePreference: prepare(routes.preferences, "save-preferences", (request, fields, operationId) => ({ path: "/my/portal/preferences", body: SavePortalPreference.parse({ operationId, expectedRevision: basis(request).revision, enabled: z.enum(["是", "否"]).parse(fields.enabled) === "是", categoryIds: split(fields.categoryIds) }) })),
    prepareApplication: prepare(routes.application, "submit-cooperation", (request, fields, operationId) => { const value = basis(request); return { path: "/my/portal/cooperation", body: SubmitCooperation.parse({ operationId, opportunity: { id: value.id, revision: value.revision },
      companyName: fields.companyName, background: fields.background, needs: fields.needs, proposal: fields.proposal, contact: { name: fields.name, phone: fields.phone, email: fields.email || null, address: fields.address }, materials: materials(fields) }) }; }),
    prepareSupplement: change("supplement-cooperation", "supplement", (_value, fields) => ({ materials: materials(fields), proposal: fields.proposal })),
    prepareFeedback: change("feedback-cooperation", "feedback", (_value, fields) => ({ text: fields.text })),
    prepareWithdraw: change("withdraw-cooperation", "withdraw", () => ({})),
    prepareProgress: change("progress-cooperation", "task_progress", (value, fields) => ({ taskId: value.taskId, state: z.enum(["working", "completed"]).parse(fields.state), completionEvidence: fields.completionEvidence ?? value.progress?.completionEvidence, delayReason: fields.delayReason ?? value.progress?.delayReason,
      // 服务端按整项替换交付依据；追加证据时保留同一版本已有文件，所有文件继续由原服务逐笔核权。
      files: [...(value.progress?.files ?? []), ...split(fields.files).map(line => { const [fileId, version, caption] = line.split(" | ").map(s => s.trim()); return { fileId, version, caption, kind: "document" }; })] }))
  };
}
export type PortalClientPort = ReturnType<typeof createPortalClientPort>;
export type { OrdersClientRequest as PortalClientRequest } from "../orders/client";
