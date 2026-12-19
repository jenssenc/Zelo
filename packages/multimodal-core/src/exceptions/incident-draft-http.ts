/** 异常草稿普通双端入口；保存不发事件，提交沿原报告同事务，客户与企业分别核权。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ExceptionAction, ExceptionsReceiptSchema, IncidentDraftPreview, IncidentDraftSource, SaveIncidentDraft, SubmitIncidentDraft } from "./contracts";
import type { MultimodalExceptionsService } from "./service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict(), id = z.object({ id: z.string().uuid() }).strict(), owned = enterprise.extend(id.shape).strict();
const source = z.object({ orderId: z.string().uuid(), waybillId: z.string().uuid().optional() }).strict();
type Base = { method: "GET" | "POST"; path: string; purpose: "business"; startsNewBusiness: false; permission: "exceptions:read" | "exceptions:manage" | "orders:self";
  audience?: "client"; summary: string };
type Read<Response extends z.ZodTypeAny, Params extends z.ZodTypeAny = typeof owned> = Base & { params: Params; response: Response };
type Write<Body extends z.ZodTypeAny, Params extends z.ZodTypeAny = typeof owned> = Read<typeof ExceptionsReceiptSchema, Params> & { body: Body };
export interface IncidentDraftHttp {
  incidentDraftSource: Read<typeof IncidentDraftSource, typeof enterprise> & { query: typeof source };
  incidentDraftSave: Write<typeof SaveIncidentDraft, typeof enterprise>;
  incidentDraftPreview: Read<typeof IncidentDraftPreview>;
  incidentDraftSubmit: Write<typeof SubmitIncidentDraft>;
  incidentDraftWithdraw: Write<typeof ExceptionAction>;
  customerIncidentDraftSource: Base & { query: typeof source; response: typeof IncidentDraftSource };
  customerIncidentDraftSave: Base & { body: typeof SaveIncidentDraft; response: typeof ExceptionsReceiptSchema };
  customerIncidentDraftPreview: Read<typeof IncidentDraftPreview, typeof id>;
  customerIncidentDraftSubmit: Write<typeof SubmitIncidentDraft, typeof id>;
  customerIncidentDraftWithdraw: Write<typeof ExceptionAction, typeof id>;
}
const base = { purpose: "business", startsNewBusiness: false } as const, read = { ...base, method: "GET", permission: "exceptions:read" } as const,
  write = { ...base, method: "POST", permission: "exceptions:manage", response: ExceptionsReceiptSchema } as const,
  clientRead = { ...read, permission: "orders:self", audience: "client" } as const, clientWrite = { ...write, permission: "orders:self", audience: "client" } as const;
const root = "enterprises/:enterpriseId/transport-incident-drafts", client = "my/transport/incident-drafts";
export const TRANSPORT_INCIDENT_DRAFT_HTTP: IncidentDraftHttp = {
  incidentDraftSource: { ...read, path: `${root}/source`, params: enterprise, query: source, response: IncidentDraftSource, summary: "异常草稿当前合同/本方运单最小来源" },
  incidentDraftSave: { ...write, path: root, params: enterprise, body: SaveIncidentDraft, summary: "保存本人待核异常材料" },
  incidentDraftPreview: { ...read, path: `${root}/:id/preview`, params: owned, response: IncidentDraftPreview, summary: "核对草稿及准确来源版本" },
  incidentDraftSubmit: { ...write, path: `${root}/:id/submit`, params: owned, body: SubmitIncidentDraft, summary: "明确确认后沿原服务报告异常" },
  incidentDraftWithdraw: { ...write, path: `${root}/:id/withdraw`, params: owned, body: ExceptionAction, summary: "撤回尚未提交的原准备材料" },
  customerIncidentDraftSource: { ...clientRead, path: `${client}/source`, query: source, response: IncidentDraftSource, summary: "本人运输合同异常来源" },
  customerIncidentDraftSave: { ...clientWrite, path: client, body: SaveIncidentDraft, summary: "保存本人异常准备材料" },
  customerIncidentDraftPreview: { ...clientRead, path: `${client}/:id/preview`, params: id, response: IncidentDraftPreview, summary: "本人异常草稿提交预览" },
  customerIncidentDraftSubmit: { ...clientWrite, path: `${client}/:id/submit`, params: id, body: SubmitIncidentDraft, summary: "本人确认提交异常" },
  customerIncidentDraftWithdraw: { ...clientWrite, path: `${client}/:id/withdraw`, params: id, body: ExceptionAction, summary: "撤回本人未提交材料" }
};
type Handler = (principal: CorePrincipal, params?: unknown, input?: unknown) => Promise<unknown>;
export function createIncidentDraftHandlers(service: MultimodalExceptionsService): Record<keyof IncidentDraftHttp, Handler> {
  const drafts = service.incidentDrafts;
  return {
    incidentDraftSource: (principal, params, input) => { const value = source.parse(input); return drafts.source(principal, enterprise.parse(params).enterpriseId, value.orderId, value.waybillId ?? null); },
    incidentDraftSave: (principal, params, body) => drafts.save(principal, enterprise.parse(params).enterpriseId, body),
    incidentDraftPreview: (principal, params) => { const p = owned.parse(params); return drafts.preview(principal, p.enterpriseId, p.id); },
    incidentDraftSubmit: (principal, params, body) => { const p = owned.parse(params); return drafts.submit(principal, p.enterpriseId, p.id, body); },
    incidentDraftWithdraw: (principal, params, body) => { const p = owned.parse(params); return drafts.withdraw(principal, p.enterpriseId, p.id, body); },
    customerIncidentDraftSource: (principal, input) => { const value = source.parse(input); return drafts.source(principal, null, value.orderId, value.waybillId ?? null); },
    customerIncidentDraftSave: (principal, body) => drafts.save(principal, null, body),
    customerIncidentDraftPreview: (principal, params) => drafts.preview(principal, null, id.parse(params).id),
    customerIncidentDraftSubmit: (principal, params, body) => drafts.submit(principal, null, id.parse(params).id, body),
    customerIncidentDraftWithdraw: (principal, params, body) => drafts.withdraw(principal, null, id.parse(params).id, body)
  };
}
