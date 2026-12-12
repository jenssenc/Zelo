/** 草稿及独立材料收据参加原租户事务与统一操作号索引；不复制运单、资源占用或Task批准。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ExecutionRequest } from "../../service";
import type { WaybillsAccess, WaybillsStore } from "../ports";
import type { TransportEventDraft, TransportEventDraftQuery, TransportEventDraftReceipt } from "./contracts";
export type StoredTransportEventDraftReceipt = TransportEventDraftReceipt & { actorId: string; fingerprint: string };
export interface TransportEventDraftRepository {
  get(id: string): Promise<TransportEventDraft | undefined>;
  version(id: string, revision: number): Promise<TransportEventDraft | undefined>;
  page(enterpriseId: string, authorId: string, query: TransportEventDraftQuery): Promise<{ rows: TransportEventDraft[]; total: number }>;
  save(value: TransportEventDraft, expectedRevision: number): Promise<void>;
  operation(operationId: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredTransportEventDraftReceipt }>;
  saveReceipt(value: StoredTransportEventDraftReceipt): Promise<void>;
}
export type TransportEventDraftStore = WaybillsStore & { transportEventDrafts: TransportEventDraftRepository };
export type TransportEventDraftContext = { principal: CorePrincipal; access: WaybillsAccess; store: TransportEventDraftStore };
export interface TransportEventDraftExecution {
  run<Result>(request: Omit<ExecutionRequest, "permission"> & { permission: "waybills:read" | "waybills:execute" },
    work: (store: TransportEventDraftStore, access: WaybillsAccess) => Promise<Result>): Promise<Result>;
}
