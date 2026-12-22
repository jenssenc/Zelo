/** 受控client HTTP消费表；中心接原Guard/ALS和已发布权限。这里只接受固定动作，不开放任意工具调用。 */
import { z } from "zod";
import type { CustomerAssistantService } from "./service";
import { AssistantId, CustomerDecision, CustomerDemandEdit, CustomerProposalReference, CustomerSourceReference, CustomerTaskLocator, CustomerTaskQuery } from "./contracts";
const task = z.object({ taskId: AssistantId }).strict();
export const CUSTOMER_ASSISTANT_REQUESTS = {
  listTasks: { body: CustomerTaskQuery, effect: "read" }, task: { body: task, effect: "read" },
  events: { body: task.extend({ after: z.string().regex(/^\d+$/), limit: z.number().int().min(1).max(50).default(20) }).strict(), effect: "read" },
  start: { body: CustomerTaskLocator, effect: "write" }, creation: { body: CustomerTaskLocator, effect: "read" },
  result: { body: task.extend({ resultId: AssistantId }).strict(), effect: "read" },
  source: { body: CustomerSourceReference, effect: "read" }, editDemand: { body: CustomerDemandEdit, effect: "write" },
  demandReceipt: { body: z.object({ operationId: z.string().uuid(), demandId: z.string().uuid() }).strict(), effect: "read" },
  listProposals: { body: task, effect: "read" }, review: { body: CustomerProposalReference, effect: "read" },
  decide: { body: CustomerDecision, effect: "write" }, decisionReceipt: { body: CustomerProposalReference, effect: "read" },
  decisions: { body: task.extend({ proposals: z.array(CustomerProposalReference.omit({ taskId: true })).min(1).max(20) }).strict(), effect: "read" }
} as const;
export type CustomerAssistantRequest = keyof typeof CUSTOMER_ASSISTANT_REQUESTS;
/** 请求绑定由原createPublicClientTaskAuthority.bind及Core原身份提供，关闭时释放同一次ALS绑定。 */
export function createCustomerAssistantRequests<Request>(bind: (request: Request, signal?: AbortSignal) => Promise<{
  service: CustomerAssistantService; close(): void;
}>) {
  return Object.freeze({
    routes: Object.entries(CUSTOMER_ASSISTANT_REQUESTS).map(([action, value]) => ({ action, method: "POST" as const,
      path: `my/assistant/${action}`, audience: "client" as const, cacheControl: "no-store" as const, effect: value.effect, body: value.body })),
    async consume(action: CustomerAssistantRequest, request: Request, body: unknown, signal?: AbortSignal) {
      if (!Object.hasOwn(CUSTOMER_ASSISTANT_REQUESTS, action)) throw new Error("客户助手入口未登记");
      const parsed = CUSTOMER_ASSISTANT_REQUESTS[action].body.parse(body); signal?.throwIfAborted();
      const bound = await bind(request, signal);
      try { return action === "start" ? await bound.service.start(parsed, signal) : await bound.service[action](parsed); }
      finally { bound.close(); }
    }
  });
}
