/** 受邀企业仅看协调范围并人工答复；接受沿原项目CAS与唯一订单收据，退出不撤销合同、计划或实物。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../enterprise-contracts";
import { OrdersReceiptLookup, OrdersReceiptSchema } from "./contracts";
import { expectedOrderRevision, orderConflict, orderDenied, type OrdersWorkflow } from "./context";
import type { OrdersContext } from "./ports";
import { ProjectCoordinationView, RespondProjectCoordinator, TransportProjectSchema } from "./project-contracts";
import { acceptedProjectCoordinator, projectCoordinationStatus } from "./project-coordination-rules";
import { assertProjectCoordinationAuthorizationIn } from "./project-coordination-receipts";

export class OrdersProjectCoordination {
  constructor(readonly workflow: OrdersWorkflow) {}

  private async project(context: OrdersContext, enterpriseId: string, id: string) {
    const project = await context.store.orders.project(Id.parse(id));
    if (!project || project.tenantId !== context.access.tenantId || project.mode !== "MULTI_DIRECT"
      || project.coordinator?.enterpriseId !== enterpriseId) orderDenied("当前企业不是本项目的受邀协调方");
    return project!;
  }

  get(principal: CorePrincipal, enterpriseId: string, projectId: string) {
    const workflow = this.workflow;
    return workflow.execution.run({ principal, permission: "orders:read", purpose: "business" }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, enterpriseId, "orders:read");
      const project = await this.project(context, enterpriseId, projectId), demand = await workflow.get(context, "demand", project.demandId);
      if (demand.requesterUserId !== project.requesterUserId || demand.payload.kind !== "transport") orderDenied("协调范围缺少原项目货物来源");
      if (project.coordinator!.authorization) await assertProjectCoordinationAuthorizationIn(context, project);
      const at = workflow.clock(), cargo = project.cargo.map(line => {
        const original = demand.payload.kind === "transport" ? demand.payload.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit) : undefined;
        if (!original) orderConflict("协调货物行缺少原名称与单位"); return { ...line, title: original!.title };
      });
      return ProjectCoordinationView.parse({ projectId: project.id, projectRevision: project.revision, number: project.number, mode: project.mode,
        cargo, segments: project.segments, coordinator: project.coordinator, status: projectCoordinationStatus(project.coordinator!, at),
        active: acceptedProjectCoordinator(project, enterpriseId, at) });
    });
  }

  respond(principal: CorePrincipal, enterpriseId: string, projectId: string, input: unknown) {
    const command = RespondProjectCoordinator.parse(input), workflow = this.workflow;
    // 企业和项目都进入原指纹，兼任多个企业的办理人也不能把另一企业的原号当成本次结果。
    return workflow.change(principal, "orders:manage", "respond_project_coordinator", `${Id.parse(enterpriseId)}:${Id.parse(projectId)}`, command, false, async context => {
      await workflow.enterprise(context, enterpriseId, "orders:manage", true, command.decision === "accept");
      await context.store.orders.lockProject(projectId);
      const previous = await this.project(context, enterpriseId, projectId); expectedOrderRevision(previous, command.expectedRevision);
      const coordinator = previous.coordinator!, authorization = coordinator.authorization;
      if (!authorization || authorization.operationId !== command.authorization.operationId
        || authorization.projectRevision !== command.authorization.projectRevision) orderConflict("货主协调授权已变化，请重新读取并确认准确授权");
      await assertProjectCoordinationAuthorizationIn(context, previous);
      if (command.decision === "withdraw" ? coordinator.response?.decision !== "accept" : Boolean(coordinator.response))
        orderConflict("本授权已答复或尚未接受；再次授权须由货主确认，不能单方覆盖原答复");
      if (command.decision === "accept" && Date.parse(coordinator.validUntil) <= workflow.clock().getTime()) orderConflict("协调授权已过期，不能新增接受");
      const stamp = workflow.stamp(context, previous), project = TransportProjectSchema.parse({ ...previous, ...stamp,
        coordinator: { ...coordinator, response: { decision: command.decision, operationId: command.operationId, projectRevision: stamp.revision,
          authorization: command.authorization, respondedBy: context.access.userId, respondedAt: stamp.updatedAt, evidence: command.evidence } } });
      await context.store.orders.saveProject(project, previous.revision);
      const source = await workflow.get(context, "share", project.sourceShareId);
      const receipt = workflow.result(context, command.operationId, "respond_project_coordinator", enterpriseId, project.requesterUserId,
        [{ kind: "share", value: source }], [{ id: project.id, revision: project.revision }]);
      return OrdersReceiptSchema.parse({ ...receipt, coordinationResponse: project.coordinator!.response });
    });
  }

  receipt(principal: CorePrincipal, enterpriseId: string, projectId: string, operationId: string) {
    const workflow = this.workflow;
    return workflow.execution.run({ principal, permission: "orders:read", purpose: "original_receipt" }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, Id.parse(enterpriseId), "orders:read");
      const operation = await store.orders.operation(Id.parse(operationId));
      if (operation.status !== "recorded") return OrdersReceiptLookup.parse({ status: "unavailable" });
      const receipt = operation.receipt;
      if (receipt.actorId !== access.userId || receipt.enterpriseId !== enterpriseId || receipt.action !== "respond_project_coordinator"
        || receipt.projects?.length !== 1 || receipt.projects[0].id !== Id.parse(projectId)) orderDenied("本原操作不是当前办理人的本企业协调答复");
      await workflow.assertReceipt(context, receipt);
      const { actorId: _actor, fingerprint: _fingerprint, ...result } = receipt;
      return OrdersReceiptLookup.parse({ status: "recorded", receipt: result });
    });
  }
}
