/** 只参加原Publishing事务与原automation动作；确认/暂停写原规则，执行凭当前Native内的作业授权。 */
import type { AutomationAuthorityRequest } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { assertAutomationTransaction, readAutomationVersion, parseAutomationJson, type AutomationTransaction } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { multimodalNative } from "../../postgres";
import { ReportJobBinding, ReportRun, ReportSubscription } from "../publishing/contracts";
import type { PublishingContext, ReportingSources, ReportJobs } from "../publishing/ports";
import { reportConfirmation, reportRuleDefinition } from "./plan";
import type { ReportJobNatives, ReportJobPurpose, ReportRuleCommands } from "./ports";
import { readReportExecution, readReportRule } from "./records";
import { assertReportOwner } from "./result";

export class MultimodalReportJobs<Native extends AutomationTransaction> implements ReportJobs {
  private readonly active = new WeakMap<Native, { context: PublishingContext; invocation: AutomationAuthorityRequest; purpose: ReportJobPurpose; assertCurrent(): void }>();
  constructor(readonly natives: ReportJobNatives<Native>, private readonly commands: ReportRuleCommands<Native>, readonly reporting: ReportingSources) {}
  /** 由下方原CoreAutomationActionParticipant调用；绑定原Native对象，HTTP不能构造运行授权。 */
  async inInvocation<T>(native: Native, context: PublishingContext, invocation: AutomationAuthorityRequest, purpose: ReportJobPurpose, work: () => Promise<T>): Promise<T> {
    if (this.active.has(native)) throw new MultimodalError("state_conflict", "报告作业不能嵌套执行");
    const { principal, access, store } = context, actor = invocation.actor, accessPrincipal = access.principal;
    const fingerprint = requestFingerprint(invocation), contextFingerprint = requestFingerprint({ principal, access });
    const assertCurrent = () => {
      if (!["prepare", "execute", "read_original_result"].includes(purpose) || invocation.actor !== actor
        || requestFingerprint(invocation) !== fingerprint || context.principal !== principal || context.access !== access || context.store !== store
        || access.principal !== accessPrincipal || !accessPrincipal || principal.audience !== "operator" || actor.audience !== "operator"
        || actor.tenantId !== principal.tenantId || actor.userId !== principal.subjectId
        || actor.tenantId !== access.tenantId || actor.userId !== access.userId
        || accessPrincipal.tenantId !== actor.tenantId || accessPrincipal.subjectId !== actor.userId || accessPrincipal.audience !== "operator"
        || requestFingerprint({ principal, access }) !== contextFingerprint
        || !Object.is(multimodalNative(store as Parameters<typeof multimodalNative>[0]), native))
        throw new MultimodalError("denied", "原作业与Core当前事务主体不符");
      assertAutomationTransaction(native);
    };
    assertCurrent();
    try {
      return await this.natives.withNative(context, async actual => {
        assertCurrent();
        if (actual !== native) throw new MultimodalError("denied", "原报告作业Native已变化");
        if (this.active.has(native)) throw new MultimodalError("state_conflict", "报告作业不能嵌套执行");
        this.active.set(native, { context, invocation, purpose, assertCurrent });
        try { return await work(); }
        finally { try { assertCurrent(); } finally { this.active.delete(native); } }
      });
    } finally { assertCurrent(); }
  }
  invocation(native: Native) {
    const value = this.active.get(native); if (!value) throw new MultimodalError("denied", "缺少原报告作业事务授权");
    value.assertCurrent();
    // 只交还原上下文的只读外层视图，调用方不能改内部purpose或复核方法。
    return Object.freeze({ context: value.context, invocation: value.invocation, purpose: value.purpose });
  }
  async confirmIn(context: PublishingContext, input: ReportSubscription): Promise<ReportJobBinding> {
    const value = ReportSubscription.parse(input); assertReportOwner(context, value);
    if (value.state !== "active" || !context.access.communicationPermissions.includes("messages:manage")) throw new MultimodalError("denied", "当前不能确认本人报告订阅");
    const previous = await context.store.publishing.subscription(value.id);
    if (!previous || previous.state === "active" || previous.revision + 1 !== value.revision
      || requestFingerprint(previous.criteria) !== requestFingerprint(value.criteria)) throw new MultimodalError("revision_conflict", "原报告草稿或暂停版本已变化");
    assertReportOwner(context, previous); await this.reporting.authorizeSubscriptionIn(context, value.criteria);
    const definition = reportRuleDefinition(reportConfirmation(value));
    return this.natives.withNative(context, async native => {
      const binding = ReportJobBinding.parse(await this.commands.confirmIn(native,
        { tenantId: context.access.tenantId, userId: context.access.userId, audience: "operator" }, definition, previous.job));
      const row = await readReportRule(native, value.tenantId, binding.ruleId), version = await readAutomationVersion(native, value.tenantId, binding.ruleId, binding.revision);
      if (!row.enabled || row.publishedVersion !== binding.revision || row.createdBy !== value.userId || version.delegateUserId !== value.userId
        || version.definitionHash !== requestFingerprint(definition) || requestFingerprint(parseAutomationJson(version.definition)) !== version.definitionHash)
        throw new MultimodalError("state_conflict", "原公共计划尚未持久发布");
      return binding;
    });
  }
  async pauseIn(context: PublishingContext, input: ReportSubscription) {
    const value = ReportSubscription.parse(input); assertReportOwner(context, value);
    if (!value.job || !context.access.communicationPermissions.includes("messages:manage")) throw new MultimodalError("denied", "原周期规则不可暂停");
    await this.natives.withNative(context, async native => {
      await this.commands.pauseIn(native, { tenantId: value.tenantId, userId: value.userId, audience: "operator" }, value.job!);
      const row = await readReportRule(native, value.tenantId, value.job!.ruleId);
      if (row.enabled || row.publishedVersion !== value.job!.revision) throw new MultimodalError("state_conflict", "原周期规则未得到停用结果");
    });
  }
  async authorizeRunIn(context: PublishingContext, input: ReportSubscription, command: ReportRun) {
    const value = ReportSubscription.parse(input), run = ReportRun.parse(command); assertReportOwner(context, value);
    await this.natives.withNative(context, async native => {
      const frame = this.invocation(native);
      if (frame.purpose !== "execute" || frame.context.store !== context.store || frame.context.access !== context.access)
        throw new MultimodalError("denied", "报告生成不在原已派发事务内");
      const original = await readReportExecution(native, frame.invocation, "execute");
      this.invocation(native);
      if (!context.access.communicationPermissions.includes("messages:manage") || value.state !== "active" || !value.job
        || value.job.ruleId !== original.execution.ruleId || value.job.revision !== original.execution.ruleVersion
        || requestFingerprint(reportConfirmation(value)) !== requestFingerprint(original.confirmation)
        || requestFingerprint(run) !== requestFingerprint({ operationId: original.operationId, subscriptionId: value.id,
          subscriptionRevision: value.revision, jobId: original.execution.id, ruleId: value.job.ruleId, scheduledFor: original.scheduledFor }))
        throw new MultimodalError("denied", "原订阅、规则、期间或业务号已变化");
    });
  }
}
