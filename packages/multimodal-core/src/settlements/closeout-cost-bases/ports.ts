/** 结单发现已核准但未入账的原成本；范围来自既有依据表，金额和历史由原成本服务核定。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { BusinessReference } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { DirectCostBasisRepository } from "../direct-cost-basis/ports";
import type { DirectCostBasisService } from "../direct-cost-basis/service";
import type { SettlementSources, SettlementStore } from "../ports";

export interface CloseoutCostBasisCandidate { basisId: string; sourceId: string; scopeSourceId: string }
export interface CloseoutCostBasisCandidates {
  page(enterpriseId: string, business: BusinessReference, offset: number, limit: number): Promise<{ rows: CloseoutCostBasisCandidate[]; total: number }>;
}
export interface CloseoutCostBasisOptions {
  runner: SettlementContextRunner;
  costBasis: Pick<DirectCostBasisService, "directCostIn">;
  principalIn(context: SettlementContext): CorePrincipal;
  nativeIn(context: SettlementContext): MultimodalSqlTransaction;
  repositoriesIn(context: SettlementContext, native: MultimodalSqlTransaction): Promise<{
    native: MultimodalSqlTransaction; tenantId: string; store: SettlementStore;
    candidates: CloseoutCostBasisCandidates; bases: DirectCostBasisRepository;
  }>;
}
export interface CloseoutCostBasisFacts {
  complete: boolean; pending: boolean; reasons: string[]; sourceFingerprint: string; hasRecords: boolean;
}
export interface CloseoutCostBasisParticipant {
  readIn(context: SettlementContext, business: BusinessReference): Promise<CloseoutCostBasisFacts>;
  wrapCloseoutSource(original: SettlementSources["closeout"]): SettlementSources["closeout"];
}
