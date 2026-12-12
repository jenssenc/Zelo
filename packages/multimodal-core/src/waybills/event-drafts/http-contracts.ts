/** 浏览器与原Guard共用物流材料的纯HTTP/schema声明；不导入提交服务、Native、仓储或Nest。 */
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import { SaveTransportEventDraft, TransportEventDraft, TransportEventDraftPage, TransportEventDraftQuery, TransportEventDraftReceipt, TransportEventDraftReceiptLookup,
  TransportEventSource, WithdrawTransportEventDraft, TransportEventSubmissionPreview, SubmitTransportEventDraft, TransportEventSubmissionLookup } from "./contracts";
import { WaybillReceiptSchema } from "../contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";

const enterprise = z.object({ enterpriseId: Id }).strict(), owned = enterprise.extend({ id: Id }).strict();
export { enterprise as TransportEventDraftEnterpriseParams, owned as TransportEventDraftOwnedParams };
const read = { method: "GET", permission: "waybills:read", purpose: "business", startsNewBusiness: false } as const;
const write = { method: "POST", permission: "waybills:execute", purpose: "business", startsNewBusiness: false, response: TransportEventDraftReceipt } as const;
export type TransportEventDraftRouteName = "eventDraftSource" | "eventDraftPage" | "eventDraftGet" | "eventDraftSave" | "eventDraftWithdraw"
  | "eventDraftReceipt" | "eventDraftPreview" | "eventDraftSubmit" | "eventDraftObserve";
export const MULTIMODAL_TRANSPORT_EVENT_DRAFT_HTTP: Readonly<Record<TransportEventDraftRouteName, SubdomainHttpRoute>> = {
  eventDraftSource: { ...read, path: "enterprises/:enterpriseId/transport-event-sources/:id", params: owned, response: TransportEventSource, summary: "读取原运单整趟待核范围" },
  eventDraftPage: { ...read, path: "enterprises/:enterpriseId/transport-event-drafts", params: enterprise, query: TransportEventDraftQuery, response: TransportEventDraftPage, summary: "读取本人当前获权物流草稿" },
  eventDraftGet: { ...read, path: "enterprises/:enterpriseId/transport-event-drafts/:id", params: owned, response: TransportEventDraft, summary: "读取本人原物流草稿" },
  eventDraftSave: { ...write, path: "enterprises/:enterpriseId/transport-event-drafts", params: enterprise, body: SaveTransportEventDraft, summary: "保存待核物流材料，不登记发生事实" },
  eventDraftWithdraw: { ...write, path: "enterprises/:enterpriseId/transport-event-drafts/:id/withdraw", params: owned, body: WithdrawTransportEventDraft, summary: "撤回本人物流草稿" },
  eventDraftReceipt: { ...read, purpose: "original_receipt", path: "enterprises/:enterpriseId/transport-event-draft-operations/:id", params: owned, response: TransportEventDraftReceiptLookup, summary: "读取本人原草稿操作收据" },
  eventDraftPreview: { ...read, path: "enterprises/:enterpriseId/transport-event-drafts/:id/preview", params: owned, response: TransportEventSubmissionPreview, summary: "核对原草稿及整趟实际发生范围" },
  eventDraftSubmit: { ...write, path: "enterprises/:enterpriseId/transport-event-drafts/:id/submit", params: owned, body: SubmitTransportEventDraft, response: WaybillReceiptSchema, summary: "人工核实后沿原发运到达服务提交整趟事实" },
  eventDraftObserve: { ...read, method: "POST", purpose: "original_receipt", path: "enterprises/:enterpriseId/transport-event-drafts/:id/observe", params: owned, body: SubmitTransportEventDraft, response: TransportEventSubmissionLookup, summary: "按原操作核对提交结果，不重新发运到达" }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
