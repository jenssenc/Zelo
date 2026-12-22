import type { AdminRuntime } from "../../runtime";
import { canManagePublicResource } from "../../application-access";

export const AGENT_CAPABILITIES_PATH = "/settings/agent-capabilities";
export const canManageAgentCapabilities = (user: ReturnType<AdminRuntime["getSession"]>["user"]) =>
  canManagePublicResource(user, "tenant", "system:user:manage");
