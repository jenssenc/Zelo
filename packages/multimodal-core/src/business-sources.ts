/** 本Core领域参加者之间的原事实装配。读取同一事务仓储，不接另一个执行器，也不将缺源补为成功。 */
import { MultimodalError } from "./contracts";
import type { MultimodalRepository } from "./service";
import type { BenefitsSources } from "./benefits/ports";
import { createBenefitOrderSources } from "./benefits/order-sources";
import { createTrunkFailureBenefitCancellationSource } from "./benefits/trunk-failure-source";
import type { MultimodalOrdersService } from "./orders/service";

export function createMultimodalBenefitSources(getOrders: () => MultimodalOrdersService, reduction: BenefitsSources["cancellation"]): BenefitsSources {
  const trunkFailure = createTrunkFailureBenefitCancellationSource(getOrders);
  return {
    ...createBenefitOrderSources(getOrders),
    async cancellation(store, access, enterpriseId, sourceId) {
      // 原操作号在订单与异常之间唯一。只有缺少匹配的解除来源时才查减量，核验错误直接回滚。
      return await trunkFailure(store, access, enterpriseId, sourceId) ?? reduction(store, access, enterpriseId, sourceId);
    },
    async eligibleRoute(store, access, enterpriseId, routeId) {
      const current = store as MultimodalRepository, value = await current.transportResources.get(routeId);
      if (!value || value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || value.kind !== "service_route" || !value.publishedVersion) return false;
      const published = await current.transportResources.version({ id: value.id, version: value.publishedVersion });
      return Boolean(published && published.tenantId === access.tenantId && published.enterpriseId === enterpriseId && published.kind === "service_route" && published.state === "published");
    },
    async suggestion(store, access, enterpriseId, suggestionId) {
      const current = store as MultimodalRepository, value = await current.communications.support(suggestionId);
      if (!value || value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || value.category !== "suggestion" || value.suggestionDecision === "pending") return undefined;
      if (value.requesterAudience !== "client" || !value.customerId || !value.decisionEvidence) throw new MultimodalError("state_conflict", "该建议缺少原客户及明确采纳依据，不能发放客户奖励");
      // 奖励权限只取得已经采纳的最少事实，不读取客服正文及内部答复。
      return { tenantId: access.tenantId, enterpriseId, suggestionId, customerId: value.customerId, userId: value.requesterUserId,
        state: value.suggestionDecision, evidence: value.decisionEvidence, revision: value.revision };
    }
  };
}
