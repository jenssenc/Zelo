/** 原内容预约是唯一规则确认入口；普通自动化管理不能复制或改版单次发布，执行查询仍核本人原内容和收据。 */
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationRuleDefinition, AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import { parseAutomationJson, readAutomationExecution, readAutomationVersion, type AutomationIdentityTransaction,
  type AutomationRuleAccess } from "@rental-os/platform-server/automation";
import { MultimodalError } from "./contracts";
import type { PortalContentService } from "./portal/content";
import type { PortalContext } from "./portal/ports";
import { scheduledConfirmationFromDefinition } from "./portal/scheduled-publishing/plan";
import { readScheduledBinding, readScheduledConfirmationReceipt, readScheduledExecution, readScheduledPublicationResult } from "./portal/scheduled-publishing/records";
import type { ScheduledPublishingPurpose } from "./portal/scheduled-publishing/ports";

export function createPortalSchedulingAccess<Native extends AutomationIdentityTransaction>(host: {
  content(): PortalContentService;
  withContextIn<T>(native: Native, user: SystemUserRow, purpose: ScheduledPublishingPurpose, work: (context: PortalContext) => Promise<T>): Promise<T>;
}) {
  const definitionIn = async (native: Native, user: SystemUserRow, definition: AutomationRuleDefinition) => {
    const hash = requestFingerprint(definition), confirmation = scheduledConfirmationFromDefinition(definition);
    try {
      await host.withContextIn(native, user, "prepare", async context => {
        if (confirmation.publisherId !== user.id || confirmation.tenantId !== user.tenantId)
          throw new MultimodalError("denied", "只能确认当前本人的内容发布计划");
        const content = host.content(), approved = await content.approvedPublicationIn(context, confirmation.id, confirmation.revision, false);
        if (requestFingerprint(approved) !== confirmation.approvedHash || Date.parse(content.runtime.now()) >= Date.parse(confirmation.publishAt))
          throw new MultimodalError("revision_conflict", "原审核版本或未来发布时间已变化");
      });
    } finally {
      if (requestFingerprint(definition) !== hash) throw new MultimodalError("denied", "原定时规则在核权期间变化");
    }
  };
  const executionIn = async (native: Native, user: SystemUserRow, id: string, purpose?: AutomationObservationPurpose) => {
    const execution = await readAutomationExecution(native, user.tenantId, id);
    if (!execution || execution.tenantId !== user.tenantId || execution.eventId !== null || !execution.scheduledFor)
      throw new MultimodalError("denied", "原内容定时执行不可见");
    const originalPurpose = execution.dispatchedAt ? "original_receipt" : "business";
    if (purpose !== undefined && purpose !== originalPurpose) throw new MultimodalError("denied", "原发布执行观察阶段不符");
    const version = await readAutomationVersion(native, user.tenantId, execution.ruleId, execution.ruleVersion);
    const definition = parseAutomationJson<AutomationRuleDefinition>(version.definition), confirmation = scheduledConfirmationFromDefinition(definition);
    if (version.delegateUserId !== user.id || version.definitionHash !== requestFingerprint(definition)
      || confirmation.publisherId !== user.id || confirmation.tenantId !== user.tenantId || execution.ruleVersion !== 1
      || execution.scheduledFor.toISOString() !== confirmation.publishAt)
      throw new MultimodalError("denied", "原内容规则、发布者或时刻不符");
    await host.withContextIn(native, user, originalPurpose === "business" ? "prepare" : "read_original_result", async context => {
      const content = host.content();
      const { receipt } = await readScheduledConfirmationReceipt(context, confirmation); await content.runtime.assertReceipt(context, receipt);
      if (originalPurpose === "business") {
        const original = await readScheduledBinding(native, user.tenantId,
          { kind: "automation", ruleId: execution.ruleId, version: 1, definitionHash: version.definitionHash });
        const current = await content.approvedPublicationIn(context, confirmation.id, confirmation.revision, false);
        if (!original.rule.enabled || requestFingerprint(current) !== confirmation.approvedHash)
          throw new MultimodalError("denied", "原内容发布计划已失去当前授权");
      } else {
        await readScheduledExecution(native, { actor: { tenantId: user.tenantId, userId: user.id, audience: "operator" },
          executionId: execution.id, actionKey: execution.actionKey, attempt: execution.attempt, ruleId: execution.ruleId,
          ruleVersion: execution.ruleVersion, ruleHash: version.definitionHash, actionVersion: 1 }, "read_original_result");
        const result = await readScheduledPublicationResult(context, confirmation); if (result) await content.runtime.assertReceipt(context, result);
      }
    });
  };
  const scoped: AutomationRuleAccess<Native> = { assertDefinition: definitionIn, assertExecution: executionIn };
  return { scoped, assertExecution: executionIn,
    async assertDefinition(_native: Native, _user: SystemUserRow, _definition: AutomationRuleDefinition): Promise<void> {
      // 公共规则入口没有原Portal确认事务，允许复制同一字面量会绕过一版一次预约的围栏。
      throw new MultimodalError("denied", "请从原内容页面预约、查询或取消；单次发布规则不能另行编辑或复制");
    }
  };
}
