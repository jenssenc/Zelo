/** 中心接原Guard/ALS的受控消费表；无任意工具/SQL/路径，所有读请求也须当前operator权威。 */
import type { createMultimodalOperatorAssistant } from "./service";
import { OPERATOR_ASSISTANT_REQUESTS, type OperatorAssistantAction } from "./requests";
export * from "./requests";
export function createOperatorAssistantRequests<Request>(bind: (request: Request, signal?: AbortSignal) => Promise<{
  service: ReturnType<typeof createMultimodalOperatorAssistant>; close(): void;
}>) {
  return Object.freeze({
    routes: Object.entries(OPERATOR_ASSISTANT_REQUESTS).map(([action, definition]) => ({ action,
      path: `assistant/operator/${action}`, method: "POST" as const, audience: "operator" as const,
      cacheControl: "no-store" as const, ...definition })),
    async consume(action: OperatorAssistantAction, request: Request, value: unknown, signal?: AbortSignal) {
      if (!Object.hasOwn(OPERATOR_ASSISTANT_REQUESTS, action)) throw new Error("后台业务助手动作未登记");
      const body = OPERATOR_ASSISTANT_REQUESTS[action].body.parse(value); signal?.throwIfAborted();
      const bound = await bind(request, signal);
      try {
        if (action === "prepare") return await bound.service.preparations.save(body);
        if (action === "preparation") return await bound.service.preparations.read(body);
        if (action === "creation") return await bound.service.observeCreation(body);
        if (action === "create" || action === "continue") return await bound.service[action](body, signal);
        return await bound.service[action](body);
      } finally { bound.close(); }
    }
  });
}
