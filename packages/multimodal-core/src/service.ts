/** 主体申请、审核与分步开通。复用宿主事务及当前身份；业务、原收据、平台审计一起提交。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ActivateEnterprise, EnterpriseQuery, Id, MultimodalError, ResubmitEnterprise, ReviewEnterprise, SetEnterpriseAvailability,
  SetEnterpriseMember, SubmitEnterprise, type Enterprise, type EnterpriseMember, type Permission, type Receipt } from "./contracts";

import { MultimodalDirectoryService, type DirectoryRepository } from "./directory";
import { MultimodalBillingService } from "./billing/service";
import type { BillingPermission } from "./billing/contracts";
import type { BillingRepository } from "./billing/ports";
import { MultimodalTransportResourcesService } from "./transport-resources/service";
import type { TransportPermission } from "./transport-resources/contracts";
import type { StoredTransportReceipt, TransportResourcesRepository } from "./transport-resources/ports";
import { MultimodalResourceSafetyService } from "./resource-safety/service";
import type { ResourceSafetyPermission } from "./resource-safety/contracts";
import type { ResourceSafetyRepository, StoredSafetyReceipt } from "./resource-safety/ports";
import { MultimodalCommunicationService } from "./communications/service";
import { MultimodalSupportReplyDraftService } from "./communications/support-drafts/service";
import type { SupportReplyDraftRepository, StoredSupportReplyDraftReceipt } from "./communications/support-drafts/ports";
import { createSupportReplyDraftSender } from "./support-reply";
import { MultimodalCustomerCommunicationService } from "./communications/customer/service";
import { createCustomerCommunicationSources, customerSupportOrganizationsIn } from "./communications/customer/sources";
import { CommunicationEvent, type CommunicationPermission } from "./communications/contracts";
import type { CommunicationRepository, CommunicationSources, StoredCommunicationReceipt } from "./communications/ports";
import { MultimodalBenefitsService } from "./benefits/service";
import type { BenefitsPermission } from "./benefits/contracts";
import type { BenefitsRepository } from "./benefits/ports";
import { createMultimodalBenefitSources } from "./business-sources";
import { MultimodalOrdersService } from "./orders/service";
import type { OrderPermission } from "./orders/contracts";
import type { OrdersRepository, StoredOrdersReceipt } from "./orders/ports";
import { createOrderCommunicationSources } from "./order-communications";
import { createSupportClosureSource } from "./support-closure";
import { MultimodalTransportPlansService } from "./transport-plans/service";
import type { PlanPermission } from "./transport-plans/contracts";
import type { StoredPlansReceipt, TransportPlansRepository } from "./transport-plans/ports";
import { createPlanCommunicationSource } from "./plan-communications";
import { WaybillReceiptSchema, type WaybillPermission } from "./waybills/contracts";
import type { StoredWaybillReceipt, WaybillsRepository } from "./waybills/ports";
import { MultimodalWaybillsService } from "./waybills/service";
import { createWaybillExecutionFacts, createWaybillSafetyImpacts } from "./waybills/facts";
import { createWaybillCommunicationSource } from "./waybill-communications";
import { HandoversReceiptSchema, type HandoverPermission } from "./handovers/contracts";
import type { HandoversRepository, StoredHandoversReceipt } from "./handovers/ports";
import { MultimodalHandoversService } from "./handovers/service";
import { createHandoverCommunicationSource } from "./handover-communications";
import { ContainerReceiptSchema } from "./handovers/containers/contracts";
import { MultimodalContainersService } from "./handovers/containers/service";
import type { ContainersRepository, StoredContainerReceipt } from "./handovers/containers/ports";
import { containerCommunicationEvent, createContainerCommunicationSource } from "./container-communications";

import { MultimodalSettlementService } from "./settlements/service";
import type { SettlementPermission } from "./settlements/contracts";
import type { SettlementRepository } from "./settlements/ports";
import { MultimodalInvoiceService } from "./invoices/service";
import type { InvoicePermission } from "./invoices/contracts";
import type { InvoiceRepository } from "./invoices/ports";
import { MultimodalReportingService } from "./reporting/service";
import type { ReportingPermission } from "./reporting/contracts";
import type { ReportingRepository } from "./reporting/ports";

import { createMultimodalFinanceSources } from "./finance-sources";
import { createMultimodalReportingSources } from "./finance-reporting-sources";
import { MultimodalCustomerProfileService } from "./customer-profile/service";
import type { AccountView, ProfilePermission } from "./customer-profile/contracts";
import type { CustomerProfileRepository, StoredProfileReceipt } from "./customer-profile/ports";
import { MultimodalPublishingService } from "./communications/publishing/service";
import type { PublishingRepository, PublishingContext, ReportJobs, StoredPublishingReceipt } from "./communications/publishing/ports";
import type { PublishingPermission } from "./communications/publishing/contracts";
import { createMultimodalPublishingSources, type PublishingRecipientAuthority } from "./publishing-sources";
import { readPublishingEvent } from "./communications/publishing/events";
import { createReportingSubscriptionSources } from "./reporting/subscriptions";
import { MultimodalPortalService } from "./portal/service";
import type { PortalPermission } from "./portal/contracts";
import type { PortalRepository, PortalSources, StoredPortalReceipt } from "./portal/ports";
import { createMultimodalPortalSources } from "./portal-sources";
import { createPortalCommunicationSource, portalCommunicationEvent } from "./portal-communications";
import { createMultimodalAccountSource } from "./profile-sources";
import { createOperationsSources } from "./reporting/operations/finance";
import { MultimodalOperationsReadService } from "./reporting/operations/service";
import type { PlatformOperationsReadAccess } from "./reporting/operations/access";
import { OperationsCaseService } from "./reporting/operations-cases/service";
import type { OperationsCaseRepository, StoredOperationsCaseDraftReceipt } from "./reporting/operations-cases/ports";
import { createGovernanceIntakeSources } from "./communications/governance-intake/participant";
import { createGovernanceSources, type GovernanceSubjectAuthority } from "./governance-sources";
import { coreOperationsPage, platformOperationsAuthority } from "./operations-sources";
import { SettlementContextRunner } from "./settlements/context";
import { InvoiceContextRunner } from "./invoices/context";
import type { StoredProjectPlansReceipt } from "./transport-plans/project-ports";
import { createProjectWaybillExecutionFacts } from "./waybills/facts";
import { createProjectCommunicationSource, projectCommunicationEvent } from "./project-communications";
export interface StoredReceipt extends Receipt { actorId: string; fingerprint: string }
export interface EnterpriseAccess {
  /** 仅原执行器写入的当前认证主体，跨业务原事务参加者据此复权。 */
  principal?: CorePrincipal;
  tenantId: string; userId: string; organizationId: string | null;
  dataScope: "all" | "organization" | "own";
  /** 政府跨企业读取须有独立权限且原数据范围为all；企业成员关系仍由仓储逐对象核对。 */
  globalRead: boolean;
  supervisionRead?: boolean; directoryPermissions?: Permission[];
  membersRead?: boolean; enterpriseRead?: boolean;
  authorizedAdministratorId?: string;
  administratorScope?: { dataScope: "all" | "organization" | "own"; organizationId: string | null };
}
export interface EnterpriseRepository {
  directory: DirectoryRepository;
  page(query: EnterpriseQuery, access: EnterpriseAccess): Promise<{ rows: Enterprise[]; total: number }>;
  find(id: string): Promise<Enterprise | undefined>;
  findByCreditCode(code: string): Promise<Enterprise | undefined>;
  hasMembership(enterpriseId: string, userId: string): Promise<boolean>;
  members(enterpriseId: string): Promise<EnterpriseMember[]>;
  setMember(value: EnterpriseMember, expectedRevision: number): Promise<void>;
  insert(value: Enterprise): Promise<void>;
  update(value: Enterprise, expectedRevision: number): Promise<void>;
  activateAdministrator(enterpriseId: string, userId: string, evidence: string): Promise<void>;
  receipt(operationId: string): Promise<StoredReceipt | undefined>;
  saveReceipt(receipt: StoredReceipt): Promise<void>;
}
export interface ExecutionRequest { principal: CorePrincipal; permission: Permission;
  purpose: "business" | "original_receipt"; write?: boolean; startsNewBusiness?: boolean; administratorId?: string; enablingMember?: boolean; targetAudience?: "operator" | "client" }
export interface EnterpriseExecution {
  run<T>(request: ExecutionRequest, work: (repository: EnterpriseRepository, access: EnterpriseAccess) => Promise<T>): Promise<T>;
}
export type StoredOperationReceipt = StoredReceipt | StoredTransportReceipt | StoredSafetyReceipt | StoredCommunicationReceipt | StoredOrdersReceipt | StoredPlansReceipt | StoredProjectPlansReceipt | StoredWaybillReceipt | StoredHandoversReceipt | StoredContainerReceipt | StoredProfileReceipt | StoredPortalReceipt | StoredPublishingReceipt | StoredSupportReplyDraftReceipt | StoredOperationsCaseDraftReceipt;
export function isProjectPlansOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredProjectPlansReceipt {
  return "projectId" in receipt && "records" in receipt;
}
export function isOperationsCaseReceipt(receipt: StoredOperationReceipt): receipt is StoredOperationsCaseDraftReceipt {
  return "reporting" in receipt && receipt.reporting?.kind === "operations_case_draft";
}
export function isSupportDraftOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredSupportReplyDraftReceipt {
  return "communications" in receipt && receipt.communications.kind === "support_reply_draft";
}
export function isPublishingOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredPublishingReceipt {
  return "communications" in receipt && ["notification", "report_subscription", "news_subscription"].includes(receipt.communications.kind);
}
export function isPortalOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredPortalReceipt {
  return "domain" in receipt && receipt.domain === "portal";
}
export function isContainerOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredContainerReceipt {
  return "records" in receipt && ContainerReceiptSchema.shape.action.safeParse(receipt.action).success;
}
export function isHandoverOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredHandoversReceipt {
  return "records" in receipt && HandoversReceiptSchema.shape.action.safeParse(receipt.action).success;
}
/** 原领域解码已经核完整收据；此处分派显式动作目录，避免同名document或records结构混淆。 */
export function isWaybillOperationReceipt(receipt: StoredOperationReceipt): receipt is StoredWaybillReceipt {
  return "records" in receipt && WaybillReceiptSchema.shape.action.safeParse(receipt.action).success;
}
export interface MultimodalRepository extends EnterpriseRepository {
  operationsCases: OperationsCaseRepository;
  supportReplyDrafts: SupportReplyDraftRepository;
  publishing: PublishingRepository;
  portal: PortalRepository;
  customerProfile: CustomerProfileRepository;
  settlements: SettlementRepository;
  invoices: InvoiceRepository;
  reporting: ReportingRepository;
  billing: BillingRepository;
  transportResources: TransportResourcesRepository;
  resourceSafety: ResourceSafetyRepository;
  communications: CommunicationRepository;
  benefits: BenefitsRepository;
  orders: OrdersRepository;
  transportPlans: TransportPlansRepository;
  waybills: WaybillsRepository;
  handovers: HandoversRepository;
  containers: ContainersRepository;
  transportImpacts: ReturnType<typeof createWaybillSafetyImpacts>;
  operationReceipt(operationId: string): Promise<StoredOperationReceipt | undefined>;
}
export interface MultimodalAccess extends EnterpriseAccess, PlatformOperationsReadAccess {
  publishingPermissions: readonly PublishingPermission[];
  portalPermissions: readonly PortalPermission[];
  profilePermissions: readonly ProfilePermission[];
  /** 仅由原宿主的当前client主体锁投影，不能从请求字段或客户缓存补入。 */
  profileAccount?: AccountView;
  settlementPermissions: readonly SettlementPermission[];
  invoicePermissions: readonly InvoicePermission[];
  reportingPermissions: readonly ReportingPermission[];
  billingPermissions: readonly BillingPermission[];
  transportPermissions: readonly TransportPermission[];
  resourceSafetyPermissions: readonly ResourceSafetyPermission[];
  communicationPermissions: readonly CommunicationPermission[];
  benefitsPermissions: readonly BenefitsPermission[];
  orderPermissions: readonly OrderPermission[];
  planPermissions: readonly PlanPermission[];
  waybillPermissions: readonly WaybillPermission[];
  handoverPermissions: readonly HandoverPermission[];
}
export interface MultimodalExecution {
  run<T>(request: ExecutionRequest, work: (repository: MultimodalRepository, access: MultimodalAccess) => Promise<T>): Promise<T>;
}

export class MultimodalService {
  readonly operations: MultimodalOperationsReadService;
  readonly operationsCases: OperationsCaseService;
  readonly supportReplyDrafts: MultimodalSupportReplyDraftService;
  readonly customerCommunications: MultimodalCustomerCommunicationService;
  readonly publishing: MultimodalPublishingService;
  readonly portal: MultimodalPortalService;
  readonly customerProfile: MultimodalCustomerProfileService;
  readonly settlements: MultimodalSettlementService;
  readonly invoices: MultimodalInvoiceService;
  readonly reporting: MultimodalReportingService;
  readonly directory: MultimodalDirectoryService;
  readonly billing: MultimodalBillingService;
  readonly transportResources: MultimodalTransportResourcesService;
  readonly resourceSafety: MultimodalResourceSafetyService;
  readonly communications: MultimodalCommunicationService;
  readonly benefits: MultimodalBenefitsService;
  readonly orders: MultimodalOrdersService;
  readonly transportPlans: MultimodalTransportPlansService;
  readonly waybills: MultimodalWaybillsService;
  readonly handovers: MultimodalHandoversService;
  readonly containers: MultimodalContainersService;
  constructor(private readonly execution: MultimodalExecution, private readonly clock: () => Date = () => new Date(), communicationSources: CommunicationSources = {}, portalSources: Pick<PortalSources, "files" | "targets" | "prices"> = {}, publishingHost: { recipientContext?: PublishingRecipientAuthority; jobs?: ReportJobs; governanceSubject?: GovernanceSubjectAuthority } = {}) {
    this.portal = new MultimodalPortalService(execution, { ...createMultimodalPortalSources(() => this.portal), ...portalSources,
      events: { appendIn: async (context, event) => {
        if (Date.parse(event.effectiveAt) > clock().getTime()) throw new MultimodalError("state_conflict", "未来生效发布尚需原定时作业接点，请保留审核稿或到时发布");
        await this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess },
          await portalCommunicationEvent(context.store as MultimodalRepository, event));
      } } }, clock);
    this.customerProfile = new MultimodalCustomerProfileService(execution, createMultimodalAccountSource(), undefined, clock);
    const financeSources = createMultimodalFinanceSources(() => this);
    this.settlements = new MultimodalSettlementService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), financeSources.settlements, clock);
    this.invoices = new MultimodalInvoiceService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), financeSources.invoices, clock);
    this.reporting = new MultimodalReportingService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), createMultimodalReportingSources(() => this), clock);
    const operationsSources = createOperationsSources(platformOperationsAuthority, coreOperationsPage, this.reporting);
    this.operations = new MultimodalOperationsReadService(execution, operationsSources, clock);
    const settlementAuthority = new SettlementContextRunner(execution, async (store, id, access) => this.visible(store, await store.find(id), access), financeSources.settlements, clock);
    const invoiceAuthority = new InvoiceContextRunner(execution, async (store, id, access) => this.visible(store, await store.find(id), access), financeSources.invoices, clock);
    const governance = createGovernanceSources({ operations: operationsSources, services: () => this, subject: publishingHost.governanceSubject,
      financeRead: async (context, enterpriseId, domain) => {
        if (domain === "settlements") await settlementAuthority.authorize(await settlementAuthority.context(context.store, context.access, enterpriseId), "settlements:read");
        else await invoiceAuthority.authorize(await invoiceAuthority.context(context.store, context.access, enterpriseId), "invoices:read");
      } });
    this.directory = new MultimodalDirectoryService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), clock);
    this.publishing = new MultimodalPublishingService(execution, createMultimodalPublishingSources(() => this, publishingHost.recipientContext),
      createReportingSubscriptionSources(this.reporting, context => ({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess })), publishingHost.jobs, clock);
    this.billing = new MultimodalBillingService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), clock);
    this.transportResources = new MultimodalTransportResourcesService(execution, clock);
    this.resourceSafety = new MultimodalResourceSafetyService(execution, clock);
    const orderCommunications = createOrderCommunicationSources(() => this.orders), planCommunications = createPlanCommunicationSource(() => this.transportPlans),
      waybillCommunications = createWaybillCommunicationSource(() => this.waybills), handoverCommunications = createHandoverCommunicationSource(() => this.handovers), containerCommunications = createContainerCommunicationSource(() => this.containers);
    this.communications = new MultimodalCommunicationService(execution, { ...orderCommunications,
      governance: governance.governance,
      closure: createSupportClosureSource(orderCommunications.business!),
      publishedMessage: (context, event) => { const value = readPublishingEvent(event); return value ? this.publishing.messageIn({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, value) : Promise.resolve(undefined); },
      event: (context, event) => readPublishingEvent(event) ? this.publishing.messageIn({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, readPublishingEvent(event)!).then(() => undefined) : event.object.objectType === "project-plan" ? createProjectCommunicationSource(() => this.transportPlans.projects, () => this.orders)(context, event)
        : ["content", "cooperation"].includes(event.object.objectType) ? createPortalCommunicationSource(() => this.portal)(context, event)
        : ["grant", "binding", "seal", "tracking"].includes(event.object.objectType) ? containerCommunications(context, event)
        : ["handover", "quality", "task"].includes(event.object.objectType) ? handoverCommunications(context, event)
        : ["waybill", "booking"].includes(event.object.objectType) ? waybillCommunications(context, event)
        : ["plan", "commission"].includes(event.object.objectType) ? planCommunications(context, event) : orderCommunications.event!(context, event),
      ...communicationSources }, clock);
    this.operationsCases = new OperationsCaseService(execution, createGovernanceIntakeSources({ operations: operationsSources, authorities: governance.authorities,
      communication: this.communications, producer: this.communications, clock }), clock);
    this.benefits = new MultimodalBenefitsService(execution, async (store, id, access) => this.visible(store, await store.find(id), access), createMultimodalBenefitSources(), clock);
    this.orders = new MultimodalOrdersService(execution, { billing: this.billing, benefits: this.benefits.transactions, addresses: this.customerProfile,
      payments: { observeIn: (context, order) => this.settlements.payments.observeIn({ store: context.store as MultimodalRepository, access: context.access }, order) },
      events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, CommunicationEvent.parse(event)) } }, clock);
    this.transportPlans = new MultimodalTransportPlansService(execution, { billing: this.billing, payments: { observeIn: (context, order) => this.settlements.payments.observeIn({ store: context.store as MultimodalRepository, access: context.access }, order) }, executionFacts: createWaybillExecutionFacts(context => context.store as MultimodalRepository),
      projects: { orders: this.orders.projects, executionFacts: createProjectWaybillExecutionFacts(context => context.store as MultimodalRepository),
        events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, projectCommunicationEvent(event)) } },
      events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess },
        CommunicationEvent.parse({ ...event, requesterUserId: null })) } }, clock);
    this.waybills = new MultimodalWaybillsService(execution, {
      projects: this.transportPlans.projects,
      containers: { assertLoadIn: (context, waybill, occurredAt) => this.containers.assertLoadIn({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, waybill, occurredAt),
        assertDepartIn: (context, trip) => this.containers.assertDepartIn({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, trip) },
      handovers: { assertLoadIn: (context, waybill, occurredAt) => this.handovers.assertLoadIn({ ...context,
        store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, waybill, occurredAt) },
      payments: { observeIn: (context, order) => this.settlements.payments.observeIn({ store: context.store as MultimodalRepository, access: context.access }, order) },
      events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess },
        CommunicationEvent.parse({ ...event, requesterUserId: null })) },
      bookingEvents: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess }, CommunicationEvent.parse(event)) }
    }, clock);
    this.handovers = new MultimodalHandoversService(execution, {
      waybills: this.waybills.workflow, projects: this.transportPlans.projects,
      events: { appendIn: (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess },
        CommunicationEvent.parse({ ...event, requesterUserId: null })) }
    }, clock);
    this.containers = new MultimodalContainersService(execution, { orders: this.orders,
      events: { appendIn: async (context, event) => this.communications.appendIn({ store: context.store as MultimodalRepository, access: context.access as MultimodalAccess },
        await containerCommunicationEvent(context.store as MultimodalRepository, event)) } }, clock);
    // 箱货继续复用原交接权威；项目散货也须通过实际预留和场站装载门槛。
    this.containers.workflow.authority.dependencies.waybills = this.waybills.workflow;
    this.containers.workflow.authority.dependencies.projects = this.transportPlans.projects;
    this.supportReplyDrafts = new MultimodalSupportReplyDraftService(execution, this.communications,
      createSupportReplyDraftSender(execution, this.communications, () => this.supportReplyDrafts), clock);
    this.customerCommunications = new MultimodalCustomerCommunicationService(this.communications, execution,
      createCustomerCommunicationSources(this.orders, context => customerSupportOrganizationsIn((context.store as MultimodalRepository).customerProfile, context)));
  }
  page(principal: CorePrincipal, input: unknown) {
    const query = EnterpriseQuery.parse(input);
    return this.execution.run({ principal, permission: "enterprise:read", purpose: "business" }, (store, access) => store.page(query, access));
  }
  async assertEnterpriseReadIn(store: EnterpriseRepository, access: EnterpriseAccess, id: string) {
    if (!access.enterpriseRead) throw new MultimodalError("denied", "缺少当前企业资料读取权限");
    await this.visible(store, await store.find(id), access);
  }
  get(principal: CorePrincipal, id: string) {
    Id.parse(id);
    return this.execution.run({ principal, permission: "enterprise:read", purpose: "business" },
      async (store, access) => this.visible(store, await store.find(id), access));
  }
  receipt(principal: CorePrincipal, operationId: string) {
    Id.parse(operationId);
    return this.execution.run({ principal, permission: "operations:read", purpose: "original_receipt" }, async (store, access) => {
      const previous = await store.operationReceipt(operationId);
      if (!previous || previous.actorId !== access.userId) return { status: "unavailable" } as const;
      if (isProjectPlansOperationReceipt(previous)) {
        await this.transportPlans.projects.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isOperationsCaseReceipt(previous)) return { status: "recorded", receipt: await this.operationsCases.assertReceiptIn({ store, access, principal }, previous) } as const;
      if (isPortalOperationReceipt(previous)) {
        await this.portal.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if ("profile" in previous) {
        const permission = previous.profile.kind === "address" ? "addresses:read" : "profile:read";
        if (!access.profilePermissions.includes(permission)) throw new MultimodalError("denied", "缺少当前原资料读取权限");
        await this.customerProfile.assertReceiptIn({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isContainerOperationReceipt(previous)) {
        await this.containers.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isHandoverOperationReceipt(previous)) {
        await this.handovers.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isWaybillOperationReceipt(previous)) {
        if (previous.records.every(record => record.kind === "booking")) await this.waybills.bookings.assertReceipt({ store, access, principal }, previous);
        else await this.waybills.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if ("records" in previous) {
        if ("orderId" in previous) await this.transportPlans.assertReceipt({ store, access, principal }, previous);
        else await this.orders.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (isSupportDraftOperationReceipt(previous)) {
        return { status: "recorded", receipt: await this.supportReplyDrafts.receiptIn({ store, access, principal }, previous) } as const;
      }
      if (isPublishingOperationReceipt(previous)) {
        await this.publishing.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous; return { status: "recorded", receipt } as const;
      }
      if ("communications" in previous) {
        await this.communications.assertReceipt({ store, access, principal }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if ("safety" in previous) {
        await this.resourceSafety.assertReceipt({ store, access }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if ("record" in previous) {
        await this.transportResources.assertReceipt({ store, access }, previous);
        const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
        return { status: "recorded", receipt } as const;
      }
      if (!previous.billing && !previous.benefits && !previous.settlement && !previous.invoice && !previous.reporting && !access.enterpriseRead) throw new MultimodalError("denied", "缺少当前企业资料读取权限");
      await this.visible(store, await store.find(previous.enterprise.id), access);
      if (previous.enterprise.tenantId !== access.tenantId) throw new MultimodalError("denied", "原收据范围不符");
      if (previous.member) await this.requireMemberRead(store, previous.enterprise, access);
      await this.directory.assertReceipt(store, access, previous);
      await this.settlements.assertReceipt(store, access, previous);
      await this.invoices.assertReceipt(store, access, previous);
      await this.reporting.assertReceipt(store, access, previous);
      await this.billing.assertReceipt(store, access, previous);
      await this.benefits.assertReceipt(store, access, previous, principal.audience);
      const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous;
      return { status: "recorded", receipt } as const;
    });
  }
  customerOrderReceipt(principal: CorePrincipal, operationId: string) {
    Id.parse(operationId);
    if (principal.audience !== "client") throw new MultimodalError("denied", "客户原操作入口仅供原货主身份使用");
    return this.execution.run({ principal, permission: "orders:self", purpose: "original_receipt" }, async (store, access) => {
      const previous = await store.orders.operation(operationId);
      if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId) return { status: "unavailable" } as const;
      await this.orders.assertReceipt({ store, access, principal }, previous.receipt);
      const { actorId: _actorId, fingerprint: _fingerprint, ...receipt } = previous.receipt;
      return { status: "recorded", receipt } as const;
    });
  }
  submit(principal: CorePrincipal, input: unknown) {
    const parsed = SubmitEnterprise.parse(input);
    return this.change(principal, "enterprise:submit", parsed, undefined, async (store, access) => {
      if (await store.findByCreditCode(parsed.creditCode)) throw new MultimodalError("state_conflict", "该主体已登记，请联系开通人员核对原申请");
      const now = this.clock().toISOString(), { operationId: _operationId, ...fields } = parsed;
      const enterprise: Enterprise = { ...fields, id: randomUUID(), tenantId: access.tenantId, createdBy: access.userId,
        organizationId: access.organizationId, state: "submitted", revision: 1, reviewNote: null, reviewedBy: null,
        reviewedAt: null, administratorId: null, createdAt: now, updatedAt: now };
      await store.insert(enterprise); return enterprise;
    });
  }
  review(principal: CorePrincipal, id: string, input: unknown) {
    Id.parse(id); const parsed = ReviewEnterprise.parse(input);
    return this.change(principal, "onboarding:review", parsed, id, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access);
      this.expected(enterprise, parsed.expectedRevision);
      if (enterprise.state !== "submitted") throw new MultimodalError("state_conflict", "只有待审核申请可以审核");
      const updated = this.next(enterprise, { state: parsed.decision === "approve" ? "approved" : "rejected",
        reviewNote: parsed.note, reviewedBy: access.userId, reviewedAt: this.clock().toISOString() });
      await store.update(updated, parsed.expectedRevision); return updated;
    });
  }
  resubmit(principal: CorePrincipal, id: string, input: unknown) {
    Id.parse(id); const parsed = ResubmitEnterprise.parse(input);
    return this.change(principal, "enterprise:submit", parsed, id, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access);
      this.expected(enterprise, parsed.expectedRevision);
      if (enterprise.createdBy !== access.userId) throw new MultimodalError("denied", "只有原申请办理人可以补充并重提申请");
      if (enterprise.state !== "rejected") throw new MultimodalError("state_conflict", "只有审核未通过的申请可以补充并重提");
      const duplicate = await store.findByCreditCode(parsed.creditCode);
      if (duplicate && duplicate.id !== id) throw new MultimodalError("state_conflict", "该主体已有其他申请，请核对原记录");
      const { operationId: _operationId, expectedRevision: _revision, ...fields } = parsed;
      // 上次审核意见保留在不可变原收据；当前申请重新进入审核，不能继承旧批准。
      const updated = this.next(enterprise, { ...fields, state: "submitted", reviewNote: null, reviewedBy: null, reviewedAt: null });
      await store.update(updated, parsed.expectedRevision); return updated;
    });
  }
  activate(principal: CorePrincipal, id: string, input: unknown) {
    Id.parse(id); const parsed = ActivateEnterprise.parse(input);
    return this.change(principal, "onboarding:activate", parsed, id, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access);
      this.expected(enterprise, parsed.expectedRevision);
      if (enterprise.state !== "approved") throw new MultimodalError("state_conflict", "企业须先通过资料审核");
      if (access.authorizedAdministratorId !== parsed.administratorId) throw new MultimodalError("denied", "尚未核定原账号及Core成员授权");
      const target = access.administratorScope;
      if (!target || !(target.dataScope === "all" || target.dataScope === "own" && enterprise.createdBy === parsed.administratorId
        || target.dataScope === "organization" && target.organizationId !== null && enterprise.organizationId === target.organizationId))
        throw new MultimodalError("denied", "原账号的数据范围不能读取本企业，请由原账号管理人员核对授权");
      await store.activateAdministrator(id, parsed.administratorId, parsed.evidence);
      const updated = this.next(enterprise, { state: "active", administratorId: parsed.administratorId });
      await store.update(updated, parsed.expectedRevision); return updated;
    }, parsed.administratorId);
  }
  setAvailability(principal: CorePrincipal, id: string, input: unknown) {
    Id.parse(id); const parsed = SetEnterpriseAvailability.parse(input);
    return this.change(principal, "onboarding:suspend", parsed, id, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access);
      this.expected(enterprise, parsed.expectedRevision);
      if (enterprise.state !== (parsed.enabled ? "suspended" : "active")) throw new MultimodalError("state_conflict", "企业当前状态不能执行此操作");
      const updated = this.next(enterprise, { state: parsed.enabled ? "active" : "suspended", reviewNote: parsed.reason });
      await store.update(updated, parsed.expectedRevision); return updated;
    });
  }
  members(principal: CorePrincipal, id: string) {
    Id.parse(id);
    return this.execution.run({ principal, permission: "members:read", purpose: "business" }, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access);
      await this.requireMemberRead(store, enterprise, access);
      return store.members(id);
    });
  }
  setMember(principal: CorePrincipal, id: string, input: unknown): Promise<Receipt> {
    Id.parse(id); const parsed = SetEnterpriseMember.parse(input);
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, "members:manage", id, parsed])).digest("hex");
    return this.execution.run({ principal, permission: "members:manage", purpose: "business", write: true,
      startsNewBusiness: parsed.active, administratorId: parsed.userId, enablingMember: parsed.active }, async (store, access) => {
      const enterprise = await this.visible(store, await store.find(id), access), members = await store.members(id);
      // 政府全局读取及公共租户管理员都不自动取得企业成员管理权。
      if (access.supervisionRead || !members.some(member => member.userId === access.userId && member.active && member.role === "administrator"))
        throw new MultimodalError("denied", "只有本企业当前管理员可以办理企业成员关系");
      const prior = await store.receipt(parsed.operationId);
      if (prior) {
        if (prior.actorId !== access.userId || prior.fingerprint !== fingerprint || !prior.member)
          throw new MultimodalError("operation_conflict", "操作号已用于其他请求，请核对原结果");
        return { operationId: parsed.operationId, enterprise: prior.enterprise, member: prior.member };
      }
      const previous = members.find(member => member.userId === parsed.userId);
      if ((previous?.revision ?? 0) !== parsed.expectedRevision)
        throw new MultimodalError("revision_conflict", "成员关系已变化，请重新读取");
      if (parsed.expectedRevision === Number.MAX_SAFE_INTEGER) throw new MultimodalError("state_conflict", "成员修订已达上限");
      if (parsed.active) {
        if (enterprise.state !== "active") throw new MultimodalError("state_conflict", "企业未启用新增业务，不能启用成员关系");
        const scope = access.administratorScope;
        if (access.authorizedAdministratorId !== parsed.userId || !scope || !(scope.dataScope === "all"
          || scope.dataScope === "own" && enterprise.createdBy === parsed.userId
          || scope.dataScope === "organization" && scope.organizationId !== null && scope.organizationId === enterprise.organizationId))
          throw new MultimodalError("denied", "目标账号尚未具备本企业所需的原账号、Core分配及数据范围");
      } else if (!previous) throw new MultimodalError("not_found", "该成员关系不存在");
      if (previous?.active && previous.role === "administrator" && (!parsed.active || parsed.role !== "administrator")
        && !members.some(member => member.userId !== parsed.userId && member.active && member.role === "administrator"))
        throw new MultimodalError("state_conflict", "须保留至少一名企业管理员处理原业务责任");
      const member: EnterpriseMember = { enterpriseId: id, userId: parsed.userId, role: parsed.role, active: parsed.active,
        evidence: parsed.evidence, revision: parsed.expectedRevision + 1, updatedAt: this.clock().toISOString() };
      await store.setMember(member, parsed.expectedRevision);
      await store.saveReceipt({ operationId: parsed.operationId, enterprise, member, actorId: access.userId, fingerprint });
      return { operationId: parsed.operationId, enterprise, member };
    });
  }
  private async requireMemberRead(store: EnterpriseRepository, enterprise: Enterprise, access: EnterpriseAccess) {
    if (!access.membersRead) throw new MultimodalError("denied", "缺少当前成员读取权限");
    if (!access.globalRead && !await store.hasMembership(enterprise.id, access.userId))
      throw new MultimodalError("denied", "成员资料只向当前企业成员或获权政府人员开放");
  }
  private change<T extends { operationId: string }>(principal: CorePrincipal, permission: Permission, input: T,
    id: string | undefined, work: (store: EnterpriseRepository, access: EnterpriseAccess) => Promise<Enterprise>, administratorId?: string): Promise<Receipt> {
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, permission, id ?? null, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true,
      startsNewBusiness: permission === "enterprise:submit" || permission === "onboarding:activate", administratorId }, async (store, access) => {
      const previous = await store.receipt(input.operationId);
      if (previous) {
        if (previous.actorId !== access.userId || previous.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "操作号已用于其他请求，请核对原结果");
        await this.visible(store, await store.find(previous.enterprise.id), access);
        return { operationId: input.operationId, enterprise: previous.enterprise };
      }
      const enterprise = await work(store, access);
      await store.saveReceipt({ operationId: input.operationId, actorId: access.userId, fingerprint, enterprise });
      return { operationId: input.operationId, enterprise };
    });
  }
  private async visible(store: EnterpriseRepository, value: Enterprise | undefined, access: EnterpriseAccess): Promise<Enterprise> {
    if (!value || value.tenantId !== access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见");
    const withinScope = access.dataScope === "all" || access.dataScope === "own" && value.createdBy === access.userId
      || access.dataScope === "organization" && access.organizationId !== null && value.organizationId === access.organizationId;
    if (!access.globalRead && (!withinScope || value.createdBy !== access.userId && !await store.hasMembership(value.id, access.userId)))
      throw new MultimodalError("not_found", "企业不存在或不可见");
    return value;
  }
  private expected(value: Enterprise, expectedRevision: number) {
    if (value.revision !== expectedRevision) throw new MultimodalError("revision_conflict", "资料已变化，请重新读取后处理");
    if (value.revision === Number.MAX_SAFE_INTEGER) throw new MultimodalError("state_conflict", "资料修订已达上限");
  }
  private next(value: Enterprise, patch: Partial<Enterprise>): Enterprise {
    return { ...value, ...patch, revision: value.revision + 1, updatedAt: this.clock().toISOString() };
  }
}
