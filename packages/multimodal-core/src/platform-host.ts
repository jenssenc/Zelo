/** 原Auth/ALS、主体锁、Core授权/绑定的正式消费。政府开通只写本Core关系，不创建公共账号或授予平台角色。 */
import { isCoreVersionSupported, type CoreManifest, type CoreScopeRequest } from "@rental-os/core-contracts";
import { ForbiddenException } from "@nestjs/common";
import type { CoreDeploymentAvailability } from "@rental-os/core-host";
import type { CoreHostSqlClient } from "@rental-os/core-host/mysql";
import { PlatformCoreAccess, type PlatformCoreBusinessAudit, type PlatformCoreTransaction,
  type PlatformCoreUsers, type PlatformCoreTermPolicy } from "@rental-os/platform-core-host";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { PlatformClientPrincipalAuthority } from "@rental-os/platform-server/client-auth";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { MULTIMODAL_CORE_ID, MULTIMODAL_DATA_READABLE, MultimodalError, type Permission } from "./contracts";
import { createMysqlMultimodalExecution, createMysqlMultimodalRepository, withMultimodalNative } from "./mysql";
import { MultimodalService, isOperationsCaseReceipt, isSupportDraftOperationReceipt, isPublishingOperationReceipt, isWaybillOperationReceipt, isHandoverOperationReceipt, isPortalOperationReceipt, isContainerOperationReceipt, type MultimodalAccess } from "./service";
import { createMultimodalServer } from "./server";
import { PUBLISHING_PERMISSIONS } from "./communications/publishing/contracts";
import { confirmPublishingEvent, readPublishingEvent } from "./communications/publishing/events";
import { PORTAL_PERMISSIONS } from "./portal/contracts";
import { portalAuditProjection } from "./portal/ports";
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
import { createMultimodalCommunicationPlatform } from "./communications/platform";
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
import { isProjectPlansOperationReceipt } from "./service";
import { projectPlansAuditProjection } from "./transport-plans/project-ports";
import { HANDOVERS_PERMISSIONS } from "./handovers/contracts";
import { handoversAuditProjection } from "./handovers/ports";
import { createHandoverEventSource } from "./handover-communications";
import { createContainerEventSource } from "./container-communications";
import { containersAuditProjection } from "./handovers/containers/ports";
import { SETTLEMENT_PERMISSIONS } from "./settlements/contracts";
import { settlementAuditProjection } from "./settlements/receipts";
import { INVOICE_PERMISSIONS } from "./invoices/contracts";
import { invoiceAuditProjection } from "./invoices/receipts";
import { REPORTING_PERMISSIONS } from "./reporting/contracts";
import { reportingAuditProjection } from "./reporting/receipts";
import { operationsCaseDraftAuditProjection } from "./reporting/operations-cases/receipts";
import type { AutomationEventHandoff } from "@rental-os/platform-server/automation";
export { combineMultimodalAutomation } from "./communications/platform";

const directoryPermissions: Permission[] = ["parties:read", "parties:manage", "qualifications:read", "qualifications:manage",
  "accounts:read", "accounts:manage", "customer-members:read", "customer-members:manage"];
const permitted = (user: SystemUserRow, permission: string) => hasEffectivePermission(user.permissions, `${MULTIMODAL_CORE_ID}:${permission}`);
const clientPermissions: readonly Permission[] = ["portal:self", ...PROFILE_PERMISSIONS, "orders:self", "waybills:self", "benefits:self", "settlements:self", "invoices:self", "messages:read", "messages:manage", "support:read", "support:create"];
function projectUser(user: SystemUserRow, audience: "operator" | "client" = "operator"): MultimodalAccess {
  if (audience === "client") return { tenantId: user.tenantId, userId: user.id, organizationId: null, dataScope: "own",
    publishingPermissions: [],
    portalPermissions: permitted(user, "portal:self") ? ["portal:self"] : [],
    profilePermissions: PROFILE_PERMISSIONS.filter(permission => permitted(user, permission)), profileAccount: profileAccountFromUser(user),
    globalRead: false, supervisionRead: false, operationsRead: false, operationsPermissions: [], enterpriseRead: false, membersRead: false, directoryPermissions: [],
    settlementPermissions: permitted(user, "settlements:self") ? ["settlements:self"] : [],
    invoicePermissions: permitted(user, "invoices:self") ? ["invoices:self"] : [], reportingPermissions: [],
    transportPermissions: [], billingPermissions: [], resourceSafetyPermissions: [], planPermissions: [], handoverPermissions: [],
    communicationPermissions: COMMUNICATION_PERMISSIONS.filter(permission => clientPermissions.includes(permission) && permitted(user, permission)),
    benefitsPermissions: permitted(user, "benefits:self") ? ["benefits:self"] : [],
    orderPermissions: permitted(user, "orders:self") ? ["orders:self"] : [],
    waybillPermissions: permitted(user, "waybills:self") ? ["waybills:self"] : [] };
  return { tenantId: user.tenantId, userId: user.id, organizationId: user.organizationId ?? null,
    publishingPermissions: PUBLISHING_PERMISSIONS.filter(permission => permitted(user, permission)),
    portalPermissions: PORTAL_PERMISSIONS.filter(permission => permission !== "portal:self" && permitted(user, permission)),
    profilePermissions: PROFILE_PERMISSIONS.filter(permission => permission.startsWith("addresses:") && permitted(user, permission)),
    dataScope: user.dataScope as "all" | "organization" | "own",
    globalRead: user.dataScope === "all" && (permitted(user, "supervision:read") || permitted(user, "onboarding:review") || permitted(user, "onboarding:activate") || permitted(user, "onboarding:suspend")),
    supervisionRead: user.dataScope === "all" && permitted(user, "supervision:read"),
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
export function composeMultimodalPlatformHost<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx> & Pick<Tx, "$queryRaw">; users: PlatformCoreUsers<Tx>;
  audit: PlatformCoreBusinessAudit<Tx>; term: PlatformCoreTermPolicy<Tx>; deployment: CoreDeploymentAvailability;
  deploymentForTransaction: (transaction: Tx) => CoreDeploymentAvailability;
  communications?: { manifest: CoreManifest; handoff(): Pick<AutomationEventHandoff<Tx>, "append"> };
}) {
  const principals = new PlatformPrincipalAuthority<Tx>(input.users);
  const clientPrincipals = new PlatformClientPrincipalAuthority<Tx>(input.users);
  const httpPrincipals = { current: () => getRequestIdentity()?.audience === "client" ? clientPrincipals.current() : principals.current() };
  const access = new PlatformCoreAccess(input.term, input.deployment, input.deploymentForTransaction);
  let communicationPlatform: ReturnType<typeof createMultimodalCommunicationPlatform<Tx>> | undefined;
  const execution = createMysqlMultimodalExecution<Tx>(input.database, {
    async authorize(tx, request) {
      const client = request.principal.audience === "client";
      if (client && (!clientPermissions.includes(request.permission) || request.administratorId))
        throw new MultimodalError("denied", "客户入口不授予企业经营或账号管理权限");
      const lease = await (client ? clientPrincipals : principals).lock(tx, request.principal, request.principal.tenantId, request.administratorId, request.enablingMember !== false);
      let administratorScope: { dataScope: "all" | "organization" | "own"; organizationId: string | null } | undefined;
      const authorize = async () => {
        const user = await lease.revalidate(); requireTenantScope(user);
        const publishing = request.permission.startsWith("notifications:"), portal = request.permission.startsWith("portal"), profile = request.permission.startsWith("addresses:") || request.permission.startsWith("profile:"),
          transport = request.permission.startsWith("transport"), billing = request.permission.startsWith("billing:"), safety = request.permission.startsWith("resource-safety:"),
          communication = request.permission.startsWith("messages:") || request.permission.startsWith("support:"), benefits = request.permission.startsWith("benefits:"),
          orders = request.permission.startsWith("orders:") || request.permission.startsWith("inquiries:"),
          plans = request.permission.startsWith("plans:") || request.permission.startsWith("commissions:"), waybills = request.permission.startsWith("waybills:"),
          settlements = request.permission.startsWith("settlements:"), invoices = request.permission.startsWith("invoices:"), reporting = request.permission.startsWith("reporting:"), handovers = request.permission.startsWith("handovers:"), operations = request.permission === "platform-operations:read";
        if (!permitted(user, request.permission)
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
          || handovers && !permitted(user, "handovers:read")
          || operations && user.dataScope !== "all"
          || !operations && !publishing && !portal && !profile && !handovers && !settlements && !invoices && !reporting && !transport && !billing && !safety && !communication && !benefits && !orders && !plans && !waybills && request.permission !== "operations:read" && !permitted(user, "enterprise:read")))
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
        authorizedAdministratorId: request.administratorId, administratorScope, revalidate: async () => { await authorize(); } };
    },
    publishingEvent: async (tx, event) => { if (!communicationPlatform) throw new MultimodalError("state_conflict", "原发布消息交接未装配"); await communicationPlatform.appendPublishing(tx, event); },
    event: async (tx, event) => { if (!communicationPlatform) throw new MultimodalError("state_conflict", "原通知事件交接尚未装配，业务未提交"); await communicationPlatform.append(tx, event); },
    audit: (tx, receipt) => {
      if (isOperationsCaseReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, { coreId: MULTIMODAL_CORE_ID, tenantId: receipt.enterprise.tenantId,
        userId: receipt.actorId, operationId: receipt.operationId, fingerprint: receipt.fingerprint, ...operationsCaseDraftAuditProjection(receipt) });
      if (isSupportDraftOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, supportReplyDraftAuditProjection(receipt));
      if (isPublishingOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, communicationAuditProjection(receipt));
      if (isPortalOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, portalAuditProjection(receipt));
      if ("profile" in receipt) return input.audit.recordCoreBusinessReceipt(tx, profileAuditProjection(receipt));
      if (isContainerOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, containersAuditProjection(receipt));
      if (isHandoverOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, handoversAuditProjection(receipt));
      if (isProjectPlansOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, projectPlansAuditProjection(receipt));
      if (isWaybillOperationReceipt(receipt)) return input.audit.recordCoreBusinessReceipt(tx, waybillAuditProjection(receipt));
      if ("records" in receipt) return input.audit.recordCoreBusinessReceipt(tx, "orderId" in receipt ? plansAuditProjection(receipt) : ordersAuditProjection(receipt));
      if ("communications" in receipt) return input.audit.recordCoreBusinessReceipt(tx, communicationAuditProjection(receipt));
      if ("safety" in receipt) return input.audit.recordCoreBusinessReceipt(tx, safetyAuditProjection(receipt));
      if ("record" in receipt) return input.audit.recordCoreBusinessReceipt(tx, transportAuditProjection(receipt));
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
  });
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
      return { store: createMysqlMultimodalRepository(tx, tenantId), access: current, principal: { tenantId, subjectId: userId, audience } }; }
    catch (error) { if (error instanceof ForbiddenException) return undefined; throw error; }
  };
  const service = new MultimodalService(execution, undefined, {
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
    })
  }, {}, {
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
  });
  if (input.communications) {
    const sourceInput = { version: input.communications.manifest.version, repository: (tx: Tx, tenantId: string) => createMysqlMultimodalRepository(tx, tenantId) };
    const ordersSource = createOrderEventSource(sourceInput), plansSource = createPlanEventSource(sourceInput), projectSource = createProjectEventSource(sourceInput), waybillsSource = createWaybillEventSource(sourceInput), handoversSource = createHandoverEventSource(sourceInput), containersSource = createContainerEventSource(sourceInput), portalSource = createPortalEventSource(sourceInput);
    const eventSource = (kind: string) => ["notification", "report-subscription"].includes(kind) ? {
      confirm: (tx: Tx, event: import("@rental-os/core-contracts/events").CoreEventEnvelope, reference: string) => confirmPublishingEvent(sourceInput.repository(tx, event.tenantId).publishing, event, reference).then(() => undefined),
      recipients: (tx: Tx, event: import("@rental-os/core-contracts/events").CoreEventEnvelope) => service.publishing.eventRecipientsIn(sourceInput.repository(tx, event.tenantId).publishing, readPublishingEvent(event)!)
    } : kind === "project-plan" ? projectSource : ["content", "cooperation"].includes(kind) ? portalSource : ["grant", "binding", "seal", "tracking"].includes(kind) ? containersSource : ["handover", "quality", "task"].includes(kind) ? handoversSource : ["waybill", "booking"].includes(kind) ? waybillsSource : ["plan", "commission"].includes(kind) ? plansSource : ordersSource;
    communicationPlatform = createMultimodalCommunicationPlatform<Tx>({ manifest: input.communications.manifest, service: service.communications,
      additionalSource: {
        confirm: (tx, event, reference) => eventSource(event.object.objectType).confirm(tx, event, reference),
        recipients: (tx, event) => eventSource(event.object.objectType).recipients(tx, event)
      },
      identities: { findUserById: (id, tx) => input.users.findUserById(id, tx), findUserByIdInMysqlTransaction: (id, tx) => input.users.findUserById(id, tx) },
      repository: (tx, tenantId, writable) => createMysqlMultimodalRepository(tx, tenantId, writable), accessForUser,
      async recipient(tx, tenantId, userId, audience) {
        if (audience !== "operator" && audience !== "client") return undefined;
        const user = await input.users.findUserById(userId, tx); if (!user || user.tenantId !== tenantId) return undefined;
        try { const current = await accessForUser(tx, user, "business", audience);
          return { store: createMysqlMultimodalRepository(tx, tenantId), access: current, principal: { tenantId, subjectId: userId, audience } }; }
        catch (error) { if (error instanceof ForbiddenException) return undefined; throw error; }
      }, handoff: input.communications.handoff });
  }
  return { service, principals, httpPrincipals, communications: communicationPlatform,
    server: createMultimodalServer({ resolveAuthorizedBinding, assessRemoval: tenantId => readMultimodalRemoval(input.database, tenantId) }) };
}
