/** 只从当前获权的本人消息派生公告定位，复用官网原文章投影读取准确版本。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { CUSTOMER_COMMUNICATION_ROUTES as messages, createCustomerCommunicationClientRoutes } from "@rental-os/multimodal-core/client-communications";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createPortalClientPort } from "@rental-os/multimodal-core/client-portal";
import { readCustomerMessageOrigins } from "./origins";

export const MESSAGE_ANNOUNCEMENT_ROUTE = "message-original-announcement";
const Id = z.string().uuid(), Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const Notice = z.object({ id: Id, topic: z.literal("news"), state: z.enum(["available", "withdrawn", "expired"]).optional(),
  source: z.object({ kind: z.literal("content"), id: Id, revision: Revision }) });
const ArticleBasis = z.object({ id: Id, revision: Revision });
type Notice = z.infer<typeof Notice>;

async function observeMessage<T>(http: OrdersClientRequest, id: string, load: (reader: OrdersClientRequest) => Promise<T>) {
  let message: unknown;
  const result = await load({ async request(path, input, life) {
    life.assertCurrent();
    const value = await http.request(path, input, life);
    life.assertCurrent();
    if (path === `/my/messages/inbox/${id}` && input.method === "get") message = value;
    return value;
  } });
  return { result, message };
}

async function loadNoticeArticle(http: OrdersClientRequest, notice: Notice, scope: ClientScope, lifetime: ClientLifetime): Promise<ClientPageData> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || notice.state === "withdrawn" || notice.state === "expired") throw new ClientError("unavailable");
  const { id, revision } = notice.source;
  // 原文章客户端正常从公开列表打开时不固定版本；通知只允许带原发布版本读取。
  const portal = createPortalClientPort({ request(path, input, life) {
    life.assertCurrent();
    if (path !== `/my/portal/content/${id}` || input.method !== "get") throw new ClientError("denied");
    return http.request(path, { ...input, query: { revision } }, life);
  } });
  const article = await portal.article({ params: { id }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  const basis = ArticleBasis.parse(JSON.parse(article.actionBasis ?? "null"));
  if (basis.id !== id || basis.revision !== revision) throw new ClientError("unavailable");
  return article;
}

export async function readCustomerMessageOriginsWithAnnouncement(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData,
  scope: ClientScope, lifetime: ClientLifetime): Promise<ClientItem[]> {
  const id = Id.parse(request.params.id);
  const { result, message } = await observeMessage(http, id, reader => readCustomerMessageOrigins(reader, request, page, scope, lifetime));
  const observed = Notice.safeParse(message);
  if (!observed.success || observed.data.id !== id || observed.data.state === "withdrawn" || observed.data.state === "expired") return result;
  try {
    await loadNoticeArticle(http, observed.data, scope, lifetime);
    return [...result, { id: "announcement-original", title: "查看原公告版本", destination: { routeId: MESSAGE_ANNOUNCEMENT_ROUTE, params: { id } } }];
  } catch (error) {
    lifetime.assertCurrent();
    if (error instanceof ClientError && error.code === "stale" || error instanceof Error && error.name === "AbortError") throw error;
    return [...result, { id: "announcement-original-unavailable", title: "原公告版本当前无法查看" }];
  }
}

export function customerMessageAnnouncementRoute(http: OrdersClientRequest): ClientRoute {
  return { id: MESSAGE_ANNOUNCEMENT_ROUTE, label: { "zh-CN": "原公告版本", "en-US": "Original announcement" },
    async load(request, scope, lifetime) {
      lifetime.assertCurrent();
      const id = Id.parse(request.params.id);
      // 地址只携带本人消息号；打开时从当前获权消息重新解析公告和修订。
      const { message } = await observeMessage(http, id, async reader => {
        const route = createCustomerCommunicationClientRoutes(reader).find(value => value.id === messages.message);
        if (!route) throw new ClientError("unavailable");
        return route.load({ params: { id }, search: "" }, scope, lifetime);
      });
      const notice = Notice.safeParse(message);
      if (!notice.success || notice.data.id !== id) throw new ClientError("unavailable");
      const article = await loadNoticeArticle(http, notice.data, scope, lifetime);
      const { actionBasis: _actionBasis, ...readOnly } = article;
      return { ...readOnly, items: [{ id: "original-message", title: "返回原消息", destination: { routeId: messages.message, params: { id } } },
        ...article.items.filter(item => !item.destination)] };
    } };
}
