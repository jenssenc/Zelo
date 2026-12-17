/** 复用原企业政策管理权限保存排序默认值，查询沿优化权限；原观察仍读取固定版本。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { RoutePreference, RoutePreferenceLookup, RoutePreferenceReceipt, SaveRoutePreference } from "./route-preference-contracts";
import type { RoutePreferenceContext, RoutePreferenceExecution } from "./route-preference-ports";
import type { MultimodalOptimizationService } from "./service";
import type { MultimodalCarrierPolicyService } from "./policy-service";
import { optimizationHash } from "./observe";
export class MultimodalRoutePreferenceService {
  constructor(readonly execution: RoutePreferenceExecution, readonly authorization: Pick<MultimodalOptimizationService, "authorizeIn">,
    readonly policies: Pick<MultimodalCarrierPolicyService, "authorizeIn">, readonly clock: () => Date = () => new Date()) {}
  get(principal: CorePrincipal, enterpriseId: string) {
    return this.execution.run({ principal, permission: "optimization:read", purpose: "business" }, async (store, access) => {
      await this.authorization.authorizeIn({ principal, store, access }, enterpriseId, "optimization:read");
      const value = await store.routePreferences.get(enterpriseId);
      if (value && (value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || value.id !== enterpriseId)) throw new MultimodalError("denied", "企业排序配置范围不符");
      return RoutePreferenceLookup.parse(value ? { status: "configured", value } : { status: "not_configured" });
    });
  }
  async assertReceipt(context: RoutePreferenceContext, receipt: RoutePreferenceReceipt) {
    await this.authorization.authorizeIn(context, receipt.enterpriseId, "optimization:read");
    const version = await context.store.routePreferences.version(receipt.enterpriseId, receipt.revision);
    if (receipt.tenantId !== context.access.tenantId || !version || version.id !== receipt.routePreferenceId || version.enterpriseId !== receipt.enterpriseId
      || version.tenantId !== receipt.tenantId) planConflict("原排序配置收据缺少准确版本");
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveRoutePreference.parse(input), fingerprint = optimizationHash([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, command]);
    if (command.definition.sort === "weighted" ? !command.definition.weights || Object.values(command.definition.weights).reduce((sum, value) => sum + value, 0) !== 100 : command.definition.weights !== null)
      planConflict("权重排序须明确三项权重并合计100；其他排序不使用权重");
    return this.execution.run({ principal, permission: "optimization:policy-manage", purpose: "business", write: true, startsNewBusiness: false }, async (store, access) => {
      const context = { principal, store, access }; await this.policies.authorizeIn(context, enterpriseId, "optimization:policy-manage", true);
      const previous = await store.routePreferences.operation(command.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, previous.receipt); const { actorId: _actor, fingerprint: _hash, ...receipt } = previous.receipt; return receipt;
      }
      const original = await store.routePreferences.get(enterpriseId); expectPlanRevision(original, command.expectedRevision);
      const value = RoutePreference.parse({ id: enterpriseId, tenantId: access.tenantId, enterpriseId, revision: command.expectedRevision + 1,
        definition: command.definition, confirmedBy: access.userId, confirmedAt: this.clock().toISOString(), evidence: command.evidence });
      await store.routePreferences.save(value, command.expectedRevision);
      const receipt = RoutePreferenceReceipt.parse({ operationId: command.operationId, tenantId: access.tenantId, enterpriseId, routePreferenceId: enterpriseId,
        revision: value.revision, action: "save_route_preference" });
      await store.routePreferences.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
}
