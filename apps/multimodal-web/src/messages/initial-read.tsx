/** 成功打开本人消息后走原已读动作；未知结果仍由公共操作存储和原收据恢复。 */
import { useEffect, useRef } from "react";
import { z } from "zod";
import { ClientError, clientScopeKey, type ClientLifetime, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { createCustomerCommunicationClientRoutes, CUSTOMER_COMMUNICATION_ROUTES as routes,
  type CustomerCommunicationClientRequest } from "@rental-os/multimodal-core/client-communications";
import type { ClientPageSupplementContext } from "@rental-os/platform-client-web/customer";

const ReadObservation = z.object({ id: z.string().uuid(), readAt: z.string().datetime().nullable() });

export async function readUnreadMessage(http: CustomerCommunicationClientRequest, request: ClientPageRequest, displayedBasis: string,
  scope: ClientScope, lifetime: ClientLifetime): Promise<boolean> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const id = ReadObservation.shape.id.parse(request.params.id);
  let response: unknown;
  const route = createCustomerCommunicationClientRoutes({ async request(path, input, life) {
    if (input.method !== "get" || path !== `/my/messages/inbox/${id}`) throw new ClientError("denied");
    response = await http.request(path, input, life);
    return response;
  } }).find(route => route.id === routes.message);
  if (!route) throw new ClientError("unavailable");
  const displayed = await route.load(request, scope, lifetime);
  lifetime.assertCurrent();
  const observation = ReadObservation.parse(response);
  if (observation.id !== id || displayed.actionBasis !== displayedBasis) throw new ClientError("stale");
  return observation.readAt === null;
}

export function CustomerMessageInitialRead({ context, http }: { context: ClientPageSupplementContext; http: CustomerCommunicationClientRequest }) {
  const { view, routeId, generation, request, page, disabled } = context;
  const session = view.getSnapshot().session;
  const scope = session.status === "authenticated" ? session.scope : undefined;
  const scopeKey = scope ? clientScopeKey(scope) : "";
  const id = request.params.id;
  const key = JSON.stringify([scopeKey, generation, routeId, id]);
  const firstRead = useRef<{ key: string; basis: string; done: boolean } | undefined>(undefined);
  const live = useRef({ key, page, disabled }); live.current = { key, page, disabled };
  useEffect(() => {
    if (disabled || !scope || !page.actionBasis || !view.writable) return;
    const current = () => {
      const state = view.getSnapshot();
      return live.current.key === key && live.current.page === page && !live.current.disabled && state.generation === generation
        && state.destination?.routeId === routeId && state.destination.params?.id === id && state.page.status === "ready" && state.page.data === page
        && state.session.status === "authenticated" && state.session.scope.principal.audience === "client" && clientScopeKey(state.session.scope) === scopeKey;
    };
    if (!current()) return;
    if (firstRead.current?.key !== key) firstRead.current = { key, basis: page.actionBasis, done: false };
    const initial = firstRead.current;
    // 即使本页读取期间发生手动状态修改，也不会改用新修订自动再标已读。
    if (initial.done || initial.basis !== page.actionBasis) return;
    let active = true;
    const slot = `customer-message-initial-read:${generation}`;
    const lifetime = view.runtime.captureLifetime(slot);
    const stop = view.subscribe(() => { if (!current()) view.runtime.cancel(slot); });
    void readUnreadMessage(http, request, initial.basis, scope, lifetime).then(unread => {
      if (!active || !current() || firstRead.current !== initial || initial.done) return;
      initial.done = true;
      const state = view.getSnapshot();
      if (unread && !state.busy && !state.receiptError && !state.pending.some(reference => reference.targetId === id)) return view.execute("read", {});
    }).catch(() => { /* 不补发；手动状态动作及原结果核对仍可用。 */ }).finally(stop);
    return () => { active = false; stop(); view.runtime.cancel(slot); };
  }, [key, page, disabled, view, http]);
  return null;
}
