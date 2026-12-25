/** 普通收件箱及站内订阅页面；只消费公共Client数据/动作，不创建Shell或消息缓存。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientPageRequest, type ClientRoute, type ClientScope, type ClientLifetime } from "@rental-os/platform-client-contracts";
import { CustomerInboxTopic, Message, MessagePage, MessageQuery } from "../contracts";
import { INVOICE_REQUEST_SPLIT_CLIENT_ROUTE } from "../../invoices/request-splits/client";
import { CustomerChangeMessages, CustomerMessageTopic, CustomerSaveSubscription, CustomerSubscriptions } from "./contracts";
import { CUSTOMER_COMMUNICATION_ROUTES as routes, idOf, label, offsetOf, pagination, type CustomerCommunicationTransport } from "./client-common";
export const messageTopicLabels: Record<z.infer<typeof CustomerInboxTopic>, string> = { quotation: "报价", orders: "订单", departure: "发运", arrival: "到达",
  handover: "交接", delay: "延误", delivery: "服务交付", payment_due: "应付款", invoice: "发票", support: "客服", news: "新闻" };
const states = { inbox: "收件箱", unread: "未读", archived: "已归档" } as const;
const changes = { read: "标为已读", unread: "标为未读", archive: "归档消息", restore: "移回收件箱", clear: "个人清空" } as const;
const Basis = z.object({ id: z.string().uuid(), revision: z.number().int().min(1) }).strict();
const SubscriptionBasis = z.object({ topic: CustomerMessageTopic, revision: z.number().int().min(0), enabled: z.boolean() }).strict();
export function customerInboxRoutes(port: CustomerCommunicationTransport): ClientRoute[] {
  const message = async (request: ClientPageRequest, scope: ClientScope, life: ClientLifetime) => {
    const id = idOf(request), value = Message.parse(await port.read(`inbox/${id}`, scope, life));
    if (value.id !== id || !CustomerInboxTopic.safeParse(value.topic).success) throw new ClientError("unavailable"); return value;
  };
  const subscription = async (request: ClientPageRequest, scope: ClientScope, life: ClientLifetime) => {
    const topic = CustomerMessageTopic.parse(request.params.topic), view = CustomerSubscriptions.parse(await port.read("subscriptions", scope, life));
    const value = view.rows.find(row => row.topic === topic); if (!value) throw new ClientError("unavailable"); return value;
  };
  return [
    { id: routes.inbox, label: label("消息中心"), navigation: true, searchable: true, async load(request, scope, life) {
      const offset = offsetOf(request), state = MessageQuery.shape.state.parse(request.params.state), topic = CustomerInboxTopic.optional().parse(request.params.topic || undefined);
      const query = MessageQuery.parse({ offset, limit: 20, state, topic, search: request.search || request.params.search || undefined });
      const page = MessagePage.parse(await port.read("inbox", scope, life, query));
      const params: Record<string, string> = { state, ...(topic ? { topic } : {}), ...(query.search ? { search: query.search } : {}) };
      const items: ClientItem[] = Object.entries(states).map(([id, title]) => ({ id: `state-${id}`, title, status: id === state ? "当前" : undefined,
        destination: { routeId: routes.inbox, params: { ...params, state: id } } }));
      items.push({ id: "all-topics", title: "所有消息类型", destination: { routeId: routes.inbox, params: { state } } },
        ...Object.entries(messageTopicLabels).map(([id, title]) => ({ id: `topic-${id}`, title, status: id === topic ? "当前类型" : undefined,
          destination: { routeId: routes.inbox, params: { state, topic: id } } })),
        ...page.rows.map(row => ({ id: row.id, title: row.title,
          detail: `${messageTopicLabels[CustomerInboxTopic.parse(row.topic)]} · ${row.receivedAt}`, status: row.state === "withdrawn" ? "已撤回" : row.state === "expired" ? "已失效" : row.readAt ? "已读" : "未读",
          destination: { routeId: routes.message, params: { id: row.id } } })),
        { id: "subscriptions", title: "管理业务通知订阅", destination: { routeId: routes.subscriptions } });
      if (!page.rows.length) items.push({ id: "empty", title: "当前条件下没有消息" });
      pagination(items, routes.inbox, params, offset, page.total);
      return { title: states[state], description: `当前可读 ${page.total} 条。已读、归档和个人清空保存到原收件记录。`, items, emptyText: "暂无当前可读消息。" };
    } },
    { id: routes.message, label: label("消息详情"), async load(request, scope, life) {
      const value = await message(request, scope, life), unavailable = value.state === "withdrawn" || value.state === "expired";
      const items: ClientItem[] = [{ id: "content", title: unavailable ? value.state === "withdrawn" ? "该通知已撤回" : "该通知已失效" : value.title,
        detail: unavailable ? "原收件记录保留，请以当前业务对象的状态为准。" : value.text ?? "请进入原业务对象核对最新详情。" },
      { id: "state", title: "本人消息状态", detail: `${value.readAt ? "已读" : "未读"} · ${value.archivedAt ? "已归档" : "收件箱"}` },
      { id: "received", title: "接收时间", detail: value.receivedAt }, { id: "occurred", title: "原事件时间", detail: value.occurredAt },
      { id: "delivery", title: "站内收件已记录", detail: "此状态不代表短信、邮件或 App 推送已送达。" }];
      if (!unavailable && value.source.kind === "support") items.push({ id: "source", title: "查看原客服工单", destination: { routeId: routes.detail, params: { id: value.source.id } } });
      if (!unavailable && value.source.kind === "order") items.push({ id: "source", title: "查看原订单或服务", destination: { routeId: "transport-order", params: { id: value.source.id } } });
      if (!unavailable && value.source.kind === "invoice_request_split") {
        if (value.enterpriseId && value.source.customerId) items.push({ id: "source", title: "查看原申请与分票子申请",
          destination: { routeId: INVOICE_REQUEST_SPLIT_CLIENT_ROUTE, params: { enterpriseId: value.enterpriseId, customerId: value.source.customerId, id: value.source.id } } });
        else items.push({ id: "source-unavailable", title: "原分票关联入口未接", detail: "当前消息缺少获权企业或本人客户定位，不能跳转到分票申请。" });
      }
      return { title: "消息详情", items, description: "阅读详情不会自动标记已读；个人清空不删除业务证据。", emptyText: "消息当前不可读。",
        actionBasis: JSON.stringify({ id: value.id, revision: value.revision }) };
    }, actions: Object.entries(changes).map(([action, title]) => ({ id: action, label: label(title), readReceipt: port.readReceipt,
      prepare: port.prepare(routes.message, action, async (request, _values, scope, life, operationId) => {
        const basis = Basis.parse(JSON.parse(request.actionBasis ?? "null")), value = await message(request, scope, life);
        if (basis.id !== value.id || basis.revision !== value.revision) throw new ClientError("unavailable");
        return { path: "inbox/state", targetId: value.id, body: CustomerChangeMessages.parse({ operationId, action, items: [{ id: value.id, expectedRevision: value.revision }] }) };
      }) })) },
    { id: routes.subscriptions, label: label("业务消息订阅"), async load(_request, scope, life) {
      const view = CustomerSubscriptions.parse(await port.read("subscriptions", scope, life));
      return { title: "业务消息订阅", description: "设置仅影响后续业务事件；新闻分类和周期报告在原订阅入口办理。", emptyText: "订阅当前不可用。",
        items: [...view.rows.map(row => ({ id: row.topic, title: messageTopicLabels[row.topic], status: row.enabled ? row.inherited ? "默认接收" : "接收" : "已停用",
          destination: { routeId: routes.subscription, params: { topic: row.topic } } })),
        ...view.channels.map(row => ({ id: `channel-${row.id}`, title: ({ in_app: "站内消息", sms: "短信", email: "邮件", app_push: "App 推送" })[row.id],
          status: row.status === "available" ? "可用" : "未接入" }))] };
    } },
    { id: routes.subscription, label: label("业务订阅设置"), async load(request, scope, life) {
      const row = await subscription(request, scope, life);
      return { title: `${messageTopicLabels[row.topic]}订阅`, description: "只修改当前本人站内业务消息偏好。", emptyText: "该订阅不可用。",
        items: [{ id: "state", title: "当前设置", detail: row.enabled ? row.inherited ? "沿原默认规则接收" : "接收后续站内消息" : "停止接收后续站内消息" },
          { id: "updated", title: "保存时间", detail: row.updatedAt ?? "尚无个人覆盖设置" }],
        actionBasis: JSON.stringify({ topic: row.topic, revision: row.revision, enabled: row.enabled }) };
    }, actions: [true, false].map(enabled => ({ id: enabled ? "enable" : "disable", label: label(enabled ? "接收通知" : "停用通知"), readReceipt: port.readReceipt,
      prepare: port.prepare(routes.subscription, enabled ? "enable" : "disable", async (request, _values, scope, life, operationId) => {
        const basis = SubscriptionBasis.parse(JSON.parse(request.actionBasis ?? "null")), value = await subscription(request, scope, life);
        if (basis.topic !== value.topic || basis.revision !== value.revision || basis.enabled !== value.enabled) throw new ClientError("unavailable");
        return { path: "subscriptions", targetId: value.topic, body: CustomerSaveSubscription.parse({ operationId, topic: value.topic,
          expectedRevision: value.revision, enabled, channels: enabled ? ["in_app"] : [] }) };
      }) })) }
  ];
}
