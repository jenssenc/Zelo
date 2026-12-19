/** 同Native建议来源：调用原客服assertSupport，当前订单、成员和材料权威仍由MM20处理。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { SupportCase } from "../../communications/contracts";
import type { CommunicationAccess, CommunicationStore } from "../../communications/ports";
import type { MultimodalCommunicationService } from "../../communications/service";
import type { BenefitsAccess, BenefitsStore } from "../ports";
import { CustomerSuggestionRewardSource } from "./contracts";
export interface CustomerSuggestionRewardContext { principal: CorePrincipal; store: BenefitsStore; access: BenefitsAccess }
export interface CustomerSuggestionRewardAuthority {
  readIn(context: CustomerSuggestionRewardContext, suggestionId: string): Promise<CustomerSuggestionRewardSource>;
}
export function createCustomerSuggestionRewardAuthority(communication: Pick<MultimodalCommunicationService, "assertSupport">): CustomerSuggestionRewardAuthority {
  return { async readIn(context, suggestionId) {
    // 根执行器的同一Native包含原communications；缺装配不能用空奖励冒充已查全。
    const store = context.store as BenefitsStore & CommunicationStore, access = context.access as BenefitsAccess & CommunicationAccess;
    if (!store.communications || !Array.isArray(access.communicationPermissions))
      throw new MultimodalError("state_conflict", "原工单同事务读取接点尚未装配");
    const { principal } = context;
    if (principal.audience !== "client" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId)
      throw new MultimodalError("denied", "只能读取本人建议奖励");
    const raw = await store.communications.support(suggestionId);
    if (!raw) throw new MultimodalError("not_found", "原建议不存在或当前不可读");
    const value = SupportCase.parse(raw);
    if (value.id !== suggestionId || value.tenantId !== access.tenantId || value.category !== "suggestion"
      || value.requesterAudience !== "client" || value.requesterUserId !== access.userId)
      throw new MultimodalError("denied", "原建议不属于当前客户");
    await communication.assertSupport({ principal, store, access }, value);
    return CustomerSuggestionRewardSource.parse({ id: value.id, tenantId: value.tenantId, userId: value.requesterUserId, enterpriseId: value.enterpriseId, customerId: value.customerId,
      decision: value.suggestionDecision, revision: value.revision, sourceUpdatedAt: value.updatedAt });
  } };
}
