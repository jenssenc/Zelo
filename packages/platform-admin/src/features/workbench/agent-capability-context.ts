import { createContext, useContext } from "react";
import type { AgentCapabilityPreset } from "./agent-capabilities";

export type AgentDirectoryAvailability =
  | { state: "inactive" | "preview" | "loading" | "configured" | "empty" | "denied" | "unavailable" }
  | { state: "failed"; error: unknown };

export interface AgentCapabilityDirectoryValue {
  data: AgentCapabilityPreset[];
  isPending: boolean;
  availability(coreId?: string, capabilityId?: string | ((item: AgentCapabilityPreset) => boolean)): AgentDirectoryAvailability;
  partial: boolean;
  errors: unknown[];
  retryFailed(coreId?: string): Promise<unknown>;
  refetch(): Promise<unknown>;
  pageScope(preset: AgentCapabilityPreset, pageId: string): "current" | "unavailable" | "different" | "unresolved";
  matchesPageScope(preset: AgentCapabilityPreset, pageId: string): boolean;
  draftBasis(preset: AgentCapabilityPreset): string;
  isCurrent(preset: AgentCapabilityPreset): boolean;
}

const unavailable = new Error("工作能力须由共享应用装配同一目录");
export const unavailableAgentCapabilityDirectory: AgentCapabilityDirectoryValue = {
  data: [],
  errors: [unavailable],
  isPending: false,
  availability: () => ({ state: "inactive" }),
  partial: false,
  retryFailed: async () => [],
  draftBasis: () => { throw unavailable; },
  pageScope: () => "unavailable",
  matchesPageScope: () => false,
  refetch: async (): Promise<never> => { throw unavailable; },
  isCurrent: (_preset: AgentCapabilityPreset) => false,
};

export const AgentCapabilityDirectory = createContext<AgentCapabilityDirectoryValue | null>(null);
export function useAgentCapabilityDirectory(): AgentCapabilityDirectoryValue {
  return useContext(AgentCapabilityDirectory) ?? unavailableAgentCapabilityDirectory;
}
