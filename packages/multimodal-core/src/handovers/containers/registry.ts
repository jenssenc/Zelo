/** 一只物理箱保持一个登记身份；使用授权由箱管理方提出、对方接受，不提升平台角色或企业成员权。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict } from "../../transport-plans/rules";
import { ContainerGrantSchema, ContainerSchema, type Container, type ContainerGrant } from "../container-contracts";
import { validateContainer } from "../container-rules";
import { handoverDenied } from "../context";
import { ContainerAction, OfferContainerGrant, SaveContainer } from "./contracts";
import type { ContainersWorkflow } from "./context";

export class ContainerRegistry {
  constructor(readonly workflow: ContainersWorkflow) {}
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveContainer.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "save_container", command.id ?? null, command, async context => {
      const enterprise = await workflow.authority.enterprise(context, enterpriseId, "handovers:manage", true);
      if (enterprise.state !== "active") planConflict("停用企业不能新增或修改箱使用能力");
      const previous = command.id ? await workflow.get(context, "container", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous) {
        if (previous.enterpriseId !== enterpriseId || previous.registry !== command.registry || previous.identifier !== command.identifier) handoverDenied("箱管理方和唯一登记身份不能改写");
        if (previous.state === "retired") planConflict("已退役箱保留历史，不能通过保存草稿重新启用");
        if ((await context.store.containers.bindings({ containerId: previous.id })).some(value => value.state === "packed")
          || (await context.store.containers.grants(previous.id)).some(value => value.state === "accepted" && Date.parse(value.until) >= workflow.clock().getTime())) planConflict("箱内仍有货物或有效使用承诺，不能改小容量或更换箱型版本");
      }
      if (await context.store.containers.identity(command.registry, command.identifier, previous?.id)) planConflict("原租户已登记该物理箱，跨运输方式须复用同一箱");
      const { operationId: _op, id: _id, expectedRevision: _revision, ...fields } = command;
      const value = ContainerSchema.parse({ ...fields, ...workflow.authority.stamp(context, previous), enterpriseId, state: "draft", externalConnection: "not_connected" });
      validateContainer(value, workflow.clock()); await context.store.containers.save({ kind: "container", value }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_container", [{ kind: "container", value }]);
    });
  }
  state(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, retire: boolean) {
    const command = ContainerAction.parse(input), { workflow } = this, action = retire ? "retire_container" : "activate_container";
    return workflow.change(principal, enterpriseId, "handovers:manage", action, id, command, async context => {
      const previous = await workflow.get(context, "container", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId) handoverDenied("只有原箱管理企业可启用或退役");
      if (retire ? previous.state !== "active" : previous.state !== "draft") planConflict("原箱状态不能执行本次动作");
      if ((await context.store.containers.bindings({ containerId: id })).some(value => value.state === "packed")
        || (await context.store.containers.grants(id)).some(value => value.state === "accepted" && Date.parse(value.until) >= workflow.clock().getTime())) planConflict("箱仍有在箱货物或未完授权，先按原动作处理");
      if (!retire && ((await context.store.find(enterpriseId))?.state !== "active" || previous.source.confirmation !== "confirmed" || !previous.source.confirmedAt)) planConflict("须由有效经营企业核实原箱来源后启用");
      const value: Container = { ...previous, ...workflow.authority.stamp(context, previous), state: retire ? "retired" : "active", controlEvidence: command.evidence };
      validateContainer(value, workflow.clock()); await context.store.containers.save({ kind: "container", value }, previous.revision);
      return workflow.result(context, enterpriseId, command.operationId, action, [{ kind: "container", value }]);
    });
  }
  offer(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = OfferContainerGrant.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "offer_container_grant", command.containerId, command, async context => {
      const container = await workflow.get(context, "container", command.containerId); expectPlanRevision(container, command.expectedContainerRevision);
      if (container.enterpriseId !== enterpriseId || command.receiverEnterpriseId === enterpriseId) handoverDenied("须由原箱管理方向另一本租户企业提出真实使用授权");
      const receiver = await context.store.find(command.receiverEnterpriseId), owner = await context.store.find(enterpriseId);
      if (!receiver || receiver.tenantId !== context.access.tenantId || receiver.state !== "active" || owner?.state !== "active" || container.state !== "active") planConflict("箱与双方企业须当前可办理新使用授权");
      if (Date.parse(command.from) >= Date.parse(command.until) || Date.parse(command.until) <= workflow.clock().getTime()
        || Date.parse(command.from) < Date.parse(container.availableFrom) || Date.parse(command.until) > Date.parse(container.availableUntil)) planConflict("箱使用授权时间须完整落在原可用时段");
      const prior = await context.store.containers.grants(container.id);
      if (prior.some(value => value.receiverEnterpriseId === receiver.id && ["offered", "accepted"].includes(value.state) && Date.parse(value.from) < Date.parse(command.until) && Date.parse(value.until) > Date.parse(command.from))) planConflict("原双方已有重叠箱使用授权，不能重复登记");
      const value = ContainerGrantSchema.parse({ ...workflow.authority.stamp(context), enterpriseId, containerId: container.id, containerRevision: container.revision,
        receiverEnterpriseId: receiver.id, state: "offered", from: command.from, until: command.until, evidence: command.evidence,
        offeredBy: context.access.userId, offeredAt: workflow.clock().toISOString(), decidedBy: null, decidedAt: null, decisionEvidence: null });
      await context.store.containers.save({ kind: "grant", value }, 0); const receipt = workflow.result(context, enterpriseId, command.operationId, "offer_container_grant", [{ kind: "grant", value }]);
      await workflow.event(context, receipt, "container_grant_offered", { kind: "grant", value }, command.evidence); return receipt;
    });
  }
  decide(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, decision: "accept" | "reject" | "revoke") {
    const command = ContainerAction.parse(input), { workflow } = this, action = `${decision}_container_grant` as const;
    return workflow.change(principal, enterpriseId, "handovers:manage", action, id, command, async context => {
      const previous = await workflow.get(context, "grant", id); expectPlanRevision(previous, command.expectedRevision);
      const container = await workflow.get(context, "container", previous.containerId);
      if (decision === "revoke") {
        if (previous.enterpriseId !== enterpriseId || !["offered", "accepted"].includes(previous.state)) handoverDenied("仅原箱管理方可撤回未结束使用授权");
        if ((await context.store.containers.bindings({ containerId: container.id })).some(value => value.state === "packed" && value.grantId === id)) planConflict("原授权下仍有在箱货物，须保留在途处置关系");
      } else {
        if (previous.receiverEnterpriseId !== enterpriseId || previous.state !== "offered") handoverDenied("须由原被授权企业回应待接受授权");
        if (decision === "accept") {
          expectPlanRevision(container, previous.containerRevision);
          if (container.state !== "active" || Date.parse(previous.until) <= workflow.clock().getTime() || (await context.store.find(enterpriseId))?.state !== "active") planConflict("原箱版本、使用时段或接收企业当前不可接受");
        }
      }
      const value: ContainerGrant = { ...previous, ...workflow.authority.stamp(context, previous), state: decision === "accept" ? "accepted" : decision === "reject" ? "rejected" : "revoked",
        decidedBy: context.access.userId, decidedAt: workflow.clock().toISOString(), decisionEvidence: command.evidence };
      await context.store.containers.save({ kind: "grant", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, action, [{ kind: "grant", value }]);
      await workflow.event(context, receipt, "container_grant_decided", { kind: "grant", value }, command.evidence); return receipt;
    });
  }
}
