/** 财务结单加入原Native读取退款意图；不接管退款办理、原收据或完整业务义务的生产。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { BusinessReference, Refund } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementSources, SettlementStore } from "../ports";
import type { RefundApplicationRepository } from "../refund-applications/ports";

export interface CloseoutRefundCandidate { kind: "refund" | "refund_application"; id: string }
export interface CloseoutRefundCandidates {
  page(enterpriseId: string, business: BusinessReference, offset: number, limit: number): Promise<{ rows: CloseoutRefundCandidate[]; total: number }>;
}
export interface CloseoutRefundRepositories<Native extends object> {
  native: Native; tenantId: string; store: SettlementStore;
  candidates: CloseoutRefundCandidates;
  applications: Pick<RefundApplicationRepository, "get">;
}
export interface CloseoutRefundOptions<Native extends object> {
  runner: SettlementContextRunner;
  principalIn(context: SettlementContext): CorePrincipal;
  nativeIn(context: SettlementContext): Native;
  repositoriesIn(context: SettlementContext, native: Native): Promise<CloseoutRefundRepositories<Native>>;
  failedRefundIn?(context: SettlementContext, refund: Refund): Promise<{ fulfilled: boolean; sourceFingerprint: string }>;
}
export interface CloseoutRefundFacts {
  complete: boolean; pending: boolean; reasons: string[]; sourceFingerprint: string; hasRecords: boolean;
}
export interface CloseoutRefundParticipant {
  readIn(context: SettlementContext, business: BusinessReference): Promise<CloseoutRefundFacts>;
  wrapCloseoutSource(original: SettlementSources["closeout"]): SettlementSources["closeout"];
}
