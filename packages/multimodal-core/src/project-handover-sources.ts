/** 交出方只读本运单的接收预留及保管位置；原交接服务核权并在保存时重核，不开放他企场站档案。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import { ProjectHandoverParams, ProjectHandoverPreparation, ProjectHandoverQuery, StationTaskPositions, StationTaskPositionsQuery } from "./project-handover-contracts";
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

/** 本存储接收方无需项目总账读权；只返回原交接关系已经释放的到达/实收位置。 */
export async function readStationTaskPositions(service: MultimodalHandoversService, principal: CorePrincipal, inputParams: unknown, inputQuery: unknown) {
  const scope = ProjectHandoverParams.parse(inputParams), raw = z.record(z.unknown()).parse(inputQuery ?? {});
  for (const key of ["offset", "limit", "expectedStayRevision"]) if (typeof raw[key] === "string" && /^\d+$/.test(raw[key] as string)) raw[key] = Number(raw[key]);
  const query = StationTaskPositionsQuery.parse(raw), workflow = service.workflow;
  return workflow.execution.run({ principal, permission: "handovers:read", purpose: "business" }, async (store, access) => {
    const context = workflow.context(principal, { store, access });
    await workflow.enterprise(context, scope.enterpriseId, "handovers:read");
    const stay = await service.stations.stay(context, scope.id, scope.enterpriseId);
    await workflow.assertReadIn(context, { kind: "stay", value: stay }, scope.enterpriseId);
    if (stay.operatorEnterpriseId !== scope.enterpriseId) throw new MultimodalError("denied", "只读取本企业原存储任务的作业位置");
    if (stay.revision !== query.expectedStayRevision) throw new MultimodalError("revision_conflict", "原存储任务已变化，请重新读取后选择作业位置");
    if (!["reserved", "received"].includes(stay.state)) throw new MultimodalError("state_conflict", "原存储尚未预留或已经释放，不能准备作业");
    const source = await workflow.waybill(context, stay.waybillId), transfer = stay.projectTransfer;
    if (source.waybill.orderId !== stay.orderId || source.segment.to.id !== stay.node.id || source.segment.to.version !== stay.node.version
      || Boolean(source.project) !== Boolean(transfer)) throw new MultimodalError("denied", "原存储与到达运单、节点或项目依据不符");
    if (transfer && (transfer.receiverEnterpriseId !== scope.enterpriseId || transfer.sourceEnterpriseId !== source.waybill.operatorEnterpriseId
      || requestFingerprint(transfer.source) !== requestFingerprint(source.project!.reference)))
      throw new MultimodalError("denied", "原存储的项目双边执行依据不符");
    const incoming = query.process === "unload", facts = await workflow.cargoFacts(context, stay.orderId);
    const projectLoadPositions = transfer && query.process === "load" ? service.tasks.projectLoadPositionIds(stay, facts) : undefined;
    const positions = facts.positions.filter(value => {
      if (value.tenantId !== access.tenantId) return false;
      if (transfer) {
        if (!("projectId" in value) || value.projectId !== transfer.source.projectId
          || value.contractId !== (incoming ? transfer.source.orderId : transfer.receiver.orderId)
          || value.custodianEnterpriseId !== (incoming ? transfer.sourceEnterpriseId : transfer.receiverEnterpriseId)) return false;
      } else if ("projectId" in value || value.orderId !== stay.orderId || value.enterpriseId !== stay.enterpriseId) return false;
      return incoming ? value.location.kind === "waybill" && value.location.waybillId === stay.waybillId && value.location.phase === "arrived"
        : (projectLoadPositions?.has(value.id) ?? stay.positionIds.includes(value.id)) && value.location.kind === "node" && value.location.node.id === stay.node.id && value.location.node.version === stay.node.version;
    }).sort((a, b) => a.id.localeCompare(b.id));
    return StationTaskPositions.parse({ stayId: stay.id, stayRevision: stay.revision, node: stay.node, projectTransfer: transfer,
      process: query.process, arrived: Boolean(source.waybill.arrivedAt), offset: query.offset, limit: query.limit, total: positions.length,
      positions: positions.slice(query.offset, query.offset + query.limit).map(value => {
        const line = source.waybill.cargo.find(line => line.lineId === value.lineId);
        if (!line || line.unit !== value.unit) throw new MultimodalError("state_conflict", "原到达货物与作业位置计量依据不符");
        return { id: value.id, revision: value.revision, lineId: value.lineId, title: line.title, quantity: value.quantity, unit: value.unit };
      }) });
  });
}
