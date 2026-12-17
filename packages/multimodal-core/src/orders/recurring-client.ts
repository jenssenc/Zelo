/** 周期模板的普通客户入口；复用原草稿、本人授权、操作号与模板事务。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference, type ClientPageRequest, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import { DecideRecurringDemand, DemandAllocation, GenerateRecurringDemands, RecurringDemandSchema, SaveRecurringDemand, type Demand, type DemandPayload, type OrdersReceipt } from "./contracts";
import { CustomerOrderDocument, CustomerOrdersPage } from "./projections";
import type { OrdersClientBuild } from "./project-client";
import { recurringBatchPayload } from "./rules";

export const ORDER_RECURRING = { route: "transport-recurring", save: "save-recurring-template", activate: "activate-recurring-template",
  pause: "pause-recurring-template", end: "end-recurring-template", generate: "generate-recurring-drafts", defaults: "recurringDefaults", batches: "recurringBatches",
  maxBatches: 100, maxLength: 1200000 } as const;
const Id = z.string().uuid(), Revision = z.number().int().positive(), Count = RecurringDemandSchema.shape.batchCount;
const At = z.string().datetime({ offset: true }).refine(value => Number.isFinite(Date.parse(value))).transform(value => new Date(value).toISOString());
const Window = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("transport"), readyFrom: At, readyUntil: At, requestedArrivalAt: At }).strict(),
  z.object({ kind: z.literal("service"), serviceFrom: At, serviceUntil: At }).strict()
]);
export const RecurringFormBasis = z.object({ id: Id, revision: Revision, source: z.enum(["demand", "template"]), window: Window,
  lines: z.array(DemandAllocation.extend({ title: z.string().min(1).max(160) })).min(1).max(100), batchCount: Count.optional() }).strict();
export type RecurringFormBasis = z.infer<typeof RecurringFormBasis>;
const Settings = z.object({ window: Window, quantities: z.record(Id, DemandAllocation.shape.quantity) }).strict();
const DefaultsInput = z.object({ id: Id, revision: Revision, settings: Settings }).strict();
const BatchesInput = z.object({ id: Id, revision: Revision,
  batches: z.array(z.object({ number: Count, settings: Settings }).strict()).min(1).max(ORDER_RECURRING.maxBatches) }).strict();
const states = { draft: "草稿", active: "使用中", paused: "已暂停", ended: "已结束" } as const;
const demandStates = { draft: "草稿", submitted: "待受理", assigned: "已分派询价", partially_accepted: "部分成交", accepted: "已成交", withdrawn: "已撤回" } as const;
const cycles = { daily: "每日", weekly: "每周", monthly: "每月" } as const;
const decisions = { [ORDER_RECURRING.activate]: "active", [ORDER_RECURRING.pause]: "paused", [ORDER_RECURRING.end]: "ended" } as const;

function basisFor(source: "demand" | "template", value: { id: string; revision: number; payload: DemandPayload; batchCount?: number }) {
  const payload = value.payload;
  const window = payload.kind === "transport" ? { kind: payload.kind, readyFrom: payload.readyFrom, readyUntil: payload.readyUntil, requestedArrivalAt: payload.requestedArrivalAt }
    : { kind: payload.kind, serviceFrom: payload.serviceFrom, serviceUntil: payload.serviceUntil };
  const lines = (payload.kind === "transport" ? payload.cargo : payload.services).map(({ lineId, title, quantity, unit }) => ({ lineId, title, quantity, unit }));
  return RecurringFormBasis.parse({ id: value.id, revision: value.revision, source, window, lines, ...(value.batchCount !== undefined ? { batchCount: value.batchCount } : {}) });
}
function applySettings(source: DemandPayload, { window, quantities }: z.infer<typeof Settings>) {
  const rows = source.kind === "transport" ? source.cargo : source.services;
  if (Object.keys(quantities).length !== rows.length || rows.some(row => !Object.hasOwn(quantities, row.lineId))) throw new ClientError("unavailable");
  const proposed = source.kind === "transport" && window.kind === "transport"
    ? { ...source, ...window, cargo: source.cargo.map(line => ({ ...line, quantity: quantities[line.lineId] })) }
    : source.kind === "service" && window.kind === "service"
      ? { ...source, ...window, services: source.services.map(line => ({ ...line, quantity: quantities[line.lineId] })) } : null;
  if (!proposed) throw new ClientError("unavailable");
  return recurringBatchPayload(source, proposed);
}
const route = ORDER_RECURRING.route, detail = (id: string) => ({ routeId: route, params: { id } });
const back = { id: "template-list", title: "返回周期模板", destination: { routeId: route, params: {} } };
const inputJson = (input: string) => { if (!input || input.length > ORDER_RECURRING.maxLength) throw new ClientError("unavailable"); return JSON.parse(input) as unknown; };

export function recurringClientReceipt(receipt: OrdersReceipt, reference: ClientOperationReference) {
  const [template, ...batches] = receipt.records, state = decisions[reference.actionId as keyof typeof decisions];
  const created = reference.targetId === "new-template", saving = reference.actionId === ORDER_RECURRING.save, generating = reference.actionId === ORDER_RECURRING.generate;
  if ((!saving && !state && !generating) || receipt.enterpriseId !== null || template.kind !== "template"
    || (created ? !saving || template.revision !== 1 || template.state !== "draft" : template.id !== reference.targetId)
    || receipt.action !== (saving ? "save_template" : generating ? "generate_demands" : "decide_template")
    || state && template.state !== state || generating && template.state !== "active"
    || (generating ? !batches.length || batches.length > ORDER_RECURRING.maxBatches || batches.some(value => value.kind !== "demand" || value.state !== "draft" || value.revision !== 1) : batches.length > 0)
    || new Set(receipt.records.map(record => record.id)).size !== receipt.records.length) throw new ClientError("unavailable");
  return { status: "recorded", reference, message: generating ? `已生成 ${batches.length} 份需求草稿，请逐批核对。`
    : created ? "模板草稿已保存。请返回周期模板列表，打开新模板并启用。" : "周期模板已更新。" } as const;
}

type Document = z.infer<typeof CustomerOrderDocument>;
export function createRecurringOrdersClient({ read, document, prepare }: {
  read(path: string, scope: ClientScope, life: ClientLifetime, query?: Record<string, unknown>): Promise<unknown>;
  document(kind: string, request: ClientPageRequest, scope: ClientScope, life: ClientLifetime): Promise<Document>;
  prepare(routeId: string, actionId: string, build: OrdersClientBuild): ClientAction["prepare"];
}) {
  const source = async (request: ClientPageRequest, scope: ClientScope, life: ClientLifetime) => {
    if (request.params.id && request.params.sourceDemandId) throw new ClientError("unavailable");
    const kind = request.params.id ? "template" : "demand", id = Id.parse(request.params.id ?? request.params.sourceDemandId);
    const result = await document(kind, { params: { id }, search: "" }, scope, life);
    if (result.kind === "template" && kind === "template" && result.value.requesterUserId === scope.principal.subjectId) return result;
    if (result.kind === "demand" && kind === "demand" && result.value.requesterUserId === scope.principal.subjectId && result.value.state !== "withdrawn") return result;
    throw new ClientError("unavailable");
  };
  const offsetFrom = (request: ClientPageRequest) => z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0));
  const pages = async (kind: "demand" | "template", offset: number, scope: ClientScope, life: ClientLifetime, templateId?: string) => {
    const result = CustomerOrdersPage.parse(await read("/my/transport/records", scope, life, { kind, offset, limit: 20, ...(templateId ? { recurringTemplateId: templateId } : {}) }));
    for (const row of result.rows) {
      if (row.kind !== "demand" && row.kind !== "template" || row.kind !== kind || row.value.tenantId !== scope.principal.tenantId
        || row.value.requesterUserId !== scope.principal.subjectId || templateId && (row.kind !== "demand" || row.value.recurringTemplateId !== templateId || !row.value.recurringBatch))
        throw new ClientError("unavailable");
    }
    return result;
  };
  const nav = (offset: number, total: number, id?: string): ClientItem[] => {
    const to = (value: number) => ({ routeId: route, params: { ...(id ? { id } : {}), offset: String(value) } });
    return [...(offset ? [{ id: "previous", title: "上一页", destination: to(Math.max(0, offset - 20)) }] : []),
      ...(offset + 20 < total ? [{ id: "next", title: "下一页", destination: to(offset + 20) }] : [])];
  };
  const demandLink = (value: Demand) => ({ routeId: "transport-demand", params: { id: value.id,
    ...(value.state === "draft" && value.recurringTargetEnterpriseId ? { targetEnterpriseId: value.recurringTargetEnterpriseId } : {}) } });
  const recurring: ClientRoute["load"] = async (request, scope, life) => {
    if (!request.params.id && !request.params.sourceDemandId) {
      const offset = offsetFrom(request), page = await pages("template", offset, scope, life);
      return { title: "我的周期需求模板", description: "可从一份本人运输或服务需求建立模板；模板只生成待核草稿。", emptyText: "尚无周期模板。",
        items: [{ id: "new-template", title: "从我的需求建立模板", destination: { routeId: "transport-demands", params: {} } },
          ...page.rows.flatMap(row => row.kind === "template" ? [{ id: row.value.id, title: row.value.title, detail: `${cycles[row.value.cycle]}；计划 ${row.value.batchCount} 批`,
            status: states[row.value.state], destination: detail(row.value.id) }] : []), ...nav(offset, page.total)], availableActionIds: [] };
    }
    const current = await source(request, scope, life), basis = basisFor(current.kind, current.value);
    const lines = basis.lines.map(line => ({ id: line.lineId, title: line.title, detail: `${line.quantity} ${line.unit}` }));
    if (current.kind === "demand") return { title: "建立周期模板", description: "以所选需求的明细、地址和服务偏好为基础，核对并保存模板。",
      items: [...lines, { id: "template-source", title: "查看来源需求", destination: demandLink(current.value) }, back], emptyText: "原需求不可用。",
      actionBasis: JSON.stringify(basis), availableActionIds: [ORDER_RECURRING.save] };
    const template = current.value, offset = offsetFrom(request), page = await pages("demand", offset, scope, life, template.id);
    const actions = template.state === "ended" ? [] : [ORDER_RECURRING.save,
      ...(template.state === "active" ? [ORDER_RECURRING.pause, ...(page.total < template.batchCount ? [ORDER_RECURRING.generate] : [])] : [ORDER_RECURRING.activate]), ORDER_RECURRING.end];
    return { title: template.title, description: `${cycles[template.cycle]}，计划 ${template.batchCount} 批，已生成 ${page.total} 批。生成后请逐批核对并提交询价。`,
      items: [{ id: "state", title: "当前模板", status: states[template.state] }, ...lines,
        ...page.rows.flatMap(row => row.kind === "demand" ? [{ id: row.value.id, title: `第 ${row.value.recurringBatch} 批`, status: demandStates[row.value.state], destination: demandLink(row.value) }] : []),
        ...nav(offset, page.total, template.id), back], emptyText: "模板资料不可用。", actionBasis: JSON.stringify(basis), availableActionIds: actions };
  };
  const liveSource = async (request: ClientPageRequest, scope: ClientScope, life: ClientLifetime) => {
    const observed = RecurringFormBasis.parse(JSON.parse(request.actionBasis ?? "null")), current = await source(request, scope, life), live = basisFor(current.kind, current.value);
    if (JSON.stringify(live) !== JSON.stringify(observed)) throw new ClientError("stale");
    return current;
  };
  const prepareRecurringSave = prepare(route, ORDER_RECURRING.save, async (request, values, operationId, scope, life) => {
    const current = await liveSource(request, scope, life), previous = current.kind === "template" ? current.value : undefined;
    if (previous?.state === "ended") throw new ClientError("stale");
    const value = current.value, defaults = values[ORDER_RECURRING.defaults]
      ? DefaultsInput.parse(inputJson(values[ORDER_RECURRING.defaults])) : null;
    if (defaults && (defaults.id !== value.id || defaults.revision !== value.revision)) throw new ClientError("stale");
    const payload = defaults ? applySettings(value.payload, defaults.settings) : value.payload;
    const cycle = values.cycle?.trim(), batchCount = values.batchCount?.trim();
    if (batchCount && !/^[1-9]\d{0,3}$/.test(batchCount)) throw new ClientError("unavailable");
    const targetEnterpriseId = previous ? previous.targetEnterpriseId : request.params.targetEnterpriseId ? Id.parse(request.params.targetEnterpriseId) : null;
    return { path: "/my/transport/templates", body: SaveRecurringDemand.parse({ operationId, id: previous?.id, expectedRevision: previous?.revision ?? 0,
      title: values.title?.trim() || previous?.title, cycle: cycle ? (({ 每日: "daily", 每周: "weekly", 每月: "monthly" }) as Record<string, string>)[cycle] ?? cycle : previous?.cycle,
      batchCount: batchCount ? Number(batchCount) : previous?.batchCount,
      payload: !previous && payload.kind === "transport" && !targetEnterpriseId ? { ...payload, serviceRoute: null } : payload, targetEnterpriseId, evidence: values.evidence }) };
  });
  const decide = (actionId: keyof typeof decisions) => prepare(route, actionId, async (request, values, operationId, scope, life) => {
    const current = await liveSource(request, scope, life), state = decisions[actionId];
    if (current.kind !== "template" || current.value.state === "ended" || current.value.state === state
      || state === "paused" && current.value.state !== "active") throw new ClientError("stale");
    return { path: `/my/transport/templates/${current.value.id}/state`, body: DecideRecurringDemand.parse({ operationId, expectedRevision: current.value.revision, state, evidence: values.evidence }) };
  });
  const prepareRecurringGenerate = prepare(route, ORDER_RECURRING.generate, async (request, values, operationId, scope, life) => {
    const current = await liveSource(request, scope, life), form = BatchesInput.parse(inputJson(values[ORDER_RECURRING.batches]));
    if (current.kind !== "template" || current.value.state !== "active" || form.id !== current.value.id || form.revision !== current.value.revision) throw new ClientError("stale");
    const template = current.value;
    if (new Set(form.batches.map(batch => batch.number)).size !== form.batches.length || form.batches.some(batch => batch.number > template.batchCount))
      throw new ClientError("unavailable");
    return { path: `/my/transport/templates/${template.id}/generate`, body: GenerateRecurringDemands.parse({ operationId, expectedRevision: template.revision,
      batches: form.batches.map(batch => ({ number: batch.number, payload: applySettings(template.payload, batch.settings) })), evidence: values.evidence }) };
  });
  return { recurring, prepareRecurringSave, prepareRecurringActivate: decide(ORDER_RECURRING.activate), prepareRecurringPause: decide(ORDER_RECURRING.pause),
    prepareRecurringEnd: decide(ORDER_RECURRING.end), prepareRecurringGenerate };
}
