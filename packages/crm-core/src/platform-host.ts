import { attachCrmPlatformData, bindCrmPlatformDataClient, type CrmPlatformDataFactory } from "./platform-data-port";
export { attachCrmPlatformData, bindCrmPlatformDataClient } from "./platform-data-port";
export type { CrmPlatformDataFactory, CrmPlatformDataPort } from "./platform-data-port";
/** 独立 CRM 适配只消费公共身份、Core 授权、事务与审计；不注册到平台壳或修改公共角色。
 * 首次绑定资格由公共绑定服务裁定，日常设置和本人原收据继续核当前 CRM 管理权限。 */
import { isCoreVersionSupported, type CoreBinding, type CorePrincipal, type CoreScopeReference, type CoreScopeRequest,
  type CoreTransaction } from "@rental-os/core-contracts";
import type { CoreDeploymentAvailability } from "@rental-os/core-host";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import { PlatformCoreAccess, type PlatformCoreBusinessAudit, type PlatformCoreTransaction,
  type PlatformCoreUsers, type PlatformCoreTermPolicy } from "@rental-os/platform-core-host";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError, type CrmConfiguration, type CrmRenewalCheck } from "./contracts";
import { createPostgresCrmExecution, createPostgresCrmRepository, readCrmRemoval } from "./postgres";
import type { CrmStoredReceipt } from "./ports";
import { createCrmServer } from "./server";
import { CrmSettingsService } from "./service";
import { CrmCustomerService } from "./customer-service";
import { CrmOpportunityService } from "./opportunity-service";
import { createPostgresCrmOpportunityExecution, lockCrmOpportunityParent } from "./opportunity-postgres";
import { createCrmCustomerAccessService, type CrmCustomerAccessService } from "./customer-access-service";
import { CrmContactService } from "./contact-service";
import { CrmContactPointService } from "./contact-point-service";
import { createPostgresCrmContactPointExecution } from "./contact-point-postgres";
import { CrmOutreachService } from "./outreach-service";
import { CrmLeadOutreachService } from "./lead-outreach-service";
import { createCrmLeadOutreachExecution } from "./lead-outreach-postgres";
import { createPostgresCrmOutreachExecution } from "./outreach-postgres";
import { createCrmOutreachAuthority } from "./outreach-platform";
import { CrmOutreachDeliveryService, type CrmOutreachChannel } from "./outreach-delivery-service";
import { createPostgresCrmOutreachDelivery } from "./outreach-delivery-postgres";
import { CrmLeadOutreachDeliveryService } from "./lead-outreach-delivery-service";
import { createPostgresCrmLeadOutreachDelivery } from "./lead-outreach-delivery-postgres";
import { CrmOutreachTemplateService } from "./outreach-template-service";
import { createPostgresCrmOutreachTemplates } from "./outreach-template-postgres";
import { CrmLeadOutreachTemplateService } from "./lead-outreach-template-service";
import { createPostgresCrmLeadOutreachTemplates } from "./lead-outreach-template-postgres";
import { CrmOutreachRunService } from "./outreach-run-service";
import { CrmLeadOutreachRunService } from "./lead-outreach-run-service";
export { CrmOutreachRunService } from "./outreach-run-service";
export { createCrmSmtpOutreachChannel } from "./outreach-smtp";
export type { CrmOutreachChannel } from "./outreach-delivery-service";
import { CrmOutreachFeedbackService } from "./outreach-feedback-service";
import { createCrmOutreachFeedbackAuthority } from "./outreach-feedback-platform";
export { CrmOutreachFeedbackService } from "./outreach-feedback-service";
import { CrmAcquisitionService } from "./acquisition-service";
import { createCrmAcquisitionAuthority } from "./acquisition-platform";
import { createCrmAcquisitionLeadParticipant } from "./acquisition-lead-participant";
import { readCrmAcquisitionDuplicateSuspect } from "./duplicate-postgres";
export { CrmAcquisitionService } from "./acquisition-service";
import { CrmAcquisitionDiscoveryService } from "./acquisition-discovery-service";
import type { CrmAcquisitionDiscoverySource } from "./acquisition-discovery-source";
export { CrmAcquisitionDiscoveryService } from "./acquisition-discovery-service";
export { createCrmAcquisitionDiscoverySource } from "./acquisition-discovery-source";
export type { CrmAcquisitionDiscoverySource, CrmDiscoveryConnection, CrmDiscoveryContext } from "./acquisition-discovery-source";
import { createPostgresCrmContactExecution } from "./contact-postgres";
import { createCrmCustomerAuthority } from "./customer-platform";
import { createPostgresCrmCustomerExecution, PostgresCrmCustomerRepository } from "./customer-postgres";
import { createPostgresCrmAiResearch, type CrmAiResearchReader } from "./ai-research-postgres";
import { createCrmAiResearchAuthority } from "./ai-research-platform";
import { createCrmAgentGoalAuthority } from "./agent-goal-platform";
import { CrmAgentGoalService } from "./agent-goal-service";
import { createCrmAgentGoalBoundary } from "./agent-goal-boundary";
import type { CrmAttachmentScope } from "./attachment-contracts";
import type { CrmAttachmentPermission, CrmFileAssetReader } from "./attachment-runtime";
export { createCrmAttachmentRuntime, type CrmFileAssetVerificationPort } from "./attachment-runtime";
import { createCrmTimelineAuthority } from "./timeline-platform";
import { createPostgresCrmTimelineExecution } from "./timeline-postgres";
import { CrmTimelineService } from "./timeline-service";
import type { AutomationIdentityReader } from "@rental-os/platform-server/automation";
import type { CoreServerContribution, CoreManifest } from "@rental-os/core-contracts";
import type { AutomationEventHandoff } from "@rental-os/platform-server/automation";
import { createCrmAutomation } from "./automation";
import { createCrmSegmentAutomation } from "./segment-automation";
import { createCrmOutreachAutomation } from "./outreach-automation";
export { createCrmAutomation } from "./automation";
import { CrmManualActivityService } from "./manual-activity-service";
import { createPostgresCrmManualActivityExecution, lockCrmManualActivityAttachment } from "./manual-activity-postgres";
import { CrmCustomerTaskService } from "./customer-task-service";
import { CrmCustomerHistoryService } from "./customer-history-service";
import { createPostgresCrmCustomerHistory } from "./customer-history-postgres";
import { ForbiddenException, HttpException } from "@nestjs/common";
import { createPostgresCrmCustomerTaskExecution } from "./customer-task-postgres";
import type { CollaborationObjectParticipant } from "@rental-os/core-contracts/collaboration";
import { lockCrmServiceMember } from "./collaboration-services";
import { createPostgresCrmTaskReminderGeneration, createPostgresCrmTaskReminderInbox } from "./task-reminder-postgres";
import { CrmCustomerHandoffService } from "./customer-handoff-service";
import { createPostgresCrmCustomerHandoffExecution } from "./customer-handoff-postgres";
import { CrmLeadService } from "./lead-service";
import { createPostgresCrmLeadExecution, lockCrmLeadParent } from "./lead-postgres";
import { createCrmLeadAuthority } from "./lead-platform";
import { CrmLeadContactPointService } from "./lead-contact-point-service";
import { createCrmLeadContactPointExecution } from "./lead-contact-point-postgres";
import { CrmLeadConversionService } from "./lead-conversion-service";
import { createPostgresCrmLeadConversionParticipant } from "./lead-conversion-postgres";
import { CrmLeadTaskService } from "./lead-task-service";
import { CrmLeadRecordHistoryService } from "./lead-record-service";
import { CrmDuplicateService } from "./duplicate-service";
import { createPostgresCrmDuplicateExecution } from "./duplicate-postgres";
import { createCrmDuplicateAuthority } from "./duplicate-platform";
import { createCrmImportAuthority } from "./import-platform";
import { CrmImportBatchService } from "./import-service";
import { CrmImportExecutionService } from "./import-execution-service";
import { createCrmImportDomainParticipant, createCrmImportWorkerAuthority } from "./import-execution-platform";
export { createCrmImportRuntime, type CrmImportFiles, type CrmImportRuntime } from "./import-runtime";
import { CrmExportService } from "./export-service";
import { createCrmExportAuthority } from "./export-platform";
import { CrmCustomerMergeService } from "./customer-merge-service";
import { createCrmCustomerMergeAuthority } from "./customer-merge-platform";
import { resolveCrmCustomerId } from "./customer-merge-location";
import { CrmCustomerArchiveService } from "./customer-archive-service";
import { createPostgresCrmCustomerArchiveExecution } from "./customer-archive-postgres";
import type { CrmPendingRecordUploads } from "./record-archive-dependencies";
export { createCrmExportRuntime, type CrmExportRuntime } from "./export-runtime";

export interface CrmPlatformHost<Tx extends PlatformCoreTransaction> {
  aiResearch: CrmAiResearchReader<Tx>;
  agentGoals: CrmAgentGoalService<Tx>;
  automation?: ReturnType<typeof createCrmAutomation<Tx>>;
  outreachAutomation?: ReturnType<typeof createCrmOutreachAutomation<Tx>>;
  segmentAutomation?: ReturnType<typeof createCrmSegmentAutomation<Tx>>;
  segments?: ReturnType<typeof createCrmSegmentAutomation<Tx>>["service"];
  maintenance?: ReturnType<typeof createCrmAutomation<Tx>>["maintenance"];
  outreachRules?: ReturnType<typeof createCrmOutreachAutomation<Tx>>["rules"];
  automationRules?: ReturnType<typeof createCrmAutomation<Tx>>["rules"];
  automationExecutions?: ReturnType<typeof createCrmAutomation<Tx>>["executions"];
  outreach: CrmOutreachService;
  leadOutreach: CrmLeadOutreachService;
  leadOutreachDelivery: CrmLeadOutreachDeliveryService<Tx>;
  outreachDelivery: CrmOutreachDeliveryService<Tx>;
  outreachTemplates: CrmOutreachTemplateService;
  leadOutreachTemplates: CrmLeadOutreachTemplateService;
  outreachRuns: CrmOutreachRunService<Tx>;
  leadOutreachRuns: CrmLeadOutreachRunService<Tx>;
  outreachFeedback: CrmOutreachFeedbackService<Tx>;
  acquisition: CrmAcquisitionService<Tx>;
  acquisitionDiscovery: CrmAcquisitionDiscoveryService<Tx>;
  leads: CrmLeadService;
  leadContactPoints: CrmLeadContactPointService;
  leadConversion: CrmLeadConversionService;
  leadTasks: CrmLeadTaskService;
  leadRecordHistory: CrmLeadRecordHistoryService<Tx>;
  duplicates: CrmDuplicateService;
  importBatches: CrmImportBatchService<Tx>;
  importExecution: CrmImportExecutionService<Tx>;
  exportJobs: CrmExportService<Tx>;
  customerMerges: CrmCustomerMergeService<Tx>;
  customerArchives: CrmCustomerArchiveService;
  opportunities: CrmOpportunityService;
  manualActivities: CrmManualActivityService;
  customerTasks: CrmCustomerTaskService;
  customerHistory: CrmCustomerHistoryService;
  customerHandoff: CrmCustomerHandoffService;
  reminderGeneration: ReturnType<typeof createPostgresCrmTaskReminderGeneration<Tx>>;
  reminderInbox: ReturnType<typeof createPostgresCrmTaskReminderInbox<Tx>>;
  customerAccess: CrmCustomerAccessService;
  service: CrmSettingsService; customers: CrmCustomerService; contacts: CrmContactService; contactPoints: CrmContactPointService; timeline: CrmTimelineService<Tx>;
  collaborationObjects: CollaborationObjectParticipant<Tx>; principals: PlatformPrincipalAuthority<Tx>; server: CoreServerContribution;
  serviceReads: ReturnType<typeof createCrmTimelineAuthority<Tx>>["serviceReads"];
  authorizeAttachment(tx: Tx, principal: CorePrincipal, scope: CrmAttachmentScope, action: CrmAttachmentPermission): Promise<{
    revalidate(): Promise<void>;
    leadRecordsAvailable?: boolean;
  }>;
}

function sameBinding(left: CoreBinding | undefined, right: CoreBinding | undefined): boolean {
  return left === undefined ? right === undefined : right !== undefined && left.coreId === right.coreId
    && left.tenantId === right.tenantId && !left.container && !right.container && left.bindingId === right.bindingId
    && left.revision === right.revision && left.dataVersion === right.dataVersion;
}

export function composeCrmPlatformHost<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx> & Pick<Tx, "$queryRaw">;
  platformData: CrmPlatformDataFactory<Tx>;
  users: PlatformCoreUsers<Tx> & AutomationIdentityReader<Tx>;
  audit: PlatformCoreBusinessAudit<Tx>;
  term: PlatformCoreTermPolicy<Tx>;
  deployment: CoreDeploymentAvailability;
  /** 由公共绑定运行时解析自己的活跃句柄；禁止类型断言代替运行时范围核验。 */
  resolveTransaction(transaction: CoreTransaction, scope: CoreScopeReference): Tx;
  /** 已持原主体/成员锁时复用当前事务观察部署，避免另申请根连接。 */
  deploymentForTransaction?: (transaction: Tx) => CoreDeploymentAvailability;
  attachmentAssets?: (transaction: Tx) => CrmFileAssetReader;
  /** 宿主通过公共文件模型观察原客户在途上传；不迁移或重建文件会话。缺参加者禁止合并提交。 */
  pendingCustomerUploads?: (transaction: Tx, tenantId: string, customerIds: string[]) => Promise<boolean>;
  /** 公共文件模型提供最多501条原在途主关联；归档沿CRM真实关系检查，不读签名或提供者。 */
  pendingRecordUploads?: CrmPendingRecordUploads<Tx>;
  timelineParticipants?: Parameters<typeof createCrmTimelineAuthority<Tx>>[0]["participants"];
  verifyRenewalOn?(tx: Tx, principal: CorePrincipal, customerId: string, check: CrmRenewalCheck): Promise<void>;
  reminderWorkerConfigured?: boolean;
  outreachChannel?: CrmOutreachChannel<Tx>;
  outreachWorkerState?: () => "disabled" | "stopped" | "running";
  outreachFeedbackConfigured?: boolean;
  acquisitionIngressConfigured?: boolean;
  acquisitionDiscoverySources?: readonly CrmAcquisitionDiscoverySource<Tx>[];
  acquisitionDiscoveryWorkerState?: () => "disabled" | "stopped" | "running";
  automationManifest?: CoreManifest;
  automationHandoff?: () => AutomationEventHandoff<Tx>;
  automationWorkerState?: () => "disabled" | "stopped" | "running";
}): CrmPlatformHost<Tx> {
  const resolveTransaction = input.resolveTransaction;
  input = { ...input, database: bindCrmPlatformDataClient(input.database, input.platformData),
    resolveTransaction: (handle, scope) => attachCrmPlatformData(resolveTransaction(handle, scope), input.platformData) };
  const principals = new PlatformPrincipalAuthority<Tx>(input.users);
  const access = new PlatformCoreAccess<Tx>(input.term, input.deployment, input.deploymentForTransaction);
  const automation = input.automationManifest ? createCrmAutomation({ ...input, principals, access,
    manifest: input.automationManifest, handoff: input.automationHandoff, workerState: input.automationWorkerState, channel: input.outreachChannel }) : undefined;
  const reminderGeneration = createPostgresCrmTaskReminderGeneration({ database: input.database,
    authorize: async (tx, member, kind) => {
      const validate = async () => {
        const user = await lockCrmServiceMember(tx, input.users, member);
        const permissions = [kind === "lead" ? "crm:lead:read" : "crm:customer:read", "crm:task:read", "crm:task:process",
          ...(kind === "opportunity" ? ["crm:opportunity:read"] : [])];
        if (!["own", "all"].includes(user.dataScope) || permissions.some(permission => !hasEffectivePermission(user.permissions, permission)))
          throw new ForbiddenException("当前待办接收人已失去处理权限");
        await access.requireMember(tx, user, CRM_CORE_ID);
        await access.requireBusinessAdmission(tx, CRM_CORE_ID);
        const binding = await access.binding(tx, { tenantId: user.tenantId, coreId: CRM_CORE_ID });
        if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: kind === "lead" ? "0.1.23" : "0.1.18" }))
          throw new ForbiddenException("当前 CRM 绑定尚未提供提醒数据");
        return binding;
      };
      try {
        const original = await validate();
        return { opportunityProjections: isCoreVersionSupported(original.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.19" }), revalidate: async () => {
          if (!sameBinding(original, await validate())) throw new CrmError("denied", "提醒生成期间 CRM 绑定变化");
        } };
      } catch (error) {
        if (error instanceof HttpException && error.getStatus() === 403) return undefined;
        throw error;
      }
    }
  });
  const audit = (transaction: Tx, receipt: CrmStoredReceipt) => input.audit.recordCoreBusinessReceipt(transaction, {
    tenantId: receipt.settings.tenantId, userId: receipt.actorId, coreId: CRM_CORE_ID,
    targetType: "crm-settings", targetId: receipt.settings.tenantId, operationId: receipt.operationId,
    revision: receipt.settings.revision, fingerprint: receipt.fingerprint, state: receipt.action ?? "configured"
  });
  const execution = createPostgresCrmExecution<Tx>(input.database, {
    async authorize(transaction, request) {
      if (request.permission !== "manage" || request.purpose !== "business" && request.purpose !== "original_receipt"
        || request.purpose === "original_receipt" && request.mutation)
        throw new CrmError("denied", "CRM 请求不属于已登记的设置或原收据操作");
      const lease = await principals.lock(transaction, request.principal, request.principal.tenantId);
      const scope = { coreId: CRM_CORE_ID, tenantId: lease.principal.tenantId };
      let originalBinding: CoreBinding | undefined;
      const authorize = async (revalidation: boolean) => {
        const user = await lease.revalidate();
        if (user.isSaasAdmin || !hasEffectivePermission(user.permissions, "crm:settings:manage"))
          throw new CrmError("denied", "当前账号缺少 CRM 设置管理权限");
        if (request.purpose === "business") {
          await access.requireMember(transaction, user, CRM_CORE_ID);
          await access.requireBusinessAdmission(transaction, CRM_CORE_ID);
        }
        // 原收据只核本人原结果，不重新开放普通业务；现有角色权限与原绑定仍须有效。
        const binding = await access.binding(transaction, scope);
        if (!binding || !isCoreVersionSupported(binding.dataVersion, CRM_DATA_READABLE)
          || request.pipelineVersioning && !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.8" })
          || revalidation && !sameBinding(originalBinding, binding))
          throw new CrmError("denied", "CRM 原绑定已变化或数据版本不可读");
        originalBinding = binding;
        const current = await lease.revalidate();
        if (current.isSaasAdmin || !hasEffectivePermission(current.permissions, "crm:settings:manage"))
          throw new CrmError("denied", "当前 CRM 设置管理权限已变化");
        return current;
      };
      const user = await authorize(false);
      return { tenantId: user.tenantId, userId: user.id, revalidate: async () => { await authorize(true); } };
    },
    audit
  });

  const lockScope = async (transaction: Tx, request: CoreScopeRequest) => {
    if (request.principal.audience !== "operator" || request.scope.coreId !== CRM_CORE_ID || request.scope.container
      || request.scope.tenantId !== request.principal.tenantId)
      throw new CrmError("denied", "CRM 范围不符合当前租户主体");
    const lease = await principals.lockRead(transaction, { ...request.principal, audience: request.principal.audience });
    const authorize = async () => {
      const user = await lease.revalidate();
      if (user.isSaasAdmin) throw new CrmError("denied", "SaaS 管理身份不读取租户 CRM 业务配置");
      await access.requireMemberRead(transaction, user, CRM_CORE_ID);
      await access.requireBusinessAdmission(transaction, CRM_CORE_ID);
      const binding = await access.binding(transaction, request.scope);
      if (binding && !isCoreVersionSupported(binding.dataVersion, CRM_DATA_READABLE))
        throw new CrmError("denied", "CRM 原绑定数据版本不可读");
      const current = await lease.revalidate();
      if (current.isSaasAdmin) throw new CrmError("denied", "当前 CRM 主体已变化");
      return binding;
    };
    const binding = await authorize();
    return { binding, revalidate: async () => {
      if (!sameBinding(binding, await authorize())) throw new CrmError("denied", "CRM 范围读取期间绑定已变化");
    } };
  };
  const resolveAuthorizedBinding = (request: CoreScopeRequest) => input.database.$transaction(async transaction => {
    const scope = await lockScope(transaction, request);
    await scope.revalidate();
    return scope.binding;
  }, { isolationLevel: "ReadCommitted" });
  const readConfiguration = (binding: CoreBinding) => input.database.$transaction(async transaction => {
    const scope = await lockScope(transaction, { principal: principals.current(), scope: { coreId: CRM_CORE_ID, tenantId: binding.tenantId } });
    if (!sameBinding(binding, scope.binding)) throw new CrmError("denied", "CRM 就绪读取不属于当前绑定");
    const repository = createPostgresCrmRepository(transaction, binding.tenantId, receipt => audit(transaction, receipt));
    const settings = await repository.settings();
    const pipeline = settings ? await repository.pipeline(settings.pipelineVersion) : undefined;
    const configuration: CrmConfiguration | undefined = settings && pipeline ? { settings, pipeline } : undefined;
    await scope.revalidate();
    return configuration;
  }, { isolationLevel: "ReadCommitted" });
  const customerAuthority = createCrmCustomerAuthority({ principals, access, audit: input.audit });
  const leadAuthority = createCrmLeadAuthority({ principals, access });
  const importBatches = new CrmImportBatchService({ database: input.database, audit: input.audit, authorize: createCrmImportAuthority({ principals, access }).authorize });
  const exportJobs = new CrmExportService({ database: input.database, audit: input.audit,
    authorize: createCrmExportAuthority({ principals, access, customer: customerAuthority.authorize, lead: leadAuthority.authorize }).authorize });
  const customerMerges = new CrmCustomerMergeService({ database: input.database,
    authorize: createCrmCustomerMergeAuthority({ principals, access, customer: customerAuthority.authorize }).authorize,
    pendingCustomerUploads: input.pendingCustomerUploads,
    audit: (tx, preview) => input.audit.recordCoreBusinessReceipt(tx, { tenantId: preview.tenantId, userId: preview.actorId,
      coreId: CRM_CORE_ID, targetType: "crm-customer-merge-preview", targetId: preview.id, operationId: preview.operationId,
      revision: 1, fingerprint: preview.fingerprint, state: "preview_prepared" }),
    auditMerged: (tx, result) => input.audit.recordCoreBusinessReceipt(tx, { tenantId: result.tenantId, userId: result.actorId,
      coreId: CRM_CORE_ID, targetType: "crm-customer-merge", targetId: result.receipt.mergeId, operationId: result.receipt.operationId,
      revision: result.receipt.targetRevision, fingerprint: result.fingerprint, state: "merged" }) });
  const importExecution = new CrmImportExecutionService({ database: input.database, batches: importBatches, audit: input.audit,
    authorize: createCrmImportWorkerAuthority({ users: input.users, access }),
    domain: (tx, run, lease) => createCrmImportDomainParticipant(tx, run, lease, { users: input.users, access, audit: input.audit,
      customerCreated: automation?.created }) });
  const duplicateAuthority = createCrmDuplicateAuthority({ principals, access, customer: customerAuthority.authorize, lead: leadAuthority.authorize });
  const duplicates = new CrmDuplicateService(createPostgresCrmDuplicateExecution(input.database, duplicateAuthority));
  const leadExecution = createPostgresCrmLeadExecution({ database: input.database, users: input.users,
    access, audit: input.audit, authorize: leadAuthority.authorize, pendingRecordUploads: input.pendingRecordUploads,
    conversion: (tx, request, leadAccess) => createPostgresCrmLeadConversionParticipant(tx, request, {
      access: leadAccess, customerAuthority, leadAuthority, audit: input.audit, attachmentAssets: input.attachmentAssets,
      customerCreated: automation?.created }) });
  const leads = new CrmLeadService(leadExecution);
  const aiResearch = createPostgresCrmAiResearch(createCrmAiResearchAuthority({ principals, customer: customerAuthority, lead: leadAuthority }));
  const agentGoalAuthority = createCrmAgentGoalAuthority({ principals, access });
  // 目标的普通范围读取只需Agent读权；实际工具执行仍由aiResearch另核显式run，不相互借权。
  const goalResearch = createPostgresCrmAiResearch({ authorizeAgent: (tx, principal) => agentGoalAuthority.human(tx, principal, "read"),
    authorizeCustomer: (tx, request, resource) => customerAuthority.authorize(tx, request, resource), authorizeLead: leadAuthority.authorize });
  const agentGoals = new CrmAgentGoalService({ database: input.database, authority: agentGoalAuthority, research: goalResearch, audit: input.audit,
    boundary: createCrmAgentGoalBoundary({ principals, users: input.users, access, sources: input.acquisitionDiscoverySources }) });
  const leadOutreachDelivery = new CrmLeadOutreachDeliveryService(createPostgresCrmLeadOutreachDelivery({ database: input.database, audit: input.audit,
    authorize: (tx, request) => leadAuthority.authorize(tx, { principal: request.principal, action: "read", purpose: request.purpose,
      outreach: { action: request.action } }) }), input.outreachChannel);
  const leadOutreach = new CrmLeadOutreachService(createCrmLeadOutreachExecution(leadExecution), undefined, undefined, () => leadOutreachDelivery.configured());
  const leadOutreachTemplates = new CrmLeadOutreachTemplateService(createPostgresCrmLeadOutreachTemplates({ database: input.database, audit: input.audit,
    authorize: async (tx, request) => {
      const current = await leadAuthority.authorize(tx, { principal: request.principal, action: "read", purpose: request.purpose,
        outreachTemplate: { action: request.action } });
      return { ...current, automaticApprovalAllowed: current.automaticApprovalAllowed === true };
    } }), undefined, undefined, () => input.outreachWorkerState?.() ?? "disabled");
  const leadContactPoints = new CrmLeadContactPointService(createCrmLeadContactPointExecution(leadExecution));
  const leadConversion = new CrmLeadConversionService(leadExecution);
  const leadTasks = new CrmLeadTaskService(leadExecution);
  const leadRecordHistory = new CrmLeadRecordHistoryService({ database: input.database,
    authorize: (tx, principal) => customerAuthority.authorize(tx, { principal, action: "read", purpose: "business", mutation: false,
      leadRecordHistory: true }, "activity") });
  const customerHandoff = new CrmCustomerHandoffService(createPostgresCrmCustomerHandoffExecution({
    database: input.database, users: input.users, access, audit: input.audit,
    authorize: (tx, request) => customerAuthority.authorize(tx, { ...request, action: "read", mutation: false, customerHandoff: true })
  }));
  const manualActivities = new CrmManualActivityService(createPostgresCrmManualActivityExecution({ database: input.database, audit: input.audit,
    authorize: (tx, request) => request.scope.objectType === "lead" ? leadAuthority.authorize(tx, {
      principal: request.principal, action: "read", purpose: request.purpose, activity: { action: request.action }
    }) : customerAuthority.authorize(tx, {
      principal: request.principal, action: request.action, purpose: request.purpose, mutation: request.action !== "read"
    }, "activity", request.scope.objectType === "opportunity" ? ["crm:opportunity:read"] : []) }));
  const customers = new CrmCustomerService(createPostgresCrmCustomerExecution(input.database, {
    ...createCrmCustomerAuthority({ principals, access, audit: input.audit, standaloneCustomers: true }), created: automation?.created
  }));
  const customerArchives = new CrmCustomerArchiveService(createPostgresCrmCustomerArchiveExecution({
    database: input.database, users: input.users, access, pendingRecordUploads: input.pendingRecordUploads,
    authorize: (tx, request) => customerAuthority.authorize(tx, { principal: request.principal,
      action: request.action === "history" ? "read" : "update", mutation: request.action !== "history", purpose: request.purpose, customerArchive: request.action }),
    audit: customerAuthority.audit
  }));
  const customerTasks = new CrmCustomerTaskService(createPostgresCrmCustomerTaskExecution({ database: input.database, audit: input.audit,
    verifyRenewalOn: input.verifyRenewalOn,
    authorize: (tx, request) => customerAuthority.authorize(tx, {
      principal: request.principal, action: request.action === "process" ? "update" : request.action,
      purpose: request.purpose, mutation: request.action !== "read", taskProcess: request.action === "process"
    }, "task", request.action === "create" ? ["crm:task:process"] : []) }));
  const opportunities = new CrmOpportunityService(createPostgresCrmOpportunityExecution({
    database: input.database, audit: input.audit, attachmentAssets: input.attachmentAssets,
    authorize: (tx, request) => customerAuthority.authorize(tx, request, "opportunity")
  }));
  const customerAccess = createCrmCustomerAccessService({
    database: input.database, users: input.users, audit: input.audit,
    authorize: (tx, principal, action) => customerAuthority.authorize(tx, {
      principal, action, purpose: "business", mutation: action === "update"
    }, "access")
  });
  const contacts = new CrmContactService(createPostgresCrmContactExecution(input.database, {
    authorize: (tx, request) => customerAuthority.authorize(tx, request, "contact"),
    audit: (tx, tenantId, { actorId, fingerprint, result }) => input.audit.recordCoreBusinessReceipt(tx, {
      tenantId, userId: actorId, coreId: CRM_CORE_ID, targetType: "crm-contact", targetId: result.contactId,
      operationId: result.operationId, revision: result.revision, fingerprint, state: result.action
    })
  }));
  const timelineAuthority = createCrmTimelineAuthority({ principals, users: input.users, access, audit: input.audit, participants: input.timelineParticipants });
  const timeline = new CrmTimelineService(createPostgresCrmTimelineExecution(input.database, timelineAuthority.authority));
  const customerHistory = new CrmCustomerHistoryService(createPostgresCrmCustomerHistory({ database: input.database,
    authorize: async (tx, principal) => {
      const lease = await customerAuthority.authorize(tx, { principal, action: "read", purpose: "business", mutation: false, customerHistory: true });
      return { ...lease, categories: (lease.historyCategories ?? []).filter(category => category !== "service" || Boolean(input.timelineParticipants)),
        serviceHistoryAvailable: Boolean(input.timelineParticipants) };
    },
    observeSource: async (tx, principal, source) => {
      if (!input.timelineParticipants) return false;
      try {
        await input.timelineParticipants.observeSource(tx, { principal, action: "read", purpose: "business", authentication: "session" }, source);
        return true;
      } catch (error) {
        if (error instanceof CrmError && (error.code === "denied" || error.code === "not_found")
          || error instanceof HttpException && [403, 404].includes(error.getStatus())) return false;
        throw error;
      }
    }
  }));
  const reminderInbox = createPostgresCrmTaskReminderInbox({ database: input.database,
    workerConfigured: input.reminderWorkerConfigured === true,
    authorize: async (tx, principal, kind) => {
      const identity = await principals.lock(tx, principal, principal.tenantId), user = await identity.revalidate();
      const binding = await access.binding(tx, { tenantId: user.tenantId, coreId: CRM_CORE_ID });
      const visibleDomains = (current: typeof user) => ({
        customer: hasEffectivePermission(current.permissions, "crm:customer:read"),
        lead: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.23" })
          && hasEffectivePermission(current.permissions, "crm:lead:read"))
      });
      const domains = visibleDomains(user);
      if (!domains.customer && !domains.lead) throw new CrmError("denied", "当前账号没有可读取的 CRM 待办主关联");
      const customerLease = domains.customer ? await customerAuthority.authorize(tx, {
        principal, action: "read", purpose: "business", mutation: false, ...(kind === "pending" ? { pendingTaskInbox: true } : { taskReminderInbox: true }) }) : undefined;
      const leadLease = domains.lead ? await leadAuthority.authorize(tx, { principal, action: "read", purpose: "business", task: { action: "read" } }) : undefined;
      return { tenantId: user.tenantId, userId: user.id, ...domains,
        opportunity: customerLease?.historyCategories?.includes("opportunity") === true,
        opportunityProjections: customerLease?.opportunityProjections,
        revalidate: async () => {
          await customerLease?.revalidate(); await leadLease?.revalidate();
          if (JSON.stringify(visibleDomains(await identity.revalidate())) !== JSON.stringify(domains))
            throw new CrmError("denied", "提醒读取范围已变化，请重新读取");
        } };
    }
  });
  const contactPoints = new CrmContactPointService(createPostgresCrmContactPointExecution(input.database, {
    authorize: (tx, request) => customerAuthority.authorize(tx, request, "contact-point", [
      ...(request.contact ? ["crm:contact:read"] : []),
      ...(request.wideDenial ? ["crm:contact-point:scope-denial"] : [])
    ]),
    audit: (tx, tenantId, { actorId, fingerprint, result }) => input.audit.recordCoreBusinessReceipt(tx, {
      tenantId, userId: actorId, coreId: CRM_CORE_ID, targetType: "crm-contact-point", targetId: result.pointId,
      operationId: result.operationId, revision: result.revision, fingerprint, state: result.action
    })
  }));
  const outreachAuthority = createCrmOutreachAuthority({ principals, access });
  const outreachDelivery = new CrmOutreachDeliveryService(createPostgresCrmOutreachDelivery({ database: input.database,
    authorize: outreachAuthority.authorizeDelivery,
    audit: (tx, tenantId, value) => input.audit.recordCoreBusinessReceipt(tx, { tenantId, userId: value.actorId, coreId: CRM_CORE_ID,
      targetType: value.state === "controls_saved" ? "crm-outreach-controls" : "crm-outreach-delivery", targetId: value.targetId,
      operationId: value.operationId, revision: value.revision, fingerprint: value.fingerprint, state: value.state })
  }), input.outreachChannel);
  const outreach = new CrmOutreachService(createPostgresCrmOutreachExecution({ database: input.database,
    authorize: outreachAuthority.authorize,
    audit: (tx, tenantId, { actorId, fingerprint, result }) => input.audit.recordCoreBusinessReceipt(tx, {
      tenantId, userId: actorId, coreId: CRM_CORE_ID, targetType: "crm-outreach", targetId: result.intentId,
      operationId: result.operationId, revision: result.revision, fingerprint, state: result.action
    }) }), undefined, undefined, () => outreachDelivery.configured());
  const outreachTemplates = new CrmOutreachTemplateService(createPostgresCrmOutreachTemplates({ database: input.database,
    authorize: outreachAuthority.authorizeTemplate,
    audit: (tx, tenantId, { actorId, fingerprint, result }) => input.audit.recordCoreBusinessReceipt(tx, {
      tenantId, userId: actorId, coreId: CRM_CORE_ID, targetType: "crm-outreach-template", targetId: result.authorizationId,
      operationId: result.operationId, revision: result.revision, fingerprint, state: result.action
    }) }), undefined, undefined, () => input.outreachWorkerState?.() ?? "disabled");
  const outreachRuns = new CrmOutreachRunService({ ...input, principals, access, channel: input.outreachChannel, workerState: input.outreachWorkerState });
  const leadOutreachRuns = new CrmLeadOutreachRunService({ ...input, principals, access, channel: input.outreachChannel, workerState: input.outreachWorkerState });
  const outreachFeedback = new CrmOutreachFeedbackService({ database: input.database,
    authorization: createCrmOutreachFeedbackAuthority({ principals, access, users: input.users }), configured: () => input.outreachFeedbackConfigured === true });
  const acquisitionAuthority = createCrmAcquisitionAuthority({ principals, access, users: input.users });
  let acquisitionDiscovery: CrmAcquisitionDiscoveryService<Tx>;
  const acquisition = new CrmAcquisitionService({ database: input.database, audit: input.audit,
    authorization: acquisitionAuthority, ingressConfigured: () => input.acquisitionIngressConfigured === true,
    discoveryConfigured: () => acquisitionDiscovery?.configured === true,
    leadParticipant: (tx, at, principal) => {
      const current: CoreHostSqlClient<Tx> = { $transaction: work => work(tx) }, observations: Array<() => Promise<void>> = [];
      const execution = createPostgresCrmLeadExecution({ database: current, users: input.users, access, audit: input.audit,
        authorize: leadAuthority.authorize, retainObservation: check => observations.push(check) });
      const query = new CrmDuplicateService(createPostgresCrmDuplicateExecution(current, { async authorize(transaction, principal) {
        const lease = await duplicateAuthority.authorize(transaction, principal); observations.push(lease.revalidate); return lease;
      } }));
      return createCrmAcquisitionLeadParticipant({ execution, clock: () => at,
        duplicates: (principal, criteria) => query.query(principal, criteria),
        suspect: criteria => readCrmAcquisitionDuplicateSuspect(tx, principal.tenantId, criteria),
        revalidate: async () => { for (const check of observations) await check(); } });
    },
    duplicates: (tx, principal, query) => {
      // 获客当前观察内调用原查重服务；不另开连接、复制权限或扩大客户/线索范围。
      const current: CoreHostSqlClient<Tx> = { $transaction: work => work(tx) };
      return new CrmDuplicateService(createPostgresCrmDuplicateExecution(current, duplicateAuthority)).query(principal, query);
    } });
  const outreachAutomation = input.automationManifest ? createCrmOutreachAutomation({ ...input, principals, access, manifest: input.automationManifest,
    channel: input.outreachChannel, ruleWorkerState: input.automationWorkerState, outreachWorkerState: input.outreachWorkerState }) : undefined;
  const segmentAutomation = input.automationManifest ? createCrmSegmentAutomation({ ...input, principals, access,
    manifest: input.automationManifest, workerState: input.automationWorkerState }) : undefined;
  acquisitionDiscovery = new CrmAcquisitionDiscoveryService({ database: input.database, authorization: acquisitionAuthority, acquisition,
    audit: input.audit, sources: input.acquisitionDiscoverySources, workerState: input.acquisitionDiscoveryWorkerState });
  return { aiResearch, agentGoals, automation, outreachAutomation, segmentAutomation, segments: segmentAutomation?.service, maintenance: automation?.maintenance, outreachRules: outreachAutomation?.rules, automationRules: automation?.rules, automationExecutions: automation?.executions, outreach, leadOutreach, leadOutreachDelivery, leadOutreachTemplates, outreachDelivery, outreachTemplates, outreachRuns, leadOutreachRuns, outreachFeedback, acquisition, acquisitionDiscovery, service: new CrmSettingsService(execution), customers, leads, leadContactPoints, leadConversion, leadTasks, leadRecordHistory, duplicates, importBatches, importExecution, exportJobs, customerMerges, customerArchives, opportunities, manualActivities, customerTasks, customerHistory,
    reminderGeneration, reminderInbox, customerAccess, customerHandoff, contacts, contactPoints, timeline, collaborationObjects: timelineAuthority.objects,
    async authorizeAttachment(tx, principal, scope, action) {
      if (scope.objectType === "activity") {
        // 编号只定位候选类型。随后仍锁定原主体、主关联及活动，不以查到记录当作访问授权。
        const [candidate] = await tx.$queryRaw<Array<{ objectType: string }>>`SELECT "object_type" AS "objectType" FROM "crm_manual_activities"
          WHERE "tenant_id"=${principal.tenantId} AND id=${scope.objectId}`;
        if (candidate?.objectType === "lead") {
          const lease = await leadAuthority.authorize(tx, { principal, action: "read", purpose: "business",
            activity: { action: "read" }, attachment: { action } });
          await lockCrmManualActivityAttachment(tx, { tenantId: lease.tenantId, userId: lease.userId, activityId: scope.objectId,
            mutation: action === "upload" || action === "detach", opportunityReadable: false, leadReadable: true });
          return lease;
        }
        const lease = await customerAuthority.authorize(tx, { principal, action: "read", purpose: "business", mutation: false,
          activityAttachment: true }, "activity", ["crm:attachment:read", `crm:attachment:${action}`]);
        await lockCrmManualActivityAttachment(tx, { tenantId: lease.tenantId, userId: lease.userId, activityId: scope.objectId,
          mutation: action === "upload" || action === "detach", opportunityReadable: lease.historyCategories?.includes("opportunity") === true,
          opportunityProjections: lease.opportunityProjections });
        return lease;
      }
      if (scope.objectType === "lead") {
        const lease = await leadAuthority.authorize(tx, { principal, action: "read", purpose: "business", attachment: { action } });
        await lockCrmLeadParent(tx, lease.tenantId, lease.userId, scope.objectId, action === "upload" || action === "detach");
        return lease;
      }
      if (scope.objectType === "opportunity") {
        const lease = await customerAuthority.authorize(tx, { principal, action: "read", purpose: "business", mutation: false,
          opportunityLifecycle: "attachment-opportunity" }, "opportunity", ["crm:attachment:read", `crm:attachment:${action}`]);
        await lockCrmOpportunityParent(tx, lease.tenantId, lease.userId, scope.objectId, action === "upload" || action === "detach", lease.opportunityProjections === true);
        return lease;
      }
      if (scope.objectType !== "customer") throw new CrmError("denied", "该业务对象尚未接入附件");
      const lease = await customerAuthority.authorize(tx, { principal, action: "read", purpose: "business", mutation: false },
        "attachment", [`crm:attachment:${action}`]);
      const currentId = action === "upload" ? scope.objectId : await resolveCrmCustomerId(tx, lease.tenantId, scope.objectId);
      if (!currentId) throw new CrmError("not_found", "附件的最终客户不可访问");
      const customer = await new PostgresCrmCustomerRepository(tx, lease.tenantId, async () => {
        throw new Error("Attachment authorization cannot write customers");
      }).customer(currentId, lease.userId);
      if (!customer || customer.id !== currentId || customer.tenantId !== lease.tenantId || customer.ownerId !== lease.userId
        || customer.archived && (action === "upload" || action === "detach"))
        throw new CrmError("not_found", "客户不可访问或当前状态不允许此附件操作");
      return lease;
    },
    serviceReads: timelineAuthority.serviceReads, principals, server: createCrmServer({
    resolveAuthorizedBinding, readConfiguration,
    initializationRepository(handle, scope) {
      const transaction = input.resolveTransaction(handle, scope);
      return createPostgresCrmRepository(transaction, scope.tenantId, receipt => audit(transaction, receipt));
    },
    assessRemoval: tenantId => readCrmRemoval(input.database, tenantId)
  }) };
}
