/** 只读参加者复用原money资金与预收用途计算，同Native前后复权；不确认款项、占额、核销、退款或改写历史。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { SettlementId } from "../contracts";
import type { SettlementContext, SettlementContextRunner } from "../context";
import type { SettlementMoneyService } from "../money";
import { assertMovementDetailRead } from "../read-authority";
import { SettlementMovementFundingSchema, type SettlementMovementFunding } from "./contracts";

export type SettlementMovementFundingMoney = Pick<SettlementMoneyService, "detailIn" | "prepaidFundingIn">;
export class SettlementMovementFundingService {
  constructor(private readonly runner: SettlementContextRunner, private readonly money: () => SettlementMovementFundingMoney) {}
  get(principal: CorePrincipal, enterpriseId: string, movementId: string): Promise<SettlementMovementFunding> {
    SettlementId.parse(enterpriseId); SettlementId.parse(movementId);
    return this.runner.read(principal, enterpriseId, context => this.getIn(context, movementId));
  }
  async getIn(context: SettlementContext, movementId: string): Promise<SettlementMovementFunding> {
    SettlementId.parse(movementId); await this.runner.authorize(context, "settlements:read");
    const money = this.money(), detail = await money.detailIn(context, movementId);
    await assertMovementDetailRead(context, this.runner.sources, detail);
    let purposeHeldAmount: string | null = null, availableUnallocatedAmount: string | null = null,
      availableForRefund: string | null = null, purposeSourceFingerprint: string | null = null;
    if (detail.movement.state === "confirmed") {
      const current = await money.prepaidFundingIn(context, detail);
      if (detail.movement.kind === "receipt" && !detail.movement.claim) {
        // 原消费者已核金额守恒；另取同Native用途版本，不能把银行指纹冒充用途版本。
        const purpose = await this.runner.sources.prepaid!.funding(context, movementId);
        if (!purpose || purpose.movementId !== movementId || purpose.purposeHeldAmount !== current.purposeHeldAmount
          || purpose.availableUnallocatedAmount !== current.availableUnallocatedAmount || purpose.availableForRefund !== current.availableForRefund)
          throw new MultimodalError("revision_conflict", "原款项预收用途已变化，请重新核对");
        purposeSourceFingerprint = purpose.sourceFingerprint;
      }
      purposeHeldAmount = current.purposeHeldAmount; availableUnallocatedAmount = current.availableUnallocatedAmount;
      availableForRefund = current.availableForRefund;
    }
    const fields = {
      enterpriseId: context.enterprise.id, movementId: detail.movement.id, movementRevision: detail.movement.revision,
      kind: detail.movement.kind, state: detail.movement.state, currency: detail.movement.currency,
      bankAvailableUnallocatedAmount: detail.movement.state === "confirmed" ? detail.balance.availableAmount : null,
      bankRefundableAmount: detail.movement.state === "confirmed" ? detail.balance.refundableAmount : null,
      distributionHeldAmount: detail.movement.state === "confirmed" ? detail.funding.distributionHeldAmount : null,
      purposeHeldAmount, availableUnallocatedAmount, availableForRefund,
      bankFundingFingerprint: detail.funding.fingerprint, purposeSourceFingerprint, bankSourceUpdatedAt: detail.funding.sourceUpdatedAt,
      // 原用途接点只给版本指纹，未给更新时间；不能拿银行时间补成组合来源时间。
      sourceUpdatedAt: purposeSourceFingerprint === null ? detail.funding.sourceUpdatedAt : null
    };
    await assertMovementDetailRead(context, this.runner.sources, detail); await this.runner.authorize(context, "settlements:read");
    return SettlementMovementFundingSchema.parse({ ...fields, sourceFingerprint: createHash("sha256").update(JSON.stringify(fields)).digest("hex") });
  }
}
