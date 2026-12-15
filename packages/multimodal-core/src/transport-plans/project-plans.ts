/** 共同计划由主承运/获授权协调企业准备，各真实卖方只确认自身合同。全部所需确认成立后才可执行。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ConfirmProjectPlan, ProjectPlanSchema, SaveProjectPlan, type ProjectPlan, type ProjectPlanRecord } from "./project-contracts";
import { expectPlanRevision } from "./context";
import type { PlansContext } from "./ports";
import { planConflict } from "./rules";
import { validateProjectPlan } from "./project-rules";
import { assertProjectFlowsPreserved } from "./project-continuation";
import type { ProjectPlansWorkflow } from "./project-context";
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
      validateProjectPlan(plan, project, orders); await workflow.nodes(context, plan); if (current) await this.preserve(context, current, plan);
      await repository.save({ kind: "plan", value: plan }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_project_plan", [{ kind: "plan", value: plan }]);
    });
  }
  confirm(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ConfirmProjectPlan.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, "plans:confirm", "confirm_project_plan", id, command, true, async context => {
      const observed = await workflow.get(context, "plan", id); await context.store.orders.lockProject(observed.projectId);
      const previous = await workflow.get(context, "plan", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "draft" || new Set(command.orderIds).size !== command.orderIds.length) planConflict("只能确认当前计划草稿且合同不能重复");
      const { project, orders } = await workflow.authority(context, enterpriseId, previous.projectId), repository = context.store.transportPlans.projects;
      validateProjectPlan(previous, project, orders); await workflow.nodes(context, previous);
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
