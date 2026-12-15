/** 交出方只读本运单的接收预留及保管位置；原交接服务核权并在保存时重核，不开放他企场站档案。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import { ProjectHandoverParams, ProjectHandoverPreparation, ProjectHandoverQuery } from "./project-handover-contracts";
import { positionAvailability, quantity } from "./transport-plans/rules";
import type { MultimodalHandoversService } from "./handovers/service";
export async function readProjectHandoverPreparation(service: MultimodalHandoversService, principal: CorePrincipal, inputParams: unknown, inputQuery: unknown) {
  const scope = ProjectHandoverParams.parse(inputParams), raw = z.record(z.unknown()).parse(inputQuery ?? {});
  for (const key of ["offset", "limit"]) if (typeof raw[key] === "string" && /^\d+$/.test(raw[key] as string)) raw[key] = Number(raw[key]);
  const paging = ProjectHandoverQuery.parse(raw), workflow = service.workflow;
  return workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
    const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, scope.enterpriseId, "handovers:read");
    const source = await workflow.waybill(context, scope.id);
    if (!source.project || source.waybill.operatorEnterpriseId !== scope.enterpriseId || source.waybill.state !== "arrived")
      throw new MultimodalError("denied", "仅本企业已到达的项目运单可准备交出");
    const candidates = (await store.handovers.projectRecords(source.project.project.id, "stay"))
      .filter(stay => stay.tenantId === access.tenantId && stay.state === "reserved" && stay.waybillId === source.waybill.id && !stay.handoverId
        && stay.projectTransfer && stay.projectTransfer.sourceEnterpriseId === scope.enterpriseId
        && requestFingerprint(stay.projectTransfer.source) === requestFingerprint(source.project!.reference));
    const rows: z.infer<typeof ProjectHandoverPreparation>["rows"] = [];
    for (const stay of candidates.slice(paging.offset, paging.offset + paging.limit)) {
      const receiver = await workflow.receiver(context, source.order.id, stay.node, stay.operatorEnterpriseId, stay.receiverCommissionId, false, stay.projectTransfer!.receiver);
      if (receiver.receiverEnterpriseId !== stay.projectTransfer!.receiverEnterpriseId) throw new MultimodalError("denied", "原接收预留与真实项目关系不符");
      rows.push({ id: stay.id, revision: stay.revision, receiverEnterpriseId: receiver.receiverEnterpriseId, receiverLegalName: receiver.receiverLegalName,
        receiverCommissionId: receiver.receiverCommissionId, receiverExecution: stay.projectTransfer!.receiver, locationCode: stay.locationCode, from: stay.from, until: stay.until });
    }
    const facts = await workflow.cargoFacts(context, source.order.id);
    const positions = facts.positions.filter(value => "projectId" in value && value.contractId === source.order.id && value.custodianEnterpriseId === scope.enterpriseId
      && value.location.kind === "waybill" && value.location.waybillId === source.waybill.id && value.location.phase === "arrived")
      .map(value => ({ id: value.id, revision: value.revision, lineId: value.lineId, available: quantity(positionAvailability(value, facts.reservations, facts.holds).free) }));
    return ProjectHandoverPreparation.parse({ waybillId: source.waybill.id, waybillRevision: source.waybill.revision, positions, total: candidates.length, rows });
  });
}
