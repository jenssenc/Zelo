/** 原AutomationEngine的薄参加者；首次到时仅调原decideIn，unknown及重复派发只回读固定发布号。 */
import { ForbiddenException } from "@nestjs/common";
import { ZodError } from "zod";
import type { AutomationActionInvocation, AutomationActionOutcome, CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationTransaction } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { PORTAL_SCHEDULED_PUBLISH_ACTION, scheduledPublicationDecision } from "./plan";
import { readScheduledConfirmationReceipt, readScheduledExecution, readScheduledPublicationResult } from "./records";
import type { ScheduledPublishingAuthority } from "./ports";
import type { MultimodalScheduledPublishing } from "./service";

export function createScheduledPublishingParticipant<Native extends AutomationTransaction>(input: {
  publishing: MultimodalScheduledPublishing<Native>; authority: ScheduledPublishingAuthority<Native>;
}): CoreAutomationActionParticipant<Native> {
  const inspect = async (native: Native, invocation: AutomationActionInvocation) => {
    const frame = input.publishing.invocation(native), original = await readScheduledExecution(native, invocation, frame.purpose);
    if (invocation.event !== null || requestFingerprint(invocation.input) !== requestFingerprint(original.confirmation)
      || requestFingerprint(frame.invocation) !== requestFingerprint({ actor: invocation.actor, actionKey: invocation.actionKey,
        executionId: invocation.executionId, ruleId: invocation.ruleId, ruleVersion: invocation.ruleVersion,
        ruleHash: invocation.ruleHash, actionVersion: invocation.actionVersion, attempt: invocation.attempt }))
      throw new MultimodalError("denied", "发布输入不属于当前原调度调用");
    await readScheduledConfirmationReceipt(frame.context, original.confirmation);
    const result = await readScheduledPublicationResult(frame.context, original.confirmation);
    if (frame.purpose !== "read_original_result" && !result) {
      const current = await frame.content.approvedPublicationIn(frame.context, original.confirmation.id, original.confirmation.revision, true);
      if (requestFingerprint(current) !== original.confirmation.approvedHash)
        throw new MultimodalError("revision_conflict", "原审核版在预约后变化，不能发布旧计划");
    }
    input.publishing.invocation(native);
    // 原Engine会在markDispatched后复核；attempt/派发状态不能进入准备摘要。
    const hash = requestFingerprint({ format: "multimodal-portal-scheduled-publish-1", binding: original.binding,
      confirmation: original.confirmation, scheduledFor: original.scheduledFor });
    return { frame, original, result, hash, approvalReference: `multimodal:operation:${original.confirmation.scheduleOperationId}` };
  };
  const outcome = (operationId: string, recorded: boolean): AutomationActionOutcome => ({ state: recorded ? "succeeded" : "unknown",
    reference: { type: "multimodal.operation", id: operationId } });
  return { coreId: "multimodal", actionId: PORTAL_SCHEDULED_PUBLISH_ACTION.id, version: PORTAL_SCHEDULED_PUBLISH_ACTION.version,
    withCurrentAuthority(invocation, purpose, work) {
      return input.authority.withCurrentAuthority(invocation, purpose, async native => {
        const context = await input.authority.contextIn(native, invocation, purpose);
        return input.publishing.inInvocation(native, context, invocation, purpose, () => work(native));
      });
    },
    async prepare(native, invocation) {
      try { const value = await inspect(native, invocation); return { state: "ready", preparationHash: value.hash, approvalReference: value.approvalReference }; }
      catch (error) {
        if (error instanceof MultimodalError || error instanceof ForbiddenException || error instanceof ZodError)
          return { state: "rejected", code: "portal_scheduled_publication_unavailable" };
        throw error;
      }
    },
    async execute(native, invocation, prepared) {
      if (input.publishing.invocation(native).purpose !== "execute") throw new MultimodalError("denied", "发布不在原已派发执行阶段");
      const value = await inspect(native, invocation);
      if (prepared.preparationHash !== value.hash || prepared.approvalReference !== value.approvalReference)
        throw new MultimodalError("revision_conflict", "原发布批准或计划已变化");
      if (value.result) return outcome(value.result.operationId, true);
      const receipt = await value.frame.content.decideIn(value.frame.context, value.original.confirmation.id,
        scheduledPublicationDecision(value.original.confirmation));
      const result = await readScheduledPublicationResult(value.frame.context, value.original.confirmation);
      if (!result || result.operationId !== receipt.operationId) throw new MultimodalError("state_conflict", "原实际发布结果尚不可核实");
      input.publishing.invocation(native); return outcome(result.operationId, true);
    },
    async readOriginalResult(native, invocation) {
      if (input.publishing.invocation(native).purpose !== "read_original_result") throw new MultimodalError("denied", "只有原恢复阶段可核发布结果");
      const value = await inspect(native, invocation);
      if (value.result) await value.frame.content.runtime.assertReceipt(value.frame.context, value.result);
      input.publishing.invocation(native);
      return outcome(value.original.confirmation.publishOperationId, Boolean(value.result));
    }
  };
}
