/** 同Native借用原RulesApplication保存/发布/停用；没有直接写公共规则表或另开根事务。 */
import type { AutomationActor, AutomationRuleDefinition, CoreAutomationRegistry } from "@rental-os/core-contracts/automation";
import type { AutomationEventRegistry } from "@rental-os/core-contracts/platform-events";
import { AutomationRulesApplication, parseAutomationJson, readAutomationVersion, type AutomationManagementAuthority,
  type AutomationRuleAccess, type AutomationTransaction } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { ReportJobBinding } from "../publishing/contracts";
import { confirmationFromDefinition } from "./plan";
import { readReportRule } from "./records";
import type { ReportRuleCommands } from "./ports";

/** authority使用原PlatformAutomationManagementAuthority，可带原工厂签发的本Core范围；仅供本人确认/暂停，不暴露通用规则管理。 */
export function createReportRuleCommands<Native extends AutomationTransaction>(input: {
  authority: AutomationManagementAuthority<Native>; events: AutomationEventRegistry; actions: CoreAutomationRegistry; access: AutomationRuleAccess<Native>;
}): ReportRuleCommands<Native> {
  const joined = (native: Native, actor: AutomationActor) => {
    if (requestFingerprint(actor) !== requestFingerprint(input.authority.current())) throw new MultimodalError("denied", "只能确认本人周期委托");
    return new AutomationRulesApplication<Native>({ $transaction: work => work(native) }, input.authority, input.events, input.actions, input.access);
  };
  const original = async (native: Native, actor: AutomationActor, binding: ReportJobBinding, publishing = false) => {
    const row = await readReportRule(native, actor.tenantId, binding.ruleId);
    const version = await readAutomationVersion(native, actor.tenantId, binding.ruleId, binding.revision);
    const definition = parseAutomationJson<AutomationRuleDefinition>(version.definition), confirmation = confirmationFromDefinition(definition);
    if (row.createdBy !== actor.userId || version.delegateUserId !== actor.userId || confirmation.userId !== actor.userId
      || confirmation.tenantId !== actor.tenantId || row.publishedVersion !== binding.revision
      || requestFingerprint(definition) !== version.definitionHash || publishing && requestFingerprint(parseAutomationJson(row.draft)) !== version.definitionHash)
      throw new MultimodalError("revision_conflict", "原周期规则已被修改或替换，须核对原订阅");
    return { row, confirmation };
  };
  return {
    async confirmIn(native, actor, definition, previous) {
      const service = joined(native, actor), confirmation = confirmationFromDefinition(definition);
      if (confirmation.userId !== actor.userId || confirmation.tenantId !== actor.tenantId) throw new MultimodalError("denied", "周期规则与原确认主体不符");
      const existing = previous ? await original(native, actor, previous, true) : undefined;
      if (existing && (existing.row.enabled || existing.confirmation.id !== confirmation.id || existing.confirmation.revision >= confirmation.revision))
        throw new MultimodalError("state_conflict", "只能在本人已暂停的原规则发布更新订阅版");
      const saved = await service.save({ ...(existing ? { id: existing.row.id, revision: existing.row.revision } : {}), definition });
      const published = await service.publish(saved.id, saved.revision, requestFingerprint(definition));
      if (!published.enabled || published.publishedVersion === null || published.delegateUserId !== actor.userId || published.publishedHash !== requestFingerprint(definition))
        throw new MultimodalError("state_conflict", "原周期计划未得到已发布结果");
      return ReportJobBinding.parse({ kind: "automation", ruleId: published.id, revision: published.publishedVersion });
    },
    async pauseIn(native, actor, binding) {
      const service = joined(native, actor), { row } = await original(native, actor, binding);
      if (!row.enabled) return; // 原规则已停用是实际持久事实，不能将未知状态当已暂停。
      const result = await service.disable(row.id, row.revision);
      if (result.enabled || result.id !== row.id || result.publishedVersion !== binding.revision) throw new MultimodalError("state_conflict", "原规则暂停结果不符");
    }
  };
}
