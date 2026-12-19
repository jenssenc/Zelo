/** 原R1草稿收据来源；只读同Native的原输入、收据及历史，不保存草稿或把缺结果推定为未派发。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { AiFactReference } from "@rental-os/platform-contracts/ai-task";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { withMultimodalNative } from "../../postgres";
import type { MultimodalAccess, MultimodalRepository } from "../../service";
import { ordersOperationFingerprint } from "../../orders/context";
import { SaveQuote } from "../../orders/contracts";
import type { MultimodalOrdersService } from "../../orders/service";
import { plansOperationFingerprint } from "../../transport-plans/context";
import { projectPlansOperationFingerprint } from "../../transport-plans/project-context";
import type { MultimodalTransportPlansService } from "../../transport-plans/service";
import type { MultimodalExceptionsService } from "../../exceptions/service";
import { transportEventDraftOperationFingerprint, type MultimodalTransportEventDraftService } from "../../waybills/event-drafts/service";
import { TRANSPORT_TOOL_DEFINITIONS, QuoteDraftInput, PlanProposalInput, IncidentDraftInput, TransportEventDraftInput, TransportDraftResult } from "./contracts";
import type { TransportDraftEvidenceRequest, TransportDraftEvidenceSource, TransportDraftObservation } from "./task-draft-evidence";

type Tx = Parameters<PublicAccountTaskAuthority["actionOn"]>[0];
export interface TransportDraftReceiptServices {
  orders: Pick<MultimodalOrdersService, "workflow">;
  plans: { workflow: MultimodalTransportPlansService["workflow"]; projects: Pick<MultimodalTransportPlansService["projects"], "workflow"> };
  exceptions: Pick<MultimodalExceptionsService, "workflow">;
  eventDrafts?: Pick<MultimodalTransportEventDraftService, "waybills" | "assertReceipt">;
}
export interface TransportDraftReceiptCoreRead {
  principal: CorePrincipal; store: MultimodalRepository; access: MultimodalAccess; services: TransportDraftReceiptServices;
  /** 原宿主重读当前Task及Core权限／数据范围；不能用请求或Task地点列表构造业务授权。 */
  revalidate(): Promise<void>;
}
export interface TransportDraftReceiptReadScope {
  /** 原执行器在传入Native构建当前Core主体、access和services；不得另开事务、用管理员身份或扩大地点范围。 */
  withCoreReadIn<Result>(tx: Tx, context: AiExecutionContext, request: Readonly<TransportDraftEvidenceRequest>,
    work: (core: TransportDraftReceiptCoreRead) => Promise<Result>): Promise<Result>;
}
const denied = (): never => { throw new MultimodalError("denied", "当前Task、原草稿输入或同事务读取范围不可用"); };
const conflict = (): never => { throw new MultimodalError("operation_conflict", "原操作号、保存动作或草稿历史不一致"); };
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const requestSchema = z.object({ id: Id, scopeId: Id, taskId: Id, runId: Id, actionId: z.string().min(1), inputRef: Id.nullable(),
  requestFingerprint: digest, toolCode: z.string(), toolVersion: z.string(), input: z.unknown(), operationId: Id, enterpriseId: Id,
  expectedRevision: z.number().int().min(0), recordId: Id.optional() }).strict();
const originalInputSchema = z.object({ id: Id, scopeId: Id, taskId: Id, runId: Id, toolCode: z.string(), toolVersion: z.string(),
  fingerprint: digest, payload: z.unknown() }).strict();
const supported = new Set(["multimodal.quote.draft.save", "multimodal.transport.plan.propose", "multimodal.exception.draft.save",
  "multimodal.transport.event.draft.save", "multimodal.automation.policy.draft.save"]);
type Reference = { kind: string; id: string; revision: number; state: string };
type Receipt = { operationId: string; tenantId: string; enterpriseId: string | null; action: string; actorId: string; fingerprint: string; records: readonly Reference[] };
type Snapshot = { id: string; tenantId: string; revision: number; state: string; updatedBy: string; updatedAt: string };
type DraftKind = "quote" | "plan" | "incident-draft" | "transport-event-draft";
function current(core: TransportDraftReceiptCoreRead, context: AiExecutionContext) {
  const { principal, access } = core;
  if (context.audience !== "operator" || context.scope.kind !== "tenant" || context.actor.kind !== "user"
    || principal.audience !== "operator" || principal.tenantId !== context.scope.tenantId || principal.subjectId !== context.actor.userId
    || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId || access.supervisionRead
    || typeof core.revalidate !== "function") return denied();
}
async function originalInput(tx: Tx, request: TransportDraftEvidenceRequest) {
  const definition = TRANSPORT_TOOL_DEFINITIONS.find(tool => tool.code === request.toolCode && tool.version === request.toolVersion && tool.risk === "R1");
  if (!definition || !request.inputRef) return denied();
  const payload = definition.input.parse(request.input);
  const command = z.object({ enterpriseId: Id, command: z.object({ operationId: Id, expectedRevision: z.number().int().min(0), id: Id.optional() }).passthrough() }).passthrough().parse(payload);
  if (requestFingerprint([definition.code, definition.version, payload]) !== request.requestFingerprint
    || command.enterpriseId !== request.enterpriseId || command.command.operationId !== request.operationId
    || command.command.expectedRevision !== request.expectedRevision || command.command.id !== request.recordId) return denied();
  const model = (tx as unknown as { aiTaskActionInput?: { findFirst(query: object): Promise<unknown> } }).aiTaskActionInput;
  if (typeof model?.findFirst !== "function") return denied();
  const key = { id: request.inputRef, scopeId: request.scopeId, taskId: request.taskId, runId: request.runId,
    toolCode: request.toolCode, toolVersion: request.toolVersion, fingerprint: request.requestFingerprint };
  const row = originalInputSchema.safeParse(await model.findFirst({ where: key, select: { ...Object.fromEntries(Object.keys(key).map(name => [name, true])), payload: true } }));
  if (!row.success || Object.entries(key).some(([name, value]) => row.data[name as keyof typeof key] !== value)
    || requestFingerprint(definition.input.parse(row.data.payload)) !== requestFingerprint(payload)) return denied();
}
function reference(receipt: Receipt, core: TransportDraftReceiptCoreRead, request: TransportDraftEvidenceRequest,
  action: string, fingerprint: string, kind: string, enterpriseId = receipt.enterpriseId) {
  if (receipt.operationId !== request.operationId || receipt.tenantId !== core.access.tenantId || enterpriseId !== request.enterpriseId
    || receipt.action !== action || receipt.actorId !== core.access.userId || receipt.fingerprint !== fingerprint
    || receipt.records.length !== 1) return conflict();
  const record = receipt.records[0];
  if (record.kind !== kind || record.state !== "draft" || record.revision !== request.expectedRevision + 1
    || request.recordId && record.id !== request.recordId) return conflict();
  return record;
}
function observation(core: TransportDraftReceiptCoreRead, request: TransportDraftEvidenceRequest, record: Reference,
  saved: Snapshot | undefined, kind: DraftKind): TransportDraftObservation {
  if (!saved) return { status: "unavailable" };
  if (saved.id !== record.id || saved.tenantId !== core.access.tenantId || saved.revision !== record.revision
    || saved.state !== "draft" || saved.updatedBy !== core.access.userId) return conflict();
  const observedAt = z.string().datetime().parse(saved.updatedAt);
  const result = TransportDraftResult.parse({ tenantId: saved.tenantId, enterpriseId: request.enterpriseId, operationId: request.operationId,
    recordId: saved.id, revision: saved.revision, state: "draft", receiptReference: "multimodal:operation:" + request.operationId, businessEffect: "draft_only" });
  const fact: AiFactReference = { scope: { kind: "tenant", tenantId: saved.tenantId }, resourceType: `core:multimodal:${kind}`,
    resourceId: saved.id, basis: { kind: "snapshot", version: String(saved.revision) }, observedAt };
  return { status: "recorded", result, fact };
}

async function read(core: TransportDraftReceiptCoreRead, request: TransportDraftEvidenceRequest): Promise<TransportDraftObservation> {
  const { principal, store, access, services } = core;
  switch (request.toolCode) {
    case "multimodal.quote.draft.save": {
      const value = QuoteDraftInput.parse(request.input), command = SaveQuote.parse(value.command), workflow = services.orders.workflow, context = workflow.context(principal, { store, access });
      await workflow.enterprise(context, request.enterpriseId, "orders:read");
      const original = await store.orders.operation(request.operationId);
      if (original.status === "absent") return { status: "unavailable" };
      if (original.status !== "recorded") return conflict();
      const record = reference(original.receipt, core, request, "save_quote",
        ordersOperationFingerprint(principal, "orders:manage", "save_quote", request.enterpriseId, command), "quote");
      await workflow.assertReceipt(context, original.receipt);
      const saved = await store.orders.version("quote", record.id, record.revision);
      if (saved && (saved.enterpriseId !== request.enterpriseId || saved.inquiryId !== command.inquiryId)) return conflict();
      return observation(core, request, record, saved, "quote");
    }
    case "multimodal.transport.plan.propose": {
      const value = PlanProposalInput.parse(request.input), workflow = services.plans.workflow, context = workflow.context(principal, { store, access });
      await workflow.enterprise(context, request.enterpriseId, "plans:read");
      if (value.kind === "project") {
        const project = services.plans.projects.workflow, original = await store.transportPlans.projects.operation(request.operationId);
        if (original.status === "absent") return { status: "unavailable" };
        if (original.status !== "recorded") return conflict();
        const record = reference(original.receipt, core, request, "save_project_plan", projectPlansOperationFingerprint(principal,
          request.enterpriseId, "plans:manage", "save_project_plan", value.command.id ?? value.command.projectId, value.command), "plan");
        if (original.receipt.projectId !== value.command.projectId) return conflict();
        await project.assertReceipt(context, original.receipt);
        const saved = await store.transportPlans.projects.version("plan", record.id, record.revision);
        if (saved && saved.projectId !== value.command.projectId) return conflict();
        return observation(core, request, record, saved, "plan");
      }
      const original = await store.transportPlans.operation(request.operationId);
      if (original.status === "absent") return { status: "unavailable" };
      if (original.status !== "recorded") return conflict();
      const record = reference(original.receipt, core, request, "save_plan", plansOperationFingerprint(principal,
        request.enterpriseId, "plans:manage", "save_plan", value.command.id ?? value.command.orderId, value.command), "plan");
      if (original.receipt.orderId !== value.command.orderId) return conflict();
      await workflow.assertReceipt(context, original.receipt);
      const saved = await store.transportPlans.version("plan", record.id, record.revision);
      if (saved && (saved.enterpriseId !== request.enterpriseId || saved.orderId !== value.command.orderId)) return conflict();
      return observation(core, request, record, saved, "plan");
    }
    case "multimodal.exception.draft.save": {
      const value = IncidentDraftInput.parse(request.input), workflow = services.exceptions.workflow, context = workflow.context(principal, { store, access });
      if (value.enterpriseId !== request.enterpriseId) return denied();
      await workflow.enterprise(context, request.enterpriseId, "exceptions:read");
      const original = await workflow.observeIn(context, request.enterpriseId, "exceptions:manage", "save_incident_draft",
        value.command.id ?? value.command.orderId, value.command);
      if (original.status !== "recorded") return { status: "unavailable" };
      const receipt = original.receipt, record = receipt.records[0];
      if (receipt.action !== "save_incident_draft" || receipt.actorEnterpriseId !== request.enterpriseId || receipt.orderId !== value.command.orderId
        || receipt.records.length !== 1 || record.kind !== "incident_draft" || record.state !== "draft" || record.revision !== request.expectedRevision + 1
        || request.recordId && record.id !== request.recordId) return conflict();
      const saved = await store.exceptions.version("incident_draft", record.id, record.revision);
      if (saved && (saved.requesterEnterpriseId !== request.enterpriseId || saved.orderId !== value.command.orderId || saved.waybillId !== value.command.waybillId)) return conflict();
      return observation(core, request, record, saved, "incident-draft");
    }
    case "multimodal.transport.event.draft.save": {
      const value = TransportEventDraftInput.parse(request.input), service = services.eventDrafts;
      if (!service) return { status: "unavailable" };
      const context = { principal, store, access };
      await service.waybills.workflow.enterprise(context, request.enterpriseId, "waybills:read");
      const original = await store.transportEventDrafts.operation(request.operationId);
      if (original.status === "absent") return { status: "unavailable" };
      if (original.status !== "recorded") return conflict();
      const record = reference(original.receipt, core, request, "save", transportEventDraftOperationFingerprint(principal,
        request.enterpriseId, "save", value.command.id ?? null, value.command), "transport_event_draft");
      await service.assertReceipt(context, original.receipt);
      const saved = await store.transportEventDrafts.version(record.id, record.revision);
      if (saved && (saved.enterpriseId !== request.enterpriseId || saved.source.selectedWaybillId !== value.command.waybillId || saved.kind !== value.command.kind)) return conflict();
      return observation(core, request, record, saved, "transport-event-draft");
    }
    // 原carrier_policy独立收据及同Native仓储未接齐；不能借ETA收据或宽表草稿判断已保存。
    default: return { status: "unavailable" };
  }
}

export function createTransportDraftReceiptSource(scope: TransportDraftReceiptReadScope): TransportDraftEvidenceSource {
  if (typeof scope?.withCoreReadIn !== "function") return denied();
  return Object.freeze({ async readDraftObservationIn(tx: Tx, context: AiExecutionContext, raw: TransportDraftEvidenceRequest): Promise<TransportDraftObservation> {
    // 原Step权威传入完整持久行；仅投影本读取合同，状态、关系等额外字段不成为另一份授权输入。
    const parsed = requestSchema.parse({ id: raw.id, scopeId: raw.scopeId, taskId: raw.taskId, runId: raw.runId,
      actionId: raw.actionId, inputRef: raw.inputRef, requestFingerprint: raw.requestFingerprint, toolCode: raw.toolCode,
      toolVersion: raw.toolVersion, input: raw.input, operationId: raw.operationId, enterpriseId: raw.enterpriseId,
      expectedRevision: raw.expectedRevision, ...(raw.recordId !== undefined ? { recordId: raw.recordId } : {}) });
    const request: TransportDraftEvidenceRequest = { ...parsed, input: parsed.input };
    if (!supported.has(request.toolCode) || request.toolVersion !== "1") return { status: "unavailable" as const };
    if (context.audience !== "operator" || context.scope.kind !== "tenant" || context.actor.kind !== "user") return denied();
    await originalInput(tx, request);
    return scope.withCoreReadIn<TransportDraftObservation>(tx, context, request, core => withMultimodalNative(core.store, async native => {
      if (native !== tx) return denied();
      current(core, context); await core.revalidate();
      const value = await read(core, request);
      await core.revalidate(); current(core, context);
      return value;
    }));
  } });
}
