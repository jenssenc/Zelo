/** 原结单消费已确认理赔义务及原费用状态；不另建费用、资金或结单执行器。 */
import type { ExceptionsContext, ExceptionsDependencies } from "../../exceptions/ports";
import type { MultimodalExceptionsService } from "../../exceptions/service";
import type { ClaimFinanceInput } from "../claim-finance";
import type { BusinessReference } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementSources, SettlementStore } from "../ports";

export interface CloseoutClaimOptions<Native extends object> {
  runner: SettlementContextRunner;
  nativeIn(context: ClaimFinanceInput): Native;
  /** 原执行器的相同store/access/principal及Native，不借源办理人或另开事务。 */
  joinIn(context: SettlementContext, native: Native): Promise<{ native: Native; context: ExceptionsContext & { store: SettlementStore } }>;
  exceptions(): Pick<MultimodalExceptionsService, "claims" | "assertReadIn">;
  claimFinance: NonNullable<ExceptionsDependencies["claimFinance"]>;
}
export interface CloseoutClaimFacts {
  complete: boolean; pending: boolean; hasRecords: boolean; sourceFingerprint: string; reasons: string[];
}
export interface CloseoutClaimParticipant {
  readIn(context: SettlementContext, business: BusinessReference): Promise<CloseoutClaimFacts>;
  wrapCloseoutSource(original: SettlementSources["closeout"]): SettlementSources["closeout"];
}
