/** 有界推进只调受信Core参加者或原站内通知。先提交派发标记，再进入原动作权威；unknown仅查原键。
 * 不新建数据库/身份/AI运行器；同一宿主显式提供当前委托与事件字段授权，并共享正式诊断Recorder。 */
import { ForbiddenException } from "@nestjs/common";
import type { AutomationActionInvocation, AutomationActionOutcome, AutomationActor, CoreAutomationActionParticipant,
  CoreAutomationRegistry, AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import { parseCoreEventValues } from "@rental-os/core-contracts/events";
import { automationEventSourceKey, isPlatformEvent, type AutomationEventEnvelope, type AutomationEventRegistry } from "@rental-os/core-contracts/platform-events";
import type { AutomationExecutionReason, AutomationWorkerResult } from "@rental-os/platform-contracts/automation";
import type { PlatformDiagnosticRecorder } from "../../diagnostics/recorder";
import { deliverAutomationNotification, readAutomationNotificationResult } from "../notifications/automation-notification";
import { automationActionInput, automationConditionsMatch } from "./definition";
import { AutomationQueue } from "./queue";
import { AUTOMATION_POLICY, AUTOMATION_TRANSACTION_OPTIONS, type AutomationClaim, type AutomationTransaction, type LoadedAutomationExecution } from "./store";
import type { CoreAutomationDelegateRequest } from "./authority";

export const AUTOMATION_DIAGNOSTIC_OPERATIONS = ["automation.event.handoff", "automation.job.advance", "automation.job.reconcile"] as const;
export interface AutomationExecutionAuthority<Tx extends AutomationTransaction> {
  /** 事务必须是原动作的事务，不能在这里另开根事务。 */
  withDelegate<T>(transaction: Tx, actor: AutomationActor, work: () => Promise<T>): Promise<T>;
  /** 仅Core动作可消费原权威签发的窄范围，通知与未选范围继续走原管理委托。 */
  withCoreDelegate?<T>(transaction: Tx, request: CoreAutomationDelegateRequest, work: () => Promise<T>): Promise<T>;
  /** 按本次用途复核原对象/字段读权；原结果观察不借道新业务准入，也不复用旧授权。 */
  eventFields(transaction: Tx, actor: AutomationActor, event: AutomationEventEnvelope, purpose: AutomationObservationPurpose): Promise<readonly string[]>;
}
export class AutomationEngine<Tx extends AutomationTransaction = AutomationTransaction> {
  private readonly participants: ReadonlyMap<string, CoreAutomationActionParticipant<Tx>>;
  constructor(private readonly queue: AutomationQueue<Tx>, private readonly events: AutomationEventRegistry,
    private readonly actions: CoreAutomationRegistry, participants: readonly CoreAutomationActionParticipant<Tx>[],
    private readonly authority: AutomationExecutionAuthority<Tx>, private readonly diagnostics?: PlatformDiagnosticRecorder) {
    const entries = new Map<string, CoreAutomationActionParticipant<Tx>>();
    for (const item of participants) {
      const key = `${item.coreId}:${item.actionId}:${item.version}`;
      if (!actions.resolve(item.coreId, item.actionId, item.version) || entries.has(key)) throw new Error("automation_action_participant_invalid");
      entries.set(key, item);
    }
    this.participants = entries;
  }

  async runOnce(limit = 10, tenantId: string | null = null): Promise<AutomationWorkerResult> {
    if (!Number.isInteger(limit) || limit < 1 || limit > AUTOMATION_POLICY.cycleLimit) throw new Error("automation_cycle_limit_invalid");
    const result: AutomationWorkerResult = { claimed: 0, reconciled: 0, succeeded: 0, deferred: 0, unavailable: false };
    for (let index = 0; index < limit; index++) {
      const claim = await this.queue.claim(tenantId);
      if (!claim) break;
      result.claimed++;
      if (claim.recovery) result.reconciled++;
      const advance = () => this.advance(claim);
      const measured = () => this.diagnostics?.policy.enabled ? this.diagnostics.measure({ kind: "job",
        tenantId: claim.execution.tenantId, id: claim.execution.id }, claim.recovery ? "automation.job.reconcile" : "automation.job.advance", advance)
        : advance();
      const succeeded = this.diagnostics?.policy.enabled && claim.execution.eventId
        ? await this.diagnostics.runInContext({ kind: "event", tenantId: claim.execution.tenantId, id: claim.execution.eventId }, measured)
        : await measured();
      if (succeeded) result.succeeded++; else result.deferred++;
    }
    return result;
  }

  private actor(loaded: LoadedAutomationExecution): AutomationActor {
    return { tenantId: loaded.execution.tenantId, userId: loaded.version.delegateUserId, audience: "operator" };
  }
  private async visibleEvent(transaction: Tx, loaded: LoadedAutomationExecution,
    purpose: AutomationObservationPurpose = "business"): Promise<AutomationEventEnvelope | null> {
    if (!loaded.event) return null;
    const event = loaded.event, definition = this.events.resolve(automationEventSourceKey(event), event.type, event.version);
    if (!definition) throw new Error("automation_event_version_unavailable");
    const allowed = await this.authority.eventFields(transaction, this.actor(loaded), event, purpose);
    if (!Array.isArray(allowed) || allowed.length > 32 || new Set(allowed).size !== allowed.length
      || allowed.some(key => !definition.fields.some(field => field.id === key))) throw new Error("automation_event_projection_invalid");
    const payload = Object.fromEntries(allowed.filter(key => Object.hasOwn(event.payload, key)).map(key => [key, event.payload[key]]));
    parseCoreEventValues(definition.fields.filter(field => allowed.includes(field.id)), payload);
    return { ...event, payload };
  }
  private invocation(loaded: LoadedAutomationExecution, event = loaded.event): AutomationActionInvocation {
    if (event && isPlatformEvent(event)) throw new ForbiddenException("平台经营事件不授予Core动作执行权");
    return { actor: this.actor(loaded), actionKey: loaded.execution.actionKey, executionId: loaded.execution.id,
      ruleId: loaded.execution.ruleId, ruleVersion: loaded.execution.ruleVersion, ruleHash: loaded.version.definitionHash,
      actionVersion: loaded.definition.action.kind === "core" ? loaded.definition.action.version : 1,
      input: automationActionInput(loaded.definition, event, this.actions), event, attempt: loaded.execution.attempt };
  }
  private condition(loaded: LoadedAutomationExecution, event: AutomationEventEnvelope | null): boolean {
    if (loaded.definition.conditions.some(condition => !event || !Object.hasOwn(event.payload, condition.field)))
      throw new ForbiddenException("规则所需事件字段已不可读");
    return automationConditionsMatch(loaded.definition, event);
  }

  private async advance(claim: AutomationClaim): Promise<boolean> {
    let executionEntered = false;
    let dispatchAttempted = false;
    try {
      const loaded = await this.queue.load(claim), actor = this.actor(loaded);
      if (loaded.definition.action.kind === "notification") {
        if (claim.recovery) {
          const reference = await this.queue.database.$transaction(transaction => this.authority.withDelegate(transaction, actor, async () => {
            await this.visibleEvent(transaction, loaded, "original_receipt");
            return readAutomationNotificationResult(transaction, actor, loaded.execution.actionKey);
          }), AUTOMATION_TRANSACTION_OPTIONS);
          return this.recordOutcome(claim, loaded, reference ? { state: "succeeded", reference } : { state: "unknown", reference: null });
        }
        const allowed = await this.queue.database.$transaction(transaction => this.authority.withDelegate(transaction, actor,
          async () => this.condition(loaded, await this.visibleEvent(transaction, loaded))), AUTOMATION_TRANSACTION_OPTIONS);
        if (!allowed) { await this.queue.finish(claim, { state: "skipped", reason: "conditions_false" }); return false; }
        dispatchAttempted = true;
        loaded.execution.attempt = await this.queue.markDispatched(claim, { preparationHash: loaded.version.definitionHash, approvalReference: null });
        executionEntered = true;
        const action = loaded.definition.action;
        const reference = await this.queue.database.$transaction(transaction => this.authority.withDelegate(transaction, actor, async () => {
          await this.queue.assertDispatch(transaction, claim);
          if (!this.condition(loaded, await this.visibleEvent(transaction, loaded))) throw new ForbiddenException("原条件或字段权限已变化");
          return deliverAutomationNotification(transaction, actor, loaded.execution.actionKey, { executionId: loaded.execution.id,
            ruleId: loaded.execution.ruleId, ruleVersion: loaded.execution.ruleVersion, title: action.title, text: action.text });
        }), AUTOMATION_TRANSACTION_OPTIONS);
        return this.recordOutcome(claim, loaded, { state: "succeeded", reference });
      }
      const action = loaded.definition.action;
      const participant = this.participants.get(`${action.coreId}:${action.id}:${action.version}`);
      if (!participant) throw new Error("automation_action_version_unavailable");
      const within = <T>(purpose: "prepare" | "execute" | "read_original_result", work: (transaction: Tx, current: AutomationActionInvocation) => Promise<T>) => {
        const invocation = { actor, actionKey: loaded.execution.actionKey, executionId: loaded.execution.id,
          ruleId: loaded.execution.ruleId, ruleVersion: loaded.execution.ruleVersion, ruleHash: loaded.version.definitionHash,
          actionVersion: action.version, attempt: loaded.execution.attempt };
        return participant.withCurrentAuthority(invocation, purpose, transaction => {
          const run = async () => {
            const visible = await this.visibleEvent(transaction, loaded, purpose === "read_original_result" ? "original_receipt" : "business");
            return work(transaction, this.invocation(loaded, visible));
          };
          return this.authority.withCoreDelegate ? this.authority.withCoreDelegate(transaction,
            { action: { coreId: action.coreId, id: action.id, version: action.version }, invocation,
              purpose: purpose === "read_original_result" ? "original_receipt" : "business" }, run)
            : this.authority.withDelegate(transaction, actor, run);
        });
      };
      if (claim.recovery) {
        const outcome = await within("read_original_result", (transaction, current) => participant.readOriginalResult(transaction, current));
        return this.recordOutcome(claim, loaded, outcome);
      }
      const prepared = await within("prepare", async (transaction, current) => {
        if (!this.condition(loaded, current.event)) return { state: "conditions_false" as const };
        return participant.prepare(transaction, current);
      });
      if (prepared.state === "conditions_false") { await this.queue.finish(claim, { state: "skipped", reason: "conditions_false" }); return false; }
      if (prepared.state === "waiting_approval") {
        if (!prepared.approvalReference || prepared.approvalReference.length > 191) throw new Error("automation_preparation_invalid");
        await this.queue.finish(claim, { state: "waiting_approval", reason: "approval_required", approvalReference: prepared.approvalReference });
        return false;
      }
      if (prepared.state === "rejected") { await this.queue.finish(claim, { state: "denied", reason: "permission_revoked" }); return false; }
      if (!/^[a-f0-9]{64}$/u.test(prepared.preparationHash)
        || prepared.approvalReference !== null && (!prepared.approvalReference || prepared.approvalReference.length > 191))
        throw new Error("automation_preparation_invalid");
      const definition = this.actions.resolve(action.coreId, action.id, action.version)!;
      if (definition.approval === "original_authority" && prepared.approvalReference === null) throw new Error("automation_approval_missing");
      dispatchAttempted = true;
      loaded.execution.attempt = await this.queue.markDispatched(claim, prepared);
      const outcome = await within("execute", async (transaction, current) => {
        await this.queue.assertDispatch(transaction, claim);
        if (!this.condition(loaded, current.event)) throw new ForbiddenException("原事件条件已不可用");
        const fresh = await participant.prepare(transaction, current);
        if (fresh.state !== "ready" || fresh.preparationHash !== prepared.preparationHash || fresh.approvalReference !== prepared.approvalReference)
          throw new Error("automation_preparation_changed");
        executionEntered = true;
        return participant.execute(transaction, current, fresh);
      });
      return this.recordOutcome(claim, loaded, outcome);
    } catch (error) {
      const denied = error instanceof ForbiddenException;
      // 只按本模块有限错误码分类；不将原SQL/SDK错误消息写入作业结果或诊断。
      const code = error instanceof Error ? error.message : "";
      const reason: AutomationExecutionReason = claim.recovery || executionEntered ? "original_result_required"
        : denied ? "permission_revoked" : code === "automation_dispatch_disabled" ? "rule_disabled"
          : code === "automation_preparation_changed" ? "preparation_changed" : code === "automation_dispatch_rate_limited" ? "capacity" : "dependency_unavailable";
      const state = claim.recovery || executionEntered ? "unknown" : denied ? "denied"
        : reason === "rule_disabled" ? "cancelled" : reason === "capacity" ? "retry_wait" : "manual";
      // COMMIT应答丢失不等于标记未提交；finish在同一原账锁下读取dispatchedAt后裁定只读恢复。
      await this.queue.finish(claim, { state, reason, delaySeconds: 60, inspectUncertainDispatch: dispatchAttempted });
      return false;
    }
  }

  private async recordOutcome(claim: AutomationClaim, loaded: LoadedAutomationExecution, outcome: AutomationActionOutcome): Promise<boolean> {
    const reference = outcome?.reference;
    if (!outcome || !["succeeded", "failed", "not_submitted", "unknown"].includes(outcome.state)
      || reference !== null && (!reference || !/^[a-z][a-z0-9_.:-]{0,79}$/u.test(reference.type)
        || typeof reference.id !== "string" || !reference.id || reference.id.length > 191)
      || outcome.state !== "unknown" && reference === null) {
      await this.queue.finish(claim, { state: "unknown", reason: "original_result_required" }); return false;
    }
    if (outcome.state === "succeeded") return this.queue.finish(claim, { state: "success", reason: "original_success", reference });
    if (outcome.state === "failed") { await this.queue.finish(claim, { state: "failed", reason: "original_failure", reference }); return false; }
    if (outcome.state === "not_submitted") {
      const action = loaded.definition.action;
      const mayRetry = !claim.recovery && outcome.retryable === true && action.kind === "core"
        && this.actions.resolve(action.coreId, action.id, action.version)?.retry === "proven_not_submitted";
      if (mayRetry && loaded.execution.attempt < loaded.execution.maxAttempts) {
        const delay = Math.min(loaded.definition.limits.maxBackoffSeconds,
          loaded.definition.limits.backoffSeconds * 2 ** Math.max(0, loaded.execution.attempt - 1));
        await this.queue.finish(claim, { state: "retry_wait", reason: "not_submitted", reference, delaySeconds: delay, provenNotSubmitted: true });
      } else await this.queue.finish(claim, { state: "manual", reason: mayRetry ? "retry_exhausted" : "original_result_required", reference });
      return false;
    }
    await this.queue.finish(claim, { state: "unknown", reason: "original_result_required", reference }); return false;
  }
}
