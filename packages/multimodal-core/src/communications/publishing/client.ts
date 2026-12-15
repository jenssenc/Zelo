/** 官网订阅的真实HTTP消费者；仅本人client入口，复用公共寿命/动作/原操作恢复，不存令牌、不重试写入。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientOperationResult,
  type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { ChangeReportSubscription, NewsSubscriptionView, PublishingReceipt, PublishingReceiptLookup, ReportSubscriptionCatalog, ReportSubscriptionPage,
  ReportSubscriptionPreview, SaveNewsSubscription, SaveReportSubscription } from "./contracts";
export interface PublishingClientRequest {
  request(path: string, input: { method: "get" | "post"; query?: Record<string, unknown>; body?: unknown; retryAuthentication?: false }, lifetime: ClientLifetime): Promise<unknown>;
}
export const PUBLISHING_CLIENT_ROUTES = { reports: "message-report-subscriptions", report: "message-report-subscription", createReport: "message-report-subscription-create", news: "message-news-subscription" } as const;
const text = (zh: string, en: string) => ({ "zh-CN": zh, "en-US": en });
const kinds = { overview: "综合报告", road: "公路报告", rail: "铁路报告", water: "水运报告", air: "航空报告", transfer: "中转报告" };
const periods = { daily: "每日", weekly: "每周", monthly: "每月" };
const allowed: Record<string, string[]> = {
  [PUBLISHING_CLIENT_ROUTES.report]: ["confirm-report-subscription", "pause-report-subscription"],
  [PUBLISHING_CLIENT_ROUTES.createReport]: ["save-report-subscription"], [PUBLISHING_CLIENT_ROUTES.news]: ["save-news-subscription"], [PUBLISHING_CLIENT_ROUTES.reports]: []
};
function current(scope: ClientScope, lifetime: ClientLifetime) { lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied"); }
function knownRejection(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } })?.response;
  return response?.status === 400 && response.data?.code === "input_invalid" || response?.status === 403 && response.data?.code === "denied"
    || response?.status === 404 && response.data?.code === "not_found" || response?.status === 409 && ["revision_conflict", "state_conflict"].includes(response.data?.code ?? "");
}
export function createPublishingClientPort(http: PublishingClientRequest) {
  const read = async (path: string, scope: ClientScope, lifetime: ClientLifetime) => {
    current(scope, lifetime); const result = await http.request(`/my/messages/${path}`, { method: "get" }, lifetime); current(scope, lifetime); return result;
  };
  const details = async (request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) => {
    const id = z.string().uuid().parse(request.params.id), value = ReportSubscriptionPreview.parse(await read(`report-subscriptions/${id}`, scope, lifetime));
    if (value.subscription.id !== id || value.subscription.tenantId !== scope.principal.tenantId || value.subscription.userId !== scope.principal.subjectId || value.subscription.audience !== "client") throw new ClientError("denied");
    return value;
  };
  const receipt = (input: unknown, reference: ClientOperationReference, scope: ClientScope): ClientOperationResult => {
    const value = PublishingReceipt.parse(input), expected = reference.actionId === "save-news-subscription" ? "news.saved"
      : reference.actionId === "save-report-subscription" ? "report.saved" : reference.actionId === "confirm-report-subscription" ? "report.confirmed" : "report.paused";
    if (value.operationId !== reference.operationKey || value.tenantId !== scope.principal.tenantId || value.communications.actorAudience !== "client"
      || value.communications.action !== expected || reference.targetId !== "new-report-subscription" && value.communications.id !== reference.targetId) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "订阅操作已记录，请重新读取当前状态。" };
  };
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    current(scope, lifetime);
    if (reference.coreId !== "multimodal" || !allowed[reference.routeId]?.includes(reference.actionId)) throw new ClientError("denied");
    const value = PublishingReceiptLookup.parse(await read(`publishing-operations/${z.string().uuid().parse(reference.operationKey)}`, scope, lifetime));
    return value.status === "recorded" ? receipt(value.receipt, reference, scope) : { status: "unknown", reference };
  };
  const prepare = (routeId: string, actionId: string,
    build: (request: ClientPageRequest, values: Readonly<Record<string, string>>, operationId: string, scope: ClientScope, lifetime: ClientLifetime) => Promise<{ path: string; body: unknown; targetId: string }>): ClientAction["prepare"] =>
    async (request, values, scope, lifetime) => {
      current(scope, lifetime); const operationId = crypto.randomUUID(), command = await build(request, values, operationId, scope, lifetime); current(scope, lifetime);
      const body = JSON.parse(JSON.stringify(command.body)), reference = Object.freeze({ coreId: "multimodal", routeId, actionId, operationKey: operationId, targetId: command.targetId });
      let dispatched = false;
      return { reference, execute: async active => {
        current(scope, active); if (dispatched) return readReceipt(reference, scope, active); dispatched = true;
        try { const value = await http.request(`/my/messages/${command.path}`, { method: "post", body, retryAuthentication: false }, active); current(scope, active); return receipt(value, reference, scope); }
        catch (error) { current(scope, active); return knownRejection(error) ? { status: "rejected", reference, message: "订阅未保存，请读取最新权限和版本后办理。" } : { status: "unknown", reference }; }
      } };
    };
  const reports: ClientRoute["load"] = async (_request, scope, lifetime) => {
    const value = ReportSubscriptionPage.parse(await read("report-subscriptions", scope, lifetime));
    if (value.rows.some(row => row.userId !== scope.principal.subjectId || row.tenantId !== scope.principal.tenantId || row.audience !== "client")) throw new ClientError("denied");
    return { title: "我的周期报告订阅", items: [{ id: "new", title: "新增报告订阅", destination: { routeId: PUBLISHING_CLIENT_ROUTES.createReport } },
      ...value.rows.map(row => ({ id: row.id, title: kinds[row.criteria.kind], detail: `${periods[row.criteria.period]} · ${row.criteria.timeZone}`, status: row.state === "active" ? "已启用" : row.state === "paused" ? "已暂停" : "待确认", destination: { routeId: PUBLISHING_CLIENT_ROUTES.report, params: { id: row.id } } }))], emptyText: "尚未订阅周期报告。" };
  };
  const report: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await details(request, scope, lifetime), sub = value.subscription;
    return { title: "核对报告订阅", description: "报告和金额由原业务服务生成，收到站内消息后按当前权限打开。", items: [
      { id: "enterprise", title: "企业", detail: sub.criteria.enterpriseId }, { id: "report", title: kinds[sub.criteria.kind], detail: periods[sub.criteria.period] },
      { id: "window", title: "查询范围", detail: "上一完整期间；原计划时间作为数据截止；Asia/Shanghai" },
      { id: "filters", title: "筛选", detail: JSON.stringify(sub.criteria.filter) }, { id: "state", title: "状态", detail: sub.state === "active" ? "已启用" : sub.state === "paused" ? "已暂停" : "待确认" }
    ], emptyText: "暂无可读订阅。", actionBasis: JSON.stringify({ id: sub.id, revision: sub.revision, previewHash: value.previewHash }) };
  };
  const createReport: ClientRoute["load"] = async (request, scope, lifetime) => {
    const catalog = ReportSubscriptionCatalog.parse(await read("report-subscription-catalog", scope, lifetime));
    const selected = catalog.enterprises.find(row => row.enterpriseId === request.params.enterpriseId);
    const to = (params: Record<string, string>) => ({ routeId: PUBLISHING_CLIENT_ROUTES.createReport, params });
    const base = { title: "订阅周期报告", emptyText: "当前没有可订阅的报告范围。" };
    if (!request.params.enterpriseId) return { ...base, description: "先选择当前获权企业。", items: catalog.enterprises.map(row => ({
      id: row.enterpriseId, title: row.label, destination: to({ enterpriseId: row.enterpriseId }) })) };
    if (!selected) throw new ClientError("denied");
    if (!request.params.kind) return { ...base, description: `${selected.label}：选择报告类型。`, items: selected.kinds.map(kind => ({
      id: kind, title: kinds[kind], destination: to({ enterpriseId: selected.enterpriseId, kind }) })) };
    const kind = SaveReportSubscription.shape.kind.parse(request.params.kind);
    if (!selected.kinds.includes(kind)) throw new ClientError("denied");
    if (!request.params.period) return { ...base, description: `${selected.label} · ${kinds[kind]}：选择周期。`, items: Object.entries(periods).map(([period, title]) => ({
      id: period, title, destination: to({ enterpriseId: selected.enterpriseId, kind, period }) })) };
    const period = SaveReportSubscription.shape.period.parse(request.params.period);
    return { ...base, description: "保存后再核对并确认启用。", items: [{ id: "selection", title: selected.label, detail: `${kinds[kind]} · ${periods[period]} · 本人站内消息` },
      { id: "query", title: "报告范围", detail: "上一完整期间；使用原计划时间作为数据截止。" }], actionBasis: JSON.stringify({ enterpriseId: selected.enterpriseId, kind, period }) };
  };
  const news: ClientRoute["load"] = async (_request, scope, lifetime) => {
    const value = NewsSubscriptionView.parse(await read("news-subscription", scope, lifetime));
    const items: ClientItem[] = [{ id: "state", title: value.subscription?.enabled ? "已订阅新闻" : "未订阅新闻", detail: "站内消息；短信、邮件及App推送未接入。" },
      ...value.categories.map(row => ({ id: row.id, title: row.label, status: value.subscription?.enabled && (value.subscription.categoryIds === null || value.subscription.categoryIds.includes(row.id)) ? "已选择" : "未选择" }))];
    return { title: "新闻分类订阅", items, emptyText: "暂无可订阅分类。", actionBasis: JSON.stringify({ revision: value.subscription?.revision ?? 0 }) };
  };
  const changeReport = (action: "confirm" | "pause") => prepare(PUBLISHING_CLIENT_ROUTES.report, `${action}-report-subscription`, async (request, _values, operationId, scope, lifetime) => {
    const basis = z.object({ id: z.string().uuid(), revision: z.number().int().min(1), previewHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(JSON.parse(request.actionBasis ?? "null"));
    const value = await details(request, scope, lifetime);
    if (basis.id !== value.subscription.id || basis.revision !== value.subscription.revision || basis.previewHash !== value.previewHash) throw new ClientError("unavailable");
    return { path: `report-subscriptions/${basis.id}/actions`, targetId: basis.id,
      body: ChangeReportSubscription.parse({ operationId, expectedRevision: basis.revision, previewHash: basis.previewHash, action }) };
  });
  return { reports, report, createReport, news, readReceipt,
    prepareConfirmReport: changeReport("confirm"), preparePauseReport: changeReport("pause"),
    prepareSaveReport: prepare(PUBLISHING_CLIENT_ROUTES.createReport, "save-report-subscription", async (request, _values, operationId, scope, lifetime) => {
      const catalog = ReportSubscriptionCatalog.parse(await read("report-subscription-catalog", scope, lifetime));
      const basis = SaveReportSubscription.pick({ enterpriseId: true, kind: true, period: true }).parse(JSON.parse(request.actionBasis ?? "null"));
      if (basis.enterpriseId !== request.params.enterpriseId || basis.kind !== request.params.kind || basis.period !== request.params.period) throw new ClientError("unavailable");
      const body = SaveReportSubscription.parse({ operationId, expectedRevision: 0, ...basis,
        timeZone: "Asia/Shanghai", templateId: "multimodal.previous-period.v1", channel: "in_app", filter: {} });
      if (!catalog.enterprises.some(row => row.enterpriseId === body.enterpriseId && row.kinds.includes(body.kind))) throw new ClientError("denied");
      return { path: "report-subscription-drafts", body, targetId: "new-report-subscription" };
    }),
    prepareSaveNews: prepare(PUBLISHING_CLIENT_ROUTES.news, "save-news-subscription", async (request, values, operationId, scope, lifetime) => {
      const basis = z.object({ revision: z.number().int().min(0) }).strict().parse(JSON.parse(request.actionBasis ?? "null"));
      const currentValue = NewsSubscriptionView.parse(await read("news-subscription", scope, lifetime));
      if ((currentValue.subscription?.revision ?? 0) !== basis.revision) throw new ClientError("unavailable");
      const enabled = z.enum(["订阅", "停用"]).parse(values.enabled) === "订阅";
      const names = values.categoryIds?.trim() === "全部" ? null : (values.categoryIds ?? "").split(/[,，]+/u).map(value => value.trim()).filter(Boolean);
      const ids = names?.map(name => { const matching = currentValue.categories.filter(row => row.label === name);
        if (matching.length !== 1) throw new ClientError("unavailable"); return matching[0].id; }) ?? null;
      const body = SaveNewsSubscription.parse({ operationId, expectedRevision: basis.revision, enabled, categoryIds: ids?.length ? ids : null });
      if (body.categoryIds?.some(id => !currentValue.categories.some(row => row.id === id))) throw new ClientError("denied");
      return { path: "news-subscription", body, targetId: "news" };
    })
  };
}
export function publishingClientRoutes(port: ReturnType<typeof createPublishingClientPort>): ClientRoute[] {
  const field = (name: string, label: string) => ({ name, label: text(label, label), kind: "text" as const, required: true, maxLength: name === "categoryIds" ? 1200 : 191 });
  return [
    { id: PUBLISHING_CLIENT_ROUTES.reports, label: text("周期报告订阅", "Report subscriptions"), navigation: true, load: port.reports },
    { id: PUBLISHING_CLIENT_ROUTES.report, label: text("报告订阅详情", "Report subscription"), load: port.report, actions: [
      { id: "confirm-report-subscription", label: text("确认订阅", "Confirm subscription"), prepare: port.prepareConfirmReport, readReceipt: port.readReceipt },
      { id: "pause-report-subscription", label: text("暂停订阅", "Pause subscription"), prepare: port.preparePauseReport, readReceipt: port.readReceipt }] },
    { id: PUBLISHING_CLIENT_ROUTES.createReport, label: text("新增报告订阅", "New report subscription"), load: port.createReport, actions: [
      { id: "save-report-subscription", label: text("保存所选订阅", "Save selected subscription"), prepare: port.prepareSaveReport, readReceipt: port.readReceipt }] },
    { id: PUBLISHING_CLIENT_ROUTES.news, label: text("新闻订阅", "News subscriptions"), navigation: true, load: port.news, actions: [
      { id: "save-news-subscription", label: text("保存新闻订阅", "Save news subscription"), fields: [field("enabled", "订阅或停用"), field("categoryIds", "所选分类名称（逗号分隔，或填全部）")], prepare: port.prepareSaveNews, readReceipt: port.readReceipt }] }
  ];
}
