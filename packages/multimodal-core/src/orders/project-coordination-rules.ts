/** 协调接受的同源判定；旧授权保持可读且不补造企业接受，调用者另核原收据、成员和事务。 */
import type { ProjectCoordination, ProjectCoordinationStatus, TransportProject } from "./project-contracts";

export function projectCoordinationStatus(coordinator: ProjectCoordination, at: Date): ProjectCoordinationStatus {
  if (!coordinator.authorization) return "unverified";
  if (coordinator.response?.decision === "decline") return "declined";
  if (coordinator.response?.decision === "withdraw") return "withdrawn";
  if (Date.parse(coordinator.validUntil) <= at.getTime()) return "expired";
  return coordinator.response?.decision === "accept" ? "accepted" : "pending";
}

export function acceptedProjectCoordinator(project: TransportProject, enterpriseId: string, at: Date) {
  const value = project.coordinator, response = value?.response, authorization = value?.authorization;
  return project.mode === "MULTI_DIRECT" && value?.enterpriseId === enterpriseId && value.scope === "plan_and_progress"
    && Boolean(authorization && response?.decision === "accept" && response.authorization.operationId === authorization.operationId
      && response.authorization.projectRevision === authorization.projectRevision && response.projectRevision > authorization.projectRevision
      && response.projectRevision <= project.revision && Date.parse(value.authorizedAt) <= Date.parse(response.respondedAt)
      && Date.parse(response.respondedAt) <= at.getTime() && Date.parse(value.validFrom) <= at.getTime()
      && Date.parse(value.validUntil) > at.getTime());
}
