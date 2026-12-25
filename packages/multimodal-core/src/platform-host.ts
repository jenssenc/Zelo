export { bindMultimodalPlatformFacts, type MultimodalPlatformFact, type MultimodalPlatformFacts } from "./platform-facts";
import { readMultimodalPlatformFact } from "./platform-facts";
import { planEtaAuditProjection } from "./optimization/eta-ports";
import { optimizationAuditProjection } from "./optimization/ports";
import { policyAuditProjection } from "./optimization/policy-ports";
import { policyInterventionAuditProjection } from "./optimization/policy-intervention-postgres";
import { forecastAuditProjection } from "./optimization/forecast-ports";
import { routeSearchAuditProjection } from "./optimization/route-ports";
import { routePlanAuditProjection } from "./optimization/route-plan-ports";
import { routePreferenceAuditProjection } from "./optimization/route-preference-ports";
import { isPlanEtaOperationReceipt, isOptimizationOperationReceipt, isPolicyOperationReceipt, isPolicyInterventionOperationReceipt, isCapacityForecastOperationReceipt, isRouteSearchOperationReceipt, isRoutePlanOperationReceipt, isRoutePreferenceOperationReceipt, isRefundChangeApprovalOperationReceipt, isProcurementReceivableOperationReceipt, isAdditionalChargeOperationReceipt, isDirectCostBasisOperationReceipt, isRefundFollowupOperationReceipt, isRevenueStageApprovalOperationReceipt } from "./service";
/** 原Auth/ALS、主体锁、Core授权/绑定的正式消费。政府开通只写本Core关系，不创建公共账号或授予平台角色。 */
import { serviceAudit, type ServiceIdentityHttpApplication } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { PublicAccountTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { createTransportDraftReceiptSource, type TransportDraftReceiptReadScope } from "./ai/transport/draft-receipts";
import { createOperatorTransportNativeSource } from "./operator-transport-native";
import { CustomerTransportQuery } from "./orders/customer-transport/contracts";
import { createCustomerProjectExplanationSource } from "./orders/customer-transport/project-explain-source";
import type { CustomerTransportTrackingFocus } from "./orders/customer-transport/task-contracts";
import { assertCustomerTrackingFocusIn, readCustomerTaskTrackingIn } from "./orders/customer-transport/task-tracking";
import { connectMultimodalFileHost, type MultimodalFileHost } from "./attachment-platform";
export { createMultimodalFileHost } from "./attachment-platform";
import { platformOperationsAuthority } from "./operations-sources";
import { CARRIER_PERMISSIONS } from "./integrations/carriers/contracts";
import { createCarrierOutboundResultReader } from "./integrations/carrier-outbound-results/reader";
import { createCarrierOutboundRetention } from "./integrations/carrier-outbound-retention";
import { composeCarrierWebhookHost } from "./carrier-webhooks-host";
import type { CarrierSourceOptions } from "./integrations/carrier-sources/ports";
import type { TenantIntegrationService } from "@rental-os/platform-server/tenant-integration";
import type { TenantIntegrationTransaction } from "@rental-os/platform-server/integration-store";
import { PAYMENT_INTEGRATION_PERMISSIONS } from "./integrations/payments/contracts";
import { merchantVerificationAuditProjection } from "./integrations/merchant-verification/postgres";
import { isRefundApplicationOperationReceipt } from "./settlements/refund-applications/operations";
import { refundApplicationAuditProjection } from "./settlements/refund-applications/receipts";
import { statementDisputeAuditProjection } from "./settlements/statement-disputes/operations";
import type { PrepaidFinalBasisHost } from "./settlements/prepaid-balances/services";
export type { PrepaidFinalBasisHost } from "./settlements/prepaid-balances/services";
import { isCoreVersionSupported, type CoreManifest, type CoreScopeRequest } from "@rental-os/core-contracts";
import { ForbiddenException } from "@nestjs/common";
import type { CoreDeploymentAvailability } from "@rental-os/core-host";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import { PlatformCoreAccess, type PlatformCoreBusinessAudit, type PlatformCoreTransaction,
  type PlatformCoreUsers, type PlatformCoreTermPolicy } from "@rental-os/platform-core-host";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { PlatformClientPrincipalAuthority } from "@rental-os/platform-server/client-auth";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import type { SystemUserRow, TenantAppearanceProfile } from "@rental-os/platform-contracts";
import { MULTIMODAL_CORE_ID, MULTIMODAL_DATA_READABLE, MultimodalError, type Permission } from "./contracts";
import { OPTIMIZATION_PERMISSIONS } from "./optimization/contracts";
import { POLICY_PERMISSIONS } from "./optimization/policy-contracts";
import { createEnterpriseAccountHost } from "./employee-applications/host";
export { createEnterpriseAccountHost };
import { customerEvaluationAuditProjection } from "./communications/customer/evaluation-postgres";
import { customerAvailable } from "./portal/account-applications/customer-accounts";
import { createPostgresMultimodalExecution, createPostgresMultimodalRepository, multimodalNative, withMultimodalNative, lockMultimodalTenant, type MultimodalSqlTransaction } from "./postgres";
import { MultimodalService, isOperationsCaseReceipt, isSupportDraftOperationReceipt, isPublishingOperationReceipt, isWaybillOperationReceipt, isHandoverOperationReceipt, isPortalOperationReceipt, isContainerOperationReceipt, isPrepaidOperationReceipt, isStatementDisputeOperationReceipt, isClaimAccountingOperationReceipt, isTransportEventDraftOperationReceipt, isCarrierConnectionScopeOperationReceipt, isInvoiceRequestSplitOperationReceipt, type MultimodalAccess } from "./service";
import { transportEventDraftAuditProjection } from "./waybills/event-drafts/postgres";
import { createMultimodalServer } from "./server";
import { PUBLISHING_PERMISSIONS } from "./communications/publishing/contracts";
import { confirmPublishingEvent, readPublishingEvent } from "./communications/publishing/events";
import { PORTAL_PERMISSIONS } from "./portal/contracts";
import { portalAuditProjection, type PortalReadContext } from "./portal/ports";
import { consumeRateLimitBucket, PLATFORM_API_RATE_LIMIT_TABLE } from "@rental-os/platform-server/public-rate-limit";
import { FileContentReader, readStoredFileAsset } from "@rental-os/platform-server/files";
import { publishedWebsiteIn } from "./portal/channel";
import { MULTIMODAL_PORTAL_MEDIA_HTTP, readPublicTrackingIn, readWebsiteContentIn, type WebsiteContentRead } from "./portal/http";
import { createPortalEventSource } from "./portal-communications";
import { PROFILE_PERMISSIONS } from "./customer-profile/contracts";
import { profileAuditProjection } from "./customer-profile/ports";
import { profileAccountFromUser } from "./profile-sources";
import { readMultimodalRemoval } from "./data";
import { TRANSPORT_PERMISSIONS } from "./transport-resources/contracts";
import { transportAuditProjection } from "./transport-resources/ports";
import { BILLING_PERMISSIONS } from "./billing/contracts";
import { billingAuditProjection } from "./billing/receipts";
import { RESOURCE_SAFETY_PERMISSIONS } from "./resource-safety/contracts";
import { safetyAuditProjection } from "./resource-safety/ports";
import { COMMUNICATION_PERMISSIONS } from "./communications/contracts";
import { communicationAuditProjection } from "./communications/ports";
import { supportReplyDraftAuditProjection } from "./communications/support-drafts/ports";
import { smsAuditProjection } from "./communications/delivery/ports";
import type { SmsDeliveryHost } from "./communications/delivery/services";
export type { SmsDeliveryHost, SmsDeliveryHostSources } from "./communications/delivery/services";
import { isSmsOperationReceipt } from "./service";
import { isKnowledgeBindingOperationReceipt } from "./service";
import { knowledgeBindingAuditProjection } from "./knowledge-bindings/operations";
import type { KnowledgeBindingHost } from "./knowledge-bindings/host";
export type { KnowledgeBindingHost } from "./knowledge-bindings/host";
import { createMultimodalCommunicationCatalog, createMultimodalCommunicationPlatform } from "./communications/platform";
import { createInvoiceSplitEventSource, createInvoiceSplitFamilyReadPort } from "./invoice-split-communications";
import { createInvoiceSplitCommunicationAfterSplitIn } from "./subdomains/invoice-split-communications";
import { createReportJobNativeSource, createReportCoreContext } from "./report-jobs-host";
import { createReportJobAccess } from "./communications/report-jobs/access";
import { createReportJobAuthority } from "./communications/report-jobs/platform";
import { createReportRuleCommands } from "./communications/report-jobs/rule-commands";
import { createReportJobsServices, REPORT_JOBS_AUTOMATION_ACTIONS } from "./communications/report-jobs/module";
import { REPORT_SUBSCRIPTION_ACTION } from "./communications/report-jobs/plan";
import { createPortalSchedulingHost } from "./portal-scheduling-host";
import { PORTAL_SCHEDULED_PUBLISHING_ACTIONS } from "./portal/scheduled-publishing/module";
import { BENEFITS_PERMISSIONS } from "./benefits/contracts";
import { benefitsAuditProjection } from "./benefits/receipts";
import { ORDER_PERMISSIONS } from "./orders/contracts";
import { ordersAuditProjection } from "./orders/ports";
import { createOrderEventSource } from "./order-communications";
import { PLAN_PERMISSIONS } from "./transport-plans/contracts";
import { plansAuditProjection } from "./transport-plans/ports";
import { createPlanEventSource } from "./plan-communications";
import { WAYBILL_PERMISSIONS } from "./waybills/contracts";
import { waybillAuditProjection } from "./waybills/ports";
import { createWaybillEventSource } from "./waybill-communications";
import { createProjectEventSource } from "./project-communications";
import { createRoutePlanEventSource } from "./route-plan-communications";
import { isProjectPlansOperationReceipt } from "./service";
import { projectPlansAuditProjection } from "./transport-plans/project-ports";
import { HANDOVERS_PERMISSIONS } from "./handovers/contracts";
import { handoversAuditProjection } from "./handovers/ports";
import { createHandoverEventSource } from "./handover-communications";
import { EXCEPTION_PERMISSIONS } from "./exceptions/contracts";
import { exceptionsAuditProjection } from "./exceptions/ports";
import { isExceptionOperationReceipt } from "./service";
import { createExceptionEventSource, isExceptionEventKind } from "./exception-communications";
import { createContainerEventSource } from "./container-communications";
import { containersAuditProjection } from "./handovers/containers/ports";
import { SETTLEMENT_PERMISSIONS } from "./settlements/contracts";
import { settlementAuditProjection } from "./settlements/receipts";
import { INVOICE_PERMISSIONS } from "./invoices/contracts";
import { invoiceAuditProjection } from "./invoices/receipts";
import { REPORTING_PERMISSIONS } from "./reporting/contracts";
import { reportingAuditProjection } from "./reporting/receipts";
import { createSupervisionEventSource } from "./reporting/supervision-events";
import { operationsCaseDraftAuditProjection } from "./reporting/operations-cases/receipts";
import { createCoreAutomationDelegation, type CoreAutomationDelegation, type AutomationEventHandoff, type AutomationIdentityReader } from "@rental-os/platform-server/automation";
export { combineMultimodalAutomation } from "./communications/platform";

const directoryPermissions: Permission[] = ["parties:read", "parties:manage", "qualifications:read", "qualifications:manage",
  "accounts:read", "accounts:manage", "customer-members:read", "customer-members:manage"];
const permitted = (user: SystemUserRow, permission: string) => hasEffectivePermission(user.permissions, `${MULTIMODAL_CORE_ID}:${permission}`);
const clientPermissions: readonly Permission[] = ["portal:self", ...PROFILE_PERMISSIONS, "orders:self", "waybills:self", "benefits:self", "settlements:self", "invoices:self", "messages:read", "messages:manage", "support:read", "support:create"];
function projectUser(user: SystemUserRow, audience: "operator" | "client" = "operator"): MultimodalAccess {
  if (audience === "client") return { tenantId: user.tenantId, userId: user.id, organizationId: null, dataScope: "own",
    carrierPermissions: [], paymentIntegrationPermissions: [], publishingPermissions: [],
    portalPermissions: permitted(user, "portal:self") ? ["portal:self"] : [],
    profilePermissions: PROFILE_PERMISSIONS.filter(permission => permitted(user, permission)), profileAccount: profileAccountFromUser(user),
    globalRead: false, supervisionRead: false, operationsRead: false, operationsPermissions: [], enterpriseRead: false, membersRead: false, directoryPermissions: [],
    settlementPermissions: permitted(user, "settlements:self") ? ["settlements:self"] : [],
    invoicePermissions: permitted(user, "invoices:self") ? ["invoices:self"] : [], reportingPermissions: [],
    transportPermissions: [], billingPermissions: [], resourceSafetyPermissions: [], planPermissions: [], handoverPermissions: [], exceptionPermissions: [], optimizationPermissions: [], policyPermissions: [],
    communicationPermissions: COMMUNICATION_PERMISSIONS.filter(permission => clientPermissions.includes(permission) && permitted(user, permission)),
    benefitsPermissions: permitted(user, "benefits:self") ? ["benefits:self"] : [],
    orderPermissions: permitted(user, "orders:self") ? ["orders:self"] : [],
    waybillPermissions: permitted(user, "waybills:self") ? ["waybills:self"] : [] };
  return { tenantId: user.tenantId, userId: user.id, organizationId: user.organizationId ?? null,
    carrierPermissions: CARRIER_PERMISSIONS.filter(permission => permitted(user, permission)),
    paymentIntegrationPermissions: PAYMENT_INTEGRATION_PERMISSIONS.filter(permission => permitted(user, permission)),
    publishingPermissions: PUBLISHING_PERMISSIONS.filter(permission => permitted(user, permission)),
    portalPermissions: PORTAL_PERMISSIONS.filter(permission => permission !== "portal:self" && permitted(user, permission)),
    profilePermissions: PROFILE_PERMISSIONS.filter(permission => permission.startsWith("addresses:") && permitted(user, permission)),
    dataScope: user.dataScope as "all" | "organization" | "own",
    globalRead: user.dataScope === "all" && (permitted(user, "supervision:read") || permitted(user, "onboarding:review") || permitted(user, "onboarding:activate") || permitted(user, "onboarding:suspend")),
    supervisionRead: user.dataScope === "all" && permitted(user, "supervision:read"),
    admissionRead: user.dataScope === "all" && (permitted(user, "onboarding:review") || permitted(user, "onboarding:activate") || permitted(user, "onboarding:suspend")),
    operationsRead: user.dataScope === "all" && permitted(user, "platform-operations:read"),
    operationsPermissions: permitted(user, "platform-operations:read") ? ["platform-operations:read"] : [],
    directoryPermissions: directoryPermissions.filter(permission => permitted(user, permission)),
    transportPermissions: TRANSPORT_PERMISSIONS.filter(permission => permitted(user, permission)),
    settlementPermissions: SETTLEMENT_PERMISSIONS.filter(permission => permitted(user, permission)),
    invoicePermissions: INVOICE_PERMISSIONS.filter(permission => permitted(user, permission)),
    reportingPermissions: REPORTING_PERMISSIONS.filter(permission => permitted(user, permission)),
    billingPermissions: BILLING_PERMISSIONS.filter(permission => permitted(user, permission)),
    resourceSafetyPermissions: RESOURCE_SAFETY_PERMISSIONS.filter(permission => permitted(user, permission)),
    communicationPermissions: COMMUNICATION_PERMISSIONS.filter(permission => permitted(user, permission)),
    benefitsPermissions: BENEFITS_PERMISSIONS.filter(permission => permitted(user, permission)),
    orderPermissions: ORDER_PERMISSIONS.filter(permission => permitted(user, permission)),
    planPermissions: PLAN_PERMISSIONS.filter(permission => permitted(user, permission)),
    handoverPermissions: HANDOVERS_PERMISSIONS.filter(permission => permitted(user, permission)),
    exceptionPermissions: EXCEPTION_PERMISSIONS.filter(permission => permitted(user, permission)),
    optimizationPermissions: OPTIMIZATION_PERMISSIONS.filter(permission => permitted(user, permission)),
    policyPermissions: POLICY_PERMISSIONS.filter(permission => permitted(user, permission)),
    waybillPermissions: WAYBILL_PERMISSIONS.filter(permission => permitted(user, permission)),
    enterpriseRead: permitted(user, "enterprise:read"), membersRead: permitted(user, "members:read") };
}
function requireTenantScope(user: SystemUserRow) {
  const identity = getRequestIdentity();
  // 市级平台按tenant绑定；不能把来自另一Core的空间/地点限制静默提升为全平台。
  if (user.isSaasAdmin || identity?.workspaceId || identity?.staffApi || identity?.locationScope?.mode === "selected"
    || user.locationScope?.mode === "selected" || user.dataScope === "store"
    || user.dataScope === "organization" && !user.organizationId)
    throw new MultimodalError("denied", "当前身份范围不能进入市级多式联运业务");
}
export type MultimodalServiceIdentityHost<Tx extends PlatformCoreTransaction> = Pick<ServiceIdentityHttpApplication<Tx>, "registered" | "management">;
export function composeMultimodalPlatformHost<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx> & Pick<Tx, "$queryRaw">; users: PlatformCoreUsers<Tx>;
  audit: PlatformCoreBusinessAudit<Tx>; term: PlatformCoreTermPolicy<Tx>; deployment: CoreDeploymentAvailability;
  deploymentForTransaction: (transaction: Tx) => CoreDeploymentAvailability;
  /** 仅租户对外品牌，使用读取官网渠道的原事务。 */
  websiteAppearanceIn?: (tx: Tx, tenantId: string) => Promise<Pick<TenantAppearanceProfile, "brandName" | "brandLogoUrl" | "faviconUrl" | "themeColor">>;
  /** 读取本宿主唯一公共服务身份实例的路由及原租约；缺省不开放连接启用或结果读取。 */
  serviceIdentityHttp?: () => MultimodalServiceIdentityHost<Tx>;
  integrations?: { service: Pick<TenantIntegrationService, "assertEnabledInTransaction">; transaction(tx: Tx): TenantIntegrationTransaction; reader?: import("@rental-os/platform-server/integration-store").TenantIntegrationReadPort<Tx> };
  communications?: { manifest: CoreManifest; handoff(): Pick<AutomationEventHandoff<Tx>, "append"> };
  accounts?: import("./service").MultimodalBusinessHost["accounts"];
  files?: MultimodalFileHost;
  prepaid?: PrepaidFinalBasisHost;
  sms?: SmsDeliveryHost;
  knowledge?: KnowledgeBindingHost;
}) {
  const principals = new PlatformPrincipalAuthority<Tx>(input.users);
  const clientPrincipals = new PlatformClientPrincipalAuthority<Tx>(input.users);
  const httpPrincipals = { current: () => getRequestIdentity()?.audience === "client" ? clientPrincipals.current() : principals.current() };
  const access = new PlatformCoreAccess(input.term, input.deployment, input.deploymentForTransaction);
  let communicationPlatform: ReturnType<typeof createMultimodalCommunicationPlatform<Tx>> | undefined;
  const reportNativeSource = createReportJobNativeSource(input.database);
  const communicationCatalog = input.communications ? createMultimodalCommunicationCatalog(input.communications.manifest,
    [...REPORT_JOBS_AUTOMATION_ACTIONS, ...PORTAL_SCHEDULED_PUBLISHING_ACTIONS]) : undefined;
  const identities: AutomationIdentityReader<Tx> = {
    findUserById: (id, native) => input.users.findUserById(id, native),
    findUserByIdInPostgresTransaction: (id, native) => input.users.findUserById(id, native)
  };
  const executionAuthority: Parameters<typeof createPostgresMultimodalExecution<Tx>>[1] = {
    auditBusiness: (tx, event) => input.audit.recordCoreBusinessReceipt(tx, event),
    async authorize(tx, request) {
      const client = request.principal.audience === "client";
      if (client && (!clientPermissions.includes(request.permission) || request.administratorId))
        throw new MultimodalError("denied", "客户入口不授予企业经营或账号管理权限");
      const lease = await (client ? clientPrincipals : principals).lock(tx, request.principal, request.principal.tenantId, request.administratorId, request.enablingMember !== false);
      let administratorScope: { dataScope: "all" | "organization" | "own"; organizationId: string | null } | undefined;
      const authorize = async () => {
        const user = await lease.revalidate(); requireTenantScope(user);
        const carrier = request.permission.startsWith("carrier-integrations:"), paymentIntegration = request.permission.startsWith("payment-integrations:"), publishing = request.permission.startsWith("notifications:"), portal = request.permission.startsWith("portal"), profile = request.permission.startsWith("addresses:") || request.permission.startsWith("profile:"),
          transport = request.permission.startsWith("transport"), billing = request.permission.startsWith("billing:"), safety = request.permission.startsWith("resource-safety:"),
          communication = request.permission.startsWith("messages:") || request.permission.startsWith("support:"), benefits = request.permission.startsWith("benefits:"),
          orders = request.permission.startsWith("orders:") || request.permission.startsWith("inquiries:"),
          plans = request.permission.startsWith("plans:") || request.permission.startsWith("commissions:"), waybills = request.permission.startsWith("waybills:"),
          settlements = request.permission.startsWith("settlements:"), invoices = request.permission.startsWith("invoices:"), reporting = request.permission.startsWith("reporting:"), handovers = request.permission.startsWith("handovers:"), exceptions = request.permission.startsWith("exceptions:"), optimization = request.permission.startsWith("optimization:"), operations = request.permission === "platform-operations:read";
        if (!permitted(user, request.permission)
          || carrier && !permitted(user, "carrier-integrations:read")
          || paymentIntegration && !permitted(user, "payment-integrations:read")
          || publishing && !permitted(user, "notifications:read")
          || portal && !client && !permitted(user, "portal:read")
          || profile && (!client && request.permission.startsWith("profile:") || !permitted(user, request.permission.startsWith("addresses:") ? "addresses:read" : "profile:read"))
          || communication && !permitted(user, request.permission.startsWith("messages:") ? "messages:read" : "support:read")
          || !client && (transport && !permitted(user, "transport:read") || billing && !permitted(user, "billing:read")
          || safety && !permitted(user, "resource-safety:read")
          || benefits && !permitted(user, "benefits:read")
          || orders && request.permission.startsWith("orders:") && !permitted(user, "orders:read")
          || plans && !permitted(user, "plans:read")
          || waybills && request.principal.audience === "operator" && !permitted(user, "waybills:read")
          || settlements && !permitted(user, "settlements:read") || invoices && !permitted(user, "invoices:read") || reporting && !permitted(user, "reporting:read")
          || handovers && !permitted(user, "handovers:read") || exceptions && !permitted(user, "exceptions:read")
          || optimization && !permitted(user, "optimization:read")
          || operations && user.dataScope !== "all"
          || !carrier && !paymentIntegration && !operations && !publishing && !portal && !profile && !handovers && !exceptions && !optimization && !settlements && !invoices && !reporting && !transport && !billing && !safety && !communication && !benefits && !orders && !plans && !waybills && request.permission !== "operations:read" && !permitted(user, "enterprise:read")))
          throw new MultimodalError("denied", "缺少当前多式联运业务权限");
        if (directoryPermissions.includes(request.permission) && request.permission.endsWith(":manage")
          && !permitted(user, request.permission.replace(":manage", ":read"))) throw new MultimodalError("denied", "办理前须具备当前资料读取权限");
        if (request.permission === "members:manage" && !permitted(user, "members:read"))
          throw new MultimodalError("denied", "成员管理须同时具备当前成员读取权限");
        if ((request.permission.startsWith("onboarding:") || request.permission.startsWith("transport-public:") || request.permission === "inquiries:assign") && user.dataScope !== "all")
          throw new MultimodalError("denied", "政府开通须具有完整市级平台范围");
        if (request.purpose === "business") {
          await access.requireMember(tx, user, MULTIMODAL_CORE_ID);
          await access.requireBusinessAdmission(tx, MULTIMODAL_CORE_ID);
          if (request.startsNewBusiness) await access.requireNewBusiness(tx, user.tenantId);
        }
        const binding = await access.binding(tx, { coreId: MULTIMODAL_CORE_ID, tenantId: user.tenantId });
        if (!binding || !isCoreVersionSupported(binding.dataVersion, MULTIMODAL_DATA_READABLE))
          throw new MultimodalError("denied", "尚未完成多式联运业务绑定或数据版本不兼容");
        if (request.administratorId && request.enablingMember !== false) {
          const target = await input.users.findUserById(request.administratorId, tx);
          if (!target || !target.isActive || target.isSaasAdmin || target.tenantId !== user.tenantId || target.mustChangePassword)
            throw new MultimodalError("denied", "原账号尚未完成启用、改密及租户归属核对");
          if (request.targetAudience !== "client") {
          if (!permitted(target, "enterprise:read") || target.dataScope === "store" || target.locationScope?.mode === "selected"
            || target.dataScope === "organization" && !target.organizationId)
            throw new MultimodalError("denied", "原账号尚未具有可用的企业读取权限及数据范围");
          const currentScope = { dataScope: target.dataScope, organizationId: target.organizationId ?? null };
          if (administratorScope && JSON.stringify(administratorScope) !== JSON.stringify(currentScope))
            throw new MultimodalError("denied", "目标账号的数据范围已变化，请重新核对");
          administratorScope = currentScope;
          await access.requireMember(tx, target, MULTIMODAL_CORE_ID);
          } else {
            if (target.dataScope === "store" || target.locationScope?.mode === "selected"
              || target.dataScope === "organization" && !target.organizationId || !clientPermissions.some(permission => permitted(target, permission)))
              throw new MultimodalError("denied", "原客户账号尚未具有可用的客户权限及数据范围");
            await access.requireMember(tx, target, MULTIMODAL_CORE_ID);
          }
        }
        await lease.revalidate(); return user;
      };
      const user = await authorize();
      return { ...projectUser(user, client ? "client" : "operator"),
        ...(!client && request.permission === "reporting:supervision-note" && permitted(user, "supervision:read") && user.dataScope === "all"
          ? { supervisionSigner: { name: user.displayName, organizationName: user.organizationId ? user.organizationName ?? null : null } } : {}),
        customerAvailable: async id => customerAvailable(user.tenantId, id, await input.users.findUserById(id, tx),
          target => clientPermissions.some(permission => permitted(target, permission)), async target => {
            await access.requireMember(tx, target, MULTIMODAL_CORE_ID);
            return true;
          }),
        authorizedAdministratorId: request.administratorId, administratorScope, revalidate: async () => { await authorize(); } };
    },
    publishingEvent: async (tx, event) => { if (!communicationPlatform) throw new MultimodalError("state_conflict", "原发布消息交接未装配"); await communicationPlatform.appendPublishing(tx, event); },
    event: async (tx, event) => { if (!communicationPlatform) throw new MultimodalError("state_conflict", "原通知事件交接尚未装配，业务未提交"); await communicationPlatform.append(tx, event); },
    audit: async (tx, receipt) => {
      if (isPlanEtaOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, planEtaAuditProjection(receipt));
      if (isOptimizationOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, optimizationAuditProjection(receipt));
      if (isPolicyOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, policyAuditProjection(receipt));
      if (isPolicyInterventionOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, policyInterventionAuditProjection(receipt));
      if (isCapacityForecastOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, forecastAuditProjection(receipt));
      if (isRouteSearchOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, { ...routeSearchAuditProjection(receipt), state: receipt.action });
      if (isRoutePlanOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, { ...routePlanAuditProjection(receipt), state: receipt.action });
      if (isRoutePreferenceOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, { ...routePreferenceAuditProjection(receipt), state: receipt.action });
      if ("domain" in receipt && receipt.domain === "quote_negotiation") return input.audit.recordCoreBusinessReceipt(tx, {
        coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
        fingerprint: receipt.fingerprint, targetType: "multimodal-quote-negotiation", targetId: receipt.negotiationId,
        revision: receipt.revision, state: receipt.action === "request" ? "requested" : "responded"
      });
      if (isProcurementReceivableOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, {
        coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
        fingerprint: receipt.fingerprint, targetType: "multimodal-procurement-receivable", targetId: receipt.value.id,
        revision: receipt.value.version, state: "confirmed"
      });
      if (isAdditionalChargeOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, {
        coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
        fingerprint: receipt.fingerprint, targetType: "multimodal-additional-charge", targetId: receipt.value.id,
        revision: receipt.value.version, state: "confirmed"
      });
      if (isRefundChangeApprovalOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, {
        coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
        fingerprint: receipt.fingerprint, targetType: "multimodal-refund-change-approval", targetId: receipt.value.id,
        revision: 1, state: "confirmed"
      });
      if (isRevenueStageApprovalOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, {
        coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
        fingerprint: receipt.fingerprint, targetType: "multimodal-revenue-stage-approval", targetId: receipt.value.id,
        revision: receipt.value.revision, state: "confirmed"
      });
      if (isRefundFollowupOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, {
        coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
        fingerprint: receipt.fingerprint, targetType: "multimodal-refund-followup", targetId: receipt.value.id,
        revision: 1, state: "confirmed"
      });
      if (isDirectCostBasisOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, {
        coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
        fingerprint: receipt.fingerprint, targetType: "multimodal-direct-cost-basis", targetId: receipt.value.id,
        revision: receipt.value.version, state: "confirmed"
      });
      if (isInvoiceRequestSplitOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, {
        coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
        fingerprint: receipt.fingerprint, targetType: "multimodal-invoice-request-split", targetId: receipt.parentRequestId,
        revision: receipt.parent.revision, state: receipt.parent.state
      });
      if (isCarrierConnectionScopeOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, {
        coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
        fingerprint: receipt.fingerprint, targetType: "multimodal-carrier-connection-scope", targetId: receipt.connectionId,
        revision: receipt.revision, state: receipt.state
      });
      if (isTransportEventDraftOperationReceipt(receipt)) {
        const { objectId, revision, state } = transportEventDraftAuditProjection(receipt);
        return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId,
          userId: receipt.actorId, operationId: receipt.operationId, fingerprint: receipt.fingerprint,
          targetType: "multimodal-transport-event-draft", targetId: objectId, revision, state });
      }
      if (isClaimAccountingOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, {
        coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId,
        operationId: receipt.operationId, fingerprint: receipt.fingerprint,
        targetType: "multimodal-claim-accounting", targetId: receipt.value.id,
        revision: receipt.value.version, state: "confirmed"
      });
      if ("actor" in receipt) {
        if (receipt.actor.kind === "service") return serviceAudit(tx, receipt.tenantId, null, "core.multimodal.carrier", receipt.actor.id, {
          serviceId: receipt.actor.id, credentialId: receipt.actor.credentialId, operationId: receipt.operationId, fingerprint: receipt.fingerprint,
          connectionId: receipt.connectionId, targetType: receipt.record.kind, targetId: receipt.record.id, revision: receipt.record.revision, state: receipt.record.state });
        return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actor.id,
          operationId: receipt.operationId, fingerprint: receipt.fingerprint, targetType: `multimodal-carrier-${receipt.record.kind}`, targetId: receipt.record.id, revision: receipt.record.revision, state: receipt.record.state });
      }
      if ("bindingId" in receipt) return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID, tenantId: receipt.tenantId, userId: receipt.actorId,
        operationId: receipt.operationId, fingerprint: receipt.fingerprint, targetType: "multimodal-payment-merchant", targetId: receipt.bindingId, revision: receipt.revision, state: receipt.action });
      if ("verificationReference" in receipt) return input.audit.recordCoreBusinessReceipt(tx, merchantVerificationAuditProjection(receipt));
      if (isRefundApplicationOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID,
        tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId, fingerprint: receipt.fingerprint,
        ...refundApplicationAuditProjection(receipt) });
      if (isOperationsCaseReceipt(receipt)) {
        const { actorId, fingerprint, ...draftReceipt } = receipt;
        return input.audit.recordCoreBusinessReceipt(tx, {
          coreId: MULTIMODAL_CORE_ID, tenantId: draftReceipt.enterprise.tenantId, userId: actorId,
          operationId: draftReceipt.operationId, fingerprint, ...operationsCaseDraftAuditProjection(draftReceipt)
        });
      }
      if (isSupportDraftOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, supportReplyDraftAuditProjection(receipt));
      if (isStatementDisputeOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID,
        tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId, fingerprint: receipt.fingerprint,
        ...statementDisputeAuditProjection(receipt) });
      if (isKnowledgeBindingOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, knowledgeBindingAuditProjection(receipt));
      if (isSmsOperationReceipt(receipt)) {
        // prepare含多个独立投递版本；逐条审计原ID和真实修订，不给事件批次编造一个修订号。
        const projection = smsAuditProjection(receipt);
        for (const delivery of receipt.communications.deliveries)
          await input.audit.recordCoreBusinessReceipt(tx, { ...projection, targetId: delivery.id, revision: delivery.revision });
        return;
      }
      if (isPublishingOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, communicationAuditProjection(receipt));
      if (isPortalOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, portalAuditProjection(receipt));
      if ("profile" in receipt) return input.audit.recordCoreBusinessReceipt(tx, profileAuditProjection(receipt));
      if (isExceptionOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, exceptionsAuditProjection(receipt));
      if (isContainerOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, containersAuditProjection(receipt));
      if (isHandoverOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, handoversAuditProjection(receipt));
      if (isProjectPlansOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, projectPlansAuditProjection(receipt));
      if (isWaybillOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, waybillAuditProjection(receipt));
      if ("records" in receipt) return input.audit.recordCoreBusinessReceipt(tx, "orderId" in receipt ? plansAuditProjection(receipt) : ordersAuditProjection(receipt));
      if ("communications" in receipt) return input.audit.recordCoreBusinessReceipt(tx, communicationAuditProjection(receipt));
      if ("safety" in receipt) return input.audit.recordCoreBusinessReceipt(tx, safetyAuditProjection(receipt));
      if ("record" in receipt) return input.audit.recordCoreBusinessReceipt(tx, transportAuditProjection(receipt));
      if (isPrepaidOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID,
        tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId, fingerprint: receipt.fingerprint,
        targetType: "multimodal-prepaid-carryover", targetId: receipt.prepaid.record.id,
        revision: receipt.prepaid.record.revision, state: receipt.prepaid.record.state });
      const finance = settlementAuditProjection(receipt) ?? invoiceAuditProjection(receipt) ?? reportingAuditProjection(receipt);
      if (finance) return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID, tenantId: receipt.enterprise.tenantId,
        userId: receipt.actorId, operationId: receipt.operationId, fingerprint: receipt.fingerprint, ...finance });
      const benefit = benefitsAuditProjection(receipt);
      if (benefit) return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID, tenantId: receipt.enterprise.tenantId,
        userId: receipt.actorId, operationId: receipt.operationId, fingerprint: receipt.fingerprint, ...benefit });
      const billing = billingAuditProjection(receipt);
      if (billing) return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID,
        tenantId: receipt.enterprise.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
        fingerprint: receipt.fingerprint, ...billing });
      const detail = receipt.party ?? receipt.qualification ?? receipt.account ?? receipt.customerMember ?? receipt.member;
      const targetType = receipt.party ? "party" : receipt.qualification ? "qualification" : receipt.account ? "account"
        : receipt.customerMember ? "customer-member" : receipt.member ? "enterprise-member" : "enterprise";
      return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID, tenantId: receipt.enterprise.tenantId, userId: receipt.actorId,
        targetType: `multimodal-${targetType}`, targetId: detail && "id" in detail ? detail.id : receipt.customerMember
          ? `${receipt.customerMember.partyId}:${receipt.customerMember.userId}` : receipt.member ? `${receipt.enterprise.id}:${receipt.member.userId}` : receipt.enterprise.id,
        operationId: receipt.operationId, revision: detail?.revision ?? receipt.enterprise.revision, fingerprint: receipt.fingerprint,
        state: detail && "state" in detail ? detail.state : detail && "active" in detail ? detail.active ? "member_active" : "member_revoked" : receipt.enterprise.state });
    }
  };
  const execution = createPostgresMultimodalExecution<Tx>(reportNativeSource.database, executionAuthority);
  const resolveAuthorizedBinding = (request: CoreScopeRequest) => input.database.$transaction(async tx => {
    const lease = await (request.principal.audience === "client" ? clientPrincipals : principals).lock(tx, request.principal, request.scope.tenantId);
    requireTenantScope(lease.user);
    if (request.scope.coreId !== MULTIMODAL_CORE_ID || request.scope.container) throw new MultimodalError("denied", "Core范围不符");
    await access.requireMember(tx, lease.user, MULTIMODAL_CORE_ID);
    await access.requireBusinessAdmission(tx, MULTIMODAL_CORE_ID);
    const binding = await access.binding(tx, request.scope); await lease.revalidate(); return binding;
  }, { isolationLevel: "ReadCommitted" });
  const accessForUser = async (tx: Tx, user: SystemUserRow, purpose: "business" | "original_receipt", audience: "operator" | "client" = "operator", permission = "messages:read") => {
      if (!user.isActive || user.isSaasAdmin || user.mustChangePassword || user.dataScope === "store" || user.locationScope?.mode === "selected"
        || user.dataScope === "organization" && !user.organizationId || !permitted(user, permission)) throw new ForbiddenException("当前业务主体不可用");
      if (purpose === "business") { await access.requireMember(tx, user, MULTIMODAL_CORE_ID); await access.requireBusinessAdmission(tx, MULTIMODAL_CORE_ID); }
      const binding = await access.binding(tx, { tenantId: user.tenantId, coreId: MULTIMODAL_CORE_ID });
      if (!binding || !isCoreVersionSupported(binding.dataVersion, MULTIMODAL_DATA_READABLE)) throw new ForbiddenException("当前通知业务绑定不可读");
      return { ...projectUser(user, audience), principal: { tenantId: user.tenantId, subjectId: user.id, audience } };
    };
  const recipientContext = async (tx: Tx, tenantId: string, userId: string, audience: "operator" | "client") => {
    const user = await input.users.findUserById(userId, tx); if (!user || user.tenantId !== tenantId) return undefined;
    try { const current = await accessForUser(tx, user, "business", audience);
      return { store: createPostgresMultimodalRepository(tx, tenantId), access: current, principal: { tenantId, subjectId: userId, audience } }; }
    catch (error) { if (error instanceof ForbiddenException) return undefined; throw error; }
  };
  const withReportContextIn = createReportCoreContext({ identities, accessForUser, original: executionAuthority });
  let reportServices: ReturnType<typeof createReportJobsServices<Tx>> | undefined;
  let reportAccess: ReturnType<typeof createReportJobAccess<Tx>> | undefined;
  let reportDelegation: CoreAutomationDelegation<Tx> | undefined;
  const portalScheduling = communicationCatalog ? createPortalSchedulingHost({ source: reportNativeSource, identities, principals,
    catalog: communicationCatalog, content: () => service.portal.content, accessForUser, original: executionAuthority }) : undefined;
  const assertCarrierBoundIn = async (tx: Tx, tenantId: string) => {
    await access.requireBusinessAdmission(tx, MULTIMODAL_CORE_ID);
    const binding = await access.binding(tx, { tenantId, coreId: MULTIMODAL_CORE_ID });
    if (!binding || !isCoreVersionSupported(binding.dataVersion, MULTIMODAL_DATA_READABLE))
      throw new MultimodalError("denied", "当前服务身份业务绑定不可读");
  };
  const carrierAuthentication: CarrierSourceOptions<Tx>["authentication"] = { async findUserByIdInPostgresTransaction(id, native) {
    const tx = native as Tx, user = await input.users.findUserById(id, tx);
    if (!user) return undefined;
    // 企业成员关系不能代替负责人当前Core成员授权和已安装数据绑定。
    await access.requireMember(tx, user, MULTIMODAL_CORE_ID);
    await assertCarrierBoundIn(tx, user.tenantId);
    return user;
  } };
  const readAppearance = input.websiteAppearanceIn;
  // 组合宿主可能只具备原账号和审计。未提供的人员目录、站点和邀请能力只在使用时拒绝。
  const unavailable = (): never => { throw new MultimodalError("state_conflict", "当前宿主未接入所需的人员或站点服务"); };
  const accounts = input.accounts ?? createEnterpriseAccountHost<Tx>({ users: input.users, audit: input.audit,
    transaction: native => native as Tx,
    personnel: unavailable, invitations: unavailable, management: unavailable, memberAssignment: unavailable,
    roleId: unavailable, auditSiteIn: unavailable });
  const service: MultimodalService = new MultimodalService(execution, undefined, {
    assignee: (context, enterpriseId, userId) => withMultimodalNative(context.store as import("./service").MultimodalRepository, async native => {
      const tx = native as Tx, user = await input.users.findUserById(userId, tx);
      if (!user || user.tenantId !== context.access.tenantId) throw new MultimodalError("denied", "目标客服账号不可用");
      let current: MultimodalAccess;
      try { current = await accessForUser(tx, user, "business", "operator", "support:manage"); }
      catch (error) { if (error instanceof ForbiddenException) throw new MultimodalError("denied", "目标客服当前授权不可用"); throw error; }
      if (!current.communicationPermissions.includes("support:read") || current.supervisionRead && (enterpriseId !== null || !current.operationsRead))
        throw new MultimodalError("denied", "目标账号没有当前责任范围的客服办理权");
      if (enterpriseId) {
        const enterprise = await context.store.find(enterpriseId), member = (await context.store.members(enterpriseId)).find(row => row.active && row.userId === userId);
        const scoped = current.dataScope === "all" || current.dataScope === "own" && enterprise?.createdBy === userId
          || current.dataScope === "organization" && current.organizationId !== null && enterprise?.organizationId === current.organizationId;
        if (!enterprise || enterprise.tenantId !== current.tenantId || enterprise.state !== "active" || !scoped || !member
          || !["administrator", "business", "operations"].includes(member.role)) throw new MultimodalError("denied", "目标客服不具备该企业当前受理关系");
      } else if (current.dataScope !== "all" || !current.communicationPermissions.includes("support:assign")) throw new MultimodalError("denied", "目标账号没有公共客服受理权");
      return { displayName: user.displayName };
    })
  }, {
    websiteBrandIn: readAppearance && (({ tenantId, store }) => withMultimodalNative(store as import("./service").MultimodalRepository, async native => {
      const rows = await readMultimodalPlatformFact<Array<{ code: string }>>(native, "platform_host.1", [tenantId]);
      if (rows.length !== 1) throw new MultimodalError("denied", "当前租户不可用");
      return { tenantCode: rows[0].code, appearance: await readAppearance(native as Tx, tenantId) };
    })),
    scheduledPublishing: portalScheduling?.publishGuard ?? { async assertPublishIn() {
    // 缺自动化装配也不能卸掉既有持久预约的发布围栏。
    throw new MultimodalError("state_conflict", "当前内容发布所需原自动化宿主未装配");
  } } }, {
    scheduledPublishing: portalScheduling?.scheduledPublishing,
    invoiceSplitAfterIn: input.communications ? async (context, receipt) => {
      if (!communicationPlatform) throw new MultimodalError("state_conflict", "原分票消息交接尚未装配");
      await createInvoiceSplitCommunicationAfterSplitIn(input.communications!.manifest.version, service.invoiceRequestSplits,
        async (native, event, reference) => {
          const result = await input.communications!.handoff().append(native as Tx, event, reference);
          if (result.state !== "recorded") throw new MultimodalError("state_conflict", "原分票通知事件尚未正式记录，办理未提交");
        })(context, receipt);
    } : undefined,
    createReportJobs: communicationCatalog ? reporting => {
      if (reportServices) throw new MultimodalError("state_conflict", "原周期报告只能装配一次");
      reportDelegation = createCoreAutomationDelegation({ actions: communicationCatalog.actions,
        coreId: MULTIMODAL_CORE_ID, actionId: REPORT_SUBSCRIPTION_ACTION.id, version: REPORT_SUBSCRIPTION_ACTION.version,
        originalResultPermissionCodes: ["multimodal:messages:read", "multimodal:reporting:read"],
        disablePermissionCodes: ["multimodal:messages:read", "multimodal:messages:manage"],
        authorizeCurrent: async (native, user, purpose) => {
          await accessForUser(native, user, purpose, "operator", purpose === "original_receipt" ? "messages:read" : "messages:manage");
        } });
      reportAccess = createReportJobAccess({ reporting, withContextIn: withReportContextIn,
        assertReadIn: (context, criteria) => withMultimodalNative(context.store as import("./service").MultimodalRepository,
          async () => { await service.reporting.authorizeReportIn(context.store as import("./service").MultimodalRepository,
            context.access as MultimodalAccess, context.principal, criteria.enterpriseId, false); }) });
      const authority = createReportJobAuthority({ database: reportNativeSource.database, identities,
        delegation: reportDelegation, core: { withCurrentIn: (native, user, _invocation, purpose, work) => withReportContextIn(native, user, purpose, work) } });
      const commands = createReportRuleCommands({ authority: reportDelegation.management(principals),
        events: communicationCatalog.ruleEvents, actions: communicationCatalog.actions, access: reportAccess.scoped });
      reportServices = createReportJobsServices({ natives: reportNativeSource.natives, commands, reporting, authority, clock: () => new Date() });
      return reportServices.jobs;
    } : undefined,
    governanceSubject: (context, userId) => withMultimodalNative(context.store as import("./service").MultimodalRepository, async native => {
      const tx = native as Tx, user = await input.users.findUserById(userId, tx);
      if (!user || user.tenantId !== context.access.tenantId) return undefined;
      try {
        const current = await accessForUser(tx, user, "business", "operator", "support:read");
        const principal = { tenantId: user.tenantId, subjectId: user.id, audience: "operator" as const };
        return { principal, access: { ...current, principal } };
      } catch (error) { if (error instanceof ForbiddenException) return undefined; throw error; }
    }),
    recipientContext: (context, recipient) => withMultimodalNative(context.store as import("./service").MultimodalRepository,
      tx => recipientContext(tx as Tx, context.access.tenantId, recipient.userId, recipient.audience))
  }, input.integrations ? {
    integration: input.integrations.service, transaction: native => input.integrations!.transaction(native as Tx),
    ...(input.integrations.reader ? { reader: {
      findConfig: (native, query) => input.integrations!.reader!.findConfig(native as Tx, query),
      listConfigs: (native, query) => input.integrations!.reader!.listConfigs(native as Tx, query)
    } } : {}),
    async auditEvidenceIn(context, evidence) {
      const store = context.store as import("./service").MultimodalRepository, original = await store.operationReceipt(evidence.binding.dispatchOperationId);
      if (!original || !("settlement" in original) || original.settlement?.kind !== "payment_order"
        || original.enterprise.tenantId !== evidence.tenantId || original.settlement.value.id !== evidence.binding.orderId
        || !original.settlement.value.items.some(item => item.id === evidence.binding.itemId && item.enterpriseId === evidence.enterpriseId))
        throw new MultimodalError("state_conflict", "支付观察缺少原派发收据来源");
      await input.audit.recordCoreBusinessReceipt(context.native as Tx, { coreId: MULTIMODAL_CORE_ID, tenantId: evidence.tenantId, userId: original.actorId,
        operationId: evidence.id, fingerprint: evidence.payloadHash, targetType: "multimodal-payment-evidence", targetId: evidence.binding.itemId,
        revision: evidence.bindingRevision, state: evidence.fact?.state ?? "unresolved" });
    }
  } : undefined, {
    authentication: carrierAuthentication,
    transaction: native => native as Tx,
    logistics: createCarrierOutboundResultReader<Tx>(),
    async assertServiceTransportIn() {
      if (!input.serviceIdentityHttp?.().registered("POST", "/integrations/services/multimodal/carrier.query/v1"))
        throw new MultimodalError("state_conflict", "原承运商查询路由尚未挂载");
    }
  }, input.prepaid, input.sms, input.knowledge, {
    accounts, supervisionNotifications: !!input.communications,
    replyOperator: (context, userId) => withMultimodalNative(context.store as import("./service").MultimodalRepository, async native => {
      const tx = native as Tx, user = await input.users.findUserById(userId, tx);
      if (!user || user.tenantId !== context.access.tenantId) return undefined;
      try {
        const current = await accessForUser(tx, user, "business", "operator", "reporting:supervision-reply");
        return { name: user.displayName, access: current };
      } catch (error) { if (error instanceof ForbiddenException) return undefined; throw error; }
    }),
    evaluations: { auditIn: ({ store }, receipt) => input.audit.recordCoreBusinessReceipt(
      multimodalNative(store) as Tx, customerEvaluationAuditProjection(receipt)) }
  });
  const carrierConnectionScopes = service.connectCarrierConnectionScopes<Tx>({ principals,
    authentication: { findUserByIdInPostgresTransaction: (id, native) => input.users.findUserById(id, native as Tx) },
    nativeForStore: store => multimodalNative(store) as Tx,
    auditIn: (native, receipt) => executionAuthority.audit(native, receipt) });
  const carrierWebhooks = composeCarrierWebhookHost<Tx>({ authentication: carrierAuthentication, assertBoundIn: assertCarrierBoundIn,
    participants: service.carrierServiceIdentityParticipants<Tx>(assertCarrierBoundIn) });
  service.connectCarrierWebhookReads<Tx>({ principals, authentication: carrierAuthentication,
    nativeForStore: store => multimodalNative(store) as Tx, source: carrierWebhooks.source,
    services: () => input.serviceIdentityHttp?.().management,
    connectionScopes: carrierConnectionScopes.connectionScopes, communication: service.communications, plans: service.transportPlans });
  const carrierServiceIdentities = carrierWebhooks.participants;
  if (input.communications) {
    const sourceInput = { version: input.communications.manifest.version, repository: (tx: Tx, tenantId: string) => createPostgresMultimodalRepository(tx, tenantId) };
    const ordersSource = createOrderEventSource(sourceInput), plansSource = createPlanEventSource(sourceInput), projectSource = createProjectEventSource(sourceInput), routePlanSource = createRoutePlanEventSource(sourceInput), waybillsSource = createWaybillEventSource(sourceInput), handoversSource = createHandoverEventSource(sourceInput), containersSource = createContainerEventSource(sourceInput), portalSource = createPortalEventSource(sourceInput), exceptionSource = createExceptionEventSource(sourceInput);
    const invoiceSplitSource = createInvoiceSplitEventSource<Tx>({ version: sourceInput.version,
      repository: (tx, tenantId) => createPostgresMultimodalRepository(tx, tenantId, false),
      nativeIn: store => multimodalNative(store as import("./service").MultimodalRepository) as Tx,
      ...createInvoiceSplitFamilyReadPort(service.invoiceRequestSplits) });
    const supervisionSource = createSupervisionEventSource(sourceInput);
    const eventSource = (kind: string) => kind === "supervision-case" ? supervisionSource : ["notification", "report-subscription"].includes(kind) ? {
      confirm: (tx: Tx, event: import("@rental-os/core-contracts/events").CoreEventEnvelope, reference: string) => confirmPublishingEvent(sourceInput.repository(tx, event.tenantId).publishing, event, reference).then(() => undefined),
      recipients: (tx: Tx, event: import("@rental-os/core-contracts/events").CoreEventEnvelope) => service.publishing.eventRecipientsIn(sourceInput.repository(tx, event.tenantId).publishing, readPublishingEvent(event)!)
    } : kind === "invoice-request-split" ? invoiceSplitSource : kind === "project-plan" ? projectSource : kind === "route-plan" ? routePlanSource : ["content", "cooperation"].includes(kind) ? portalSource : ["grant", "binding", "seal", "tracking"].includes(kind) ? containersSource : isExceptionEventKind(kind) ? exceptionSource : ["handover", "pickup-handover", "quality", "task"].includes(kind) ? handoversSource : ["waybill", "booking"].includes(kind) ? waybillsSource : ["plan", "reverse-plan", "commission"].includes(kind) ? plansSource : ordersSource;
    if (!communicationCatalog || !reportServices || !reportAccess || !reportDelegation || !portalScheduling) throw new MultimodalError("state_conflict", "原报告、内容发布作业及目录未完成根装配");
    communicationPlatform = createMultimodalCommunicationPlatform<Tx>({ manifest: input.communications.manifest, service: service.communications,
      catalog: communicationCatalog, reporting: { participant: reportServices.participant, access: reportAccess, delegation: reportDelegation },
      scheduledPublishing: { participant: portalScheduling.participant, access: portalScheduling.access, delegation: portalScheduling.delegation },
      additionalSource: {
        confirm: (tx, event, reference) => eventSource(event.object.objectType).confirm(tx, event, reference),
        recipients: (tx, event) => eventSource(event.object.objectType).recipients(tx, event)
      },
      identities,
      repository: (tx, tenantId, writable) => createPostgresMultimodalRepository(tx, tenantId, writable), accessForUser,
      async recipient(tx, tenantId, userId, audience) {
        if (audience !== "operator" && audience !== "client") return undefined;
        const user = await input.users.findUserById(userId, tx); if (!user || user.tenantId !== tenantId) return undefined;
        try { const current = await accessForUser(tx, user, "business", audience);
          return { store: createPostgresMultimodalRepository(tx, tenantId), access: current, principal: { tenantId, subjectId: userId, audience } }; }
        catch (error) { if (error instanceof ForbiddenException) return undefined; throw error; }
      }, handoff: input.communications.handoff });
  }
  const attachments = input.files ? connectMultimodalFileHost(service, {
    authorityKey(tenantId) {
      const who = httpPrincipals.current(), identity = getRequestIdentity();
      if (who.tenantId !== tenantId) throw new MultimodalError("denied", "附件租户与当前原会话不符");
      return requestFingerprint({ principal: who, session: identity?.accessSession ?? null, permissions: identity?.permissions ?? [],
        workspaceId: identity?.workspaceId ?? null, locationScope: identity?.locationScope ?? null,
        dataScope: identity?.dataScope ?? null, organizationId: identity?.organizationId ?? null });
    },
    async withActor<T>(native: MultimodalSqlTransaction | undefined, write: boolean, work: (context: import("./attachments/ports").AttachmentContext<MultimodalSqlTransaction>) => Promise<T>, startsNewBusiness = false) {
      const principal = httpPrincipals.current();
      const run = async (tx: Tx) => {
        const lease = await (principal.audience === "client" ? clientPrincipals : principals).lock(tx, principal, principal.tenantId);
        const revalidate = async () => {
          const user = await lease.revalidate(); requireTenantScope(user);
          await access.requireMember(tx, user, MULTIMODAL_CORE_ID);
          await access.requireBusinessAdmission(tx, MULTIMODAL_CORE_ID);
          if (startsNewBusiness) await access.requireNewBusiness(tx, principal.tenantId);
          const binding = await access.binding(tx, { coreId: MULTIMODAL_CORE_ID, tenantId: principal.tenantId });
          if (!binding || !isCoreVersionSupported(binding.dataVersion, MULTIMODAL_DATA_READABLE)) throw new MultimodalError("denied", "附件业务绑定不可读");
          return user;
        };
        const user = await revalidate();
        await lockMultimodalTenant(tx, principal.tenantId, write);
        const store = createPostgresMultimodalRepository(tx, principal.tenantId, write);
        const current = { ...projectUser(user, principal.audience === "client" ? "client" : "operator"), principal };
        const operationsEnterpriseIds = current.operationsRead ? (await platformOperationsAuthority(store, current)).enterpriseIds : undefined;
        const result = await work({ native: tx, tenantId: principal.tenantId, write, principal, store, access: { ...current, operationsEnterpriseIds } });
        await revalidate(); return result;
      };
      return native ? run(native as Tx) : input.database.$transaction(run, { isolationLevel: "ReadCommitted" });
    }
  }, input.files) : undefined;
  type CustomerTransportContext = Parameters<typeof service.customerOrderTransport.readIn>[0]
    & Parameters<typeof service.containers.tracking.in>[0];
  type CustomerSubject = { tenantId: string; userId: string };
  type CustomerTransportPurpose = "business" | "original_receipt";
  const inCustomerTransport = async <T>(tx: Tx, subject: CustomerSubject, purpose: CustomerTransportPurpose,
    work: (context: CustomerTransportContext) => Promise<T>) => {
    const principal = clientPrincipals.current();
    if (principal.audience !== "client" || principal.tenantId !== subject.tenantId || principal.subjectId !== subject.userId)
      throw new MultimodalError("denied", "货主任务与原客户会话不一致");
    const context = await executionAuthority.authorize(tx, { principal, permission: "orders:self", purpose, write: false });
    await lockMultimodalTenant(tx, principal.tenantId, false);
    const store = createPostgresMultimodalRepository(tx, principal.tenantId);
    const result = await work({ principal, store, access: { ...context, principal } });
    await context.revalidate();
    return result;
  };
  const customerTransportOrderIn = async (context: CustomerTransportContext, orderId: string) => {
    const order = await context.store.orders.get("order", orderId);
    if (!order || order.id !== orderId || order.tenantId !== context.principal.tenantId || order.kind !== "transport")
      throw new MultimodalError("denied", "当前货主不能读取该运输合同");
    await service.orders.assertReadIn(context, { kind: "order", value: order }, "customer");
    return order;
  };
  const customerTransportIn = (tx: Tx, subject: CustomerSubject, orderId: string, query: unknown, focus?: CustomerTransportTrackingFocus) =>
    inCustomerTransport(tx, subject, "business", async context => {
      const progress = await service.customerOrderTransport.readIn(context, orderId, query);
      if (!focus) return progress;
      const order = await customerTransportOrderIn(context, orderId);
      if (order.revision !== progress.orderRevision) throw new MultimodalError("revision_conflict", "原运输合同版本已变化");
      const tracking = await readCustomerTaskTrackingIn(context, order, focus, CustomerTransportQuery.parse(query).limit,
        (native, trackingQuery) => service.containers.tracking.in(native, trackingQuery));
      return { ...progress, tracking };
    });
  /** 任务登记和原成果复核当前合同与原从属关系，不重跑轨迹或用历史修订替代授权。 */
  const authorizeCustomerTransportIn = (tx: Tx, subject: CustomerSubject, orderId?: string,
    purpose: CustomerTransportPurpose = "business", focus?: CustomerTransportTrackingFocus) =>
    inCustomerTransport(tx, subject, purpose, async context => {
      if (orderId === undefined) return null;
      const order = await customerTransportOrderIn(context, orderId);
      if (focus) await assertCustomerTrackingFocusIn(context, order, focus);
      return { orderId: order.id, revision: order.revision };
    });
  const customerProjectTransportIn = (tx: Tx, subject: CustomerSubject, projectId: string, query: unknown) =>
    inCustomerTransport(tx, subject, "business", context => service.customerProjectTransport.readIn(context, projectId, query));
  const authorizeCustomerProjectTransportIn = (tx: Tx, subject: CustomerSubject, projectId: string,
    purpose: CustomerTransportPurpose = "business", contracts: readonly { orderId: string; pointIds: readonly string[] }[] = []) =>
    inCustomerTransport(tx, subject, purpose, context => service.customerProjectTransport.authorizeIn(context, projectId, contracts));
  const projectExplanation = createCustomerProjectExplanationSource(service.orders, service.customerOrderTransport);
  const customerProjectExplanationIn = (tx: Tx, subject: CustomerSubject, value: unknown, maxSourceRows: number,
    control: { signal: AbortSignal; revalidate(): Promise<void> }) =>
    inCustomerTransport(tx, subject, "business", context => projectExplanation.readIn(context, value, maxSourceRows, control));
  const authorizeCustomerProjectExplanationIn = (tx: Tx, subject: CustomerSubject, shareId: string,
    purpose: CustomerTransportPurpose = "business", artifact?: Parameters<typeof projectExplanation.authorizeIn>[2]) =>
    inCustomerTransport(tx, subject, purpose, context => projectExplanation.authorizeIn(context, shareId, artifact));

  /** 原R1成果核对工厂；须传入同一签名请求的原operator Task权威，只读传入Native，不领取新Run或执行草稿。 */
  const operatorTransportDraftReceipts = (authority: PublicAccountTaskAuthority) => {
    if (!authority || authority.audience !== "operator" || typeof authority.actionOn !== "function" || typeof authority.assertCurrent !== "function")
      throw new MultimodalError("denied", "原承运商任务读取权威尚未绑定当前营运账号");
    const scope: TransportDraftReceiptReadScope = { async withCoreReadIn(tx, taskContext, request, work) {
      const { requestId: _request, authorizedAt: _at, ...identity } = taskContext;
      const binding = requestFingerprint(identity);
      const current = async () => {
        authority.assertCurrent();
        const actual = await authority.actionOn(tx, request.taskId, "read_step_terminal");
        const { requestId: _actualRequest, authorizedAt: _actualAt, ...actualIdentity } = actual;
        const principal = principals.current();
        if (actual.audience !== "operator" || actual.scope.kind !== "tenant" || actual.actor.kind !== "user"
          || requestFingerprint(actualIdentity) !== binding || principal.audience !== "operator"
          || principal.tenantId !== actual.scope.tenantId || principal.subjectId !== actual.actor.userId)
          throw new MultimodalError("denied", "原草稿成果与当前任务或营运会话不一致");
        return principal;
      };
      const principal = await current();
      const permission = request.toolCode === "multimodal.quote.draft.save" ? "orders:read"
        : request.toolCode === "multimodal.transport.plan.propose" ? "plans:read"
        : request.toolCode === "multimodal.exception.draft.save" ? "exceptions:read"
        : request.toolCode === "multimodal.transport.event.draft.save" ? "waybills:read"
        : request.toolCode === "multimodal.automation.policy.draft.save" ? "optimization:read" : null;
      if (!permission) throw new MultimodalError("denied", "该原草稿类型尚未登记运输成果读取");
      // 选装AI与Core使用宿主同一SQL连接；原Task actionOn已校验持有该Native的权威。
      const native = tx as unknown as Tx;
      const context = await executionAuthority.authorize(native, { principal, permission, purpose: "original_receipt", write: false });
      await lockMultimodalTenant(native, principal.tenantId, false);
      const store = createPostgresMultimodalRepository(native, principal.tenantId, false);
      const revalidate = async () => { await current(); await context.revalidate(); await current(); };
      await revalidate();
      const result = await work({ principal, store, access: { ...context, principal },
        services: { orders: service.orders, plans: service.transportPlans, exceptions: service.exceptions, eventDrafts: service.transportEventDrafts }, revalidate });
      await revalidate(); return result;
    } };
    return createTransportDraftReceiptSource(scope);
  };
  const operatorTransportNative = createOperatorTransportNativeSource({ principals, services: service,
    authorize: executionAuthority.authorize, withNativeIn: reportNativeSource.withNativeIn });
  // 单站绑定来自宿主，公开读取不构造后台成员或客户身份。
  const readWebsiteTransaction = async <Result>(tenantCode: string,
    readIn: (context: PortalReadContext, code: string, native: Tx) => Promise<Result>) => {
    if (!/^[a-zA-Z0-9_-]{1,100}$/u.test(tenantCode)) throw new MultimodalError("denied", "官网未绑定");
    return input.database.$transaction(async tx => {
      const tenants = await readMultimodalPlatformFact<Array<{ id: string; code: string; status: string }>>(tx, "platform_host.2", [tenantCode]);
      if (tenants.length !== 1 || tenants[0].code.toLowerCase() !== tenantCode.toLowerCase() || tenants[0].status.toLowerCase() !== "active")
        throw new MultimodalError("denied", "官网站点未启用");
      const tenantId = tenants[0].id, coreId = MULTIMODAL_CORE_ID;
      const grants = await readMultimodalPlatformFact<Array<{ state: string }>>(tx, "platform_host.3", [tenantId, coreId]);
      if (grants.length !== 1 || grants[0].state !== "enabled") throw new MultimodalError("denied", "官网渠道未授权");
      await input.deploymentForTransaction(tx).requireAvailable(coreId, tenantId);
      await access.requireBusinessAdmission(tx, coreId);
      const binding = await access.binding(tx, { tenantId, coreId });
      if (!binding || !isCoreVersionSupported(binding.dataVersion, MULTIMODAL_DATA_READABLE))
        throw new MultimodalError("denied", "官网渠道版本不可用");
      await lockMultimodalTenant(tx, tenantId, false);
      return readIn({ tenantId, store: createPostgresMultimodalRepository(tx, tenantId, false) }, tenants[0].code, tx);
    }, { isolationLevel: "ReadCommitted" });
  };
  const readWebsite = async <Result>(tenantCode: string, address: string,
    readIn: (context: PortalReadContext, code: string, native: Tx) => Promise<Result>,
    rateLimit: { code: string; limit: number } = { code: "multimodal_website_channel", limit: 120 }) => {
    if (!/^[a-zA-Z0-9_-]{1,100}$/u.test(tenantCode)) throw new MultimodalError("denied", "官网未绑定");
    const count = await consumeRateLimitBucket<Tx>({ $transaction: work => input.database.$transaction(work, { isolationLevel: "ReadCommitted" }) },
      { code: rateLimit.code, windowSeconds: 60 }, tenantCode + ":" + address, Date.now(), undefined, PLATFORM_API_RATE_LIMIT_TABLE);
    if (count > rateLimit.limit) return null;
    return readWebsiteTransaction(tenantCode, readIn);
  };
  const websiteChannel = (tenantCode: string, address: string) => readWebsite(tenantCode, address, (context, code, tx) =>
    publishedWebsiteIn(context, readAppearance && (async () => ({ tenantCode: code, appearance: await readAppearance(tx, context.tenantId) }))));
  const websiteContent = (tenantCode: string, address: string, operation: WebsiteContentRead, params: unknown, query: unknown) =>
    readWebsite(tenantCode, address, context => readWebsiteContentIn(service.portal, context, operation, params, query));
  const websiteTracking = (tenantCode: string, address: string, query: unknown) =>
    readWebsite(tenantCode, address, context => readPublicTrackingIn(context, query), { code: "multimodal_website_tracking", limit: 30 });
  const publicMediaReader = new FileContentReader();
  const websiteMedia = async (tenantCode: string, address: string, rawParams: unknown) => {
    if (!/^[a-zA-Z0-9_-]{1,100}$/u.test(tenantCode)) throw new MultimodalError("denied", "官网未绑定");
    const params = MULTIMODAL_PORTAL_MEDIA_HTTP.params.parse(rawParams);
    const count = await consumeRateLimitBucket<Tx>({ $transaction: work => input.database.$transaction(work, { isolationLevel: "ReadCommitted" }) },
      { code: "multimodal_website_media", windowSeconds: 60 }, tenantCode + ":" + address, Date.now(), undefined, PLATFORM_API_RATE_LIMIT_TABLE);
    if (count > 120) return null;
    if (!attachments || !input.files) throw new MultimodalError("state_conflict", "官网匿名媒体存储尚未装配");
    const fileHost = input.files;
    return publicMediaReader.read({
      recordAudit: audit => fileHost.recordAudit(audit),
      snapshot: () => readWebsiteTransaction(tenantCode, async (context, _code, tx) => {
        const store = context.store as ReturnType<typeof createPostgresMultimodalRepository>;
        const proof = await attachments.publicMedia.readProofIn({ native: tx, read: { tenantId: context.tenantId, store } },
          { id: params.id, revision: params.revision, index: params.index });
        const fileTx = fileHost.transaction(tx);
        const asset = fileHost.readFileAssetIn
          ? await fileHost.readFileAssetIn(tx, context.tenantId, proof.fileId)
          : await readStoredFileAsset(fileTx, { tenantId: context.tenantId, id: proof.fileId });
        if (!asset || asset.id !== proof.fileId || asset.tenantId !== context.tenantId)
          throw new MultimodalError("not_found", "公开媒体原文件不可用");
        const config = await fileHost.runtimeConfig(context.tenantId, asset.storageProvider, { requireLiveTest: false });
        if (!config) throw new MultimodalError("state_conflict", "公开媒体存储配置不可用");
        await fileHost.assertEnabled(fileTx, context.tenantId, config);
        return { asset, config, authorityKey: requestFingerprint({ tenantId: context.tenantId, contentId: params.id,
          revision: params.revision, index: params.index, fileId: proof.fileId, version: proof.version }) };
      })
    });
  };
  return { websiteChannel, websiteContent, websiteTracking, websiteMedia, service, principals, clientPrincipals, httpPrincipals, customerTransportIn, authorizeCustomerTransportIn,
    operatorTransportDraftReceipts, operatorTransportNative,
    customerProjectExplanationIn, authorizeCustomerProjectExplanationIn,
    customerProjectTransportIn, authorizeCustomerProjectTransportIn,
    communications: communicationPlatform, carrierServiceIdentities,
    carrierWebhookConnector: carrierWebhooks.connector, carrierWebhookConnectionScopes: carrierConnectionScopes.connectionScopes,
    carrierResultRetention: createCarrierOutboundRetention<Tx>(), attachments,
    server: createMultimodalServer({ resolveAuthorizedBinding, assessRemoval: tenantId => readMultimodalRemoval(input.database, tenantId) }) };
}
