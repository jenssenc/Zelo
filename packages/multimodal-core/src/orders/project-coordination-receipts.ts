/** 只读核原本人授权和企业答复的准确项目版本；不据当前计划、超时或缺结果补造授权或重发。 */
import { MultimodalError } from "../contracts";
import type { OrdersReceipt } from "./contracts";
import type { OrdersContext } from "./ports";
import { ProjectCoordinationFields, type TransportProject } from "./project-contracts";

const conflict = (): never => { throw new MultimodalError("state_conflict", "协调授权缺少相符的本人原操作与项目版本，请由货主重新核实授权"); };
const denied = (): never => { throw new MultimodalError("denied", "原协调答复缺少相符的项目、授权或企业办理证据"); };

export async function assertProjectCoordinationAuthorizationIn(context: OrdersContext, project: TransportProject) {
  const value = project.coordinator, authorization = value?.authorization;
  if (project.tenantId !== context.access.tenantId || project.mode !== "MULTI_DIRECT" || !value || !authorization
    || authorization.projectRevision > project.revision || value.authorizedBy !== project.requesterUserId) return conflict();
  const original = await context.store.orders.projectVersion(project.id, authorization.projectRevision), source = original?.coordinator;
  if (!original || original.tenantId !== project.tenantId || original.requesterUserId !== project.requesterUserId
    || original.sourceShareId !== project.sourceShareId || original.mode !== project.mode || !source?.authorization || source.response
    || source.authorization.operationId !== authorization.operationId || source.authorization.projectRevision !== original.revision
    || original.updatedBy !== project.requesterUserId || source.authorizedAt !== original.updatedAt
    || source.authorizedBy !== value.authorizedBy || source.authorizedAt !== value.authorizedAt
    || JSON.stringify(ProjectCoordinationFields.strip().parse(source)) !== JSON.stringify(ProjectCoordinationFields.strip().parse(value))) return conflict();
  const operation = await context.store.orders.operation(authorization.operationId);
  if (operation.status !== "recorded") return conflict();
  const receipt = operation.receipt;
  if (receipt.operationId !== authorization.operationId || receipt.tenantId !== project.tenantId || receipt.enterpriseId !== null
    || receipt.actorId !== project.requesterUserId || receipt.requesterUserId !== project.requesterUserId
    || !["configure_project", "authorize_project_coordinator"].includes(receipt.action) || receipt.projects?.length !== 1
    || receipt.projects[0].id !== project.id || receipt.projects[0].revision !== authorization.projectRevision) return conflict();
  const reference = receipt.records.find(record => record.kind === "share" && record.id === project.sourceShareId);
  const share = reference && await context.store.orders.version("share", reference.id, reference.revision);
  if (!share || share.tenantId !== project.tenantId || share.demandId !== project.demandId || share.state !== reference!.state) return conflict();
  return original;
}

export async function assertProjectCoordinationReceiptIn(context: OrdersContext, receipt: OrdersReceipt) {
  if (receipt.action !== "respond_project_coordinator" || receipt.tenantId !== context.access.tenantId || !receipt.enterpriseId
    || receipt.projects?.length !== 1 || receipt.records.length !== 1 || receipt.records[0].kind !== "share" || !receipt.coordinationResponse) return denied();
  const reference = receipt.projects[0], project = await context.store.orders.projectVersion(reference.id, reference.revision), response = project?.coordinator?.response;
  if (!project || project.requesterUserId !== receipt.requesterUserId || project.coordinator?.enterpriseId !== receipt.enterpriseId
    || project.sourceShareId !== receipt.records[0].id || !response || response.operationId !== receipt.operationId
    || project.revision !== reference.revision || response.projectRevision !== reference.revision
    || response.authorization.operationId !== project.coordinator.authorization?.operationId
    || response.authorization.projectRevision !== project.coordinator.authorization?.projectRevision
    || response.projectRevision <= response.authorization.projectRevision || response.respondedBy !== project.updatedBy || response.respondedAt !== project.updatedAt
    || JSON.stringify(receipt.coordinationResponse) !== JSON.stringify(response)
    || "actorId" in receipt && receipt.actorId !== response.respondedBy) return denied();
  const current = await context.store.orders.project(project.id);
  if (!current || current.tenantId !== project.tenantId || current.requesterUserId !== project.requesterUserId
    || current.sourceShareId !== project.sourceShareId) return denied();
  await assertProjectCoordinationAuthorizationIn(context, project);
}
