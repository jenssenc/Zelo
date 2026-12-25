/** 普通待办的同源只读HTTP；沿原messages/reporting权限和原收件，不触发分析或业务办理。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { EventWorkItems } from "./contracts";
import type { MultimodalEventConsumerService } from "./service";

const record = z.object({ recordId: z.string().uuid() }).strict();
const supervision = z.object({ enterpriseId: z.string().uuid(), operationId: z.string().uuid() }).strict();
const supervisionCase = z.object({ enterpriseId: z.string().uuid(), caseId: z.string().uuid() }).strict();
const read = { method: "GET", purpose: "original_receipt", startsNewBusiness: false, response: EventWorkItems } as const;
const operatorRead = { ...read, audience: "operator", query: z.object({ include: z.literal("responsibility").optional() }).strict() } as const;
export const MULTIMODAL_EVENT_WORK_ITEMS_HTTP = {
  messageWorkItems: { ...operatorRead, path: "messages/:recordId/work-items", permission: "messages:read",
    params: record, summary: "从本人原消息读取当前普通业务待办" },
  customerMessageWorkItems: { ...read, path: "my/messages/inbox/:recordId/work-items", permission: "messages:read", audience: "client",
    params: record, summary: "从本人货主消息读取原报价与当前普通待办" },
  supervisionWorkItems: { ...operatorRead, path: "enterprises/:enterpriseId/reporting/supervision-operations/:operationId/work-items",
    permission: "reporting:read", params: supervision, summary: "以原监管操作读取本企业当前说明待办" },
  supervisionCaseWorkItems: { ...operatorRead, path: "enterprises/:enterpriseId/reporting/supervision-cases/:caseId/work-items",
    permission: "reporting:read", params: supervisionCase, summary: "从原监管事项及准确要求版本读取当前说明待办" }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;

export async function callEventWorkItemsEndpoint(service: MultimodalEventConsumerService, key: keyof typeof MULTIMODAL_EVENT_WORK_ITEMS_HTTP,
  principal: CorePrincipal, input: { params: unknown; query?: unknown }) {
  if (principal.audience !== MULTIMODAL_EVENT_WORK_ITEMS_HTTP[key].audience)
    throw new MultimodalError("denied", "普通待办入口与当前身份不一致");
  const include = principal.audience === "operator" && operatorRead.query.parse(input.query ?? {}).include;
  let result;
  if (key === "supervisionWorkItems") result = await service.read(principal, { kind: "supervision", ...supervision.parse(input.params) });
  else if (key === "supervisionCaseWorkItems") {
    const params = supervisionCase.parse(input.params);
    result = await service.forSupervisionCase(principal, params.enterpriseId, params.caseId);
  } else result = await service.forMessage(principal, record.parse(input.params).recordId);
  // 已发布的旧版待办合同是严格对象。只有明确请求责任投影的后台才接收新字段。
  const value = EventWorkItems.parse(result);
  if (!include) for (const item of value.items) delete item.responsibility;
  return value;
}
