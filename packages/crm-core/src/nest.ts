/** 显式装配的 CRM HTTP 适配；身份由宿主 Guard/ALS 提供，不注册到通用平台。 */
import { Body, Controller, Get, HttpCode, HttpException, Inject, Module, Param, Post, Req, Res, SetMetadata, ServiceUnavailableException,
  type DynamicModule, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { isAiTaskMetadataPage } from "@rental-os/platform-contracts";
import { z } from "zod";
import { CrmError, matchesCrmRenewalComparison, matchesCrmRenewalRoles, type CrmRenewalReview } from "./contracts";
import { CRM_HTTP, CRM_HTTP_BASE } from "./http";
import { CrmSettingsService } from "./service";
import { CrmCustomerService } from "./customer-service";
import { CrmOpportunityService } from "./opportunity-service";
import type { CrmCustomerAccessService } from "./customer-access-service";
import { CrmContactService } from "./contact-service";
import { CrmContactPointService } from "./contact-point-service";
import { CrmManualActivityService } from "./manual-activity-service";
import { CrmCustomerTaskService } from "./customer-task-service";
import { CrmCustomerHistoryService } from "./customer-history-service";
import { CrmCustomerHandoffService } from "./customer-handoff-service";
import { CrmLeadService } from "./lead-service";
import { CrmLeadContactPointService } from "./lead-contact-point-service";
import { CrmLeadConversionService } from "./lead-conversion-service";
import { CrmLeadTaskService } from "./lead-task-service";
import { CrmLeadRecordHistoryService } from "./lead-record-service";
import { CrmDuplicateService } from "./duplicate-service";
import { CrmTimelineService } from "./timeline-service";
import type { IncomingMessage, ServerResponse } from "node:http";
import { finished } from "node:stream/promises";
import { RAW_HTTP_RESPONSE } from "@rental-os/platform-server/request-id";
import type { CrmAttachmentRuntime } from "./attachment-runtime";
import type { CrmImportRuntime } from "./import-runtime";
import type { CrmExportRuntime } from "./export-runtime";
import type { CrmCustomerMergeApplication } from "./customer-merge-service";
import { CrmCustomerArchiveService } from "./customer-archive-service";
import { CrmAgentGoalService } from "./agent-goal-service";
import { CrmAutomationRulesService } from "./automation-rule-service";
import { CrmAutomationExecutionService } from "./automation-execution-service";
import { CrmOutreachService } from "./outreach-service";
import { CrmLeadOutreachService } from "./lead-outreach-service";
import { CrmLeadOutreachDeliveryService } from "./lead-outreach-delivery-service";
import { CrmOutreachDeliveryService } from "./outreach-delivery-service";
import { CrmOutreachTemplateService } from "./outreach-template-service";
import { CrmLeadOutreachTemplateService } from "./lead-outreach-template-service";
import { CrmOutreachRunService } from "./outreach-run-service";
import { CrmLeadOutreachRunService } from "./lead-outreach-run-service";
import { CrmOutreachAutomationService } from "./outreach-automation-service";
import { CrmOutreachFeedbackService } from "./outreach-feedback-service";
import { CrmAcquisitionService } from "./acquisition-service";
import { CrmAcquisitionDiscoveryService } from "./acquisition-discovery-service";
import { CrmSegmentService } from "./segment-service";
import { CrmMaintenanceService } from "./maintenance-service";
export interface CrmPrincipalAccessor { current(): CorePrincipal }
export interface CrmHttpApplication { service: CrmSettingsService; customers: CrmCustomerService; contacts?: CrmContactService;
  renewalTasks?: {
    shareCandidates(request: IncomingMessage, principal: CorePrincipal, taskId: string, query: z.infer<typeof CRM_HTTP.renewalShareCandidates.body>):
      Promise<z.infer<typeof CRM_HTTP.renewalShareCandidates.response>>;
    shareRead(request: IncomingMessage, principal: CorePrincipal, query: z.infer<typeof CRM_HTTP.renewalShareRead.body>["query"]):
      Promise<z.infer<typeof CRM_HTTP.renewalShareRead.response>>;
    shareReplace(request: IncomingMessage, principal: CorePrincipal, command: z.infer<typeof CRM_HTTP.renewalShareReplace.body>["command"]):
      Promise<z.infer<typeof CRM_HTTP.renewalShareReplace.response>>;
    shareOperation(request: IncomingMessage, principal: CorePrincipal, query: z.infer<typeof CRM_HTTP.renewalShareOperation.body>["query"]):
      Promise<z.infer<typeof CRM_HTTP.renewalShareOperation.response>>;
    policy(request: IncomingMessage, principal: CorePrincipal): Promise<z.infer<typeof CRM_HTTP.renewalPolicy.response>>;
    watchPolicy(request: IncomingMessage, principal: CorePrincipal): Promise<z.infer<typeof CRM_HTTP.renewalWatchPolicy.response>>;
    changeWatchPolicy(request: IncomingMessage, principal: CorePrincipal, command: z.infer<typeof CRM_HTTP.renewalWatchPolicyChange.body>):
      Promise<z.infer<typeof CRM_HTTP.renewalWatchPolicyChange.response>>;
    operations(request: IncomingMessage, principal: CorePrincipal): Promise<z.infer<typeof CRM_HTTP.renewalOperations.response>>;
    changePolicy(request: IncomingMessage, principal: CorePrincipal, command: z.infer<typeof CRM_HTTP.renewalPolicyChange.body>):
      Promise<z.infer<typeof CRM_HTTP.renewalPolicyChange.response>>;
    knowledgeSources(request: IncomingMessage, principal: CorePrincipal, query: z.infer<typeof CRM_HTTP.renewalKnowledgeSources.body>):
      Promise<z.infer<typeof CRM_HTTP.renewalKnowledgeSources.response>>;
    progress(request: IncomingMessage, principal: CorePrincipal, taskId: string,
      command: z.infer<typeof CRM_HTTP.renewalProgress.body>): Promise<z.infer<typeof CRM_HTTP.renewalProgress.response>>;
    result(request: IncomingMessage, principal: CorePrincipal, taskId: string): Promise<z.infer<typeof CRM_HTTP.renewalResult.response>>;
    compare(request: IncomingMessage, principal: CorePrincipal, taskId: string,
      query: z.infer<typeof CRM_HTTP.renewalComparison.body>): Promise<z.infer<typeof CRM_HTTP.renewalComparison.response>>;
    draftHistory(request: IncomingMessage, principal: CorePrincipal, taskId: string,
      revision: number): Promise<z.infer<typeof CRM_HTTP.renewalDraftHistory.response>>;
    participantResult(request: IncomingMessage, principal: CorePrincipal, taskId: string,
      participantTaskId: string): Promise<z.infer<typeof CRM_HTTP.renewalParticipantResult.response>>;
    plan(request: IncomingMessage, principal: CorePrincipal, taskId: string): Promise<z.infer<typeof CRM_HTTP.renewalPlan.response>>;
    verification(request: IncomingMessage, principal: CorePrincipal, taskId: string): Promise<z.infer<typeof CRM_HTTP.renewalVerification.response>>;
    control(request: IncomingMessage, principal: CorePrincipal, taskId: string,
      command: z.infer<typeof CRM_HTTP.renewalControl.body>): Promise<z.infer<typeof CRM_HTTP.renewalControl.response>>;
    manual(request: IncomingMessage, principal: CorePrincipal, taskId: string,
      input: z.infer<typeof CRM_HTTP.renewalManual.body>): Promise<z.infer<typeof CRM_HTTP.renewalManual.response>>;
    basis(request: IncomingMessage, principal: CorePrincipal, taskId: string): Promise<z.infer<typeof CRM_HTTP.renewalBasis.response>>;
    prepare(request: IncomingMessage, principal: CorePrincipal, command: z.infer<typeof CRM_HTTP.renewalPrepare.body>): Promise<z.infer<typeof CRM_HTTP.renewalPrepare.response>>;
    assign(request: IncomingMessage, principal: CorePrincipal, command: z.infer<typeof CRM_HTTP.renewalAssign.body>): Promise<z.infer<typeof CRM_HTTP.renewalAssign.response>>;
    assignment(request: IncomingMessage, principal: CorePrincipal, operationId: string): Promise<z.infer<typeof CRM_HTTP.renewalAssignment.response>>;
    stop(request: IncomingMessage, principal: CorePrincipal, taskId: string, expectedRevision: number,
      settle?: z.infer<typeof CRM_HTTP.renewalStop.body>["settle"]): Promise<z.infer<typeof CRM_HTTP.renewalStop.response>>;
    list(request: IncomingMessage, principal: CorePrincipal, query: z.infer<typeof CRM_HTTP.renewalTaskList.body>["filter"]): Promise<z.infer<typeof CRM_HTTP.renewalTaskList.response>>;
    read(request: IncomingMessage, principal: CorePrincipal, taskId: string): Promise<z.infer<typeof CRM_HTTP.renewalTaskRecord.response>>;
    observe(request: IncomingMessage, principal: CorePrincipal, taskId: string): Promise<z.infer<typeof CRM_HTTP.renewalObservation.response>>;
    approvalSnapshot(request: IncomingMessage, principal: CorePrincipal, taskId: string,
      query: z.infer<typeof CRM_HTTP.renewalApprovalSnapshot.body>): Promise<z.infer<typeof CRM_HTTP.renewalApprovalSnapshot.response>>;
    review(request: IncomingMessage, principal: CorePrincipal, taskId: string): Promise<z.infer<typeof CRM_HTTP.renewalApprovalReview.response>>;
    decide(request: IncomingMessage, principal: CorePrincipal, taskId: string,
      command: z.infer<typeof CRM_HTTP.renewalApprovalDecision.body>): Promise<z.infer<typeof CRM_HTTP.renewalApprovalDecision.response>>;
    listMandates(request: IncomingMessage, principal: CorePrincipal,
      query: z.infer<typeof CRM_HTTP.renewalMandateList.body>): Promise<z.infer<typeof CRM_HTTP.renewalMandateList.response>>;
    createMandate(request: IncomingMessage, principal: CorePrincipal,
      command: z.infer<typeof CRM_HTTP.renewalMandateCreate.body>): Promise<z.infer<typeof CRM_HTTP.renewalMandateCreate.response>>;
    mandateCreation(request: IncomingMessage, principal: CorePrincipal,
      operationId: string): Promise<z.infer<typeof CRM_HTTP.renewalMandateCreation.response>>;
    transitionMandate(request: IncomingMessage, principal: CorePrincipal, mandateId: string,
      command: z.infer<typeof CRM_HTTP.renewalMandateTransition.body>): Promise<z.infer<typeof CRM_HTTP.renewalMandateTransition.response>>;
    mandateOperation(request: IncomingMessage, principal: CorePrincipal, mandateId: string,
      operationId: string): Promise<z.infer<typeof CRM_HTTP.renewalMandateOperation.response>>;
    listWakeups(request: IncomingMessage, principal: CorePrincipal, mandateId: string,
      query: z.infer<typeof CRM_HTTP.renewalWakeupList.body>): Promise<z.infer<typeof CRM_HTTP.renewalWakeupList.response>>;
    wakeupReceipt(request: IncomingMessage, principal: CorePrincipal, mandateId: string,
      eventKey: string): Promise<z.infer<typeof CRM_HTTP.renewalWakeupReceipt.response>>;
  };
  renewalReview?(principal: CorePrincipal, customerId: string, query: z.infer<typeof CRM_HTTP.customerRenewalReview.body>): Promise<CrmRenewalReview>;
  contactPoints?: CrmContactPointService;
  attachments?: CrmAttachmentRuntime;
  customerAccess?: CrmCustomerAccessService;
  opportunities?: CrmOpportunityService;
  manualActivities?: CrmManualActivityService;
  customerTasks?: CrmCustomerTaskService;
  customerHistory?: CrmCustomerHistoryService;
  customerHandoff?: CrmCustomerHandoffService;
  leads?: CrmLeadService;
  leadContactPoints?: CrmLeadContactPointService;
  leadConversion?: CrmLeadConversionService;
  leadTasks?: CrmLeadTaskService;
  leadRecordHistory?: Pick<CrmLeadRecordHistoryService<never>, "list">;
  duplicates?: CrmDuplicateService;
  imports?: CrmImportRuntime;
  exports?: CrmExportRuntime;
  customerMerges?: CrmCustomerMergeApplication;
  customerArchives?: CrmCustomerArchiveService;
  automationRules?: Pick<CrmAutomationRulesService<never>, "read" | "preview" | "save" | "publish" | "disable" | "receipt">;
  automationExecutions?: Pick<CrmAutomationExecutionService<never>, "query" | "read" | "control" | "receipt">;
  outreach?: CrmOutreachService;
  leadOutreach?: CrmLeadOutreachService;
  leadOutreachDelivery?: Pick<CrmLeadOutreachDeliveryService<never>, "options" | "read" | "dispatch" | "receipt">;
  outreachDelivery?: Pick<CrmOutreachDeliveryService<never>, "controls" | "saveControls" | "controlsReceipt" | "options" | "read" | "dispatch" | "receipt">;
  outreachTemplates?: CrmOutreachTemplateService;
  leadOutreachTemplates?: CrmLeadOutreachTemplateService;
  outreachRuns?: Pick<CrmOutreachRunService<never>, "schedule" | "query" | "read" | "control" | "receipt">;
  leadOutreachRuns?: Pick<CrmLeadOutreachRunService<never>, "schedule" | "query" | "read" | "control" | "receipt">;
  outreachRules?: Pick<CrmOutreachAutomationService<never>, "publish" | "query" | "read" | "stop" | "receipt">;
  outreachFeedback?: Pick<CrmOutreachFeedbackService<never>, "query" | "read" | "queryPending" | "readPending" | "queryLead" | "readLead" | "queryLeadPending" | "readLeadPending">;
  acquisition?: Pick<CrmAcquisitionService<never>, "query" | "read" | "create" | "save" | "publish" | "control" | "publications" | "queryCandidates" | "readCandidate" | "review" | "verify" | "score" | "duplicates" | "reports" | "readReport" | "receipt"
    | "admission" | "admissionOptions" | "assignmentCandidates" | "assignments" | "admit" | "cancelAdmission">;
  acquisitionDiscovery?: Pick<CrmAcquisitionDiscoveryService<never>, "read" | "options" | "schedule" | "control" | "reconcile">;
  segments?: Pick<CrmSegmentService<never>, "query" | "read" | "preview" | "create" | "update" | "publish" | "disable" | "members" | "receipt">;
  maintenance?: Pick<CrmMaintenanceService<never>, "query" | "options" | "outreachOptions" | "read" | "preview" | "create" | "update" | "publish" | "disable" | "triggers" | "receipt"
    | "takeover" | "resumePreview" | "resume" | "takeoverHistory" | "dueDates" | "saveDueDate" | "revokeDueDate" | "dueDateReceipt" | "dueDateHistory">;
  agentGoals?: Pick<CrmAgentGoalService<never>, "options" | "locators" | "locator" | "query" | "read" | "create" | "update" | "answer" | "savePlan" | "archive" | "history" | "receipt">;
  reminderInbox?: ReturnType<typeof import("./task-reminder-postgres").createPostgresCrmTaskReminderInbox>;
  timeline: Pick<CrmTimelineService<never>, "list" | "recordService" | "createFollowUp" | "receipt">; principals: CrmPrincipalAccessor }
const principalToken = Symbol("crm.principal"), applicationToken = Symbol("crm.application"), attachmentToken = Symbol("crm.attachments");
const customerAccessToken = Symbol("crm.customerAccess");
const renewalReviewToken = Symbol("crm.renewalReview");
const renewalTasksToken = Symbol("crm.renewalTasks");
const reminderInboxToken = Symbol("crm.reminderInbox");
const importToken = Symbol("crm.imports");
const exportToken = Symbol("crm.exports");
const mergeToken = Symbol("crm.customer-merges");
@Controller(CRM_HTTP_BASE)
export class CrmController {
  @Post(CRM_HTTP.publishPipeline.path) @HttpCode(200)
  publishPipeline(@Body() body: unknown) {
    return this.invoke(who => this.service.publishPipeline(who, body));
  }
  @Post(CRM_HTTP.pipelineHistory.path) @HttpCode(200)
  pipelineHistory(@Body() body: unknown) {
    return this.invoke(who => this.service.pipelineHistory(who, body));
  }
  constructor(@Inject(CrmSettingsService) private readonly service: CrmSettingsService,
    @Inject(CrmCustomerService) private readonly customers: CrmCustomerService,
    @Inject(CrmContactService) private readonly contacts: CrmContactService | null,
    @Inject(CrmTimelineService) private readonly timelineService: CrmHttpApplication["timeline"],
    @Inject(principalToken) private readonly principals: CrmPrincipalAccessor,
    @Inject(CrmContactPointService) private readonly contactPoints: CrmContactPointService | null = null,
    @Inject(attachmentToken) private readonly attachments: CrmAttachmentRuntime | null = null,
    @Inject(customerAccessToken) private readonly customerAccess: CrmCustomerAccessService | null = null,
    @Inject(CrmOpportunityService) private readonly opportunities: CrmOpportunityService | null = null,
    @Inject(CrmManualActivityService) private readonly manualActivities: CrmManualActivityService | null = null,
    @Inject(CrmCustomerTaskService) private readonly customerTasks: CrmCustomerTaskService | null = null,
    @Inject(CrmCustomerHistoryService) private readonly customerHistory: CrmCustomerHistoryService | null = null,
    @Inject(reminderInboxToken) private readonly reminderInbox: CrmHttpApplication["reminderInbox"] | null = null,
    @Inject(CrmCustomerHandoffService) private readonly customerHandoff: CrmCustomerHandoffService | null = null,
    @Inject(CrmLeadService) private readonly leads: CrmLeadService | null = null,
    @Inject(CrmLeadContactPointService) private readonly leadContactPoints: CrmLeadContactPointService | null = null,
    @Inject(CrmLeadConversionService) private readonly leadConversion: CrmLeadConversionService | null = null,
    @Inject(CrmLeadTaskService) private readonly leadTasks: CrmLeadTaskService | null = null,
    @Inject(CrmLeadRecordHistoryService) private readonly leadRecordHistory: CrmHttpApplication["leadRecordHistory"] | null = null,
    @Inject(CrmDuplicateService) private readonly duplicates: CrmDuplicateService | null = null,
    @Inject(importToken) private readonly imports: CrmImportRuntime | null = null,
    @Inject(exportToken) private readonly exports: CrmExportRuntime | null = null,
    @Inject(mergeToken) private readonly customerMerges: CrmCustomerMergeApplication | null = null,
    @Inject(CrmCustomerArchiveService) private readonly customerArchives: CrmCustomerArchiveService | null = null,
    @Inject(CrmAutomationRulesService) private readonly automationRules: CrmHttpApplication["automationRules"] | null = null,
    @Inject(CrmAutomationExecutionService) private readonly automationExecutions: CrmHttpApplication["automationExecutions"] | null = null,
    @Inject(CrmOutreachService) private readonly outreach: CrmOutreachService | null = null,
    @Inject(CrmOutreachDeliveryService) private readonly outreachDelivery: CrmHttpApplication["outreachDelivery"] | null = null,
    @Inject(CrmOutreachTemplateService) private readonly outreachTemplates: CrmOutreachTemplateService | null = null,
    @Inject(CrmOutreachRunService) private readonly outreachRuns: CrmHttpApplication["outreachRuns"] | null = null,
    @Inject(CrmOutreachAutomationService) private readonly outreachRules: CrmHttpApplication["outreachRules"] | null = null,
    @Inject(CrmOutreachFeedbackService) private readonly outreachFeedback: CrmHttpApplication["outreachFeedback"] | null = null,
    @Inject(CrmAcquisitionService) private readonly acquisition: CrmHttpApplication["acquisition"] | null = null,
    @Inject(CrmAcquisitionDiscoveryService) private readonly acquisitionDiscovery: CrmHttpApplication["acquisitionDiscovery"] | null = null,
    @Inject(CrmLeadOutreachService) private readonly leadOutreach: CrmLeadOutreachService | null = null,
    @Inject(CrmLeadOutreachDeliveryService) private readonly leadOutreachDelivery: CrmHttpApplication["leadOutreachDelivery"] | null = null,
    @Inject(CrmLeadOutreachTemplateService) private readonly leadOutreachTemplates: CrmLeadOutreachTemplateService | null = null,
    @Inject(CrmLeadOutreachRunService) private readonly leadOutreachRuns: CrmHttpApplication["leadOutreachRuns"] | null = null,
    @Inject(CrmSegmentService) private readonly segments: CrmHttpApplication["segments"] | null = null,
    @Inject(CrmMaintenanceService) private readonly maintenance: CrmHttpApplication["maintenance"] | null = null,
    @Inject(CrmAgentGoalService) private readonly agentGoals: CrmHttpApplication["agentGoals"] | null = null,
    @Inject(renewalReviewToken) private readonly renewalReview: CrmHttpApplication["renewalReview"] | null = null,
    @Inject(renewalTasksToken) private readonly renewalTasks: CrmHttpApplication["renewalTasks"] | null = null) {}
  private renewalRuntime() {
    if (!this.renewalTasks) throw new ServiceUnavailableException("当前宿主未装配续租任务");
    return this.renewalTasks;
  }
  @Get(CRM_HTTP.renewalPolicy.path)
  renewalPolicy(@Req() request: IncomingMessage) {
    return this.invoke(async who => {
      const result = CRM_HTTP.renewalPolicy.response.safeParse(await this.renewalRuntime().policy(request, who));
      if (!result.success) throw new ServiceUnavailableException("协作模板暂不可用");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalWatchPolicy.path)
  renewalWatchPolicy(@Req() request: IncomingMessage) {
    return this.invoke(async who => {
      const result = CRM_HTTP.renewalWatchPolicy.response.safeParse(await this.renewalRuntime().watchPolicy(request, who));
      if (!result.success) throw new ServiceUnavailableException("无法核对企业巡检限制");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalWatchPolicyChange.path) @HttpCode(200)
  renewalWatchPolicyChange(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalWatchPolicyChange, command = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().changeWatchPolicy(request, who, command));
      if (!result.success || result.data.revision !== command.expectedRevision + 1)
        throw new ServiceUnavailableException("请重新核对企业巡检限制");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalOperations.path)
  renewalOperations(@Req() request: IncomingMessage) {
    return this.invoke(async who => {
      const result = CRM_HTTP.renewalOperations.response.safeParse(await this.renewalRuntime().operations(request, who));
      if (!result.success) throw new ServiceUnavailableException("协作运行情况暂不可核对");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalPolicyChange.path) @HttpCode(200)
  renewalPolicyChange(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalPolicyChange, command = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().changePolicy(request, who, command));
      if (!result.success || result.data.revision !== command.expectedRevision + 1) throw new ServiceUnavailableException("请重新核对模板版本");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalKnowledgeSources.path) @HttpCode(200)
  renewalKnowledgeSources(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalKnowledgeSources, query = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().knowledgeSources(request, who, query));
      if (!result.success) throw new ServiceUnavailableException("知识片段索引暂不可用");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalPrepare.path) @HttpCode(200)
  renewalPrepare(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalPrepare, command = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().prepare(request, who, command));
      if (!result.success || !matchesCrmRenewalRoles(command, result.data)) throw new ServiceUnavailableException("暂时无法核对协作政策");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalAssign.path) @HttpCode(200)
  renewalAssign(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalAssign, command = route.body.parse(body);
      // 仅明确发生在写入之前的拒绝可释放交办号。提交后验收失败始终按原号查询。
      let receipt;
      try { receipt = await this.renewalRuntime().assign(request, who, command); }
      catch (error) {
        if (error instanceof z.ZodError) throw new ServiceUnavailableException("请按交办操作号核对原任务");
        throw error;
      }
      const result = route.response.safeParse(receipt);
      if (!result.success || result.data.operationId !== command.operationId || result.data.mode !== command.mode)
        throw new ServiceUnavailableException("请按交办操作号核对原任务");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalAssignment.path)
  renewalAssignment(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalAssignment, { operationId } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().assignment(request, who, operationId));
      if (!result.success || result.data.state === "registered" && result.data.receipt.operationId !== operationId)
        throw new ServiceUnavailableException("原交办结果无法核实");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalBasis.path)
  renewalBasis(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalBasis, { taskId } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().basis(request, who, taskId));
      if (!result.success || result.data.taskId !== taskId) throw new ServiceUnavailableException("原交办依据无法核实");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalResult.path)
  renewalResult(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalResult, { taskId } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().result(request, who, taskId));
      if (!result.success || result.data.taskId !== taskId) throw new ServiceUnavailableException("原方案暂不可核对");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalComparison.path) @HttpCode(200)
  renewalComparison(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalComparison, { taskId } = route.params.parse(params), query = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().compare(request, who, taskId, query));
      if (!result.success || !matchesCrmRenewalComparison(taskId, query, result.data))
        throw new ServiceUnavailableException("原任务对照暂不可核实");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalDraftHistory.path)
  renewalDraftHistory(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalDraftHistory, { taskId, draftRevision } = route.params.parse(params);
      const revision = route.response.shape.latestRevision.parse(Number(draftRevision));
      const result = route.response.safeParse(await this.renewalRuntime().draftHistory(request, who, taskId, revision));
      if (!result.success || result.data.taskId !== taskId || result.data.latestRevision < revision
        || result.data.drafts.length !== Math.min(2, revision) || result.data.drafts.some((row, index) => row.revision !== revision - index))
        throw new ServiceUnavailableException("原草稿版本暂不可核对");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalParticipantResult.path)
  renewalParticipantResult(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalParticipantResult, { taskId, participantTaskId } = route.params.parse(params);
      const data = await this.renewalRuntime().participantResult(request, who, taskId, participantTaskId);
      const result = route.response.safeParse(data);
      if (!result.success || result.data.taskId !== taskId || result.data.participantTaskId !== participantTaskId)
        throw new ServiceUnavailableException("原岗位分析暂不可核对");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalProgress.path) @HttpCode(200)
  renewalProgress(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalProgress, { taskId } = route.params.parse(params), command = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().progress(request, who, taskId, command));
      if (!result.success || result.data.taskId !== taskId) throw new ServiceUnavailableException("请核对原任务");
      if (result.data.state === "draft_saved") {
        if (command.action !== "save_draft" || result.data.resultId !== command.resultId || result.data.contentHash !== command.contentHash
          || result.data.draft.revision !== (command.base?.revision ?? 0) + 1) throw new ServiceUnavailableException("请核对原草稿版本");
      } else if (command.action === "save_draft") throw new ServiceUnavailableException("请核对原草稿版本");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalSettlement.path) @HttpCode(200)
  renewalSettlement(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalSettlement, { taskId } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().progress(request, who, taskId, route.body.parse(body)));
      if (!result.success || result.data.taskId !== taskId) throw new ServiceUnavailableException("请核对原运行");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalControl.path) @HttpCode(200)
  renewalControl(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalControl, { taskId } = route.params.parse(params), command = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().control(request, who, taskId, command));
      if (!result.success || result.data.taskId !== taskId || result.data.revision !== command.expectedControlRevision + 1)
        throw new ServiceUnavailableException("请核对原任务控制状态");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalManual.path) @HttpCode(200)
  renewalManual(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalManual, { taskId } = route.params.parse(params), input = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().manual(request, who, taskId, input));
      if (!result.success || result.data.customerId !== input.customerId || result.data.operationId !== input.command.operationId)
        throw new ServiceUnavailableException("请核对原待办收据");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalStop.path) @HttpCode(200)
  renewalStop(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalStop, { taskId } = route.params.parse(params), { expectedRevision, settle } = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().stop(request, who, taskId, expectedRevision, settle));
      if (!result.success || result.data.taskId !== taskId || settle && result.data.revision !== expectedRevision + 1)
        throw new ServiceUnavailableException("请从原任务核对停止结果");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalShareCandidates.path) @HttpCode(200)
  renewalShareCandidates(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalShareCandidates, { taskId } = route.params.parse(params);
      return route.response.parse(await this.renewalRuntime().shareCandidates(request, who, taskId, route.body.parse(body)));
    });
  }
  @Post(CRM_HTTP.renewalShareRead.path) @HttpCode(200)
  renewalShareRead(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalShareRead;
      return route.response.parse(await this.renewalRuntime().shareRead(request, who, route.body.parse(body).query));
    });
  }
  @Post(CRM_HTTP.renewalShareReplace.path) @HttpCode(200)
  renewalShareReplace(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalShareReplace;
      const result = route.response.safeParse(await this.renewalRuntime().shareReplace(request, who, route.body.parse(body).command));
      if (!result.success) throw new ServiceUnavailableException("请按原操作号核对共享收据");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalShareOperation.path) @HttpCode(200)
  renewalShareOperation(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalShareOperation;
      return route.response.parse(await this.renewalRuntime().shareOperation(request, who, route.body.parse(body).query));
    });
  }
  @Post(CRM_HTTP.renewalTaskList.path) @HttpCode(200)
  renewalTaskList(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const { filter: query } = CRM_HTTP.renewalTaskList.body.parse(body);
      const result = await this.renewalRuntime().list(request, who, query);
      if (!isAiTaskMetadataPage(result, query)) throw new ServiceUnavailableException("任务列表版本已变化");
      return result;
    });
  }
  @Get(CRM_HTTP.renewalTaskRecord.path)
  renewalTaskRecord(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalTaskRecord, { taskId } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().read(request, who, taskId));
      if (!result.success || result.data.taskId !== taskId) throw new ServiceUnavailableException("原任务结果无法核实");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalPlan.path)
  renewalPlan(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalPlan, { taskId } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().plan(request, who, taskId));
      if (!result.success || result.data.task.taskId !== taskId) throw new ServiceUnavailableException("原任务计划暂时无法核实");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalVerification.path)
  renewalVerification(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalVerification, { taskId } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().verification(request, who, taskId));
      if (!result.success || result.data.plans.task.taskId !== taskId) throw new ServiceUnavailableException("交付条件暂时无法核实");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalObservation.path)
  renewalObservation(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalObservation, { taskId } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().observe(request, who, taskId));
      if (!result.success || result.data.taskId !== taskId) throw new ServiceUnavailableException("原任务事项暂时无法核实");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalApprovalSnapshot.path) @HttpCode(200)
  renewalApprovalSnapshot(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalApprovalSnapshot, { taskId } = route.params.parse(params), query = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().approvalSnapshot(request, who, taskId, query));
      if (!result.success || result.data.taskId !== taskId || result.data.ownerId !== who.subjectId
        || result.data.approval.proposalId !== query.proposalId || result.data.approval.revision !== query.proposalRevision
        || result.data.approval.payloadHash !== query.reviewedPayloadHash || result.data.visibleUntil <= result.data.checkedAt)
        throw new ServiceUnavailableException("请刷新原任务后核对提审记录");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalApprovalReview.path)
  renewalApprovalReview(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalApprovalReview, { taskId } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().review(request, who, taskId));
      if (!result.success || result.data.taskId !== taskId || result.data.ownerId !== who.subjectId
        || result.data.expiresAt <= result.data.checkedAt || result.data.visibleUntil <= result.data.checkedAt)
        throw new ServiceUnavailableException("请重新核对当前提案");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalApprovalDecision.path) @HttpCode(200)
  renewalApprovalDecision(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalApprovalDecision, { taskId } = route.params.parse(params), command = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().decide(request, who, taskId, command));
      if (!result.success || result.data.taskId !== taskId || result.data.proposalId !== command.proposalId
        || result.data.proposalRevision !== command.proposalRevision || result.data.reviewedPayloadHash !== command.reviewedPayloadHash
        || result.data.decision !== command.decision) throw new ServiceUnavailableException("请从原任务核对审批结果");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalMandateList.path) @HttpCode(200)
  renewalMandateList(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalMandateList, query = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().listMandates(request, who, query));
      if (!result.success) throw new ServiceUnavailableException("持续委托列表暂不可用");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalMandateCreate.path) @HttpCode(200)
  renewalMandateCreate(@Req() request: IncomingMessage, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalMandateCreate, command = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().createMandate(request, who, command));
      if (!result.success) throw new ServiceUnavailableException("持续委托创建结果待核对");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalMandateCreation.path)
  renewalMandateCreation(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalMandateCreation, { operationId } = route.params.parse(params);
      return route.response.parse(await this.renewalRuntime().mandateCreation(request, who, operationId));
    });
  }
  @Post(CRM_HTTP.renewalMandateTransition.path) @HttpCode(200)
  renewalMandateTransition(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalMandateTransition, { mandateId } = route.params.parse(params), command = route.body.parse(body);
      const result = route.response.safeParse(await this.renewalRuntime().transitionMandate(request, who, mandateId, command));
      if (!result.success) throw new ServiceUnavailableException("持续委托变更结果待按原键核对");
      return result.data;
    });
  }
  @Post(CRM_HTTP.renewalWakeupList.path) @HttpCode(200)
  renewalWakeupList(@Req() request: IncomingMessage, @Param() params: unknown, @Body() body: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalWakeupList, { mandateId } = route.params.parse(params);
      const result = await this.renewalRuntime().listWakeups(request, who, mandateId, route.body.parse(body));
      return route.response.parse(result);
    });
  }
  @Get(CRM_HTTP.renewalWakeupReceipt.path)
  renewalWakeupReceipt(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalWakeupReceipt, { mandateId, eventKey } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().wakeupReceipt(request, who, mandateId, eventKey));
      if (!result.success) throw new ServiceUnavailableException("原巡检结果暂不可核对");
      return result.data;
    });
  }
  @Get(CRM_HTTP.renewalMandateOperation.path)
  renewalMandateOperation(@Req() request: IncomingMessage, @Param() params: unknown) {
    return this.invoke(async who => {
      const route = CRM_HTTP.renewalMandateOperation, { mandateId, operationId } = route.params.parse(params);
      const result = route.response.safeParse(await this.renewalRuntime().mandateOperation(request, who, mandateId, operationId));
      if (!result.success) throw new ServiceUnavailableException("原委托操作暂不可核对");
      return result.data;
    });
  }
  private agentGoalRuntime() {
    if (!this.agentGoals) throw new ServiceUnavailableException("当前宿主尚未接入CRM Agent目标草稿"); return this.agentGoals;
  }
  @Get(CRM_HTTP.agentGoalOptions.path)
  agentGoalOptions() { return this.invoke(who => this.agentGoalRuntime().options(who)); }
  @Post(CRM_HTTP.agentGoalLocators.path) @HttpCode(200)
  agentGoalLocators(@Body() body: unknown) { return this.invoke(who => this.agentGoalRuntime().locators(who, body)); }
  @Get(CRM_HTTP.agentGoalLocator.path)
  agentGoalLocator(@Param("goalId") id: string) { return this.invoke(who => this.agentGoalRuntime().locator(who, id)); }
  @Post(CRM_HTTP.agentGoalQuery.path) @HttpCode(200)
  agentGoalQuery(@Body() body: unknown) { return this.invoke(who => this.agentGoalRuntime().query(who, body)); }
  @Get(CRM_HTTP.agentGoalRead.path)
  agentGoalRead(@Param("goalId") id: string) { return this.invoke(who => this.agentGoalRuntime().read(who, id)); }
  @Post(CRM_HTTP.agentGoalCreate.path) @HttpCode(200)
  agentGoalCreate(@Body() body: unknown) { return this.invoke(who => this.agentGoalRuntime().create(who, body)); }
  @Post(CRM_HTTP.agentGoalUpdate.path) @HttpCode(200)
  agentGoalUpdate(@Param("goalId") id: string, @Body() body: unknown) { return this.invoke(who => this.agentGoalRuntime().update(who, id, body)); }
  @Post(CRM_HTTP.agentGoalAnswer.path) @HttpCode(200)
  agentGoalAnswer(@Param("goalId") id: string, @Body() body: unknown) { return this.invoke(who => this.agentGoalRuntime().answer(who, id, body)); }
  @Post(CRM_HTTP.agentGoalPlan.path) @HttpCode(200)
  agentGoalPlan(@Param("goalId") id: string, @Body() body: unknown) { return this.invoke(who => this.agentGoalRuntime().savePlan(who, id, body)); }
  @Post(CRM_HTTP.agentGoalArchive.path) @HttpCode(200)
  agentGoalArchive(@Param("goalId") id: string, @Body() body: unknown) { return this.invoke(who => this.agentGoalRuntime().archive(who, id, body)); }
  @Post(CRM_HTTP.agentGoalHistory.path) @HttpCode(200)
  agentGoalHistory(@Param("goalId") id: string, @Body() body: unknown) { return this.invoke(who => this.agentGoalRuntime().history(who, id, body)); }
  @Get(CRM_HTTP.agentGoalReceipt.path)
  agentGoalReceipt(@Param("operationId") id: string) { return this.invoke(who => this.agentGoalRuntime().receipt(who, id)); }
  private maintenanceRuntime() {
    if (!this.maintenance) throw new ServiceUnavailableException("当前宿主尚未接入CRM客户维护触发"); return this.maintenance;
  }
  @Post(CRM_HTTP.maintenanceQuery.path) @HttpCode(200)
  maintenanceQuery(@Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().query(who, body)); }
  @Post(CRM_HTTP.maintenanceOptions.path) @HttpCode(200)
  maintenanceOptions(@Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().options(who, body)); }
  @Post(CRM_HTTP.maintenanceOutreachOptions.path) @HttpCode(200)
  maintenanceOutreachOptions(@Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().outreachOptions(who, body)); }
  @Post(CRM_HTTP.maintenanceRead.path) @HttpCode(200)
  maintenanceRead(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().read(who, CRM_HTTP.maintenanceRead.params.parse(params).recipeId, body)); }
  @Post(CRM_HTTP.maintenancePreview.path) @HttpCode(200)
  maintenancePreview(@Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().preview(who, body)); }
  @Post(CRM_HTTP.maintenanceCreate.path) @HttpCode(200)
  maintenanceCreate(@Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().create(who, body)); }
  @Post(CRM_HTTP.maintenanceUpdate.path) @HttpCode(200)
  maintenanceUpdate(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().update(who, CRM_HTTP.maintenanceUpdate.params.parse(params).recipeId, body)); }
  @Post(CRM_HTTP.maintenancePublish.path) @HttpCode(200)
  maintenancePublish(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().publish(who, CRM_HTTP.maintenancePublish.params.parse(params).recipeId, body)); }
  @Post(CRM_HTTP.maintenanceDisable.path) @HttpCode(200)
  maintenanceDisable(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().disable(who, CRM_HTTP.maintenanceDisable.params.parse(params).recipeId, body)); }
  @Post(CRM_HTTP.maintenanceTakeover.path) @HttpCode(200)
  maintenanceTakeover(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().takeover(who, CRM_HTTP.maintenanceTakeover.params.parse(params).recipeId, body)); }
  @Post(CRM_HTTP.maintenanceResumePreview.path) @HttpCode(200)
  maintenanceResumePreview(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().resumePreview(who, CRM_HTTP.maintenanceResumePreview.params.parse(params).recipeId, body)); }
  @Post(CRM_HTTP.maintenanceResume.path) @HttpCode(200)
  maintenanceResume(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().resume(who, CRM_HTTP.maintenanceResume.params.parse(params).recipeId, body)); }
  @Post(CRM_HTTP.maintenanceTakeovers.path) @HttpCode(200)
  maintenanceTakeovers(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().takeoverHistory(who, CRM_HTTP.maintenanceTakeovers.params.parse(params).recipeId, body)); }
  @Post(CRM_HTTP.maintenanceTriggers.path) @HttpCode(200)
  maintenanceTriggers(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().triggers(who, CRM_HTTP.maintenanceTriggers.params.parse(params).recipeId, body)); }
  @Post(CRM_HTTP.maintenanceReceipt.path) @HttpCode(200)
  maintenanceReceipt(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().receipt(who, CRM_HTTP.maintenanceReceipt.params.parse(params).operationId, body)); }
  @Post(CRM_HTTP.maintenanceDates.path) @HttpCode(200)
  maintenanceDates(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().dueDates(who, CRM_HTTP.maintenanceDates.params.parse(params).customerId, body)); }
  @Post(CRM_HTTP.maintenanceDateCreate.path) @HttpCode(200)
  maintenanceDateCreate(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().saveDueDate(who, CRM_HTTP.maintenanceDateCreate.params.parse(params).customerId, null, body)); }
  @Post(CRM_HTTP.maintenanceDateUpdate.path) @HttpCode(200)
  maintenanceDateUpdate(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.maintenanceDateUpdate.params.parse(params); return this.invoke(who => this.maintenanceRuntime().saveDueDate(who, value.customerId, value.dueDateId, body));
  }
  @Post(CRM_HTTP.maintenanceDateRevoke.path) @HttpCode(200)
  maintenanceDateRevoke(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.maintenanceDateRevoke.params.parse(params); return this.invoke(who => this.maintenanceRuntime().revokeDueDate(who, value.customerId, value.dueDateId, body));
  }
  @Post(CRM_HTTP.maintenanceDateReceipt.path) @HttpCode(200)
  maintenanceDateReceipt(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.maintenanceRuntime().dueDateReceipt(who, CRM_HTTP.maintenanceDateReceipt.params.parse(params).operationId, body)); }
  @Post(CRM_HTTP.maintenanceDateHistory.path) @HttpCode(200)
  maintenanceDateHistory(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.maintenanceDateHistory.params.parse(params); return this.invoke(who => this.maintenanceRuntime().dueDateHistory(who, value.customerId, value.dueDateId, body));
  }
  private segmentRuntime() {
    if (!this.segments) throw new ServiceUnavailableException("当前宿主尚未接入CRM动态维护分群"); return this.segments;
  }
  @Post(CRM_HTTP.segmentQuery.path) @HttpCode(200)
  segmentQuery(@Body() body: unknown) { return this.invoke(who => this.segmentRuntime().query(who, body)); }
  @Post(CRM_HTTP.segmentRead.path) @HttpCode(200)
  segmentRead(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.segmentRuntime().read(who, CRM_HTTP.segmentRead.params.parse(params).segmentId, body)); }
  @Post(CRM_HTTP.segmentPreview.path) @HttpCode(200)
  segmentPreview(@Body() body: unknown) { return this.invoke(who => this.segmentRuntime().preview(who, body)); }
  @Post(CRM_HTTP.segmentCreate.path) @HttpCode(200)
  segmentCreate(@Body() body: unknown) { return this.invoke(who => this.segmentRuntime().create(who, body)); }
  @Post(CRM_HTTP.segmentUpdate.path) @HttpCode(200)
  segmentUpdate(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.segmentRuntime().update(who, CRM_HTTP.segmentUpdate.params.parse(params).segmentId, body)); }
  @Post(CRM_HTTP.segmentPublish.path) @HttpCode(200)
  segmentPublish(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.segmentRuntime().publish(who, CRM_HTTP.segmentPublish.params.parse(params).segmentId, body)); }
  @Post(CRM_HTTP.segmentDisable.path) @HttpCode(200)
  segmentDisable(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.segmentRuntime().disable(who, CRM_HTTP.segmentDisable.params.parse(params).segmentId, body)); }
  @Post(CRM_HTTP.segmentMembers.path) @HttpCode(200)
  segmentMembers(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.segmentRuntime().members(who, CRM_HTTP.segmentMembers.params.parse(params).segmentId, body)); }
  @Post(CRM_HTTP.segmentReceipt.path) @HttpCode(200)
  segmentReceipt(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.segmentRuntime().receipt(who, CRM_HTTP.segmentReceipt.params.parse(params).operationId, body)); }
  private leadOutreachRunRuntime() {
    if (!this.leadOutreachRuns) throw new ServiceUnavailableException("当前宿主尚未接入线索有限触达序列"); return this.leadOutreachRuns;
  }
  @Post(CRM_HTTP.leadOutreachRunSchedule.path) @HttpCode(200)
  leadOutreachRunSchedule(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.leadOutreachRunSchedule.params.parse(params);
    return this.invoke(who=>this.leadOutreachRunRuntime().schedule(who,value.leadId,value.authorizationId,body));
  }
  @Post(CRM_HTTP.leadOutreachRunQuery.path) @HttpCode(200)
  leadOutreachRunQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who=>this.leadOutreachRunRuntime().query(who,CRM_HTTP.leadOutreachRunQuery.params.parse(params).leadId,body));
  }
  @Post(CRM_HTTP.leadOutreachRunRead.path) @HttpCode(200)
  leadOutreachRunRead(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.leadOutreachRunRead.params.parse(params);return this.invoke(who=>this.leadOutreachRunRuntime().read(who,value.leadId,value.runId,body));
  }
  @Post(CRM_HTTP.leadOutreachRunPause.path) @HttpCode(200)
  leadOutreachRunPause(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.leadOutreachRunPause.params.parse(params);return this.invoke(who=>this.leadOutreachRunRuntime().control(who,value.leadId,value.runId,"pause",body));
  }
  @Post(CRM_HTTP.leadOutreachRunResume.path) @HttpCode(200)
  leadOutreachRunResume(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.leadOutreachRunResume.params.parse(params);return this.invoke(who=>this.leadOutreachRunRuntime().control(who,value.leadId,value.runId,"resume",body));
  }
  @Post(CRM_HTTP.leadOutreachRunStop.path) @HttpCode(200)
  leadOutreachRunStop(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.leadOutreachRunStop.params.parse(params);return this.invoke(who=>this.leadOutreachRunRuntime().control(who,value.leadId,value.runId,"stop",body));
  }
  @Post(CRM_HTTP.leadOutreachRunReconcile.path) @HttpCode(200)
  leadOutreachRunReconcile(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.leadOutreachRunReconcile.params.parse(params);return this.invoke(who=>this.leadOutreachRunRuntime().control(who,value.leadId,value.runId,"reconcile",body));
  }
  @Post(CRM_HTTP.leadOutreachRunReceipt.path) @HttpCode(200)
  leadOutreachRunReceipt(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.leadOutreachRunReceipt.params.parse(params);return this.invoke(who=>this.leadOutreachRunRuntime().receipt(who,value.leadId,value.operationId,body));
  }
  private leadOutreachTemplateRuntime() {
    if (!this.leadOutreachTemplates) throw new ServiceUnavailableException("当前宿主尚未接入线索模板授权"); return this.leadOutreachTemplates;
  }
  @Post(CRM_HTTP.leadOutreachTemplatePreview.path) @HttpCode(200)
  leadOutreachTemplatePreview(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadOutreachTemplateRuntime().preview(who, CRM_HTTP.leadOutreachTemplatePreview.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadOutreachTemplateQuery.path) @HttpCode(200)
  leadOutreachTemplateQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadOutreachTemplateRuntime().query(who, CRM_HTTP.leadOutreachTemplateQuery.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadOutreachTemplateCreate.path) @HttpCode(200)
  leadOutreachTemplateCreate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadOutreachTemplateRuntime().create(who, CRM_HTTP.leadOutreachTemplateCreate.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadOutreachTemplateRead.path) @HttpCode(200)
  leadOutreachTemplateRead(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.leadOutreachTemplateRead.params.parse(params);
    return this.invoke(who => this.leadOutreachTemplateRuntime().read(who, value.leadId, value.authorizationId, body));
  }
  @Post(CRM_HTTP.leadOutreachTemplatePublish.path) @HttpCode(200)
  leadOutreachTemplatePublish(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.leadOutreachTemplatePublish.params.parse(params);
    return this.invoke(who => this.leadOutreachTemplateRuntime().decide(who, value.leadId, value.authorizationId, "publish", body));
  }
  @Post(CRM_HTTP.leadOutreachTemplateRevoke.path) @HttpCode(200)
  leadOutreachTemplateRevoke(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.leadOutreachTemplateRevoke.params.parse(params);
    return this.invoke(who => this.leadOutreachTemplateRuntime().decide(who, value.leadId, value.authorizationId, "revoke", body));
  }
  @Post(CRM_HTTP.leadOutreachTemplateUse.path) @HttpCode(200)
  leadOutreachTemplateUse(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.leadOutreachTemplateUse.params.parse(params);
    return this.invoke(who => this.leadOutreachTemplateRuntime().prepare(who, value.leadId, value.authorizationId, body));
  }
  @Post(CRM_HTTP.leadOutreachTemplateReceipt.path) @HttpCode(200)
  leadOutreachTemplateReceipt(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.leadOutreachTemplateReceipt.params.parse(params);
    return this.invoke(who => this.leadOutreachTemplateRuntime().receipt(who, value.leadId, value.operationId, body));
  }
  private leadOutreachDeliveryRuntime() {
    if (!this.leadOutreachDelivery) throw new ServiceUnavailableException("当前宿主尚未接入线索派发围栏"); return this.leadOutreachDelivery;
  }
  @Get(CRM_HTTP.leadOutreachDispatchOptions.path)
  leadOutreachDispatchOptions(@Param() params: unknown) {
    return this.invoke(who => this.leadOutreachDeliveryRuntime().options(who, CRM_HTTP.leadOutreachDispatchOptions.params.parse(params).leadId));
  }
  @Get(CRM_HTTP.leadOutreachDeliveryRead.path)
  leadOutreachDeliveryRead(@Param() params: unknown) {
    const value = CRM_HTTP.leadOutreachDeliveryRead.params.parse(params);
    return this.invoke(who => this.leadOutreachDeliveryRuntime().read(who, value.leadId, value.intentId));
  }
  @Post(CRM_HTTP.leadOutreachDispatch.path) @HttpCode(200)
  leadOutreachDispatch(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.leadOutreachDispatch.params.parse(params);
    return this.invoke(who => this.leadOutreachDeliveryRuntime().dispatch(who, value.leadId, value.intentId, body));
  }
  @Get(CRM_HTTP.leadOutreachDeliveryReceipt.path)
  leadOutreachDeliveryReceipt(@Param() params: unknown) {
    const value = CRM_HTTP.leadOutreachDeliveryReceipt.params.parse(params);
    return this.invoke(who => this.leadOutreachDeliveryRuntime().receipt(who, value.leadId, value.operationId));
  }
  private leadOutreachRuntime() {
    if (!this.leadOutreach) throw new ServiceUnavailableException("当前宿主尚未接入线索触达意图"); return this.leadOutreach;
  }
  @Get(CRM_HTTP.leadOutreachOptions.path)
  leadOutreachOptions(@Param() params: unknown) {
    return this.invoke(who => this.leadOutreachRuntime().options(who, CRM_HTTP.leadOutreachOptions.params.parse(params).leadId));
  }
  @Post(CRM_HTTP.leadOutreachQuery.path) @HttpCode(200)
  leadOutreachQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadOutreachRuntime().query(who, CRM_HTTP.leadOutreachQuery.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadOutreachPrepare.path) @HttpCode(200)
  leadOutreachPrepare(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadOutreachRuntime().prepare(who, CRM_HTTP.leadOutreachPrepare.params.parse(params).leadId, body));
  }
  @Get(CRM_HTTP.leadOutreachRead.path)
  leadOutreachRead(@Param() params: unknown) {
    const value = CRM_HTTP.leadOutreachRead.params.parse(params);
    return this.invoke(who => this.leadOutreachRuntime().read(who, value.leadId, value.intentId));
  }
  @Post(CRM_HTTP.leadOutreachApprove.path) @HttpCode(200)
  leadOutreachApprove(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.leadOutreachApprove.params.parse(params);
    return this.invoke(who => this.leadOutreachRuntime().decide(who, value.leadId, value.intentId, "approve", body));
  }
  @Post(CRM_HTTP.leadOutreachCancel.path) @HttpCode(200)
  leadOutreachCancel(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.leadOutreachCancel.params.parse(params);
    return this.invoke(who => this.leadOutreachRuntime().decide(who, value.leadId, value.intentId, "cancel", body));
  }
  @Get(CRM_HTTP.leadOutreachReceipt.path)
  leadOutreachReceipt(@Param() params: unknown) {
    const value = CRM_HTTP.leadOutreachReceipt.params.parse(params);
    return this.invoke(who => this.leadOutreachRuntime().receipt(who, value.leadId, value.operationId));
  }
  private discoveryRuntime() {
    if (!this.acquisitionDiscovery) throw new ServiceUnavailableException("当前宿主尚未接入CRM发现原查询账"); return this.acquisitionDiscovery;
  }
  @Get(CRM_HTTP.acquisitionDiscoveryRead.path)
  acquisitionDiscoveryRead(@Param() params: unknown) { return this.invoke(who => this.discoveryRuntime().read(who,CRM_HTTP.acquisitionDiscoveryRead.params.parse(params).planId)); }
  @Get(CRM_HTTP.acquisitionDiscoveryRunRead.path)
  acquisitionDiscoveryRunRead(@Param() params: unknown) { const p=CRM_HTTP.acquisitionDiscoveryRunRead.params.parse(params);return this.invoke(who=>this.discoveryRuntime().read(who,p.planId,p.discoveryId)); }
  @Get(CRM_HTTP.acquisitionDiscoveryOptions.path)
  acquisitionDiscoveryOptions(@Param() params: unknown) { return this.invoke(who=>this.discoveryRuntime().options(who,CRM_HTTP.acquisitionDiscoveryOptions.params.parse(params).planId)); }
  @Post(CRM_HTTP.acquisitionDiscoverySchedule.path) @HttpCode(200)
  acquisitionDiscoverySchedule(@Param() params: unknown,@Body() body: unknown) { return this.invoke(who=>this.discoveryRuntime().schedule(who,CRM_HTTP.acquisitionDiscoverySchedule.params.parse(params).planId,body)); }
  @Post(CRM_HTTP.acquisitionDiscoveryControl.path) @HttpCode(200)
  acquisitionDiscoveryControl(@Param() params: unknown,@Body() body: unknown) { const p=CRM_HTTP.acquisitionDiscoveryControl.params.parse(params);return this.invoke(who=>this.discoveryRuntime().control(who,p.planId,p.discoveryId,body)); }
  @Post(CRM_HTTP.acquisitionDiscoveryReconcile.path) @HttpCode(200)
  acquisitionDiscoveryReconcile(@Param() params: unknown,@Body() body: unknown) { const p=CRM_HTTP.acquisitionDiscoveryReconcile.params.parse(params),b=CRM_HTTP.acquisitionDiscoveryReconcile.body.parse(body);return this.invoke(who=>this.discoveryRuntime().reconcile(who,p.planId,p.discoveryId,b.queryId)); }
  private acquisitionRuntime() {
    if (!this.acquisition) throw new ServiceUnavailableException("当前宿主尚未接入CRM获客原账"); return this.acquisition;
  }
  @Post(CRM_HTTP.acquisitionPlanQuery.path) @HttpCode(200)
  acquisitionPlanQuery(@Body() body: unknown) { return this.invoke(who => this.acquisitionRuntime().query(who, body)); }
  @Get(CRM_HTTP.acquisitionPlanRead.path)
  acquisitionPlanRead(@Param() params: unknown) { return this.invoke(who => this.acquisitionRuntime().read(who, CRM_HTTP.acquisitionPlanRead.params.parse(params).planId)); }
  @Post(CRM_HTTP.acquisitionPlanCreate.path) @HttpCode(200)
  acquisitionPlanCreate(@Body() body: unknown) { return this.invoke(who => this.acquisitionRuntime().create(who, body)); }
  @Post(CRM_HTTP.acquisitionPlanSave.path) @HttpCode(200)
  acquisitionPlanSave(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.acquisitionRuntime().save(who, CRM_HTTP.acquisitionPlanSave.params.parse(params).planId, body)); }
  @Post(CRM_HTTP.acquisitionPlanPublish.path) @HttpCode(200)
  acquisitionPlanPublish(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.acquisitionRuntime().publish(who, CRM_HTTP.acquisitionPlanPublish.params.parse(params).planId, body)); }
  @Post(CRM_HTTP.acquisitionPlanControl.path) @HttpCode(200)
  acquisitionPlanControl(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.acquisitionRuntime().control(who, CRM_HTTP.acquisitionPlanControl.params.parse(params).planId, body)); }
  @Post(CRM_HTTP.acquisitionPublications.path) @HttpCode(200)
  acquisitionPublications(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.acquisitionRuntime().publications(who, CRM_HTTP.acquisitionPublications.params.parse(params).planId, body)); }
  @Post(CRM_HTTP.acquisitionCandidateQuery.path) @HttpCode(200)
  acquisitionCandidateQuery(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.acquisitionRuntime().queryCandidates(who, CRM_HTTP.acquisitionCandidateQuery.params.parse(params).planId, body)); }
  @Get(CRM_HTTP.acquisitionCandidateRead.path)
  acquisitionCandidateRead(@Param() params: unknown) { const p = CRM_HTTP.acquisitionCandidateRead.params.parse(params); return this.invoke(who => this.acquisitionRuntime().readCandidate(who,p.planId,p.candidateId)); }
  @Post(CRM_HTTP.acquisitionCandidateReview.path) @HttpCode(200)
  acquisitionCandidateReview(@Param() params: unknown, @Body() body: unknown) { const p = CRM_HTTP.acquisitionCandidateReview.params.parse(params); return this.invoke(who => this.acquisitionRuntime().review(who,p.planId,p.candidateId,body)); }
  @Post(CRM_HTTP.acquisitionCandidateVerify.path) @HttpCode(200)
  acquisitionCandidateVerify(@Param() params: unknown, @Body() body: unknown) { const p = CRM_HTTP.acquisitionCandidateVerify.params.parse(params); return this.invoke(who => this.acquisitionRuntime().verify(who,p.planId,p.candidateId,body)); }
  @Post(CRM_HTTP.acquisitionCandidateScore.path) @HttpCode(200)
  acquisitionCandidateScore(@Param() params: unknown, @Body() body: unknown) { const p = CRM_HTTP.acquisitionCandidateScore.params.parse(params); return this.invoke(who => this.acquisitionRuntime().score(who,p.planId,p.candidateId,body)); }
  @Get(CRM_HTTP.acquisitionCandidateAdmission.path)
  acquisitionCandidateAdmission(@Param() params: unknown) { const p = CRM_HTTP.acquisitionCandidateAdmission.params.parse(params); return this.invoke(who => this.acquisitionRuntime().admission(who,p.planId,p.candidateId)); }
  @Get(CRM_HTTP.acquisitionAdmissionOptions.path)
  acquisitionAdmissionOptions(@Param() params: unknown) { return this.invoke(who => this.acquisitionRuntime().admissionOptions(who,CRM_HTTP.acquisitionAdmissionOptions.params.parse(params).planId)); }
  @Post(CRM_HTTP.acquisitionAssignmentCandidates.path) @HttpCode(200)
  acquisitionAssignmentCandidates(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.acquisitionRuntime().assignmentCandidates(who,CRM_HTTP.acquisitionAssignmentCandidates.params.parse(params).planId,body)); }
  @Post(CRM_HTTP.acquisitionAssignments.path) @HttpCode(200)
  acquisitionAssignments(@Body() body: unknown) { return this.invoke(who => this.acquisitionRuntime().assignments(who,body)); }
  @Post(CRM_HTTP.acquisitionCandidateAdmit.path) @HttpCode(200)
  acquisitionCandidateAdmit(@Param() params: unknown, @Body() body: unknown) { const p = CRM_HTTP.acquisitionCandidateAdmit.params.parse(params); return this.invoke(who => this.acquisitionRuntime().admit(who,p.planId,p.candidateId,body)); }
  @Post(CRM_HTTP.acquisitionAdmissionCancel.path) @HttpCode(200)
  acquisitionAdmissionCancel(@Param() params: unknown, @Body() body: unknown) { const p = CRM_HTTP.acquisitionAdmissionCancel.params.parse(params); return this.invoke(who => this.acquisitionRuntime().cancelAdmission(who,p.planId,p.candidateId,body)); }
  @Post(CRM_HTTP.acquisitionCandidateDuplicates.path) @HttpCode(200)
  acquisitionCandidateDuplicates(@Param() params: unknown, @Body() body: unknown) { const p = CRM_HTTP.acquisitionCandidateDuplicates.params.parse(params); return this.invoke(who => this.acquisitionRuntime().duplicates(who,p.planId,p.candidateId,body)); }
  @Post(CRM_HTTP.acquisitionCandidateReports.path) @HttpCode(200)
  acquisitionCandidateReports(@Param() params: unknown, @Body() body: unknown) { const p = CRM_HTTP.acquisitionCandidateReports.params.parse(params); return this.invoke(who => this.acquisitionRuntime().reports(who,p.planId,p.candidateId,body)); }
  @Get(CRM_HTTP.acquisitionCandidateReportRead.path)
  acquisitionCandidateReportRead(@Param() params: unknown) { const p = CRM_HTTP.acquisitionCandidateReportRead.params.parse(params); return this.invoke(who => this.acquisitionRuntime().readReport(who,p.planId,p.candidateId,p.reportId)); }
  @Get(CRM_HTTP.acquisitionReceipt.path)
  acquisitionReceipt(@Param() params: unknown) { return this.invoke(who => this.acquisitionRuntime().receipt(who,CRM_HTTP.acquisitionReceipt.params.parse(params).operationId)); }
  private outreachFeedbackRuntime() {
    if (!this.outreachFeedback) throw new ServiceUnavailableException("当前宿主尚未接入原邮件反馈账"); return this.outreachFeedback;
  }
  @Post(CRM_HTTP.leadOutreachFeedbackQuery.path) @HttpCode(200)
  leadOutreachFeedbackQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachFeedbackRuntime().queryLead(who, CRM_HTTP.leadOutreachFeedbackQuery.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadOutreachFeedbackRead.path) @HttpCode(200)
  leadOutreachFeedbackRead(@Param() params: unknown, @Body() body: unknown) {
    const p = CRM_HTTP.leadOutreachFeedbackRead.params.parse(params); CRM_HTTP.leadOutreachFeedbackRead.body.parse(body);
    return this.invoke(who => this.outreachFeedbackRuntime().readLead(who, p.leadId, p.eventId));
  }
  @Post(CRM_HTTP.leadOutreachPendingQuery.path) @HttpCode(200)
  leadOutreachPendingQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachFeedbackRuntime().queryLeadPending(who, CRM_HTTP.leadOutreachPendingQuery.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadOutreachPendingRead.path) @HttpCode(200)
  leadOutreachPendingRead(@Param() params: unknown, @Body() body: unknown) {
    const p = CRM_HTTP.leadOutreachPendingRead.params.parse(params); CRM_HTTP.leadOutreachPendingRead.body.parse(body);
    return this.invoke(who => this.outreachFeedbackRuntime().readLeadPending(who, p.leadId, p.eventId));
  }
  @Post(CRM_HTTP.outreachPendingQuery.path) @HttpCode(200)
  outreachPendingQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachFeedbackRuntime().queryPending(who, CRM_HTTP.outreachPendingQuery.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachPendingRead.path) @HttpCode(200)
  outreachPendingRead(@Param() params: unknown, @Body() body: unknown) {
    const p = CRM_HTTP.outreachPendingRead.params.parse(params);
    return this.invoke(who => this.outreachFeedbackRuntime().readPending(who, p.customerId, p.eventId, body));
  }
  @Post(CRM_HTTP.outreachFeedbackQuery.path) @HttpCode(200)
  outreachFeedbackQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachFeedbackRuntime().query(who, CRM_HTTP.outreachFeedbackQuery.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachFeedbackRead.path) @HttpCode(200)
  outreachFeedbackRead(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachFeedbackRead.params.parse(params);
    return this.invoke(who => this.outreachFeedbackRuntime().read(who, value.customerId, value.eventId, body));
  }
  private outreachRuleRuntime() {
    if (!this.outreachRules) throw new ServiceUnavailableException("当前宿主尚未接入CRM公共触达规则"); return this.outreachRules;
  }
  @Post(CRM_HTTP.outreachRulePublish.path) @HttpCode(200)
  outreachRulePublish(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachRuleRuntime().publish(who, CRM_HTTP.outreachRulePublish.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachRuleQuery.path) @HttpCode(200)
  outreachRuleQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachRuleRuntime().query(who, CRM_HTTP.outreachRuleQuery.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachRuleRead.path) @HttpCode(200)
  outreachRuleRead(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachRuleRead.params.parse(params);
    return this.invoke(who => this.outreachRuleRuntime().read(who, value.customerId, value.ruleId, body));
  }
  @Post(CRM_HTTP.outreachRuleStop.path) @HttpCode(200)
  outreachRuleStop(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachRuleStop.params.parse(params);
    return this.invoke(who => this.outreachRuleRuntime().stop(who, value.customerId, value.ruleId, body));
  }
  @Post(CRM_HTTP.outreachRuleReceipt.path) @HttpCode(200)
  outreachRuleReceipt(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachRuleReceipt.params.parse(params);
    return this.invoke(who => this.outreachRuleRuntime().receipt(who, value.customerId, value.operationId, body));
  }
  private outreachRunRuntime() {
    if (!this.outreachRuns) throw new ServiceUnavailableException("当前宿主尚未接入CRM有限持续触达"); return this.outreachRuns;
  }
  @Post(CRM_HTTP.outreachRunSchedule.path) @HttpCode(200)
  outreachRunSchedule(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.outreachRunSchedule.params.parse(params);return this.invoke(who=>this.outreachRunRuntime().schedule(who,value.customerId,value.authorizationId,body));
  }
  @Post(CRM_HTTP.outreachRunQuery.path) @HttpCode(200)
  outreachRunQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who=>this.outreachRunRuntime().query(who,CRM_HTTP.outreachRunQuery.params.parse(params).customerId,body));
  }
  @Post(CRM_HTTP.outreachRunRead.path) @HttpCode(200)
  outreachRunRead(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.outreachRunRead.params.parse(params);return this.invoke(who=>this.outreachRunRuntime().read(who,value.customerId,value.runId,body));
  }
  @Post(CRM_HTTP.outreachRunPause.path) @HttpCode(200)
  outreachRunPause(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.outreachRunPause.params.parse(params);return this.invoke(who=>this.outreachRunRuntime().control(who,value.customerId,value.runId,"pause",body));
  }
  @Post(CRM_HTTP.outreachRunResume.path) @HttpCode(200)
  outreachRunResume(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.outreachRunResume.params.parse(params);return this.invoke(who=>this.outreachRunRuntime().control(who,value.customerId,value.runId,"resume",body));
  }
  @Post(CRM_HTTP.outreachRunStop.path) @HttpCode(200)
  outreachRunStop(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.outreachRunStop.params.parse(params);return this.invoke(who=>this.outreachRunRuntime().control(who,value.customerId,value.runId,"stop",body));
  }
  @Post(CRM_HTTP.outreachRunReconcile.path) @HttpCode(200)
  outreachRunReconcile(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.outreachRunReconcile.params.parse(params);return this.invoke(who=>this.outreachRunRuntime().control(who,value.customerId,value.runId,"reconcile",body));
  }
  @Post(CRM_HTTP.outreachRunReceipt.path) @HttpCode(200)
  outreachRunReceipt(@Param() params: unknown, @Body() body: unknown) {
    const value=CRM_HTTP.outreachRunReceipt.params.parse(params);return this.invoke(who=>this.outreachRunRuntime().receipt(who,value.customerId,value.operationId,body));
  }
  private outreachTemplateRuntime() {
    if (!this.outreachTemplates) throw new ServiceUnavailableException("当前宿主尚未接入CRM有界模板授权"); return this.outreachTemplates;
  }
  @Post(CRM_HTTP.outreachTemplatePreview.path) @HttpCode(200)
  outreachTemplatePreview(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachTemplateRuntime().preview(who, CRM_HTTP.outreachTemplatePreview.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachTemplateQuery.path) @HttpCode(200)
  outreachTemplateQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachTemplateRuntime().query(who, CRM_HTTP.outreachTemplateQuery.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachTemplateCreate.path) @HttpCode(200)
  outreachTemplateCreate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachTemplateRuntime().create(who, CRM_HTTP.outreachTemplateCreate.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachTemplateRead.path) @HttpCode(200)
  outreachTemplateRead(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachTemplateRead.params.parse(params);
    return this.invoke(who => this.outreachTemplateRuntime().read(who, value.customerId, value.authorizationId, body));
  }
  @Post(CRM_HTTP.outreachTemplatePublish.path) @HttpCode(200)
  outreachTemplatePublish(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachTemplatePublish.params.parse(params);
    return this.invoke(who => this.outreachTemplateRuntime().decide(who, value.customerId, value.authorizationId, "publish", body));
  }
  @Post(CRM_HTTP.outreachTemplateRevoke.path) @HttpCode(200)
  outreachTemplateRevoke(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachTemplateRevoke.params.parse(params);
    return this.invoke(who => this.outreachTemplateRuntime().decide(who, value.customerId, value.authorizationId, "revoke", body));
  }
  @Post(CRM_HTTP.outreachTemplateUse.path) @HttpCode(200)
  outreachTemplateUse(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachTemplateUse.params.parse(params);
    return this.invoke(who => this.outreachTemplateRuntime().prepare(who, value.customerId, value.authorizationId, body));
  }
  @Post(CRM_HTTP.outreachTemplateReceipt.path) @HttpCode(200)
  outreachTemplateReceipt(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachTemplateReceipt.params.parse(params);
    return this.invoke(who => this.outreachTemplateRuntime().receipt(who, value.customerId, value.operationId, body));
  }
  private outreachDeliveryRuntime() {
    if (!this.outreachDelivery) throw new ServiceUnavailableException("当前宿主尚未接入CRM外发围栏"); return this.outreachDelivery;
  }
  @Get(CRM_HTTP.outreachControls.path)
  outreachControls() { return this.invoke(who => this.outreachDeliveryRuntime().controls(who)); }
  @Post(CRM_HTTP.outreachControlsSave.path) @HttpCode(200)
  outreachControlsSave(@Body() body: unknown) { return this.invoke(who => this.outreachDeliveryRuntime().saveControls(who, body)); }
  @Get(CRM_HTTP.outreachControlsReceipt.path)
  outreachControlsReceipt(@Param() params: unknown) {
    return this.invoke(who => this.outreachDeliveryRuntime().controlsReceipt(who, CRM_HTTP.outreachControlsReceipt.params.parse(params).operationId));
  }
  @Post(CRM_HTTP.outreachDispatchOptions.path) @HttpCode(200)
  outreachDispatchOptions(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachDeliveryRuntime().options(who, CRM_HTTP.outreachDispatchOptions.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachDeliveryRead.path) @HttpCode(200)
  outreachDeliveryRead(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachDeliveryRead.params.parse(params);
    return this.invoke(who => this.outreachDeliveryRuntime().read(who, value.customerId, value.intentId, body));
  }
  @Post(CRM_HTTP.outreachDispatch.path) @HttpCode(200)
  outreachDispatch(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachDispatch.params.parse(params);
    return this.invoke(who => this.outreachDeliveryRuntime().dispatch(who, value.customerId, value.intentId, body));
  }
  @Post(CRM_HTTP.outreachDeliveryReceipt.path) @HttpCode(200)
  outreachDeliveryReceipt(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachDeliveryReceipt.params.parse(params);
    return this.invoke(who => this.outreachDeliveryRuntime().receipt(who, value.customerId, value.operationId, body));
  }
  private outreachRuntime() {
    if (!this.outreach) throw new ServiceUnavailableException("当前宿主尚未接入CRM触达意图"); return this.outreach;
  }
  @Post(CRM_HTTP.outreachOptions.path) @HttpCode(200)
  outreachOptions(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachRuntime().options(who, CRM_HTTP.outreachOptions.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachQuery.path) @HttpCode(200)
  outreachQuery(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachRuntime().query(who, CRM_HTTP.outreachQuery.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachPrepare.path) @HttpCode(200)
  outreachPrepare(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.outreachRuntime().prepare(who, CRM_HTTP.outreachPrepare.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.outreachRead.path) @HttpCode(200)
  outreachRead(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachRead.params.parse(params);
    return this.invoke(who => this.outreachRuntime().read(who, value.customerId, value.intentId, body));
  }
  @Post(CRM_HTTP.outreachApprove.path) @HttpCode(200)
  outreachApprove(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachApprove.params.parse(params);
    return this.invoke(who => this.outreachRuntime().decide(who, value.customerId, value.intentId, "approve", body));
  }
  @Post(CRM_HTTP.outreachCancel.path) @HttpCode(200)
  outreachCancel(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachCancel.params.parse(params);
    return this.invoke(who => this.outreachRuntime().decide(who, value.customerId, value.intentId, "cancel", body));
  }
  @Post(CRM_HTTP.outreachReceipt.path) @HttpCode(200)
  outreachReceipt(@Param() params: unknown, @Body() body: unknown) {
    const value = CRM_HTTP.outreachReceipt.params.parse(params);
    return this.invoke(who => this.outreachRuntime().receipt(who, value.customerId, value.operationId, body));
  }
  private automationExecutionRuntime() {
    if (!this.automationExecutions) throw new ServiceUnavailableException("当前宿主尚未接入CRM原执行视图"); return this.automationExecutions;
  }
  @Post(CRM_HTTP.automationExecutionQuery.path) @HttpCode(200)
  automationExecutionQuery(@Body() body: unknown) { return this.invoke(who => this.automationExecutionRuntime().query(who, body)); }
  @Get(CRM_HTTP.automationExecution.path)
  automationExecution(@Param() params: unknown) {
    return this.invoke(who => this.automationExecutionRuntime().read(who, CRM_HTTP.automationExecution.params.parse(params).executionId));
  }
  @Post(CRM_HTTP.automationExecutionCancel.path) @HttpCode(200)
  automationExecutionCancel(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.automationExecutionRuntime().control(who, CRM_HTTP.automationExecutionCancel.params.parse(params).executionId, "cancel", body));
  }
  @Post(CRM_HTTP.automationExecutionReconcile.path) @HttpCode(200)
  automationExecutionReconcile(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.automationExecutionRuntime().control(who, CRM_HTTP.automationExecutionReconcile.params.parse(params).executionId, "reconcile", body));
  }
  @Get(CRM_HTTP.automationExecutionReceipt.path)
  automationExecutionReceipt(@Param() params: unknown) {
    return this.invoke(who => this.automationExecutionRuntime().receipt(who, CRM_HTTP.automationExecutionReceipt.params.parse(params).operationId));
  }
  private automationRuntime() {
    if (!this.automationRules) throw new ServiceUnavailableException("当前宿主尚未接入CRM自动跟进"); return this.automationRules;
  }
  @Get(CRM_HTTP.automationSettings.path)
  automationSettings() { return this.invoke(who => this.automationRuntime().read(who)); }
  @Post(CRM_HTTP.automationPreview.path) @HttpCode(200)
  automationPreview(@Body() body: unknown) { return this.invoke(who => this.automationRuntime().preview(who, body)); }
  @Post(CRM_HTTP.automationSave.path) @HttpCode(200)
  automationSave(@Body() body: unknown) { return this.invoke(who => this.automationRuntime().save(who, body)); }
  @Post(CRM_HTTP.automationPublish.path) @HttpCode(200)
  automationPublish(@Body() body: unknown) { return this.invoke(who => this.automationRuntime().publish(who, body)); }
  @Post(CRM_HTTP.automationDisable.path) @HttpCode(200)
  automationDisable(@Body() body: unknown) { return this.invoke(who => this.automationRuntime().disable(who, body)); }
  @Get(CRM_HTTP.automationReceipt.path)
  automationReceipt(@Param() params: unknown) {
    return this.invoke(who => this.automationRuntime().receipt(who, CRM_HTTP.automationReceipt.params.parse(params).operationId));
  }
  private archiveRuntime() {
    if (!this.customerArchives) throw new ServiceUnavailableException("当前宿主尚未装配客户归档与恢复"); return this.customerArchives;
  }
  @Post(CRM_HTTP.customerArchive.path) @HttpCode(200)
  customerArchive(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.archiveRuntime().archive(who, CRM_HTTP.customerArchive.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.customerUnarchive.path) @HttpCode(200)
  customerUnarchive(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.archiveRuntime().unarchive(who, CRM_HTTP.customerUnarchive.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.customerArchiveHistory.path) @HttpCode(200)
  customerArchiveHistory(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.archiveRuntime().history(who, CRM_HTTP.customerArchiveHistory.params.parse(params).customerId, body));
  }
  @Get(CRM_HTTP.customerArchiveReceipt.path)
  customerArchiveReceipt(@Param() params: unknown) {
    return this.invoke(who => this.archiveRuntime().receipt(who, CRM_HTTP.customerArchiveReceipt.params.parse(params).operationId));
  }
  private mergeRuntime() {
    if (!this.customerMerges) throw new ServiceUnavailableException("当前宿主尚未装配 CRM 合并预览"); return this.customerMerges;
  }
  @Post(CRM_HTTP.customerMergePrepare.path) @HttpCode(200)
  customerMergePrepare(@Body() body: unknown) { return this.invoke(who => this.mergeRuntime().prepare(who, body)); }
  @Get(CRM_HTTP.customerMergeRead.path)
  customerMergeRead(@Param() params: unknown) { return this.invoke(who => this.mergeRuntime().read(who, CRM_HTTP.customerMergeRead.params.parse(params).previewId)); }
  @Get(CRM_HTTP.customerMergeReceipt.path)
  customerMergeReceipt(@Param() params: unknown) { return this.invoke(who => this.mergeRuntime().receipt(who, CRM_HTTP.customerMergeReceipt.params.parse(params).operationId)); }
  @Post(CRM_HTTP.customerMergeCommit.path) @HttpCode(200)
  customerMergeCommit(@Param() params: unknown, @Body() body: unknown) { return this.invoke(who => this.mergeRuntime().commit(who, CRM_HTTP.customerMergeCommit.params.parse(params).previewId, body)); }
  @Get(CRM_HTTP.customerMergeCommitReceipt.path)
  customerMergeCommitReceipt(@Param() params: unknown) { return this.invoke(who => this.mergeRuntime().commitReceipt(who, CRM_HTTP.customerMergeCommitReceipt.params.parse(params).operationId)); }
  private exportRequest<T>(response: ServerResponse, work: (runtime: CrmExportRuntime, principal: CorePrincipal) => Promise<T>) {
    response.setHeader("Cache-Control", "private, no-store"); response.setHeader("X-Content-Type-Options", "nosniff");
    return this.invoke(who => { if (!this.exports) throw new ServiceUnavailableException("当前宿主尚未装配 CRM 导出运行时"); return work(this.exports, who); });
  }
  @Get(CRM_HTTP.exportOptions.path)
  exportOptions(@Res({ passthrough: true }) response: ServerResponse) { return this.exportRequest(response, (runtime, who) => runtime.options(who)); }
  @Post(CRM_HTTP.exportPrepare.path) @HttpCode(200)
  exportPrepare(@Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) { return this.exportRequest(response, (runtime, who) => runtime.prepare(who, body)); }
  @Post(CRM_HTTP.exportQuery.path) @HttpCode(200)
  exportQuery(@Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) { return this.exportRequest(response, (runtime, who) => runtime.list(who, body)); }
  @Get(CRM_HTTP.exportRead.path)
  exportRead(@Param() params: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.exportRequest(response, (runtime, who) => runtime.read(who, CRM_HTTP.exportRead.params.parse(params).jobId));
  }
  @Post(CRM_HTTP.exportGenerate.path) @HttpCode(200)
  exportGenerate(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.exportRequest(response, (runtime, who) => runtime.generate(who, CRM_HTTP.exportGenerate.params.parse(params).jobId, body));
  }
  @Post(CRM_HTTP.exportCancel.path) @HttpCode(200)
  exportCancel(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.exportRequest(response, (runtime, who) => runtime.cancel(who, CRM_HTTP.exportCancel.params.parse(params).jobId, body));
  }
  @Post(CRM_HTTP.exportReconcile.path) @HttpCode(200)
  exportReconcile(@Param() params: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.exportRequest(response, (runtime, who) => runtime.reconcile(who, CRM_HTTP.exportReconcile.params.parse(params).jobId));
  }
  @Post(CRM_HTTP.exportContent.path) @HttpCode(200)
  exportContent(@Param() params: unknown, @Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse) {
    return this.exportRequest(response, async (runtime, who) => {
      this.requireWholeAttachment(request); let content: z.infer<typeof CRM_HTTP.exportContent.response> | undefined;
      await runtime.download(who, CRM_HTTP.exportContent.params.parse(params).jobId, async (bytes, file) => {
        content = CRM_HTTP.exportContent.response.parse({ ...file, base64: bytes.toString("base64") });
      });
      if (!content) throw new ServiceUnavailableException("原导出内容不可用"); return content;
    });
  }
  @Post(CRM_HTTP.exportDownload.path) @SetMetadata(RAW_HTTP_RESPONSE, true) @HttpCode(200)
  exportDownload(@Param() params: unknown, @Req() request: IncomingMessage, @Res() response: ServerResponse) {
    return this.exportRequest(response, (runtime, who) => {
      this.requireWholeAttachment(request);
      return runtime.download(who, CRM_HTTP.exportDownload.params.parse(params).jobId, (bytes, file) => this.sendAttachment(response, bytes, file.fileName));
    });
  }
  @Get(CRM_HTTP.exportReceipt.path)
  exportReceipt(@Param() params: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.exportRequest(response, (runtime, who) => runtime.receipt(who, CRM_HTTP.exportReceipt.params.parse(params).operationId));
  }
  private importRequest<T>(response: ServerResponse, work: (runtime: CrmImportRuntime, principal: CorePrincipal) => Promise<T>) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(who => { if (!this.imports) throw new ServiceUnavailableException("当前宿主尚未装配 CRM 导入运行时"); return work(this.imports, who); });
  }
  @Get(CRM_HTTP.importOptions.path)
  importOptions(@Res({ passthrough: true }) response: ServerResponse) { return this.importRequest(response, (runtime, who) => runtime.options(who)); }
  @Post(CRM_HTTP.importBatchQuery.path) @HttpCode(200)
  importBatchQuery(@Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) { return this.importRequest(response, (runtime, who) => runtime.list(who, body)); }
  @Post(CRM_HTTP.importBatchCreate.path) @HttpCode(200)
  importBatchCreate(@Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) { return this.importRequest(response, (runtime, who) => runtime.create(who, body)); }
  @Get(CRM_HTTP.importBatchRead.path)
  importBatchRead(@Param() params: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.read(who, CRM_HTTP.importBatchRead.params.parse(params).batchId));
  }
  @Post(CRM_HTTP.importBatchRows.path) @HttpCode(200)
  importBatchRows(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.rows(who, CRM_HTTP.importBatchRows.params.parse(params).batchId, body));
  }
  @Post(CRM_HTTP.importBatchReport.path) @HttpCode(200)
  importBatchReport(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.report(who, CRM_HTTP.importBatchReport.params.parse(params).batchId, body));
  }
  @Post(CRM_HTTP.importCorrectionPrepare.path) @HttpCode(200)
  importCorrectionPrepare(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.prepareCorrection(who, CRM_HTTP.importCorrectionPrepare.params.parse(params).batchId, body));
  }
  @Post(CRM_HTTP.importCorrectionCommit.path) @HttpCode(200)
  importCorrectionCommit(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.correctRow(who, CRM_HTTP.importCorrectionCommit.params.parse(params).batchId, body));
  }
  @Post(CRM_HTTP.importCorrectionHistory.path) @HttpCode(200)
  importCorrectionHistory(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.correctionHistory(who, CRM_HTTP.importCorrectionHistory.params.parse(params).batchId, body));
  }
  @Post(CRM_HTTP.importBatchPreview.path) @HttpCode(200)
  importBatchPreview(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.preview(who, CRM_HTTP.importBatchPreview.params.parse(params).batchId, body));
  }
  @Post(CRM_HTTP.importBatchStart.path) @HttpCode(200)
  importBatchStart(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.start(who, CRM_HTTP.importBatchStart.params.parse(params).batchId, body));
  }
  @Post(CRM_HTTP.importBatchCancel.path) @HttpCode(200)
  importBatchCancel(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.cancel(who, CRM_HTTP.importBatchCancel.params.parse(params).batchId, body));
  }
  @Post(CRM_HTTP.importBatchContinue.path) @HttpCode(200)
  importBatchContinue(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.continue(who, CRM_HTTP.importBatchContinue.params.parse(params).batchId, body));
  }
  @Post(CRM_HTTP.importBatchReconcile.path) @HttpCode(200)
  importBatchReconcile(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.reconcile(who, CRM_HTTP.importBatchReconcile.params.parse(params).batchId, body));
  }
  @Post(CRM_HTTP.importColumns.path) @HttpCode(200)
  importColumns(@Param() params: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.columns(who, CRM_HTTP.importColumns.params.parse(params).batchId));
  }
  @Post(CRM_HTTP.importUploadBegin.path) @HttpCode(200)
  importUploadBegin(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.begin(who, CRM_HTTP.importUploadBegin.params.parse(params).batchId, body));
  }
  @Get(CRM_HTTP.importUploadReceipt.path)
  importUploadReceipt(@Param() params: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => { const { batchId, sessionId } = CRM_HTTP.importUploadReceipt.params.parse(params); return runtime.uploadReceipt(who, batchId, sessionId); });
  }
  @Get(CRM_HTTP.importUploadOperation.path)
  importUploadOperation(@Param() params: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => { const { batchId, operationId } = CRM_HTTP.importUploadOperation.params.parse(params); return runtime.uploadOperation(who, batchId, operationId); });
  }
  @Post(CRM_HTTP.importUploadComplete.path) @HttpCode(200)
  importUploadComplete(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => { const { batchId, sessionId } = CRM_HTTP.importUploadComplete.params.parse(params); return runtime.complete(who, batchId, sessionId, body); });
  }
  @Get(CRM_HTTP.importOperation.path)
  importOperation(@Param() params: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    return this.importRequest(response, (runtime, who) => runtime.receipt(who, CRM_HTTP.importOperation.params.parse(params).operationId));
  }
  @Post(CRM_HTTP.duplicateQuery.path) @HttpCode(200)
  duplicateQuery(@Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(who => {
      if (!this.duplicates) throw new ServiceUnavailableException("当前宿主尚未装配 CRM 查重");
      return this.duplicates.query(who, body);
    });
  }
  @Post(CRM_HTTP.leadConversionRecords.path) @HttpCode(200)
  leadConversionRecords(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.conversionRuntime().records(who, CRM_HTTP.leadConversionRecords.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadRecordActivities.path) @HttpCode(200)
  leadRecordActivities(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(who => {
      if (!this.leadRecordHistory) throw new ServiceUnavailableException("当前宿主未装配交接活动读取");
      return this.leadRecordHistory.list(who, CRM_HTTP.leadRecordActivities.params.parse(params).customerId, body);
    });
  }
  @Post(CRM_HTTP.leadRecordAttachments.path) @HttpCode(200)
  leadRecordAttachments(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(who => this.fileRuntime().leadRecordHistory(who, CRM_HTTP.leadRecordAttachments.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.leadRecordContent.path) @HttpCode(200)
  leadRecordContent(@Param() params: unknown, @Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(who => {
      this.requireWholeAttachment(request);
      const { customerId, fileId } = CRM_HTTP.leadRecordContent.params.parse(params);
      return this.readAttachmentContent(deliver => this.fileRuntime().downloadLeadRecord(who, customerId, fileId, deliver));
    });
  }
  @Post(CRM_HTTP.leadRecordDownload.path) @SetMetadata(RAW_HTTP_RESPONSE, true) @HttpCode(200)
  leadRecordDownload(@Param() params: unknown, @Req() request: IncomingMessage, @Res() response: ServerResponse) {
    return this.invoke(who => {
      this.requireWholeAttachment(request);
      const { customerId, fileId } = CRM_HTTP.leadRecordDownload.params.parse(params);
      return this.fileRuntime().downloadLeadRecord(who, customerId, fileId, (bytes, display) => this.sendAttachment(response, bytes, display.fileName));
    });
  }
  private leadTaskRuntime() {
    if (!this.leadTasks) throw new ServiceUnavailableException("当前宿主未装配线索待办");
    return this.leadTasks;
  }
  @Post(CRM_HTTP.leadTaskList.path) @HttpCode(200)
  leadTaskList(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadTaskRuntime().list(who, CRM_HTTP.leadTaskList.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadTaskCreate.path) @HttpCode(200)
  leadTaskCreate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadTaskRuntime().create(who, CRM_HTTP.leadTaskCreate.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadTaskChange.path) @HttpCode(200)
  leadTaskChange(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => { const { leadId, taskId } = CRM_HTTP.leadTaskChange.params.parse(params);
      return this.leadTaskRuntime().change(who, leadId, taskId, CRM_HTTP.leadTaskChange.body.parse(body)); });
  }
  @Post(CRM_HTTP.leadTaskResolve.path) @HttpCode(200)
  leadTaskResolve(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => { const { leadId, taskId } = CRM_HTTP.leadTaskResolve.params.parse(params);
      return this.leadTaskRuntime().change(who, leadId, taskId, CRM_HTTP.leadTaskResolve.body.parse(body)); });
  }
  @Post(CRM_HTTP.leadTaskHistory.path) @HttpCode(200)
  leadTaskHistory(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => { const { leadId, taskId } = CRM_HTTP.leadTaskHistory.params.parse(params);
      return this.leadTaskRuntime().history(who, leadId, taskId, body); });
  }
  @Get(CRM_HTTP.leadTaskReceipt.path)
  leadTaskReceipt(@Param() params: unknown) {
    return this.invoke(who => { const { leadId, operationId } = CRM_HTTP.leadTaskReceipt.params.parse(params);
      return this.leadTaskRuntime().receipt(who, leadId, operationId); });
  }
  private conversionRuntime() {
    if (!this.leadConversion) throw new ServiceUnavailableException("当前宿主未装配线索转化"); return this.leadConversion;
  }
  @Get(CRM_HTTP.leadConversionOptions.path)
  leadConversionOptions(@Param() params: unknown) {
    return this.invoke(who => this.conversionRuntime().options(who, CRM_HTTP.leadConversionOptions.params.parse(params).leadId));
  }
  @Post(CRM_HTTP.leadConversionCustomers.path) @HttpCode(200)
  leadConversionCustomers(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.conversionRuntime().customers(who, CRM_HTTP.leadConversionCustomers.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadConversionPreview.path) @HttpCode(200)
  leadConversionPreview(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.conversionRuntime().preview(who, CRM_HTTP.leadConversionPreview.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadConversionCommit.path) @HttpCode(200)
  leadConversionCommit(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.conversionRuntime().commit(who, CRM_HTTP.leadConversionCommit.params.parse(params).leadId, body));
  }
  @Get(CRM_HTTP.leadConversionMapping.path)
  leadConversionMapping(@Param() params: unknown) {
    return this.invoke(who => this.conversionRuntime().mapping(who, CRM_HTTP.leadConversionMapping.params.parse(params).leadId));
  }
  @Get(CRM_HTTP.leadConversionReceipt.path)
  leadConversionReceipt(@Param() params: unknown) {
    return this.invoke(who => { const value = CRM_HTTP.leadConversionReceipt.params.parse(params);
      return this.conversionRuntime().receipt(who, value.leadId, value.operationId); });
  }
  private leadPointRuntime() {
    if (!this.leadContactPoints) throw new ServiceUnavailableException("当前宿主未装配线索联系方式"); return this.leadContactPoints;
  }
  @Post(CRM_HTTP.leadContactPointList.path) @HttpCode(200)
  leadContactPointList(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadPointRuntime().list(who, CRM_HTTP.leadContactPointList.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadContactPointCreate.path) @HttpCode(200)
  leadContactPointCreate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadPointRuntime().create(who, CRM_HTTP.leadContactPointCreate.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadContactPointChange.path) @HttpCode(200)
  leadContactPointChange(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => { const scope = CRM_HTTP.leadContactPointChange.params.parse(params);
      return this.leadPointRuntime().change(who, scope.leadId, scope.pointId, body); });
  }
  @Post(CRM_HTTP.leadContactPointBasis.path) @HttpCode(200)
  leadContactPointBasis(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => { const scope = CRM_HTTP.leadContactPointBasis.params.parse(params);
      return this.leadPointRuntime().basis(who, scope.leadId, scope.pointId, body); });
  }
  @Post(CRM_HTTP.leadContactPointHistory.path) @HttpCode(200)
  leadContactPointHistory(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => { const scope = CRM_HTTP.leadContactPointHistory.params.parse(params);
      return this.leadPointRuntime().history(who, scope.leadId, scope.pointId, body); });
  }
  @Get(CRM_HTTP.leadContactPointReceipt.path)
  leadContactPointReceipt(@Param() params: unknown) {
    return this.invoke(who => { const scope = CRM_HTTP.leadContactPointReceipt.params.parse(params);
      return this.leadPointRuntime().receipt(who, scope.leadId, scope.operationId); });
  }
  private leadRuntime() {
    if (!this.leads) throw new ServiceUnavailableException("当前宿主未装配线索");
    return this.leads;
  }
  @Get(CRM_HTTP.leadOptions.path)
  leadOptions() { return this.invoke(who => this.leadRuntime().options(who)); }
  @Post(CRM_HTTP.leadList.path) @HttpCode(200)
  leadList(@Body() body: unknown) { return this.invoke(who => this.leadRuntime().list(who, body)); }
  @Post(CRM_HTTP.leadPool.path) @HttpCode(200)
  leadPool(@Body() body: unknown) { return this.invoke(who => this.leadRuntime().pool(who, body)); }
  @Get(CRM_HTTP.leadRead.path)
  leadRead(@Param() params: unknown) {
    return this.invoke(who => this.leadRuntime().read(who, CRM_HTTP.leadRead.params.parse(params).leadId));
  }
  @Post(CRM_HTTP.leadHistory.path) @HttpCode(200)
  leadHistory(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().history(who, CRM_HTTP.leadHistory.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadCreate.path) @HttpCode(200)
  leadCreate(@Body() body: unknown) { return this.invoke(who => this.leadRuntime().create(who, body)); }
  @Post(CRM_HTTP.leadUpdate.path) @HttpCode(200)
  leadUpdate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().update(who, CRM_HTTP.leadUpdate.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadFollow.path) @HttpCode(200)
  leadFollow(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().follow(who, CRM_HTTP.leadFollow.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadInvalidate.path) @HttpCode(200)
  leadInvalidate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().invalidate(who, CRM_HTTP.leadInvalidate.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadRestore.path) @HttpCode(200)
  leadRestore(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().restore(who, CRM_HTTP.leadRestore.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadArchive.path) @HttpCode(200)
  leadArchive(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().archive(who, CRM_HTTP.leadArchive.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadUnarchive.path) @HttpCode(200)
  leadUnarchive(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().unarchive(who, CRM_HTTP.leadUnarchive.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadArchiveCandidates.path) @HttpCode(200)
  leadArchiveCandidates(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().archiveCandidates(who, CRM_HTTP.leadArchiveCandidates.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadCorrection.path) @HttpCode(200)
  leadCorrection(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().noteCorrection(who, CRM_HTTP.leadCorrection.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadHistoryHandoff.path) @HttpCode(200)
  leadHistoryHandoff(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().handoffHistory(who, CRM_HTTP.leadHistoryHandoff.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadHistoryCandidates.path) @HttpCode(200)
  leadHistoryCandidates(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().historyCandidates(who, CRM_HTTP.leadHistoryCandidates.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadAssign.path) @HttpCode(200)
  leadAssign(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().assign(who, CRM_HTTP.leadAssign.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadReturnPool.path) @HttpCode(200)
  leadReturnPool(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().returnPool(who, CRM_HTTP.leadReturnPool.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadClaim.path) @HttpCode(200)
  leadClaim(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().claim(who, CRM_HTTP.leadClaim.params.parse(params).leadId, body));
  }
  @Post(CRM_HTTP.leadCandidates.path) @HttpCode(200)
  leadCandidates(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.leadRuntime().candidates(who, CRM_HTTP.leadCandidates.params.parse(params).leadId, body));
  }
  @Get(CRM_HTTP.leadReceipt.path)
  leadReceipt(@Param() params: unknown) {
    return this.invoke(who => this.leadRuntime().receipt(who, CRM_HTTP.leadReceipt.params.parse(params).operationId));
  }
  private handoffRuntime() {
    if (!this.customerHandoff) throw new ServiceUnavailableException("当前宿主未装配客户交接");
    return this.customerHandoff;
  }
  @Get(CRM_HTTP.customerHandoffScope.path)
  customerHandoffScope(@Param() params: unknown) {
    return this.invoke(who => this.handoffRuntime().scope(who, CRM_HTTP.customerHandoffScope.params.parse(params).customerId));
  }
  @Post(CRM_HTTP.customerHandoffCandidates.path) @HttpCode(200)
  customerHandoffCandidates(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.handoffRuntime().candidates(who, CRM_HTTP.customerHandoffCandidates.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.customerHandoffPreview.path) @HttpCode(200)
  customerHandoffPreview(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.handoffRuntime().preview(who, CRM_HTTP.customerHandoffPreview.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.customerHandoffCommit.path) @HttpCode(200)
  customerHandoffCommit(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.handoffRuntime().commit(who, CRM_HTTP.customerHandoffCommit.params.parse(params).customerId, body));
  }
  @Get(CRM_HTTP.customerHandoffReceipt.path)
  customerHandoffReceipt(@Param() params: unknown) {
    return this.invoke(who => {
      const { customerId, operationId } = CRM_HTTP.customerHandoffReceipt.params.parse(params);
      return this.handoffRuntime().receipt(who, customerId, operationId);
    });
  }
  @Post(CRM_HTTP.pendingTaskList.path) @HttpCode(200)
  pendingTaskList(@Body() body: unknown) {
    return this.invoke(who => {
      if (!this.reminderInbox) throw new ServiceUnavailableException("当前宿主未装配本人待办读取");
      return this.reminderInbox.pending(who, body);
    });
  }
  @Post(CRM_HTTP.taskReminderList.path) @HttpCode(200)
  taskReminderList(@Body() body: unknown) {
    return this.invoke(who => {
      if (!this.reminderInbox) throw new ServiceUnavailableException("当前宿主未装配提醒列表");
      return this.reminderInbox.list(who, body);
    });
  }
  @Get(CRM_HTTP.taskScheduleContext.path)
  taskScheduleContext() {
    return this.invoke(who => {
      if (!this.reminderInbox) throw new ServiceUnavailableException("当前宿主未装配待办排期");
      return this.reminderInbox.scheduleContext(who);
    });
  }
  @Post(CRM_HTTP.taskReminderRead.path) @HttpCode(200)
  taskReminderRead(@Param() params: unknown) {
    return this.invoke(who => {
      if (!this.reminderInbox) throw new ServiceUnavailableException("当前宿主未装配提醒列表");
      return this.reminderInbox.markRead(who, CRM_HTTP.taskReminderRead.params.parse(params).reminderId);
    });
  }
  @Post(CRM_HTTP.customerHistory.path) @HttpCode(200)
  customerHistoryRead(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      if (!this.customerHistory) throw new ServiceUnavailableException("当前宿主未装配客户时间线");
      return this.customerHistory.list(who, CRM_HTTP.customerHistory.params.parse(params).customerId, body);
    });
  }
  private customerTaskRuntime() {
    if (!this.customerTasks) throw new ServiceUnavailableException("当前宿主未装配客户待办");
    return this.customerTasks;
  }
  @Post(CRM_HTTP.customerTaskList.path) @HttpCode(200)
  customerTaskList(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.customerTaskRuntime().list(who, CRM_HTTP.customerTaskList.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.customerTaskCreate.path) @HttpCode(200)
  customerTaskCreate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.customerTaskRuntime().create(who, CRM_HTTP.customerTaskCreate.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.customerTaskChange.path) @HttpCode(200)
  customerTaskChange(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, taskId } = CRM_HTTP.customerTaskChange.params.parse(params);
      return this.customerTaskRuntime().change(who, customerId, taskId, CRM_HTTP.customerTaskChange.body.parse(body));
    });
  }
  @Post(CRM_HTTP.customerTaskResolve.path) @HttpCode(200)
  customerTaskResolve(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, taskId } = CRM_HTTP.customerTaskResolve.params.parse(params);
      return this.customerTaskRuntime().change(who, customerId, taskId, CRM_HTTP.customerTaskResolve.body.parse(body));
    });
  }
  @Post(CRM_HTTP.customerTaskHistory.path) @HttpCode(200)
  customerTaskHistory(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, taskId } = CRM_HTTP.customerTaskHistory.params.parse(params);
      return this.customerTaskRuntime().history(who, customerId, taskId, body);
    });
  }
  @Get(CRM_HTTP.customerTaskCurrent.path)
  customerTaskCurrent(@Param() params: unknown) {
    return this.invoke(who => {
      const { customerId, operationId } = CRM_HTTP.customerTaskCurrent.params.parse(params);
      return this.customerTaskRuntime().currentForCreation(who, customerId, operationId);
    });
  }
  @Get(CRM_HTTP.customerTaskReceipt.path)
  customerTaskReceipt(@Param() params: unknown) {
    return this.invoke(who => {
      const { customerId, operationId } = CRM_HTTP.customerTaskReceipt.params.parse(params);
      return this.customerTaskRuntime().receipt(who, customerId, operationId);
    });
  }
  private opportunityRuntime() {
    if (!this.opportunities) throw new ServiceUnavailableException("当前宿主未装配商机");
    return this.opportunities;
  }
  @Post(CRM_HTTP.opportunityBoard.path) @HttpCode(200)
  opportunityBoard(@Body() body: unknown) {
    return this.invoke(who => this.opportunityRuntime().board(who, body));
  }
  @Get(CRM_HTTP.opportunityOptions.path)
  opportunityOptions(@Param() params: unknown) {
    return this.invoke(who => this.opportunityRuntime().options(who, CRM_HTTP.opportunityOptions.params.parse(params).customerId));
  }
  @Post(CRM_HTTP.opportunityList.path) @HttpCode(200)
  opportunityList(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.opportunityRuntime().list(who, CRM_HTTP.opportunityList.params.parse(params).customerId, body));
  }
  @Get(CRM_HTTP.opportunityDetail.path)
  opportunityDetail(@Param() params: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityDetail.params.parse(params);
      return this.opportunityRuntime().detail(who, customerId, opportunityId);
    });
  }
  @Post(CRM_HTTP.opportunityTimeline.path) @HttpCode(200)
  opportunityTimeline(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityTimeline.params.parse(params);
      return this.opportunityRuntime().timeline(who, customerId, opportunityId, body);
    });
  }
  @Post(CRM_HTTP.opportunityCreate.path) @HttpCode(200)
  opportunityCreate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.opportunityRuntime().create(who, CRM_HTTP.opportunityCreate.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.opportunityUpdate.path) @HttpCode(200)
  opportunityUpdate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityUpdate.params.parse(params);
      return this.opportunityRuntime().update(who, customerId, opportunityId, body);
    });
  }
  @Post(CRM_HTTP.opportunityMove.path) @HttpCode(200)
  opportunityMove(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityMove.params.parse(params);
      return this.opportunityRuntime().move(who, customerId, opportunityId, body);
    });
  }
  @Get(CRM_HTTP.opportunityReceipt.path)
  opportunityReceipt(@Param() params: unknown) {
    return this.invoke(who => {
      const { customerId, operationId } = CRM_HTTP.opportunityReceipt.params.parse(params);
      return this.opportunityRuntime().receipt(who, customerId, operationId);
    });
  }
  @Get(CRM_HTTP.opportunityStakeholders.path)
  opportunityStakeholders(@Param() params: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityStakeholders.params.parse(params);
      return this.opportunityRuntime().stakeholders(who, customerId, opportunityId);
    });
  }
  @Post(CRM_HTTP.opportunityStakeholderChange.path) @HttpCode(200)
  opportunityStakeholderChange(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityStakeholderChange.params.parse(params);
      return this.opportunityRuntime().changeStakeholder(who, customerId, opportunityId, body);
    });
  }
  @Post(CRM_HTTP.opportunityMigrationPreview.path) @HttpCode(200)
  opportunityMigrationPreview(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityMigrationPreview.params.parse(params);
      return this.opportunityRuntime().previewMigration(who, customerId, opportunityId, body);
    });
  }
  @Post(CRM_HTTP.opportunityMigrate.path) @HttpCode(200)
  opportunityMigrate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityMigrate.params.parse(params);
      return this.opportunityRuntime().migrate(who, customerId, opportunityId, body);
    });
  }
  @Post(CRM_HTTP.opportunityTasks.path) @HttpCode(200)
  opportunityTasks(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityTasks.params.parse(params);
      return this.opportunityRuntime().tasks(who, customerId, opportunityId, body);
    });
  }
  @Get(CRM_HTTP.opportunityPendingTasks.path)
  opportunityPendingTasks(@Param() params: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityPendingTasks.params.parse(params);
      return this.opportunityRuntime().pendingTasks(who, customerId, opportunityId);
    });
  }
  @Post(CRM_HTTP.opportunityTaskCreate.path) @HttpCode(200)
  opportunityTaskCreate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityTaskCreate.params.parse(params);
      return this.opportunityRuntime().createTask(who, customerId, opportunityId, body);
    });
  }
  @Post(CRM_HTTP.opportunityTaskChange.path) @HttpCode(200)
  opportunityTaskChange(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId, taskId } = CRM_HTTP.opportunityTaskChange.params.parse(params);
      return this.opportunityRuntime().changeTask(who, customerId, opportunityId, taskId, body);
    });
  }
  @Post(CRM_HTTP.opportunityClose.path) @HttpCode(200)
  opportunityClose(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityClose.params.parse(params);
      return this.opportunityRuntime().close(who, customerId, opportunityId, body);
    });
  }
  @Post(CRM_HTTP.opportunityReopen.path) @HttpCode(200)
  opportunityReopen(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityReopen.params.parse(params);
      return this.opportunityRuntime().reopen(who, customerId, opportunityId, body);
    });
  }
  @Post(CRM_HTTP.opportunityCloseHistory.path) @HttpCode(200)
  opportunityCloseHistory(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, opportunityId } = CRM_HTTP.opportunityCloseHistory.params.parse(params);
      return this.opportunityRuntime().closeHistory(who, customerId, opportunityId, body);
    });
  }
  private accessRuntime() {
    if (!this.customerAccess) throw new ServiceUnavailableException("当前宿主未装配客户授权");
    return this.customerAccess;
  }
  @Post(CRM_HTTP.customerShareCandidates.path) @HttpCode(200)
  customerShareCandidates(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.accessRuntime().candidates(who, CRM_HTTP.customerShareCandidates.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.customerShareList.path) @HttpCode(200)
  customerShareList(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.accessRuntime().list(who, CRM_HTTP.customerShareList.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.customerShareSet.path) @HttpCode(200)
  customerShareSet(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.accessRuntime().set(who, CRM_HTTP.customerShareSet.params.parse(params).customerId, body));
  }
  @Get(CRM_HTTP.customerShareReceipt.path)
  customerShareReceipt(@Param() params: unknown) {
    return this.invoke(who => {
      const { customerId, operationId } = CRM_HTTP.customerShareReceipt.params.parse(params);
      return this.accessRuntime().receipt(who, customerId, operationId);
    });
  }
  @Get(CRM_HTTP.settings.path)
  settings() { return this.invoke(who => this.service.read(who)); }
  @Post(CRM_HTTP.updateSettings.path) @HttpCode(200)
  update(@Body() body: unknown) { return this.invoke(who => this.service.update(who, body)); }
  @Get(CRM_HTTP.receipt.path)
  receipt(@Param() params: unknown) {
    return this.invoke(who => this.service.receipt(who, CRM_HTTP.receipt.params.parse(params).operationId));
  }
  @Post(CRM_HTTP.customerList.path) @HttpCode(200)
  customerList(@Body() body: unknown) { return this.invoke(who => this.customers.list(who, body)); }
  @Get(CRM_HTTP.customerOptions.path)
  customerOptions() { return this.invoke(who => this.customers.options(who)); }
  @Post(CRM_HTTP.customerRenewalReview.path) @HttpCode(200)
  customerRenewalReview(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      if (!this.renewalReview) throw new ServiceUnavailableException("当前宿主未装配续租依据读取");
      if (who.audience !== "operator") throw new CrmError("denied", "仅限获权成员核对续租依据");
      const route = CRM_HTTP.customerRenewalReview;
      return this.renewalReview(who, route.params.parse(params).customerId, route.body.parse(body));
    });
  }
  @Get(CRM_HTTP.customerRead.path)
  customerRead(@Param() params: unknown) {
    return this.invoke(who => this.customers.read(who, CRM_HTTP.customerRead.params.parse(params).customerId));
  }
  @Post(CRM_HTTP.customerCreate.path) @HttpCode(200)
  customerCreate(@Body() body: unknown) { return this.invoke(who => this.customers.create(who, body)); }
  @Post(CRM_HTTP.customerUpdate.path) @HttpCode(200)
  customerUpdate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.customers.update(who, CRM_HTTP.customerUpdate.params.parse(params).customerId, body));
  }
  @Get(CRM_HTTP.customerReceipt.path)
  customerReceipt(@Param() params: unknown) {
    return this.invoke(who => this.customers.receipt(who, CRM_HTTP.customerReceipt.params.parse(params).operationId));
  }
  @Post(CRM_HTTP.contactList.path) @HttpCode(200)
  contactList(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.requireContacts().list(who, CRM_HTTP.contactList.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.contactCreate.path) @HttpCode(200)
  contactCreate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.requireContacts().create(who, CRM_HTTP.contactCreate.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.contactUpdate.path) @HttpCode(200)
  contactUpdate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, contactId } = CRM_HTTP.contactUpdate.params.parse(params);
      return this.requireContacts().update(who, customerId, contactId, body);
    });
  }
  @Get(CRM_HTTP.contactReceipt.path)
  contactReceipt(@Param() params: unknown) {
    return this.invoke(who => this.requireContacts().receipt(who, CRM_HTTP.contactReceipt.params.parse(params).operationId));
  }
  private requireContacts() {
    if (!this.contacts) throw new CrmError("state_conflict", "当前宿主尚未装配联系人服务");
    return this.contacts;
  }
  @Post(CRM_HTTP.contactPointList.path) @HttpCode(200)
  contactPointList(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.requireContactPoints().list(who, CRM_HTTP.contactPointList.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.contactPointCreate.path) @HttpCode(200)
  contactPointCreate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.requireContactPoints().create(who, CRM_HTTP.contactPointCreate.params.parse(params).customerId, body));
  }
  @Post(CRM_HTTP.contactPointChange.path) @HttpCode(200)
  contactPointChange(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, pointId } = CRM_HTTP.contactPointChange.params.parse(params);
      return this.requireContactPoints().change(who, customerId, pointId, body);
    });
  }
  @Post(CRM_HTTP.contactPointBasis.path) @HttpCode(200)
  contactPointBasis(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { customerId, pointId } = CRM_HTTP.contactPointBasis.params.parse(params);
      return this.requireContactPoints().basis(who, customerId, pointId, body);
    });
  }
  @Post(CRM_HTTP.contactPointReceipt.path) @HttpCode(200)
  contactPointReceipt(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.requireContactPoints().receipt(who, CRM_HTTP.contactPointReceipt.params.parse(params).customerId, body));
  }
  private requireContactPoints() {
    if (!this.contactPoints) throw new CrmError("state_conflict", "当前宿主尚未装配联系方式服务");
    return this.contactPoints;
  }
  private fileRuntime() {
    if (!this.attachments) throw new ServiceUnavailableException("当前宿主尚未装配 CRM 附件");
    return this.attachments;
  }
  @Post(CRM_HTTP.attachmentList.path) @HttpCode(200)
  listAttachments(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.fileRuntime().list(who, CRM_HTTP.attachmentList.params.parse(params), body));
  }
  @Post(CRM_HTTP.attachmentBegin.path) @HttpCode(200)
  beginAttachment(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(who => this.fileRuntime().begin(who, CRM_HTTP.attachmentBegin.params.parse(params), body));
  }
  @Get(CRM_HTTP.attachmentReceipt.path)
  attachmentReceipt(@Param() params: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(who => {
      const { sessionId, ...scope } = CRM_HTTP.attachmentReceipt.params.parse(params);
      return this.fileRuntime().receipt(who, scope, sessionId);
    });
  }
  @Post(CRM_HTTP.attachmentOperation.path) @HttpCode(200)
  attachmentOperation(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(who => this.fileRuntime().receiptByOperation(who, CRM_HTTP.attachmentOperation.params.parse(params), body));
  }
  @Post(CRM_HTTP.attachmentComplete.path) @HttpCode(200)
  completeAttachment(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { sessionId, ...scope } = CRM_HTTP.attachmentComplete.params.parse(params);
      return this.fileRuntime().complete(who, scope, sessionId, body);
    });
  }
  @Get(CRM_HTTP.opportunityEvidenceList.path)
  opportunityEvidenceList(@Param() params: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(who => this.fileRuntime().closeEvidence(who, CRM_HTTP.opportunityEvidenceList.params.parse(params)));
  }
  @Post(CRM_HTTP.opportunityEvidenceContent.path) @HttpCode(200)
  opportunityEvidenceContent(@Param() params: unknown, @Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(async who => {
      this.requireWholeAttachment(request);
      const { fileId, ...target } = CRM_HTTP.opportunityEvidenceContent.params.parse(params);
      let content: z.infer<typeof CRM_HTTP.opportunityEvidenceContent.response> | undefined;
      await this.fileRuntime().downloadEvidence(who, target, fileId, async (bytes, display) => {
        content = CRM_HTTP.opportunityEvidenceContent.response.parse({ ...display, base64: bytes.toString("base64") });
      });
      if (!content) throw new ServiceUnavailableException("当前附件内容不可用");
      return content;
    });
  }
  @Post(CRM_HTTP.opportunityEvidenceDownload.path) @SetMetadata(RAW_HTTP_RESPONSE, true) @HttpCode(200)
  opportunityEvidenceDownload(@Param() params: unknown, @Req() request: IncomingMessage, @Res() response: ServerResponse) {
    return this.invoke(who => {
      this.requireWholeAttachment(request);
      const { fileId, ...target } = CRM_HTTP.opportunityEvidenceDownload.params.parse(params);
      return this.fileRuntime().downloadEvidence(who, target, fileId, (bytes, display) => this.sendAttachment(response, bytes, display.fileName));
    });
  }
  @Post(CRM_HTTP.attachmentDownload.path) @SetMetadata(RAW_HTTP_RESPONSE, true) @HttpCode(200)
  downloadAttachment(@Param() params: unknown, @Req() request: IncomingMessage, @Res() response: ServerResponse) {
    return this.invoke(who => {
      this.requireWholeAttachment(request);
      const { fileId, ...scope } = CRM_HTTP.attachmentDownload.params.parse(params);
      return this.fileRuntime().download(who, scope, fileId, (bytes, display) => this.sendAttachment(response, bytes, display.fileName));
    });
  }
  @Post(CRM_HTTP.activityAttachmentHistory.path) @HttpCode(200)
  activityAttachmentHistory(@Param() params: unknown, @Body() body: unknown, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(who => this.fileRuntime().activityHistory(who, CRM_HTTP.activityAttachmentHistory.params.parse(params).activityId, body));
  }
  @Post(CRM_HTTP.activityAttachmentHistoryContent.path) @HttpCode(200)
  activityAttachmentHistoryContent(@Param() params: unknown, @Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(async who => {
      this.requireWholeAttachment(request);
      const { activityId, fileId } = CRM_HTTP.activityAttachmentHistoryContent.params.parse(params);
      return this.readAttachmentContent(deliver => this.fileRuntime().downloadActivityHistory(who, activityId, fileId, deliver));
    });
  }
  @Post(CRM_HTTP.attachmentContent.path) @HttpCode(200)
  attachmentContent(@Param() params: unknown, @Req() request: IncomingMessage, @Res({ passthrough: true }) response: ServerResponse) {
    response.setHeader("Cache-Control", "private, no-store");
    return this.invoke(async who => {
      this.requireWholeAttachment(request);
      const { fileId, ...scope } = CRM_HTTP.attachmentContent.params.parse(params);
      return this.readAttachmentContent(deliver => this.fileRuntime().download(who, scope, fileId, deliver));
    });
  }
  private async readAttachmentContent(read: (deliver: Parameters<CrmAttachmentRuntime["download"]>[3]) => Promise<void>) {
    let content: z.infer<typeof CRM_HTTP.attachmentContent.response> | undefined;
    await read(async (bytes, display) => {
      content = CRM_HTTP.attachmentContent.response.parse({ ...display, base64: bytes.toString("base64") });
    });
    if (!content) throw new ServiceUnavailableException("当前附件内容不可用");
    return content;
  }
  private requireWholeAttachment(request: IncomingMessage) {
    if (request.headers.range !== undefined) throw new HttpException("附件仅支持完整下载", 416);
  }
  private async sendAttachment(response: ServerResponse, bytes: Buffer, fileName: string) {
    if (response.destroyed) return;
    const name = Buffer.from(fileName, "utf8").toString("utf8");
    const encoded = encodeURIComponent(name).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
    response.setHeader("Cache-Control", "private, no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Type", "application/octet-stream");
    response.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encoded}`);
    response.setHeader("Content-Length", bytes.length);
    const deadline = setTimeout(() => response.destroy(), 30_000);
    try {
      const sent = finished(response, { cleanup: true });
      response.end(bytes);
      try { await sent; } catch (error) { if (!response.destroyed) throw error; }
    } finally { clearTimeout(deadline); }
  }
  @Post(CRM_HTTP.attachmentDetach.path) @HttpCode(200)
  detachAttachment(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { fileId, ...scope } = CRM_HTTP.attachmentDetach.params.parse(params);
      return this.fileRuntime().detach(who, scope, fileId, body);
    });
  }
  private async invoke<T>(work: (principal: CorePrincipal) => Promise<T>): Promise<T> {
    try { return await work(this.principals.current()); }
    catch (error) {
      if (error instanceof z.ZodError) throw new HttpException({ code: "input_invalid", message: "输入不符合 CRM 接口要求" }, 400);
      if (error instanceof CrmError) throw new HttpException({ code: error.code, message: error.message },
        error.code === "denied" ? 403 : error.code === "not_found" ? 404 : 409);
      throw error;
    }
  }
  private activityRuntime() {
    if (!this.manualActivities) throw new ServiceUnavailableException("当前宿主未装配销售活动");
    return this.manualActivities;
  }
  @Post(CRM_HTTP.manualActivityList.path) @HttpCode(200)
  manualActivityList(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.activityRuntime().list(who, CRM_HTTP.manualActivityList.params.parse(params), body));
  }
  @Post(CRM_HTTP.manualActivityCreate.path) @HttpCode(200)
  manualActivityCreate(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => this.activityRuntime().create(who, CRM_HTTP.manualActivityCreate.params.parse(params), body));
  }
  @Post(CRM_HTTP.manualActivityChange.path) @HttpCode(200)
  manualActivityChange(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { activityId, ...scope } = CRM_HTTP.manualActivityChange.params.parse(params);
      return this.activityRuntime().change(who, scope, activityId, body);
    });
  }
  @Post(CRM_HTTP.manualActivityHistory.path) @HttpCode(200)
  manualActivityHistory(@Param() params: unknown, @Body() body: unknown) {
    return this.invoke(who => {
      const { activityId, ...scope } = CRM_HTTP.manualActivityHistory.params.parse(params);
      return this.activityRuntime().history(who, scope, activityId, body);
    });
  }
  @Get(CRM_HTTP.manualActivityReceipt.path)
  manualActivityReceipt(@Param() params: unknown) {
    return this.invoke(who => {
      const { operationId, ...scope } = CRM_HTTP.manualActivityReceipt.params.parse(params);
      return this.activityRuntime().receipt(who, scope, operationId);
    });
  }
  @Post(CRM_HTTP.timeline.path) @HttpCode(200)
  timeline(@Body() body: unknown) { return this.invoke(who => this.timelineService.list(who, body)); }
  @Post(CRM_HTTP.recordService.path) @HttpCode(200)
  recordService(@Body() body: unknown) { return this.invoke(who => this.timelineService.recordService(who, body)); }
  @Post(CRM_HTTP.createFollowUp.path) @HttpCode(200)
  followUp(@Body() body: unknown) { return this.invoke(who => this.timelineService.createFollowUp(who, body)); }
  @Get(CRM_HTTP.timelineReceipt.path)
  timelineReceipt(@Param() params: unknown) {
    return this.invoke(who => this.timelineService.receipt(who, CRM_HTTP.timelineReceipt.params.parse(params).operationId));
  }
}
@Module({})
export class CrmHttpModule {
  static register(service: CrmSettingsService, principals: CrmPrincipalAccessor, customers: CrmCustomerService,
    timeline: CrmHttpApplication["timeline"], contacts?: CrmContactService, contactPoints?: CrmContactPointService, attachments?: CrmAttachmentRuntime,
    customerAccess?: CrmCustomerAccessService, opportunities?: CrmOpportunityService, manualActivities?: CrmManualActivityService,
    customerTasks?: CrmCustomerTaskService, customerHistory?: CrmCustomerHistoryService, reminderInbox?: CrmHttpApplication["reminderInbox"],
    customerHandoff?: CrmCustomerHandoffService, leads?: CrmLeadService, leadContactPoints?: CrmLeadContactPointService,
    leadConversion?: CrmLeadConversionService, leadTasks?: CrmLeadTaskService, leadRecordHistory?: CrmHttpApplication["leadRecordHistory"], duplicates?: CrmDuplicateService, imports?: CrmImportRuntime, exports?: CrmExportRuntime, customerMerges?: CrmCustomerMergeApplication, customerArchives?: CrmCustomerArchiveService, automationRules?: CrmHttpApplication["automationRules"], automationExecutions?: CrmHttpApplication["automationExecutions"], outreach?: CrmOutreachService, outreachDelivery?: CrmHttpApplication["outreachDelivery"], outreachTemplates?: CrmOutreachTemplateService, outreachRuns?: CrmHttpApplication["outreachRuns"], outreachRules?: CrmHttpApplication["outreachRules"], outreachFeedback?: CrmHttpApplication["outreachFeedback"], acquisition?: CrmHttpApplication["acquisition"], acquisitionDiscovery?: CrmHttpApplication["acquisitionDiscovery"], leadOutreach?: CrmLeadOutreachService, leadOutreachDelivery?: CrmHttpApplication["leadOutreachDelivery"], leadOutreachTemplates?: CrmLeadOutreachTemplateService, leadOutreachRuns?: CrmHttpApplication["leadOutreachRuns"], segments?: CrmHttpApplication["segments"], maintenance?: CrmHttpApplication["maintenance"], agentGoals?: CrmHttpApplication["agentGoals"]): DynamicModule {
    return { module: CrmHttpModule, controllers: [CrmController], providers: [
      { provide: CrmSettingsService, useValue: service }, { provide: principalToken, useValue: principals },
      { provide: CrmCustomerService, useValue: customers }, { provide: CrmTimelineService, useValue: timeline },
      { provide: CrmContactService, useValue: contacts ?? null },
      { provide: CrmContactPointService, useValue: contactPoints ?? null }, { provide: attachmentToken, useValue: attachments ?? null },
      { provide: customerAccessToken, useValue: customerAccess ?? null },
      { provide: CrmOpportunityService, useValue: opportunities ?? null },
      { provide: CrmManualActivityService, useValue: manualActivities ?? null },
      { provide: CrmCustomerTaskService, useValue: customerTasks ?? null },
      { provide: CrmCustomerHistoryService, useValue: customerHistory ?? null }, { provide: reminderInboxToken, useValue: reminderInbox ?? null },
      { provide: CrmCustomerHandoffService, useValue: customerHandoff ?? null }, { provide: CrmLeadService, useValue: leads ?? null },
      { provide: CrmLeadContactPointService, useValue: leadContactPoints ?? null },
      { provide: CrmLeadConversionService, useValue: leadConversion ?? null }, { provide: CrmLeadTaskService, useValue: leadTasks ?? null },
      { provide: CrmLeadRecordHistoryService, useValue: leadRecordHistory ?? null }, { provide: CrmDuplicateService, useValue: duplicates ?? null },
      { provide: importToken, useValue: imports ?? null }, { provide: exportToken, useValue: exports ?? null }, { provide: mergeToken, useValue: customerMerges ?? null },
      { provide: CrmCustomerArchiveService, useValue: customerArchives ?? null },
      { provide: CrmAutomationRulesService, useValue: automationRules ?? null },
      { provide: CrmAutomationExecutionService, useValue: automationExecutions ?? null },
      { provide: CrmOutreachService, useValue: outreach ?? null },
      { provide: CrmLeadOutreachService, useValue: leadOutreach ?? null },
      { provide: CrmLeadOutreachDeliveryService, useValue: leadOutreachDelivery ?? null },
      { provide: CrmOutreachDeliveryService, useValue: outreachDelivery ?? null },
      { provide: CrmOutreachTemplateService, useValue: outreachTemplates ?? null },
      { provide: CrmLeadOutreachTemplateService, useValue: leadOutreachTemplates ?? null },
      { provide: CrmOutreachRunService, useValue: outreachRuns ?? null },
      { provide: CrmLeadOutreachRunService, useValue: leadOutreachRuns ?? null },
      { provide: CrmOutreachAutomationService, useValue: outreachRules ?? null },
      { provide: CrmOutreachFeedbackService, useValue: outreachFeedback ?? null },
      { provide: CrmAcquisitionService, useValue: acquisition ?? null },
      { provide: CrmAcquisitionDiscoveryService, useValue: acquisitionDiscovery ?? null },
      { provide: CrmSegmentService, useValue: segments ?? null },
      { provide: CrmMaintenanceService, useValue: maintenance ?? null },
      { provide: CrmAgentGoalService, useValue: agentGoals ?? null },
      { provide: renewalReviewToken, useValue: null },
      { provide: renewalTasksToken, useValue: null }
    ] };
  }
  static registerFactory(options: { imports?: ModuleMetadata["imports"] } & Pick<FactoryProvider<CrmHttpApplication>, "inject" | "useFactory">): DynamicModule {
    return { module: CrmHttpModule, imports: options.imports ?? [], controllers: [CrmController], providers: [
      { provide: applicationToken, inject: options.inject ?? [], useFactory: options.useFactory },
      { provide: CrmSettingsService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.service },
      { provide: CrmCustomerService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.customers },
      { provide: CrmContactService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.contacts ?? null },
      { provide: CrmContactPointService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.contactPoints ?? null },
      { provide: attachmentToken, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.attachments ?? null },
      { provide: customerAccessToken, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.customerAccess ?? null },
      { provide: CrmOpportunityService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.opportunities ?? null },
      { provide: CrmManualActivityService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.manualActivities ?? null },
      { provide: CrmCustomerTaskService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.customerTasks ?? null },
      { provide: CrmCustomerHistoryService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.customerHistory ?? null },
      { provide: CrmCustomerHandoffService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.customerHandoff ?? null },
      { provide: CrmLeadService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.leads ?? null },
      { provide: CrmLeadContactPointService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.leadContactPoints ?? null },
      { provide: CrmLeadConversionService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.leadConversion ?? null },
      { provide: CrmLeadTaskService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.leadTasks ?? null },
      { provide: CrmLeadRecordHistoryService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.leadRecordHistory ?? null },
      { provide: CrmDuplicateService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.duplicates ?? null },
      { provide: importToken, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.imports ?? null },
      { provide: exportToken, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.exports ?? null },
      { provide: mergeToken, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.customerMerges ?? null },
      { provide: CrmCustomerArchiveService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.customerArchives ?? null },
      { provide: CrmAutomationRulesService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.automationRules ?? null },
      { provide: CrmAutomationExecutionService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.automationExecutions ?? null },
      { provide: CrmOutreachService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.outreach ?? null },
      { provide: CrmLeadOutreachService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.leadOutreach ?? null },
      { provide: CrmLeadOutreachDeliveryService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.leadOutreachDelivery ?? null },
      { provide: CrmOutreachDeliveryService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.outreachDelivery ?? null },
      { provide: CrmOutreachTemplateService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.outreachTemplates ?? null },
      { provide: CrmLeadOutreachTemplateService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.leadOutreachTemplates ?? null },
      { provide: CrmOutreachRunService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.outreachRuns ?? null },
      { provide: CrmLeadOutreachRunService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.leadOutreachRuns ?? null },
      { provide: CrmOutreachAutomationService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.outreachRules ?? null },
      { provide: CrmOutreachFeedbackService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.outreachFeedback ?? null },
      { provide: CrmAcquisitionService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.acquisition ?? null },
      { provide: CrmAcquisitionDiscoveryService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.acquisitionDiscovery ?? null },
      { provide: CrmSegmentService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.segments ?? null },
      { provide: CrmMaintenanceService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.maintenance ?? null },
      { provide: CrmAgentGoalService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.agentGoals ?? null },
      { provide: renewalReviewToken, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.renewalReview ?? null },
      { provide: renewalTasksToken, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.renewalTasks ?? null },
      { provide: reminderInboxToken, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.reminderInbox ?? null },
      { provide: CrmTimelineService, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.timeline },
      { provide: principalToken, inject: [applicationToken], useFactory: (app: CrmHttpApplication) => app.principals }
    ] };
  }
}
