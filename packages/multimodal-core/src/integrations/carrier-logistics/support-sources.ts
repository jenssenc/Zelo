/** 受托方客服只核原双边委托、当前成员和合同计划；不借卖方身份，也不释放整份订单或采购金额。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CommunicationContext, CommunicationSources } from "../../communications/ports";
import { CommissionSchema } from "../../transport-plans/contracts";
import { contractFlowIds } from "../../transport-plans/project-rules";
import { MultimodalError } from "../../contracts";
import type { CarrierManagementContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { createCarrierSources } from "../carrier-sources/source";
import { fail } from "../carriers/rules";
import { logisticsRepositoriesIn, type CarrierLogisticsOptions } from "./ports";
import type { LogisticsAnchor } from "./contracts";

export function createCarrierDelegatedSupportSource<Native extends CarrierSourceNative>(options: {
  logistics: CarrierLogisticsOptions<Native>; sources: CommunicationSources;
  /** 中心从同一原执行上下文传出真实权限及Native；本参加者不合成CarrierAccess。 */
  joinIn(context: CommunicationContext): Promise<CarrierManagementContext<Native>>;
  /** 中心组合复用已准备的原身份与对象权威；独立消费者仍沿同一正式来源构造。 */
  base?: Pick<ReturnType<typeof createCarrierSources<Native>>, "identity" | "objects">;
}) {
  const base = options.base ?? createCarrierSources(options.logistics);
  const joined = async (context: CommunicationContext) => {
    const current = await options.joinIn(context);
    if (!current.native || "$transaction" in current.native || !Object.is(current.store, context.store)
      || current.tenantId !== context.access.tenantId || current.access.userId !== context.access.userId
      || requestFingerprint(current.principal) !== requestFingerprint(context.principal) || context.principal.audience !== "operator"
      || context.principal.subjectId !== context.access.userId) return fail("denied", "受托客服须原企业人工会话与同一事务");
    return current;
  };
  const assertDelegatedAccess = (context: CommunicationContext) => {
    if (context.access.supervisionRead || !context.access.communicationPermissions.includes("support:read")) return fail("denied", "当前会话不能读取受托客服材料");
  };
  const commissionIn = async (current: CarrierManagementContext<Native>, enterpriseId: string, orderId: string, anchor: LogisticsAnchor) => {
    if (anchor.kind !== "commission") return fail("denied", "受托客服须明确原委托");
    const source = await logisticsRepositoriesIn(options.logistics, current), raw = await source.plans.get("commission", anchor.id);
    if (!raw) return fail("not_found", "原委托不存在");
    const value = CommissionSchema.parse(raw);
    if (value.tenantId !== current.tenantId || value.orderId !== orderId || value.revision !== anchor.revision || !value.issuedAt
      || !["pending", "accepted", "cancel_pending"].includes(value.state) || value.arrangement !== "delegated"
      || value.supplierEnterpriseId !== enterpriseId || value.supplier?.linkedEnterpriseId !== enterpriseId || value.enterpriseId === enterpriseId)
      return fail("denied", "当前没有有效的真实受托客服关系");
    const saved = await source.plans.version("commission", value.id, value.revision);
    if (!saved || requestFingerprint(saved) !== requestFingerprint(value)) return fail("state_conflict", "原委托版本缺失");
    await base.identity.memberIn(current, enterpriseId, current.access.userId, "support:read");
    await base.identity.memberIn(current, enterpriseId, current.access.userId, "plans:read");
    const facts = await base.objects.orderIn(current, value.enterpriseId, orderId), party = await source.directory.party(value.enterpriseId, value.supplier!.id),
      enterprise = await current.store.find(enterpriseId);
    if (!party || party.tenantId !== current.tenantId || party.enterpriseId !== value.enterpriseId || party.kind !== "carrier" || party.state !== "active"
      || party.linkedEnterpriseId !== enterpriseId || party.registrationCode !== value.supplier!.registrationCode || party.legalName !== value.supplier!.legalName
      || !party.serviceScopes.includes(value.segment.mode) || !enterprise || enterprise.tenantId !== current.tenantId
      || !["active", "suspended"].includes(enterprise.state) || enterprise.creditCode !== party.registrationCode || enterprise.legalName !== party.legalName)
      return fail("denied", "当前供应商与受托企业关系不符");
    if (!facts.order.acceptedQuote || Boolean(value.projectScope) !== Boolean(facts.order.projectScope)) return fail("state_conflict", "委托缺少原成交合同");
    const plan = facts.order.projectScope ? await source.plans.projects.get("plan", value.planId) : await source.plans.get("plan", value.planId);
    const planVersion = plan && (facts.order.projectScope ? await source.plans.projects.version("plan", plan.id, plan.revision) : await source.plans.version("plan", plan.id, plan.revision));
    if (!plan || plan.tenantId !== current.tenantId || !["confirmed", "superseded"].includes(plan.state) || !planVersion
      || requestFingerprint(planVersion) !== requestFingerprint(plan)
      || requestFingerprint(plan.segments.find(segment => segment.id === value.segmentId) ?? null) !== requestFingerprint(value.segment))
      return fail("state_conflict", "受托范围缺少准确的原计划段");
    if ("projectId" in plan) {
      const scope = facts.order.projectScope;
      if (!scope || plan.projectId !== scope.projectId || value.projectScope?.projectId !== scope.projectId || value.projectScope.scopeId !== scope.scopeId
        || value.projectScope.configurationRevision !== scope.configurationRevision || value.projectScope.scopeRevision !== scope.scopeRevision
        || !plan.flows.some(flow => flow.segmentId === value.segmentId && contractFlowIds(plan, orderId).includes(flow.id)))
        return fail("denied", "受托计划段不属于本合同范围");
    } else if (plan.enterpriseId !== value.enterpriseId || plan.orderId !== orderId) return fail("denied", "委托计划和销售合同不符");
    return { facts, commission: value };
  };
  const assertBasisIn = async (context: CommunicationContext, enterpriseId: string, source: { kind: "order" | "service"; id: string }, anchor: LogisticsAnchor) => {
    assertDelegatedAccess(context);
    const current = await joined(context), result = await commissionIn(current, enterpriseId, source.id, anchor);
    if ((source.kind === "service") !== (result.facts.order.kind === "service")) return fail("denied", "客服来源种类不符");
  };
  const business: NonNullable<CommunicationSources["business"]> = async (context, enterpriseId, customerId, reference) => {
    // 客户及真实卖方继续原业务权威；此分支只接企业自己的受托客服材料。
    if (context.principal.audience !== "operator" || customerId !== null) {
      if (!options.sources.business) return fail("denied", "原客服业务来源未接");
      return options.sources.business(context, enterpriseId, customerId, reference);
    }
    const current = await joined(context), repositories = await logisticsRepositoriesIn(options.logistics, current), order = await repositories.orders.get("order", reference.id);
    if (!order || order.tenantId !== current.tenantId || (reference.kind === "service") !== (order.kind === "service")) return fail("not_found", "原客服合同不可见");
    if (order.enterpriseId === enterpriseId) {
      if (!options.sources.business) return fail("denied", "原销售客服业务来源未接");
      return options.sources.business(context, enterpriseId, customerId, reference);
    }
    assertDelegatedAccess(context);
    for (let offset = 0; offset < 1000; offset += 100) {
      const page = await repositories.plans.page(enterpriseId, { kind: "commission", orderId: order.id, offset, limit: 100 }, "supplier");
      for (const row of page.rows) if (row.kind === "commission") {
        try { await commissionIn(current, enterpriseId, order.id, { kind: "commission", id: row.value.id, revision: row.value.revision }); return; }
        catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; }
      }
      if (offset + 100 >= page.total) break;
    }
    return fail("denied", "当前合同没有可核的本企业受托客服范围");
  };
  return { sources: { ...options.sources, business }, assertBasisIn };
}
