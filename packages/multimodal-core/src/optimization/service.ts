/** 优化建议保存、复核与选择共用原事务。选择只形成原派单准备，MM07才有货物和容量副作用。 */
import { authorizeOptimizationIn, type OptimizationAuthorityContext } from "./authority";
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { planConflict } from "../transport-plans/rules";
import { expectPlanRevision } from "../transport-plans/context";
import { compare, decimal } from "../billing/decimal";
import type { CapacityReservation } from "../waybills/contracts";
import type { CargoReservation } from "../transport-plans/contracts";
import type { ProjectReservation } from "../transport-plans/project-contracts";
import { AssignmentPreparation, DiscardDispatchRun, DispatchRunSchema, OptimizationQuery, OptimizationReceiptSchema, PreviewDispatch,
  SaveDispatchRun, SelectDispatchCandidate, RecordDispatchResult, type DispatchRun, type OptimizationPermission, type OptimizationReceipt } from "./contracts";
import { observeDispatchIn, optimizationHash } from "./observe";
import type { OptimizationContext, OptimizationDependencies, OptimizationExecution } from "./ports";

export class MultimodalOptimizationService {
  constructor(readonly execution: OptimizationExecution, readonly dependencies: OptimizationDependencies, readonly clock: () => Date = () => new Date()) {}
  authorizeIn(context: OptimizationAuthorityContext, enterpriseId: string, permission: OptimizationPermission, write = false, newBusiness = false) {
    return authorizeOptimizationIn(context, enterpriseId, permission, this.dependencies.waybills, write, newBusiness);
  }
  async assertReadIn(context: OptimizationContext, run: DispatchRun) {
    await this.authorizeIn(context, run.enterpriseId, "optimization:read");
    if (run.tenantId !== context.access.tenantId || run.preview.enterpriseId !== run.enterpriseId) throw new MultimodalError("denied", "方案不属于当前租户或企业");
    const waybill = await this.dependencies.waybills.workflow.get(context, "waybill", run.preview.waybillId);
    if (waybill.operatorEnterpriseId !== run.enterpriseId) throw new MultimodalError("denied", "原运单执行关系已变化");
    await this.dependencies.waybills.assertReadIn(context, run.enterpriseId, { kind: "waybill", value: waybill });
  }
  private async runIn(context: OptimizationContext, enterpriseId: string, id: string) {
    const value = await context.store.optimization.get(id);
    if (!value || value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原优化方案不存在或不可见");
    await this.assertReadIn(context, value); return value;
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: OptimizationContext) => Promise<Result>) {
    return this.execution.run({ principal, permission: "optimization:read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.authorizeIn(context, enterpriseId, "optimization:read"); return work(context);
    });
  }
  preview(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const request = PreviewDispatch.parse(input); return this.read(principal, enterpriseId, context => observeDispatchIn(context, enterpriseId, request, this.dependencies, this.clock));
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = OptimizationQuery.parse(input); return this.read(principal, enterpriseId, async context => {
      const page = await context.store.optimization.page(enterpriseId, query); for (const value of page.rows) await this.assertReadIn(context, value); return page;
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, context => this.runIn(context, enterpriseId, id)); }
  async assertReceipt(context: OptimizationContext, receipt: OptimizationReceipt) {
    if (receipt.tenantId !== context.access.tenantId) throw new MultimodalError("denied", "原优化操作不属于当前租户");
    const run = await this.runIn(context, receipt.enterpriseId, receipt.runId), version = await context.store.optimization.version(receipt.runId, receipt.revision);
    if (!version || version.tenantId !== receipt.tenantId || version.enterpriseId !== receipt.enterpriseId || version.state !== receipt.state
      || version.preview.waybillId !== receipt.waybillId || run.preview.waybillId !== receipt.waybillId) planConflict("原优化收据缺少准确业务版本");
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: OptimizationPermission,
    action: OptimizationReceipt["action"], target: string | null, input: Input, work: (context: OptimizationContext) => Promise<DispatchRun>) {
    const fingerprint = optimizationHash([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, permission, action, target, input]);
    const startsNewBusiness = action === "save_dispatch" || action === "select_dispatch";
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness }, async (store, access) => {
      const context = { principal, store, access }; await this.authorizeIn(context, enterpriseId, permission, true, startsNewBusiness);
      const previous = await store.optimization.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, previous.receipt);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return OptimizationReceiptSchema.parse(receipt);
      }
      const value = await work(context), receipt = OptimizationReceiptSchema.parse({ operationId: input.operationId, tenantId: access.tenantId, enterpriseId, action,
        runId: value.id, revision: value.revision, state: value.state, waybillId: value.preview.waybillId });
      await store.optimization.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveDispatchRun.parse(input);
    return this.change(principal, enterpriseId, "optimization:manage", "save_dispatch", command.request.waybillId, command, async context => {
      const preview = await observeDispatchIn(context, enterpriseId, command.request, this.dependencies, this.clock);
      if (preview.basisHash !== command.observedBasisHash) throw new MultimodalError("revision_conflict", "原输入事实已变化，请重新观察候选");
      const now = this.clock().toISOString(), value = DispatchRunSchema.parse({ id: randomUUID(), tenantId: context.access.tenantId, enterpriseId,
        revision: 1, state: "prepared", createdBy: context.access.userId, createdAt: now, updatedBy: context.access.userId, updatedAt: now,
        preview, selectedTripId: null, selectedBy: null, selectedAt: null, evidence: command.evidence, execution: "not_submitted", result: null });
      await context.store.optimization.save(value, 0); return value;
    });
  }
  select(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = SelectDispatchCandidate.parse(input);
    return this.change(principal, enterpriseId, "optimization:adopt", "select_dispatch", id, command, async context => {
      const previous = await this.runIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "prepared") planConflict("仅未选择的原方案可核定候选");
      const preview = await observeDispatchIn(context, enterpriseId, previous.preview.request, this.dependencies, this.clock);
      if (preview.basisHash !== previous.preview.basisHash || preview.basisHash !== command.observedBasisHash) throw new MultimodalError("revision_conflict", "资格、安全、容量或货物依据已变化，须准备新的方案");
      const selected = preview.candidates.find(value => value.tripId === command.tripId);
      if (!selected || selected.state !== "eligible" || preview.issues.length || !preview.allocations.length) planConflict("仅硬约束、实际货物及成本均可核的候选可被选择");
      const now = this.clock().toISOString(), value: DispatchRun = { ...previous, revision: previous.revision + 1, state: "selected", updatedBy: context.access.userId,
        updatedAt: now, selectedTripId: selected.tripId, selectedBy: context.access.userId, selectedAt: now, evidence: command.evidence };
      await context.store.optimization.save(value, previous.revision); return value;
    });
  }
  discard(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = DiscardDispatchRun.parse(input);
    return this.change(principal, enterpriseId, "optimization:manage", "discard_dispatch", id, command, async context => {
      const previous = await this.runIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (["discarded", "adopted"].includes(previous.state)) planConflict("原方案已撤回或已有真实采用结果");
      const value: DispatchRun = { ...previous, revision: previous.revision + 1, state: "discarded", updatedBy: context.access.userId,
        updatedAt: this.clock().toISOString(), evidence: command.evidence }; await context.store.optimization.save(value, previous.revision); return value;
    });
  }
  async prepareAssignmentIn(context: OptimizationContext, enterpriseId: string, id: string): Promise<AssignmentPreparation> {
    await this.authorizeIn(context, enterpriseId, "optimization:adopt", true, true);
    const run = await this.runIn(context, enterpriseId, id);
    if (run.state !== "selected") planConflict("须先核定一个原候选");
    const preview = await observeDispatchIn(context, enterpriseId, run.preview.request, this.dependencies, this.clock), selected = preview.candidates.find(value => value.tripId === run.selectedTripId);
    if (preview.basisHash !== run.preview.basisHash || !selected || selected.state !== "eligible") throw new MultimodalError("revision_conflict", "原方案依据已变化，不能继续派单");
    return AssignmentPreparation.parse({ runId: run.id, runRevision: run.revision, waybillId: run.preview.waybillId, execution: "not_submitted",
      command: { expectedRevision: preview.waybillRevision, tripId: selected.tripId, expectedTripRevision: selected.tripRevision,
        allocations: preview.allocations, capacities: selected.capacities, bookingId: null, evidence: run.evidence } });
  }
  assignment(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, context => this.prepareAssignmentIn(context, enterpriseId, id)); }
  recordResult(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RecordDispatchResult.parse(input);
    return this.change(principal, enterpriseId, "optimization:adopt", "record_dispatch_result", id, command, async context => {
      const previous = await this.runIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "selected" || previous.result) planConflict("仅已选择且未关联结果的方案可读取原采用结果");
      const original = await context.store.waybills.operation(command.assignmentOperationId);
      if (original.status !== "recorded" || original.receipt.tenantId !== context.access.tenantId || original.receipt.enterpriseId !== enterpriseId
        || original.receipt.action !== "assign_waybill") planConflict("尚未取得本企业原派单收据，不能推定已采用");
      const source = original.receipt.records.find(value => value.kind === "waybill" && value.id === previous.preview.waybillId),
        selected = previous.preview.candidates.find(value => value.tripId === previous.selectedTripId);
      if (!source || source.revision !== previous.preview.waybillRevision + 1 || !selected) planConflict("原派单不是本方案所观察的运单修订");
      const assigned = await context.store.waybills.version("waybill", source.id, source.revision);
      if (!assigned || assigned.tenantId !== context.access.tenantId || assigned.orderId !== previous.preview.orderId || assigned.planId !== previous.preview.planId
        || assigned.state !== "planned" || assigned.tripId !== previous.selectedTripId || assigned.operatorEnterpriseId !== enterpriseId
        || !assigned.assignedAt || Date.parse(assigned.assignedAt) < Date.parse(previous.selectedAt!)) planConflict("原派单历史与选择依据不符");
      const capacityRefs = original.receipt.records.filter(value => value.kind === "capacity"), capacities: CapacityReservation[] = [];
      for (const reference of capacityRefs) {
        const value = await context.store.waybills.version("capacity", reference.id, reference.revision);
        if (!value || value.tenantId !== assigned.tenantId || value.enterpriseId !== enterpriseId || value.waybillId !== assigned.id || value.tripId !== assigned.tripId
          || value.state !== "reserved" || value.bookingId) planConflict("原采用容量不属于本次直接方案"); capacities.push(value);
      }
      if (capacities.length !== selected.capacities.length || selected.capacities.some(use => !capacities.some(value => value.target.id === use.target.id
        && value.target.version === use.target.version && value.unit === use.unit && compare(decimal(value.quantity), decimal(use.quantity)) === 0))) planConflict("原派单容量与本方案不一致");
      const reservations: Array<CargoReservation | ProjectReservation> = [];
      for (const reservationId of assigned.cargoReservationIds) {
        const value = assigned.projectExecution ? await context.store.transportPlans.projects.version("reservation", reservationId, 1)
          : await context.store.transportPlans.version("reservation", reservationId, 1);
        if (!value || value.tenantId !== assigned.tenantId || value.waybillId !== assigned.id || value.state !== "reserved" || value.planId !== assigned.planId
          || ("projectId" in value ? value.projectId !== previous.preview.projectId || value.contractId !== assigned.orderId || value.executorEnterpriseId !== enterpriseId
            : value.orderId !== assigned.orderId)) planConflict("原派单缺少准确货物预留历史");
        reservations.push(value);
      }
      if (reservations.length !== previous.preview.allocations.length || previous.preview.allocations.some(allocation => !reservations.some(value => value.positionId === allocation.positionId
        && value.lineId === allocation.lineId && compare(decimal(value.quantity), decimal(allocation.quantity)) === 0))) planConflict("原派单领用量与本方案不一致");
      const value: DispatchRun = { ...previous, revision: previous.revision + 1, state: "adopted", execution: "original_recorded", updatedBy: context.access.userId,
        updatedAt: this.clock().toISOString(), evidence: command.evidence, result: { operationId: original.receipt.operationId, waybillId: assigned.id, revision: assigned.revision,
          assignedAt: assigned.assignedAt, recordedBy: context.access.userId, sourceActorId: original.receipt.actorId } };
      await context.store.optimization.save(value, previous.revision); return value;
    });
  }
}
