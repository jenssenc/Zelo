/** 共同计划由主承运/获授权协调企业准备，各真实卖方只确认自身合同。全部所需确认成立后才可执行。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { ConfirmProjectPlan, ProjectPlanSchema, SaveProjectPlan, type ProjectPlan, type ProjectPlanRecord, type ProjectPlansReceipt } from "./project-contracts";
import { expectPlanRevision } from "./context";
import type { PlansContext } from "./ports";
import { planConflict } from "./rules";
import { validateProjectPlan } from "./project-rules";
import { assertProjectFlowsPreserved } from "./project-continuation";
import { projectPlansOperationFingerprint, type ProjectPlansWorkflow } from "./project-context";
export interface ProjectPlanConfirmationPreparation {
  kind: "project"; visibility: "coordination" | "contract"; plan: ProjectPlan;
  projectBasis: { id: string; revision: number; configurationRevision: number; mode: "SINGLE_LEAD" | "MULTI_DIRECT" };
  ownOrderIds: string[]; completeOnCommit: boolean; sourceHash: string;
}
export class ProjectPlansVersions {
  constructor(readonly workflow: ProjectPlansWorkflow) {}
  private async preserve(context: PlansContext, previous: ProjectPlan, next: ProjectPlan) {
    const observer = this.workflow.dependencies().executionFacts;
    if (!observer) planConflict("原项目运单执行观察未接，不能替换共同计划");
    const facts = await observer.planIn(context, previous);
    if (facts.status !== "known" || facts.tenantId !== previous.tenantId || facts.projectId !== previous.projectId || facts.planId !== previous.id) planConflict("项目原执行结果待核");
    const reservations = await context.store.transportPlans.projects.records(previous.projectId, "reservation"),
      holds = await context.store.transportPlans.projects.records(previous.projectId, "hold"), movements = await context.store.transportPlans.projects.records(previous.projectId, "movement"),
      commissions = (await Promise.all(previous.bindings.map(binding => context.store.transportPlans.records(binding.orderId, "commission")))).flat(),
      ids = new Set([...facts.executedSegmentIds, ...reservations.filter(value => value.state !== "released").map(value => value.segmentId),
        ...commissions.filter(value => value.projectScope?.projectId === previous.projectId && ["pending", "accepted", "cancel_pending"].includes(value.state)).map(value => value.segmentId)]);
    for (const commission of commissions.filter(value => value.projectScope?.projectId === previous.projectId && ["pending", "accepted", "cancel_pending"].includes(value.state))) {
      const source = await this.workflow.get(context, "plan", commission.planId), flowIds = source.bindings.filter(binding => binding.orderId === commission.orderId)
        .flatMap(binding => binding.flowIds).filter(id => source.flows.some(flow => flow.id === id && flow.segmentId === commission.segmentId));
      if (!commission.issuedAt || source.projectId !== previous.projectId) planConflict("原项目委托缺少真实已发承诺");
      assertProjectFlowsPreserved(source, previous, flowIds);
    }
    // 待确认交接和已实收的下段亦是承诺；仅保留已发运上段会使后继改掉真实接收方。
    const transfers = [...holds.filter(value => value.state === "frozen" && value.projectTransfer).map(value => value.projectTransfer!),
      ...movements.filter(value => value.projectTransfer && !value.reversedMovementId && !movements.some(reverse => reverse.reversedMovementId === value.id))
        .map(value => value.projectTransfer!)];
    for (const transfer of transfers) for (const reference of [transfer.source, transfer.receiver]) {
      const source = await this.workflow.get(context, "plan", reference.planId);
      if (reference.projectId !== previous.projectId || reference.planVersion !== source.version) planConflict("原项目交接缺少准确计划来源");
      assertProjectFlowsPreserved(source, previous, [reference.flowId]);
      assertProjectFlowsPreserved(previous, next, [reference.flowId]);
    }
    for (const id of ids) {
      assertProjectFlowsPreserved(previous, next, previous.flows.filter(value => value.segmentId === id).map(value => value.id));
    }
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveProjectPlan.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, "plans:manage", "save_project_plan", command.id ?? command.projectId, command, true, async context => {
      await context.store.orders.lockProject(command.projectId);
      const { project, orders } = await workflow.authority(context, enterpriseId, command.projectId, true), repository = context.store.transportPlans.projects;
      expectPlanRevision(project, command.expectedProjectRevision);
      const previous = command.id ? await workflow.get(context, "plan", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.projectId !== project.id || previous.state !== "draft" || previous.basePlanId !== command.basePlanId)) planConflict("仅可编辑本项目当前计划草稿");
      const all = await repository.records(project.id, "plan"), current = all.find(value => value.state === "confirmed");
      if (command.basePlanId !== (current?.id ?? null) || all.some(value => value.state === "draft" && value.id !== previous?.id)) planConflict("项目只保留一个待确认后继计划");
      const plan = ProjectPlanSchema.parse({ ...workflow.stamp(context, project.id, previous), state: "draft", version: previous?.version ?? (current?.version ?? 0) + 1,
        configurationRevision: project.configurationRevision, basePlanId: command.basePlanId, segments: command.segments, flows: command.flows, bindings: command.bindings,
        approvals: [], evidence: command.evidence, confirmedAt: null });
      validateProjectPlan(plan, project, orders); await workflow.nodes(context, plan, orders); if (current) await this.preserve(context, current, plan);
      await repository.save({ kind: "plan", value: plan }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_project_plan", [{ kind: "plan", value: plan }]);
    });
  }
  /** 原确认的只读预览；承接方仅取得本方计划范围，全计划和他方条款不因准备工具开放。 */
  async prepareConfirmationIn(context: PlansContext, enterpriseId: string, id: string, input: unknown): Promise<ProjectPlanConfirmationPreparation> {
    const command = ConfirmProjectPlan.parse(input), workflow = this.workflow;
    await workflow.original.enterprise(context, enterpriseId, "plans:confirm", true, true); await workflow.original.enterprise(context, enterpriseId, "plans:read");
    const previous = await workflow.get(context, "plan", id); expectPlanRevision(previous, command.expectedRevision);
    if (previous.state !== "draft" || new Set(command.orderIds).size !== command.orderIds.length) planConflict("只能确认当前计划草稿且合同不能重复");
    const { project, orders, coordinates } = await workflow.authority(context, enterpriseId, previous.projectId), repository = context.store.transportPlans.projects;
    validateProjectPlan(previous, project, orders); await workflow.nodes(context, previous, orders);
    for (const orderId of command.orderIds) {
      const binding = previous.bindings.find(value => value.orderId === orderId), order = orders.find(value => value.id === orderId);
      if (!binding || !order || order.enterpriseId !== enterpriseId) planConflict("只能确认本企业合同实际承接的计划范围");
      await workflow.effective(context, order!, enterpriseId);
      const flows = new Set(binding!.flowIds), segments = new Set(previous.flows.filter(value => flows.has(value.id)).map(value => value.segmentId));
      await workflow.original.qualifications(context, enterpriseId, previous.segments.filter(value => segments.has(value.id)).map(value => value.mode));
      if (previous.approvals.some(value => value.orderId === orderId)) planConflict("本合同已确认该计划；请读取原操作结果");
    }
    const completeOnCommit = previous.bindings.every(binding => previous.approvals.some(value => value.orderId === binding.orderId && value.orderRevision === binding.orderRevision)
      || command.orderIds.includes(binding.orderId));
    const current = (await repository.records(project.id, "plan")).find(value => value.state === "confirmed");
    if (completeOnCommit) {
      for (const binding of previous.bindings) {
        const order = orders.find(value => value.id === binding.orderId)!; await workflow.effective(context, order, order.enterpriseId);
        const flows = new Set(binding.flowIds), segments = new Set(previous.flows.filter(value => flows.has(value.id)).map(value => value.segmentId));
        await workflow.original.qualifications(context, order.enterpriseId, previous.segments.filter(value => segments.has(value.id)).map(value => value.mode));
      }
      if (previous.basePlanId !== (current?.id ?? null)) planConflict("原共同计划已经变化");
      if (current) await this.preserve(context, current, previous);
    }
    const ownOrderIds = orders.filter(order => order.enterpriseId === enterpriseId).map(order => order.id).sort(), visible = new Set(coordinates ? orders.map(order => order.id) : ownOrderIds),
      bindings = previous.bindings.filter(binding => visible.has(binding.orderId)), flowIds = new Set(bindings.flatMap(binding => binding.flowIds)),
      segmentIds = new Set(previous.flows.filter(flow => flowIds.has(flow.id)).map(flow => flow.segmentId));
    const plan = ProjectPlanSchema.parse({ ...previous, bindings, flows: previous.flows.filter(flow => flowIds.has(flow.id)), segments: previous.segments.filter(segment => segmentIds.has(segment.id)),
      approvals: previous.approvals.filter(approval => visible.has(approval.orderId)) });
    const projectBasis = { id: project.id, revision: project.revision, configurationRevision: project.configurationRevision, mode: project.mode },
      orderBases = orders.map(order => ({ id: order.id, enterpriseId: order.enterpriseId, revision: order.revision, quoteId: order.quoteId, quoteVersion: order.quoteVersion, projectScope: order.projectScope }))
        .sort((a, b) => a.id.localeCompare(b.id));
    await workflow.original.enterprise(context, enterpriseId, "plans:confirm", true, true);
    return { kind: "project", visibility: coordinates ? "coordination" : "contract", plan, projectBasis, ownOrderIds, completeOnCommit,
      sourceHash: requestFingerprint({ plan: previous, basePlan: current ?? null, projectBasis, orderBases }) };
  }
  prepareConfirmation(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown): Promise<ProjectPlanConfirmationPreparation> {
    return this.workflow.original.execution.run({ principal, permission: "plans:confirm", purpose: "business" }, (store, access) =>
      this.prepareConfirmationIn(this.workflow.original.context(principal, { store, access }), enterpriseId, id, input));
  }
  /** 只按原号及本企业当次批准恢复；其他合同后来完成不改写本次历史结果。 */
  async observeConfirmationIn(context: PlansContext, enterpriseId: string, id: string, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: ProjectPlansReceipt }> {
    const command = ConfirmProjectPlan.parse(input), workflow = this.workflow;
    await workflow.original.enterprise(context, enterpriseId, "plans:read"); const plan = await workflow.get(context, "plan", id);
    await workflow.authority(context, enterpriseId, plan.projectId);
    const original = await context.store.transportPlans.projects.operation(command.operationId);
    if (original.status === "absent") return { status: "unknown" };
    if (original.status !== "recorded" || original.receipt.actorId !== context.access.userId
      || original.receipt.fingerprint !== projectPlansOperationFingerprint(context.principal, enterpriseId, "plans:confirm", "confirm_project_plan", id, command))
      throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
    await workflow.assertReceipt(context, original.receipt);
    const { actorId: _actor, fingerprint: _hash, ...receipt } = original.receipt, result = receipt.records[0], repository = context.store.transportPlans.projects;
    const previous = await repository.version("plan", id, command.expectedRevision), saved = await repository.version("plan", id, command.expectedRevision + 1);
    if (receipt.action !== "confirm_project_plan" || receipt.enterpriseId !== enterpriseId || receipt.projectId !== plan.projectId || !previous || !saved
      || result.kind !== "plan" || result.id !== id || result.revision !== command.expectedRevision + 1 || result.state !== saved.state
      || previous.state !== "draft" || saved.state !== "draft" && saved.state !== "confirmed" || saved.projectId !== plan.projectId
      || requestFingerprint([previous.version, previous.configurationRevision, previous.basePlanId, previous.segments, previous.flows, previous.bindings])
        !== requestFingerprint([saved.version, saved.configurationRevision, saved.basePlanId, saved.segments, saved.flows, saved.bindings])
      || receipt.records.length !== (saved.state === "confirmed" && previous.basePlanId ? 2 : 1)) planConflict("原项目确认收据缺少准确计划历史");
    const selected = new Set(command.orderIds);
    if (selected.size !== command.orderIds.length || saved.approvals.length !== previous.approvals.length + selected.size
      || requestFingerprint(saved.approvals.filter(value => !selected.has(value.orderId))) !== requestFingerprint(previous.approvals)
      || (saved.state === "confirmed") !== saved.bindings.every(binding => saved.approvals.some(value => value.orderId === binding.orderId && value.orderRevision === binding.orderRevision)))
      planConflict("原项目确认不能改写他方批准或推定全计划已齐");
    for (const orderId of command.orderIds) {
      const approvals = saved.approvals.filter(value => value.orderId === orderId);
      if (previous.approvals.some(value => value.orderId === orderId) || approvals.length !== 1 || approvals[0].enterpriseId !== enterpriseId
        || !saved.bindings.some(binding => binding.orderId === orderId && binding.orderRevision === approvals[0].orderRevision)
        || approvals[0].by !== context.access.userId || approvals[0].evidence !== command.evidence) planConflict("原计划缺少本企业同次准确合同确认");
    }
    if (saved.state === "confirmed" && previous.basePlanId) {
      const reference = receipt.records[1], archived = await repository.version("plan", reference.id, reference.revision);
      if (reference.kind !== "plan" || reference.id !== previous.basePlanId || reference.state !== "superseded" || !archived || archived.state !== "superseded"
        || archived.projectId !== plan.projectId) planConflict("原共同计划缺少前版归档结果");
    }
    return { status: "recorded", receipt };
  }
  observeConfirmation(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    return this.workflow.original.execution.run({ principal, permission: "plans:read", purpose: "business" }, (store, access) =>
      this.observeConfirmationIn(this.workflow.original.context(principal, { store, access }), enterpriseId, id, input));
  }
  confirm(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ConfirmProjectPlan.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, "plans:confirm", "confirm_project_plan", id, command, true, async context => {
      const observed = await workflow.get(context, "plan", id); await context.store.orders.lockProject(observed.projectId);
      const previous = await workflow.get(context, "plan", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "draft" || new Set(command.orderIds).size !== command.orderIds.length) planConflict("只能确认当前计划草稿且合同不能重复");
      const { project, orders } = await workflow.authority(context, enterpriseId, previous.projectId), repository = context.store.transportPlans.projects;
      validateProjectPlan(previous, project, orders); await workflow.nodes(context, previous, orders);
      const approvals = [...previous.approvals];
      for (const orderId of command.orderIds) {
        const binding = previous.bindings.find(value => value.orderId === orderId), order = orders.find(value => value.id === orderId);
        if (!binding || !order || order.enterpriseId !== enterpriseId) planConflict("只能确认本企业合同实际承接的计划范围");
        await workflow.effective(context, order, enterpriseId);
        const flowIds = new Set(binding.flowIds), segmentIds = new Set(previous.flows.filter(value => flowIds.has(value.id)).map(value => value.segmentId));
        await workflow.original.qualifications(context, enterpriseId, previous.segments.filter(value => segmentIds.has(value.id)).map(value => value.mode));
        if (approvals.some(value => value.orderId === order.id)) planConflict("本合同已确认该计划；请读取原操作结果");
        approvals.push({ orderId: order.id, enterpriseId, orderRevision: order.revision, by: context.access.userId, at: workflow.clock().toISOString(), evidence: command.evidence });
      }
      const complete = previous.bindings.every(binding => approvals.some(value => value.orderId === binding.orderId && value.orderRevision === binding.orderRevision));
      const value = ProjectPlanSchema.parse({ ...previous, ...workflow.stamp(context, project.id, previous), approvals,
        state: complete ? "confirmed" : "draft", confirmedAt: complete ? workflow.clock().toISOString() : null });
      const records: ProjectPlanRecord[] = [{ kind: "plan", value }];
      if (complete) {
        // 已确认的其他合同可能在等待期间失去生效或资格条件；这里只观察，不替其重新确认。
        for (const binding of previous.bindings) {
          const order = orders.find(value => value.id === binding.orderId)!;
          await workflow.effective(context, order, order.enterpriseId);
          const flows = new Set(binding.flowIds), segments = new Set(previous.flows.filter(flow => flows.has(flow.id)).map(flow => flow.segmentId));
          await workflow.original.qualifications(context, order.enterpriseId, previous.segments.filter(segment => segments.has(segment.id)).map(segment => segment.mode));
        }
        const current = (await repository.records(project.id, "plan")).find(value => value.state === "confirmed");
        if (previous.basePlanId !== (current?.id ?? null)) planConflict("原共同计划已经变化");
        if (current) {
          await this.preserve(context, current, value);
          const archived = ProjectPlanSchema.parse({ ...current, ...workflow.stamp(context, project.id, current), state: "superseded" });
          await repository.save({ kind: "plan", value: archived }, current.revision); records.push({ kind: "plan", value: archived });
        }
      }
      await repository.save({ kind: "plan", value }, previous.revision);
      const receipt = workflow.result(context, enterpriseId, command.operationId, "confirm_project_plan", records);
      if (complete) await workflow.event(context, receipt, command.evidence); return receipt;
    });
  }
}
