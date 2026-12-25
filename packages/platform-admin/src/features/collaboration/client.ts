/** 协作管理沿唯一后台会话；修改只提交一次，unknown只核原操作或原步骤。 */
import { useMemo } from "react";
import { CollaborationCandidateSchema, type CollaborationDefinition, type CollaborationMapping, type CollaborationRun,
  type CollaborationReference, type SaveCollaborationMapping } from "@rental-os/core-contracts/collaboration";
import type { CoreObjectReference } from "@rental-os/core-contracts";
import { COLLABORATION_HTTP_PATH, CollaborationMappingRejectionSchema,
  type CollaborationMappingRejection } from "@rental-os/core-contracts/collaboration/http";
import { useAdminRuntime, type AdminRuntime } from "../../runtime";
import { COLLABORATION_PAGE_PATH, canManageCollaboration } from "./access";
export { COLLABORATION_PAGE_PATH, canManageCollaboration };
export type MappingQuery = { definitionId: string; definitionVersion: number; source: CollaborationReference; cursor?: string };
export type MappingSaveResult = { state: "recorded"; operationId: string; mapping: CollaborationMapping } | CollaborationMappingRejection;
export interface CollaborationDetail {
  run: CollaborationRun; state: string; steps: Array<{ stepId: string; executionId: string | null; actionKey: string | null;
    state: string; reason: string | null; originalResult: { type: string; id: string } | null;
    recovery: "read_original_result" | "not_dispatched" }>;
}
export function createCollaborationApi(request: AdminRuntime["request"]) {
  const read = <T>(path: string, params?: unknown, signal?: AbortSignal) => request<T>(COLLABORATION_HTTP_PATH + path, { params, signal });
  const write = <T>(path: string, data: unknown) => request<T>(COLLABORATION_HTTP_PATH + path, { method: "post", data, retryAuthentication: false });
  return {
    catalog: (signal?: AbortSignal) => read<{ definitions: CollaborationDefinition[] }>("/catalog", undefined, signal),
    async candidate(input: { definitionId: string; definitionVersion: number; source: CoreObjectReference;
      target: CoreObjectReference }, signal: AbortSignal) {
      return CollaborationCandidateSchema.parse(await request(COLLABORATION_HTTP_PATH + "/mappings/candidate",
        { method: "post", data: input, signal, retryAuthentication: false }));
    },
    runs: (cursor?: string, signal?: AbortSignal) => read<{ rows: CollaborationRun[]; nextCursor: string | null }>("/runs", { cursor }, signal),
    detail: (id: string, signal?: AbortSignal) => read<CollaborationDetail>(`/runs/${encodeURIComponent(id)}`, undefined, signal),
    mappings: (input: MappingQuery, signal?: AbortSignal) =>
      request<{ rows: CollaborationMapping[]; nextCursor: string | null; conflict: boolean }>(COLLABORATION_HTTP_PATH + "/mappings/query",
        { method: "post", data: input, signal, retryAuthentication: false }),
    mapping: (id: string, signal?: AbortSignal) => read<{ mapping: CollaborationMapping; observations: unknown }>(`/mappings/${encodeURIComponent(id)}`, undefined, signal),
    save: async (input: SaveCollaborationMapping): Promise<MappingSaveResult> => {
      try { return { state: "recorded", operationId: input.operationId, mapping: await write<CollaborationMapping>("/mappings", input) }; }
      catch (error) {
        const response = (error as { response?: { status?: number; data?: unknown } } | null)?.response;
        const proof = CollaborationMappingRejectionSchema.safeParse(response?.data);
        if (proof.success && proof.data.operationId === input.operationId && response?.status === proof.data.statusCode) return proof.data;
        throw error;
      }
    },
    receipt: (id: string) => read<{ state: "unknown" | "recorded"; operationId: string; mapping?: CollaborationMapping }>(`/mapping-operations/${encodeURIComponent(id)}`),
    history: (id: string, beforeRevision?: number) => write<{ rows: CollaborationMapping[]; nextRevision: number | null }>(`/mappings/${encodeURIComponent(id)}/history`, { beforeRevision }),
    select: (id: string, input: { revision: number; mappingId: string; mappingRevision: number }) => write<CollaborationRun>(`/runs/${encodeURIComponent(id)}/mapping`, input),
    step: (id: string, stepId: string, action: "resume" | "reconcile") => write<unknown>(`/runs/${encodeURIComponent(id)}/step`, { stepId, action })
  };
}
export function useCollaborationApi() {
  const runtime = useAdminRuntime(); return useMemo(() => createCollaborationApi(runtime.request), [runtime]);
}
