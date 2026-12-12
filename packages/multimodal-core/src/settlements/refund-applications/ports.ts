/** 复用原企业事务和唯一operations分派；本仓储只保存申请业务行，不建立操作或批准账。 */
import type { z } from "zod";
import type { Enterprise } from "../../contracts";
import type { SettlementAccess, SettlementExecution, SettlementStore } from "../ports";
import type { RefundApplication, RefundApplicationQuery, RefundApplicationReceipt } from "./contracts";
import type { RefundClosureCandidate, RefundClosureScope } from "./closure";
import type { SettlementReadScope } from "../list-scope/contracts";
export interface StoredRefundApplicationReceipt extends RefundApplicationReceipt { enterprise: Enterprise; actorId: string; fingerprint: string }
export interface RefundApplicationOperations {
  operation(id: string): Promise<{ status: "absent" | "other" } | { status: "recorded"; receipt: StoredRefundApplicationReceipt }>;
  saveReceipt(value: StoredRefundApplicationReceipt): Promise<void>;
}
export interface RefundApplicationRepository extends RefundApplicationOperations {
  closureCandidates(scope: RefundClosureScope, offset: number, limit: number): Promise<{ rows: RefundClosureCandidate[]; total: number }>;
  get(enterpriseId: string, id: string): Promise<RefundApplication | undefined>;
  forDraft(enterpriseId: string, refundId: string, revision: number): Promise<RefundApplication | undefined>;
  page(enterpriseId: string, query: z.infer<typeof RefundApplicationQuery>, customerId?: string, scope?: SettlementReadScope): Promise<{ rows: RefundApplication[]; total: number }>;
  save(value: RefundApplication, expectedRevision: number): Promise<void>;
}
export interface RefundApplicationStore extends SettlementStore { refundApplications: RefundApplicationRepository }
export interface RefundApplicationExecution {
  run<T>(request: Parameters<SettlementExecution["run"]>[0], work: (store: RefundApplicationStore, access: SettlementAccess) => Promise<T>): Promise<T>;
}
