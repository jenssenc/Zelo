/** 原规则管理与执行详情的Core授权；只核已存本人订阅、原确认和MM13，不创建委托或执行。 */
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationRuleDefinition, AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import { parseAutomationJson, readAutomationExecution, readAutomationVersion,
  type AutomationIdentityTransaction, type AutomationRuleAccess } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import type { PublishingContext, ReportingSources } from "../publishing/ports";
import { confirmationFromDefinition, reportConfirmation, type ReportConfirmation } from "./plan";
import { readReportExecution } from "./records";
import { assertReportOwner, readReportPeriodResult } from "./result";
import type { ReportJobPurpose } from "./ports";

export interface ReportJobAccessHost<Native extends AutomationIdentityTransaction> {
  /** 参加当前Native，持原Core租户锁并在回调后复核当前身份、Core准入及数据范围。 */
  withContextIn<T>(native: Native, user: SystemUserRow, purpose: ReportJobPurpose,
    work: (context: PublishingContext) => Promise<T>): Promise<T>;
  reporting: ReportingSources;
  /** 沿同一MM13读取授权；原结果查询不要求仍可生成新报告。 */
  assertReadIn(context: PublishingContext, criteria: ReportConfirmation["criteria"]): Promise<void>;
}

function owner(context: PublishingContext, user: SystemUserRow, value: ReportConfirmation) {
  if (context.principal.audience !== "operator" || context.principal.subjectId !== user.id
    || context.principal.tenantId !== user.tenantId || context.access.tenantId !== user.tenantId
    || context.access.userId !== user.id || value.tenantId !== user.tenantId || value.userId !== user.id
    || !context.access.communicationPermissions.includes("messages:read"))
    throw new MultimodalError("denied", "周期报告只能核当前本人后台订阅");
}

async function confirmedIn(context: PublishingContext, value: ReportConfirmation) {
  const result = await context.store.publishing.operation(value.operationId);
  if (result.status !== "recorded" || result.receipt.actorId !== value.userId || result.receipt.tenantId !== value.tenantId
    || result.receipt.enterpriseId !== value.criteria.enterpriseId || result.receipt.communications.kind !== "report_subscription"
    || result.receipt.communications.id !== value.id || result.receipt.communications.revision !== value.revision
    || result.receipt.communications.actorAudience !== "operator" || result.receipt.communications.action !== "report.confirmed"
    || result.receipt.communications.state !== "active")
    throw new MultimodalError("denied", "原报告确认操作尚未持久成立");
}

async function activeIn(context: PublishingContext, value: ReportConfirmation) {
  const current = await context.store.publishing.subscription(value.id);
  if (!current) throw new MultimodalError("not_found", "原报告订阅不存在");
  assertReportOwner(context, current);
  if (current.state !== "active" || !current.job || requestFingerprint(reportConfirmation(current)) !== requestFingerprint(value))
    throw new MultimodalError("denied", "原报告订阅已暂停或与规则定义不符");
  await confirmedIn(context, value);
  return current;
}

export function createReportJobAccess<Native extends AutomationIdentityTransaction>(host: ReportJobAccessHost<Native>) {
  const definitionIn = async (native: Native, user: SystemUserRow, definition: AutomationRuleDefinition, confirming = false) => {
    const fingerprint = requestFingerprint(definition), value = confirmationFromDefinition(definition);
    try {
      await host.withContextIn(native, user, "prepare", async context => {
        owner(context, user, value);
        if (!context.access.communicationPermissions.includes("messages:manage"))
          throw new MultimodalError("denied", "当前不能确认或发布周期报告");
        if (confirming) {
          // 仅Core确认调用中的原RulesApplication使用此窄口；正式公共规则入口只接受已持久确认的活动版。
          const previous = await context.store.publishing.subscription(value.id);
          if (!previous) throw new MultimodalError("not_found", "原报告草稿不存在");
          assertReportOwner(context, previous);
          if (previous.state === "active" || previous.revision + 1 !== value.revision
            || Date.parse(value.updatedAt) < Date.parse(previous.updatedAt)
            || requestFingerprint(reportConfirmation({ ...previous, revision: value.revision, state: "active",
              operationId: value.operationId, updatedAt: value.updatedAt })) !== requestFingerprint(value))
            throw new MultimodalError("revision_conflict", "报告确认与原草稿或暂停版本不符");
        } else await activeIn(context, value);
        await host.reporting.authorizeSubscriptionIn(context, value.criteria);
      });
    } finally {
      if (requestFingerprint(definition) !== fingerprint) throw new MultimodalError("denied", "原报告规则定义在授权期间变化");
    }
  };

  const executionIn = async (native: Native, user: SystemUserRow, id: string, purpose?: AutomationObservationPurpose) => {
    const execution = await readAutomationExecution(native, user.tenantId, id);
    if (!execution || execution.eventId !== null || !execution.scheduledFor)
      throw new MultimodalError("denied", "原周期报告执行不可见");
    const originalPurpose = execution.dispatchedAt ? "original_receipt" : "business";
    if (purpose !== undefined && purpose !== originalPurpose) throw new MultimodalError("denied", "原报告执行观察阶段不符");
    const version = await readAutomationVersion(native, user.tenantId, execution.ruleId, execution.ruleVersion);
    const definition = parseAutomationJson<AutomationRuleDefinition>(version.definition), value = confirmationFromDefinition(definition);
    if (version.delegateUserId !== user.id || version.definitionHash !== requestFingerprint(definition)
      || definition.action.kind !== "core" || value.userId !== user.id || value.tenantId !== user.tenantId)
      throw new MultimodalError("denied", "原报告规则版本或委托人不符");
    await host.withContextIn(native, user, originalPurpose === "business" ? "prepare" : "read_original_result", async context => {
      owner(context, user, value);
      if (originalPurpose === "business") {
        const subscription = await activeIn(context, value);
        if (subscription.job!.ruleId !== execution.ruleId || subscription.job!.revision !== execution.ruleVersion
          || !context.access.communicationPermissions.includes("messages:manage"))
          throw new MultimodalError("denied", "原报告执行已失去当前订阅授权");
        await host.reporting.authorizeSubscriptionIn(context, value.criteria);
        return;
      }
      await confirmedIn(context, value);
      await host.assertReadIn(context, value.criteria);
      // 定位来自当前原execution/version/AsyncJob；不构造会话，不把取消或超时当作未执行。
      const original = await readReportExecution(native, { actor: { tenantId: user.tenantId, userId: user.id, audience: "operator" },
        actionKey: execution.actionKey, executionId: execution.id, ruleId: execution.ruleId, ruleVersion: execution.ruleVersion,
        ruleHash: version.definitionHash, actionVersion: definition.action.kind === "core" ? definition.action.version : 0,
        attempt: execution.attempt }, "read_original_result");
      await readReportPeriodResult(context, original, host.reporting);
    });
  };

  const scoped: AutomationRuleAccess<Native> = {
    assertDefinition: (native, user, definition) => definitionIn(native, user, definition, true),
    assertExecution: (native, user, id) => executionIn(native, user, id)
  };
  return { scoped, assertDefinition: (native: Native, user: SystemUserRow, definition: AutomationRuleDefinition) => definitionIn(native, user, definition),
    assertExecution: executionIn };
}
