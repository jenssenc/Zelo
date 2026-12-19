/** 普通项目检验来源沿原交接权限／当前保管关系读取；保存、检验、复检仍用原Quality及原收据。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { compare, decimal, exact } from "../../billing/decimal";
import { Id } from "../../enterprise-contracts";
import { MultimodalError } from "../../contracts";
import { planConflict, positionAvailability, quantity } from "../../transport-plans/rules";
import type { MultimodalHandoversService } from "../service";
import { handoverDenied } from "../context";
import { ProjectQualityHoldSource, ProjectQualityQuery, ProjectQualitySourceRow, ProjectQualitySourcesPage } from "./contracts";
import { projectInspectionFactsIn, projectInspectionSourceIn } from "./source";

export class ProjectQualitySources {
  constructor(readonly handovers: Pick<MultimodalHandoversService, "workflow">) {}
  page(principal: CorePrincipal, enterpriseId: string, orderId: string, input: unknown) {
    const query = ProjectQualityQuery.parse(input); Id.parse(orderId); const { workflow } = this.handovers;
    return workflow.execution.run({ principal, permission: "handovers:read", purpose: "business", write: false, startsNewBusiness: false }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, enterpriseId, "handovers:read");
      const order = await workflow.order(context, orderId), { project, facts } = await projectInspectionFactsIn(workflow, context, order),
        related = facts.positions.filter(value => value.contractId === order.id && value.custodianEnterpriseId === enterpriseId);
      if (order.enterpriseId !== enterpriseId && !related.length) handoverDenied("本企业没有该合同已实收的项目保管关系");
      const candidates = related.filter(value => value.location.kind === "node" && compare(decimal(value.quantity), exact(0n)) > 0)
        .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0), rows: ProjectQualitySourceRow[] = [],
        qualities = await store.handovers.records(order.id, "quality"), handovers = await store.handovers.projectRecords(project.id, "handover");
      for (const position of candidates.slice(query.offset, query.offset + query.limit)) {
        if (position.location.kind !== "node") planConflict("原项目位置不是节点保管");
        const available = positionAvailability(position, facts.reservations, facts.holds), holds: ProjectQualitySourceRow["holds"] = [];
        for (const hold of facts.holds.filter(value => value.positionId === position.id && value.state === "frozen" && value.contractId === order.id
          && value.responsibleEnterpriseId === enterpriseId && value.sourceId)) {
          const prior = qualities.filter(value => value.operatorEnterpriseId === enterpriseId && value.positionId === position.id && value.state === "recorded"
            && value.holdId === hold.id && value.evaluation?.outcome !== "passed"), leaf = prior.filter(value => !prior.some(next => next.previousQualityId === value.id));
          if (leaf.length > 1) planConflict("原项目隔离的复检链不唯一，不能任选一个后继");
          const handover = handovers.find(value => value.id === hold.sourceId && ["confirmed", "correction_requested"].includes(value.state)
            && value.receiverEnterpriseId === enterpriseId && value.destinationPositionIds.includes(position.id) && value.holdIds.includes(hold.id));
          if (leaf[0] || handover) holds.push(ProjectQualityHoldSource.parse({ id: hold.id, revision: hold.revision, quantity: hold.quantity, sourceId: hold.sourceId,
            kind: leaf[0] ? "quality" : "handover", qualityId: leaf[0]?.id ?? null }));
        }
        let source: Awaited<ReturnType<typeof projectInspectionSourceIn>> | undefined, reasons: string[] = [];
        try { source = await projectInspectionSourceIn(workflow, context, enterpriseId, order, position.id); }
        catch (error) { if (!(error instanceof MultimodalError) || error.code !== "state_conflict") throw error; reasons = [error.message]; }
        const cargo = order.payload.kind === "transport" ? order.payload.cargo.find(value => value.lineId === position.lineId && value.unit === position.unit) : undefined;
        if (!cargo) planConflict("原项目检验货物不属于本合同货物行");
        rows.push(ProjectQualitySourceRow.parse({ id: position.id, revision: position.revision, lineId: position.lineId, title: cargo.title, unit: position.unit,
          quantity: position.quantity, available: quantity(available.free), reserved: quantity(available.reserved), frozen: quantity(available.frozen), node: position.location.node,
          receivedAt: source?.receivedAt ?? null, modes: source?.modes ?? [], status: source ? "available" : "needs_reconciliation", reasons, holds }));
      }
      await workflow.enterprise(context, enterpriseId, "handovers:read");
      return ProjectQualitySourcesPage.parse({ enterpriseId, orderId, orderNumber: order.internalNumber, projectId: project.id, projectRevision: project.revision, total: candidates.length,
        offset: query.offset, limit: query.limit, rows });
    });
  }
}
