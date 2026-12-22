/** T35消费原分配检查及C05批准；货物/容量预留、运单、消息、收据和批准消费同Native，不登记装发到。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft, type AiProposalSnapshotRefDraft } from "@rental-os/platform-contracts";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue, type AiExecutionScope } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { createPublicAiApprovalPersistence, ApprovalEffectSource, HeldApprovalConsumptionInput } from "@rental-os/ai-native-server/approval-persistence";
import { MultimodalError } from "../../src/contracts";
import type { MultimodalRepository } from "../../src/service";
import { withMultimodalNative } from "../../src/postgres";
import { compare, decimal } from "../../src/billing/decimal";
import { positive, quantity, sumQuantity } from "../../src/transport-plans/rules";
import { DirectLoadTargetQuery, TripSchema, WaybillCargoOptions, WaybillSchema, type Trip, type Waybill, type WaybillReceipt } from "../../src/waybills/contracts";
import { BookingSchema, type Booking } from "../../src/waybills/booking-contracts";
import type { WaybillsContext, WaybillsExecution } from "../../src/waybills/ports";
import { MultimodalWaybillsService } from "../../src/waybills/service";
import { railwayCargoFactsIn } from "../../src/waybills/rail-requests/cargo";
import { WaybillAssignInput } from "./contracts";

export interface OriginalWaybillAssignment {
  version: "multimodal-waybill-assign-1"; input: z.infer<typeof WaybillAssignInput>;
  source: { waybill: Waybill; trip: Trip; booking: Booking | null; cargoMode: "free_node" | "railway_booking";
    cargo: z.infer<typeof WaybillCargoOptions> };
}
export const OriginalWaybillAssignment: z.ZodType<OriginalWaybillAssignment, z.ZodTypeDef, unknown> = z.object({
  version: z.literal("multimodal-waybill-assign-1"), input: WaybillAssignInput,
  source: z.object({ waybill: WaybillSchema, trip: TripSchema, booking: BookingSchema.nullable(),
    cargoMode: z.enum(["free_node", "railway_booking"]), cargo: WaybillCargoOptions }).strict()
}).strict();
export interface WaybillAssignmentBinding { principal: CorePrincipal; input: z.infer<typeof WaybillAssignInput>; inputHash: string }
export interface WaybillAssignmentApprovedCall {
  context: HeldApprovalConsumptionInput["context"]; proposal: AiProposalPayloadDraft<string, string>; original: OriginalWaybillAssignment;
}
export interface WaybillAssignmentParticipant {
  prepare(principal: CorePrincipal, input: unknown): Promise<{ original: OriginalWaybillAssignment; fingerprint: string }>;
  execute(principal: CorePrincipal, call: WaybillAssignmentApprovedCall): Promise<WaybillReceipt>;
  executeIn(context: WaybillsContext, call: WaybillAssignmentApprovedCall): Promise<WaybillReceipt>;
  observe(principal: CorePrincipal, original: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: WaybillReceipt }>;
}
const code = "multimodal.waybill.assign", resourceType = "multimodal-waybill";
const denied = (message: string): never => { throw new MultimodalError("denied", message); };
function checkOriginal(original: OriginalWaybillAssignment) {
  const { input, source: { waybill, trip, booking, cargoMode, cargo } } = original, command = input.command;
  if (waybill.id !== input.id || waybill.revision !== command.expectedRevision || waybill.operatorEnterpriseId !== input.enterpriseId
    || waybill.state !== "draft" || trip.id !== command.tripId || trip.revision !== command.expectedTripRevision
    || trip.enterpriseId !== input.enterpriseId || trip.tenantId !== waybill.tenantId || trip.state !== "scheduled"
    || cargo.waybillId !== waybill.id || cargo.revision !== waybill.revision || cargo.rows.length !== command.allocations.length
    || new Set(cargo.rows.map(row => row.positionId)).size !== cargo.rows.length
    || new Set(command.allocations.map(row => row.positionId)).size !== command.allocations.length
    || (booking ? booking.id !== command.bookingId || booking.tenantId !== waybill.tenantId || booking.enterpriseId !== input.enterpriseId : command.bookingId !== null)
    || cargoMode === "railway_booking" && (!booking?.railwayRequest || waybill.railwayService !== "bulk_request"))
    throw new MultimodalError("state_conflict", "原运单、趟次、货物位置或预订版本尚未核齐");
  for (const line of waybill.cargo) {
    if (compare(sumQuantity(command.allocations.filter(row => row.lineId === line.lineId), row => row.quantity), decimal(line.quantity)) !== 0)
      throw new MultimodalError("state_conflict", "原分配须完整覆盖本运单货物");
  }
  for (const line of command.allocations) {
    const row = cargo.rows.find(value => value.positionId === line.positionId), billLine = waybill.cargo.find(value => value.lineId === line.lineId);
    if (!row || !billLine || row.lineId !== line.lineId || row.unit !== billLine.unit || row.revision !== line.expectedRevision
      || compare(positive(line.quantity, row.unit), decimal(row.available)) > 0)
      throw new MultimodalError("revision_conflict", "原货物领用位置、版本或可分配量不符");
  }
}
function attach(persistence: ReturnType<typeof createPublicAiApprovalPersistence>, held: HeldApprovalConsumptionInput,
  source: ApprovalEffectSource<WaybillAssignmentBinding>) { return persistence.attachEffect(held, code, source); }
const effects = new WeakMap<WaybillAssignmentApprovedCall, { effect: ReturnType<typeof attach>; fingerprint: string }>();
export function createWaybillAssignmentApprovedCall(input: { persistence: ReturnType<typeof createPublicAiApprovalPersistence>;
  held: HeldApprovalConsumptionInput; source: ApprovalEffectSource<WaybillAssignmentBinding>; proposal: AiProposalPayloadDraft<string, string>;
  original: unknown }): WaybillAssignmentApprovedCall {
  const original = OriginalWaybillAssignment.parse(input.original), proposal = structuredClone(input.proposal); checkOriginal(original);
  if (input.held.proposalId !== proposal.proposalId || input.held.proposalRevision !== proposal.revision || input.held.taskId !== proposal.taskId
    || input.held.actionId !== proposal.actions[0]?.actionId || input.held.businessIdempotencyKey !== original.input.command.operationId)
    return denied("原持久批准不属于本次运单分配");
  const call = Object.freeze({ context: structuredClone(input.held.context), proposal, original });
  effects.set(call, { effect: attach(input.persistence, input.held, input.source), fingerprint: requestFingerprint(call) }); return call;
}
export function createWaybillAssignmentProposal(input: { original: unknown; source: AiProposalSnapshotRefDraft; scope: AiExecutionScope;
  taskId: string; proposalId: string; proposalRevision: number; actionId: string; expiresAt: string }): AiProposalPayloadDraft<string, string> {
  const original = OriginalWaybillAssignment.parse(input.original); checkOriginal(original);
  z.object({ recordId: z.string().min(1).max(191), revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict().parse(input.source);
  for (const id of [input.taskId, input.proposalId, input.actionId]) z.string().min(1).max(191).parse(id);
  z.number().int().min(1).max(Number.MAX_SAFE_INTEGER).parse(input.proposalRevision); z.string().datetime().parse(input.expiresAt);
  if (input.scope.kind !== "tenant" || input.scope.tenantId !== original.source.waybill.tenantId || input.source.contentHash !== requestFingerprint(original))
    return denied("原分配提案的租户或持久来源不一致");
  return { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId: input.proposalId, taskId: input.taskId, revision: input.proposalRevision,
    audience: "operator", scope: input.scope, actions: [{ actionId: input.actionId, toolCode: code, toolVersion: "1",
      input: { ...input.source }, preview: { ...input.source }, target: { resourceType, resourceId: original.input.id,
        version: String(original.input.command.expectedRevision) } }], atomicity: "single_action", failurePolicy: "stop_and_reconcile", expiresAt: input.expiresAt };
}

export function createWaybillAssignmentParticipant(service: MultimodalWaybillsService, clock: () => Date = service.workflow.clock): WaybillAssignmentParticipant {
  function inContext(context: WaybillsContext, writable: boolean) {
    service.workflow.context(context.principal, context);
    const execution: WaybillsExecution = { async run(request, work) {
      if (request.principal !== context.principal || request.permission !== "waybills:read" && request.permission !== "waybills:manage"
        || request.write && (!writable || request.permission !== "waybills:manage" || request.purpose !== "business")
        || !request.write && request.permission !== "waybills:read") return denied("分配参加者只能加入原读取或本次派单事务");
      return work(context.store, context.access);
    } };
    return new MultimodalWaybillsService(execution, service.workflow.dependencies, clock);
  }
  async function readSource(context: WaybillsContext, input: z.infer<typeof WaybillAssignInput>): Promise<OriginalWaybillAssignment> {
    const workflow = service.workflow;
    workflow.context(context.principal, context);
    if (context.principal.audience !== "operator" || context.access.supervisionRead) return denied("派单须由原承运企业经营人员核定");
    await workflow.enterprise(context, input.enterpriseId, "waybills:manage", true, true);
    const command = input.command, originalService = inContext(context, false), query = DirectLoadTargetQuery.parse({ waybillId: input.id,
      expectedRevision: command.expectedRevision, tripId: command.tripId, expectedTripRevision: command.expectedTripRevision,
      capacities: command.capacities, bookingId: command.bookingId, railwayAllocationOperationId: command.railwayAllocationOperationId });
    const { waybill, trip, scope } = await originalService.lifecycle.inspectDirectLoadTargetIn(context, input.enterpriseId, query),
      booking = command.bookingId ? await workflow.get(context, "booking", command.bookingId) : null;
    let cargoMode: OriginalWaybillAssignment["source"]["cargoMode"] = "free_node", cargo: z.infer<typeof WaybillCargoOptions>;
    if (booking?.railwayRequest && waybill.railwayService === "bulk_request") {
      cargoMode = "railway_booking";
      const facts = await railwayCargoFactsIn(workflow, context, scope), reserved = facts.reservations.filter(value =>
        value.bookingId === booking.id && value.waybillId === null && value.state === "reserved" && booking.railwayRequest!.reservationIds.includes(value.id));
      cargo = WaybillCargoOptions.parse({ waybillId: waybill.id, revision: waybill.revision, rows: command.allocations.flatMap(line => {
        const position = facts.positions.find(value => value.id === line.positionId), billLine = waybill.cargo.find(value => value.lineId === line.lineId);
        if (!position || !billLine || position.location.kind !== "node" || position.lineId !== line.lineId || position.unit !== billLine.unit
          || !booking.railwayRequest!.goods.lines.some(value => value.positionId === position.id && value.lineId === line.lineId)) return [];
        const amount = sumQuantity(reserved.filter(value => value.positionId === position.id && value.lineId === line.lineId), value => value.quantity);
        return [{ positionId: position.id, revision: position.revision, batchId: position.batchId, lineId: position.lineId,
          title: billLine.title, unit: position.unit, available: quantity(amount), node: position.location.node }];
      }) });
    } else {
      const options = WaybillCargoOptions.parse(await originalService.cargoOptions(context.principal, input.enterpriseId, input.id));
      cargo = WaybillCargoOptions.parse({ ...options, rows: options.rows.filter(row => command.allocations.some(line => line.positionId === row.positionId)) });
    }
    const original = OriginalWaybillAssignment.parse({ version: "multimodal-waybill-assign-1", input, source: { waybill, trip, booking, cargoMode, cargo } });
    checkOriginal(original); return original;
  }
  async function execute(principal: CorePrincipal, call: WaybillAssignmentApprovedCall, current?: WaybillsContext) {
    const bound = effects.get(call), original = OriginalWaybillAssignment.parse(call.original), c = call.context, p = call.proposal, a = p.actions[0];
    checkOriginal(original); const input = original.input, hash = requestFingerprint(original);
    if (!bound || bound.fingerprint !== requestFingerprint(call) || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, c, AI_EXECUTION_CONTEXT_SCHEMAS)
      || principal.audience !== "operator" || c.audience !== "operator" || c.actor.kind !== "user" || c.actor.userId !== principal.subjectId
      || c.scope.kind !== "tenant" || c.scope.tenantId !== principal.tenantId || original.source.waybill.tenantId !== principal.tenantId
      || p.audience !== c.audience || requestFingerprint(p.scope) !== requestFingerprint(c.scope) || p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION
      || p.atomicity !== "single_action" || p.failurePolicy !== "stop_and_reconcile" || p.actions.length !== 1
      || a.toolCode !== code || a.toolVersion !== "1" || a.input.contentHash !== hash || requestFingerprint(a.input) !== requestFingerprint(a.preview)
      || a.target.resourceType !== resourceType || a.target.resourceId !== input.id || a.target.version !== String(input.command.expectedRevision)
      || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= clock().getTime()
      || "access" in c && (c.access.locationScope.mode !== "all" || c.access.dataScope === "store" || c.access.dataScope === "organization" && !c.access.organizationId))
      return denied("原分配批准与当前身份、版本或持久来源不一致");
    const binding = { principal, input, inputHash: hash }, expectedRef = `multimodal:operation:${input.command.operationId}`;
    await bound.effect.authorize(binding); const recovered = await bound.effect.recover(binding);
    const consume = (store: WaybillsContext["store"], access: WaybillsContext["access"]) => withMultimodalNative(store as unknown as MultimodalRepository, async native => {
      const context = { principal, store, access }, originalService = inContext(context, true);
      if ("access" in c && (access.dataScope !== c.access.dataScope || c.access.dataScope === "organization" && access.organizationId !== c.access.organizationId))
        return denied("原批准的数据范围已变化，请重新核定");
      await service.workflow.enterprise(context, input.enterpriseId, "waybills:manage", true, true);
      const observed = await originalService.lifecycle.observeAssignment(principal, input.enterpriseId, input.id, input.command);
      if (recovered !== null) {
        if (recovered !== expectedRef || observed.status !== "recorded") throw new MultimodalError("operation_conflict", "原批准消费与运单收据不一致");
        await bound.effect.replay(binding, expectedRef); return observed.receipt;
      }
      if (observed.status === "recorded") throw new MultimodalError("operation_conflict", "原分配已有结果但缺匹配批准消费，请核对原号");
      if (requestFingerprint(await readSource(context, input)) !== requestFingerprint(original))
        throw new MultimodalError("revision_conflict", "原运单、趟次、货物或预订版本已变化");
      const tx = native as Parameters<typeof bound.effect.prepare>[0]; await bound.effect.prepare(tx, binding);
      const receipt = await originalService.lifecycle.assign(principal, input.enterpriseId, input.id, input.command), record = receipt.records[0];
      if (receipt.operationId !== input.command.operationId || receipt.action !== "assign_waybill" || receipt.enterpriseId !== input.enterpriseId
        || record.kind !== "waybill" || record.id !== input.id || record.revision !== input.command.expectedRevision + 1 || record.state !== "planned")
        throw new MultimodalError("operation_conflict", "原运单分配结果引用不一致");
      await bound.effect.commit(tx, binding, expectedRef); return receipt;
    });
    if (current) { service.workflow.context(principal, current); return consume(current.store, current.access); }
    return service.workflow.execution.run({ principal, permission: "waybills:manage", purpose: "business", write: true, startsNewBusiness: true }, consume);
  }
  return {
    prepare(principal, raw) {
      if (principal.audience !== "operator") return denied("派单须由原承运企业核定");
      const input = WaybillAssignInput.parse(raw);
      return service.workflow.execution.run({ principal, permission: "waybills:read", purpose: "business", write: false }, async (store, access) => {
        const original = await readSource({ principal, store, access }, input); return { original, fingerprint: requestFingerprint(original) };
      });
    },
    execute: (principal, call) => execute(principal, call), executeIn: (context, call) => execute(context.principal, call, context),
    observe(principal, raw) { const original = OriginalWaybillAssignment.parse(raw); checkOriginal(original);
      return service.lifecycle.observeAssignment(principal, original.input.enterpriseId, original.input.id, original.input.command); }
  };
}
