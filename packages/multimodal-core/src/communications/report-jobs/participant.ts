/** 原自动化动作消费端：一次派发调用原Publishing服务；重跑/unknown只读原期间报告和站内接收。 */
import { ForbiddenException } from "@nestjs/common";
import type { AutomationActionInvocation, AutomationActionOutcome, CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import type { PublishingExecution } from "../publishing/ports";
import { MultimodalPublishingService } from "../publishing/service";
import { REPORT_SUBSCRIPTION_ACTION, reportConfirmation } from "./plan";
import type { ReportJobAuthority } from "./ports";
import type { MultimodalReportJobs } from "./jobs";
import { hasReportPeriodDispatch, readReportExecution } from "./records";
import { assertReportOwner, readReportPeriodResult } from "./result";

export function createReportJobParticipant<Native extends AutomationTransaction>(input: {
  jobs: MultimodalReportJobs<Native>; authority: ReportJobAuthority<Native>; clock?: () => Date;
}): CoreAutomationActionParticipant<Native> {
  const inspect = async (native: Native, invocation: AutomationActionInvocation) => {
    const frame = input.jobs.invocation(native), original = await readReportExecution(native, invocation, frame.purpose), context = frame.context;
    if (invocation.event !== null || requestFingerprint(invocation.input) !== requestFingerprint(original.input)
      || requestFingerprint(frame.invocation) !== requestFingerprint({ actor: invocation.actor, actionKey: invocation.actionKey,
        executionId: invocation.executionId, ruleId: invocation.ruleId, ruleVersion: invocation.ruleVersion, ruleHash: invocation.ruleHash,
        actionVersion: invocation.actionVersion, attempt: invocation.attempt })) throw new MultimodalError("denied", "报告动作输入不属于原作业");
    const subscription = await context.store.publishing.subscription(original.confirmation.id);
    if (!subscription) throw new MultimodalError("not_found", "原订阅不存在"); assertReportOwner(context, subscription);
    const confirmation = await context.store.publishing.operation(original.confirmation.operationId);
    if (confirmation.status !== "recorded" || confirmation.receipt.actorId !== context.access.userId
      || confirmation.receipt.tenantId !== context.access.tenantId || confirmation.receipt.enterpriseId !== original.confirmation.criteria.enterpriseId
      || confirmation.receipt.communications.kind !== "report_subscription" || confirmation.receipt.communications.id !== subscription.id
      || confirmation.receipt.communications.actorAudience !== "operator" || confirmation.receipt.communications.action !== "report.confirmed"
      || confirmation.receipt.communications.state !== "active" || confirmation.receipt.communications.revision !== original.confirmation.revision)
      throw new MultimodalError("denied", "原订阅确认操作未持久成立，规则文字不能代替批准");
    if (frame.purpose !== "read_original_result") {
      if (!context.access.communicationPermissions.includes("messages:manage") || subscription.state !== "active" || !subscription.job
        || subscription.job.ruleId !== original.execution.ruleId || subscription.job.revision !== original.execution.ruleVersion
        || requestFingerprint(reportConfirmation(subscription)) !== requestFingerprint(original.confirmation)) throw new MultimodalError("denied", "当前周期报告委托已暂停或变化");
      await input.jobs.reporting.authorizeSubscriptionIn(context, subscription.criteria);
    }
    const run = { operationId: original.operationId, subscriptionId: original.confirmation.id, subscriptionRevision: original.confirmation.revision,
      jobId: original.execution.id, ruleId: original.execution.ruleId, scheduledFor: original.scheduledFor };
    const hash = requestFingerprint({ format: "multimodal-report-preparation-1", run, ruleHash: invocation.ruleHash, confirmation: original.confirmation });
    return { context, original, run, hash, approvalReference: `multimodal:operation:${original.confirmation.operationId}` };
  };
  const outcome = (operationId: string, recorded: boolean): AutomationActionOutcome => ({ state: recorded ? "succeeded" : "unknown",
    reference: { type: "multimodal.operation", id: operationId } });
  return { coreId: "multimodal", actionId: REPORT_SUBSCRIPTION_ACTION.id, version: REPORT_SUBSCRIPTION_ACTION.version,
    withCurrentAuthority(invocation, purpose, work) {
      return input.authority.withCurrentAuthority(invocation, purpose, async native => {
        const context = await input.authority.contextIn(native, invocation, purpose);
        return input.jobs.inInvocation(native, context, invocation, purpose, () => work(native));
      });
    },
    async prepare(native, invocation) {
      try { const value = await inspect(native, invocation); return { state: "ready", preparationHash: value.hash, approvalReference: value.approvalReference }; }
      catch (error) {
        if (error instanceof MultimodalError || error instanceof ForbiddenException) return { state: "rejected", code: "report_subscription_unavailable" };
        throw error;
      }
    },
    async execute(native, invocation, prepared) {
      if (input.jobs.invocation(native).purpose !== "execute") throw new MultimodalError("denied", "报告不在原执行阶段");
      const value = await inspect(native, invocation);
      if (prepared.preparationHash !== value.hash || prepared.approvalReference !== value.approvalReference)
        throw new MultimodalError("revision_conflict", "报告批准与原计划已变化");
      const previous = await readReportPeriodResult(value.context, value.original, input.jobs.reporting);
      if (previous) return outcome(previous.operationId, true);
      if (await hasReportPeriodDispatch(native, value.original)) return outcome(value.original.operationId, false);
      // 已受权Native加入原服务，不调用会另开根事务的公开实例。外层原权威负责flush和提交前复权。
      const joined: PublishingExecution = { run: async (request, work) => {
        if (request.purpose !== "business" || request.permission !== "messages:manage" || !request.write || request.targetAudience !== "operator"
          || requestFingerprint(request.principal) !== requestFingerprint(value.context.principal)) throw new MultimodalError("denied", "报告不能借用本事务办理其他动作");
        return work(value.context.store, value.context.access);
      } };
      const service = new MultimodalPublishingService(joined, {}, input.jobs.reporting, input.jobs, input.clock);
      const receipt = await service.runReportSubscription(value.context.principal, value.run);
      const recorded = await readReportPeriodResult(value.context, value.original, input.jobs.reporting);
      if (!recorded || recorded.operationId !== receipt.operationId) throw new MultimodalError("state_conflict", "原报告或站内收件结果尚不可核实");
      return outcome(recorded.operationId, true);
    },
    async readOriginalResult(native, invocation) {
      if (input.jobs.invocation(native).purpose !== "read_original_result") throw new MultimodalError("denied", "仅原恢复阶段可以核对报告结果");
      const value = await inspect(native, invocation), receipt = await readReportPeriodResult(value.context, value.original, input.jobs.reporting);
      return outcome(receipt?.operationId ?? value.original.operationId, Boolean(receipt));
    }
  };
}
