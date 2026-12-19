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
export const MULTIMODAL_EVENT_WORK_ITEMS_HTTP = {
  messageWorkItems: { ...read, path: "messages/:recordId/work-items", permission: "messages:read", audience: "operator",
    params: record, summary: "从本人原消息读取当前普通业务待办" },
  customerMessageWorkItems: { ...read, path: "my/messages/inbox/:recordId/work-items", permission: "messages:read", audience: "client",
    params: record, summary: "从本人货主消息读取原报价与当前普通待办" },
  supervisionWorkItems: { ...read, path: "enterprises/:enterpriseId/reporting/supervision-operations/:operationId/work-items",
    permission: "reporting:read", audience: "operator", params: supervision, summary: "以原监管操作读取本企业当前说明待办" },
  supervisionCaseWorkItems: { ...read, path: "enterprises/:enterpriseId/reporting/supervision-cases/:caseId/work-items",
    permission: "reporting:read", audience: "operator", params: supervisionCase, summary: "从原监管事项及准确要求版本读取当前说明待办" }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;

export async function callEventWorkItemsEndpoint(service: MultimodalEventConsumerService, key: keyof typeof MULTIMODAL_EVENT_WORK_ITEMS_HTTP,
  principal: CorePrincipal, input: { params: unknown }) {
  if (principal.audience !== MULTIMODAL_EVENT_WORK_ITEMS_HTTP[key].audience)
    throw new MultimodalError("denied", "普通待办入口与当前身份不一致");
  let result;
  if (key === "supervisionWorkItems") result = await service.read(principal, { kind: "supervision", ...supervision.parse(input.params) });
  else if (key === "supervisionCaseWorkItems") {
    const params = supervisionCase.parse(input.params);
    result = await service.forSupervisionCase(principal, params.enterpriseId, params.caseId);
  } else result = await service.forMessage(principal, record.parse(input.params).recordId);
  return EventWorkItems.parse(result);
}
