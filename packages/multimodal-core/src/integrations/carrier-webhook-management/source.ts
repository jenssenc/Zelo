/** 普通人类只沿本企业原合同/委托和原MM20消息读取；服务owner和通用自动化管理权均不能替代。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { multimodalNative } from "../../postgres";
import { CommissionSchema, TransportPlanSchema } from "../../transport-plans/contracts";
import { ProjectPlanSchema } from "../../transport-plans/project-contracts";
import { contractFlowIds } from "../../transport-plans/project-rules";
import { communicationEventFields } from "../../communications/events";
import { createCarrierIdentitySource } from "../carrier-sources/identity";
import { createCarrierObjectSource } from "../carrier-sources/objects";
import type { CarrierSourceNative, CarrierSourceOptions } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import type { CarrierWebhookManagementRequest } from "./contracts";
import type { CarrierWebhookManagementOptions, CarrierWebhookOperatorContext } from "./ports";

type Read = <T>(work: () => PromiseLike<T>) => Promise<T>;
export function createCarrierWebhookOperatorSource<Native extends CarrierSourceNative>(options: CarrierWebhookManagementOptions<Native>) {
  const assertEvent = options.communication.assertEvent.bind(options.communication);
  const context = (value: CarrierWebhookOperatorContext<Native>, read: Read) => {
    const { native, principal, access, store } = value;
    const fixed = requestFingerprint({ principal, access }), orders = store.orders, plans = store.transportPlans, directory = store.directory;
    const assert = () => {
      if (!native || "$transaction" in native || value.native !== native || principal.audience !== "operator" || value.tenantId !== principal.tenantId
        || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId || !access.principal
        || requestFingerprint(access.principal) !== requestFingerprint(principal) || access.supervisionRead
        || !access.carrierPermissions.includes("carrier-integrations:read") || !access.planPermissions.includes("plans:read")
        || !access.communicationPermissions.includes("messages:read") || !Object.is(multimodalNative(store), native)
        || value.store !== store || store.orders !== orders || store.transportPlans !== plans || store.directory !== directory
        || requestFingerprint({ principal: value.principal, access: value.access }) !== fixed) return fail("denied", "当前人类Core身份、权限或原仓储变化");
    };
    assert();
    return async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const result = await read(work); assert(); return result; };
  };
  return {
    async baseIn(current: CarrierWebhookOperatorContext<Native>, request: CarrierWebhookManagementRequest, read: Read) {
      const checked = context(current, read), { principal, access, store } = current;
      const sourceOptions: CarrierSourceOptions<Native> = { authentication: options.authentication, async repositoriesIn(value) {
        if (value !== current || !Object.is(multimodalNative(store), current.native)) return fail("denied", "当前人类原仓储未绑定同Native");
        return { native: current.native, tenantId: current.tenantId, orders: store.orders, directory: store.directory };
      } };
      const identity = createCarrierIdentitySource(sourceOptions), objects = createCarrierObjectSource(sourceOptions);
      let enterprise;
      for (const permission of ["carrier-integrations:read", "plans:read", "messages:read"])
        enterprise = (await checked(() => identity.memberIn(current, request.enterpriseId, principal.subjectId, permission))).enterprise;
      if (!enterprise || !(access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === principal.subjectId
        || access.dataScope === "organization" && Boolean(access.organizationId) && enterprise.organizationId === access.organizationId))
        return fail("denied", "原企业不在当前人类Core数据范围");
      const raw = await checked(() => store.transportPlans.get("commission", request.commissionId));
      if (!raw) return fail("not_found", "原委托不存在或不可见");
      const commission = CommissionSchema.parse(raw), version = await checked(() => store.transportPlans.version("commission", commission.id, commission.revision));
      if (commission.id !== request.commissionId || commission.tenantId !== current.tenantId || commission.orderId !== request.contractId
        || !commission.issuedAt || commission.state === "draft" || !version || requestFingerprint(version) !== requestFingerprint(commission))
        return fail("denied", "原委托及准确版本与当前合同不符");
      if (commission.arrangement === "delegated" && (!commission.supplier || commission.supplier.linkedEnterpriseId !== commission.supplierEnterpriseId))
        return fail("denied", "原受托企业关联未核齐");
      if (request.enterpriseId !== commission.enterpriseId && (commission.arrangement !== "delegated"
        || request.enterpriseId !== commission.supplierEnterpriseId || commission.supplier?.linkedEnterpriseId !== request.enterpriseId))
        return fail("denied", "当前人类企业不是原委托的真实任何一方");
      const facts = await checked(() => objects.orderIn(current, commission.enterpriseId, request.contractId)), order = facts.order;
      if (Boolean(commission.projectScope) !== Boolean(order.projectScope) || commission.projectScope
        && (commission.projectScope.projectId !== order.projectScope?.projectId || commission.projectScope.scopeId !== order.projectScope?.scopeId
          || commission.projectScope.configurationRevision !== order.projectScope?.configurationRevision || commission.projectScope.scopeRevision !== order.projectScope?.scopeRevision))
        return fail("denied", "原合同与委托项目范围不符");
      if (commission.projectScope) {
        const rawPlan = await checked(() => store.transportPlans.projects.get("plan", commission.planId));
        if (!rawPlan) return fail("state_conflict", "原项目计划来源缺失");
        const plan = ProjectPlanSchema.parse(rawPlan), saved = await checked(() => store.transportPlans.projects.version("plan", plan.id, plan.revision));
        if (plan.tenantId !== current.tenantId || plan.projectId !== commission.projectScope.projectId || !["confirmed", "superseded"].includes(plan.state)
          || !saved || requestFingerprint(saved) !== requestFingerprint(plan)
          || requestFingerprint(plan.segments.find(value => value.id === commission.segmentId)) !== requestFingerprint(commission.segment)
          || !plan.flows.some(value => value.segmentId === commission.segmentId && contractFlowIds(plan, order.id).includes(value.id)))
          return fail("denied", "原项目计划及运输段未覆盖此合同委托");
      } else {
        const rawPlan = await checked(() => store.transportPlans.get("plan", commission.planId));
        if (!rawPlan) return fail("state_conflict", "原合同计划来源缺失");
        const plan = TransportPlanSchema.parse(rawPlan), saved = await checked(() => store.transportPlans.version("plan", plan.id, plan.revision));
        if (plan.tenantId !== current.tenantId || plan.enterpriseId !== commission.enterpriseId || plan.orderId !== order.id
          || !["confirmed", "superseded"].includes(plan.state) || !saved || requestFingerprint(saved) !== requestFingerprint(plan)
          || requestFingerprint(plan.segments.find(value => value.id === commission.segmentId)) !== requestFingerprint(commission.segment))
          return fail("denied", "原计划及运输段与本委托不符");
      }
      return { commission, order, enterprise };
    },
    async fieldsIn(current: CarrierWebhookOperatorContext<Native>, request: CarrierWebhookManagementRequest, event: CoreEventEnvelope, read: Read) {
      const checked = context(current, read);
      if (event.coreId !== "multimodal" || event.tenantId !== current.tenantId || event.type !== "commission.issued" || event.version !== 1
        || event.object.coreId !== "multimodal" || event.object.tenantId !== current.tenantId || event.object.objectType !== "commission"
        || event.object.objectId !== request.commissionId || event.payload.orderId !== request.contractId)
        return fail("denied", "原事件不属于当前人类获权委托");
      await checked(() => assertEvent(current, event));
      const fields = communicationEventFields("commission_issued");
      if (request.fields.some(field => !fields.includes(field))) return fail("denied", "当前人类不能读取所选原事件字段");
      return fields;
    }
  };
}
