/** 预约仅保存原规则和Portal确认收据；到时参加原内容服务，取消不等于撤回或unknown已回滚。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AutomationAuthorityRequest } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { assertAutomationTransaction, type AutomationTransaction } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../../contracts";
import { Id } from "../../enterprise-contracts";
import { ContentDecision, PortalContent } from "../contracts";
import type { PortalContentService } from "../content";
import type { PortalContext, PortalSources } from "../ports";
import { CancelPortalPublication, SchedulePortalPublication, ScheduledPublicationBinding, ScheduledPublicationConfirmation } from "./contracts";
import { scheduledPublicationDecision, scheduledPublicationDefinition } from "./plan";
import { findScheduledPublication, hasScheduledDispatch, readScheduledBinding, readScheduledConfirmationReceipt,
  readScheduledExecution, readScheduledPublicationResult, scheduledPublicationsForContent } from "./records";
import type { ScheduledPublishingNatives, ScheduledPublishingPurpose, ScheduledPublishingRuleCommands } from "./ports";

export class MultimodalScheduledPublishing<Native extends AutomationTransaction> {
  private readonly frames = new WeakMap<Native, { context: PortalContext; invocation: AutomationAuthorityRequest;
    purpose: ScheduledPublishingPurpose; content: PortalContentService; assertCurrent(): void }>();
  readonly publishGuard: NonNullable<PortalSources["scheduledPublishing"]> = { assertPublishIn: (context, id, command) => this.assertPublishIn(context, id, command) };
  constructor(readonly content: () => PortalContentService, readonly natives: ScheduledPublishingNatives<Native>,
    private readonly commands: ScheduledPublishingRuleCommands<Native>) {}
  private installed(content = this.content()) {
    if (content.runtime.sources.scheduledPublishing !== this.publishGuard)
      throw new MultimodalError("state_conflict", "原内容入口未安装同一份定时发布围栏，不能确认或执行预约");
    return content;
  }
  async inInvocation<T>(native: Native, context: PortalContext, invocation: AutomationAuthorityRequest,
    purpose: ScheduledPublishingPurpose, work: () => Promise<T>): Promise<T> {
    if (this.frames.has(native)) throw new MultimodalError("denied", "原定时发布事务不能嵌套绑定");
    const content = this.installed(), { principal, access, store } = context, actor = invocation.actor;
    const invocationHash = requestFingerprint(invocation), contextHash = requestFingerprint({ principal, access });
    const assertCurrent = () => {
      assertAutomationTransaction(native); this.installed(content);
      if (this.content() !== content || invocation.actor !== actor || requestFingerprint(invocation) !== invocationHash
        || context.principal !== principal || context.access !== access || context.store !== store
        || requestFingerprint({ principal, access }) !== contextHash || actor.audience !== "operator"
        || principal.audience !== "operator" || actor.tenantId !== access.tenantId || actor.userId !== access.userId
        || principal.tenantId !== actor.tenantId || principal.subjectId !== actor.userId)
        throw new MultimodalError("denied", "原定时发布调用、主体或Core上下文已变化");
      content.runtime.require(context, purpose === "read_original_result" ? "portal:read" : "portal:publish");
    };
    assertCurrent();
    return this.natives.withNative(context, async actual => {
      assertCurrent();
      if (actual !== native) throw new MultimodalError("denied", "定时发布没有参加同一个原Native");
      this.frames.set(native, { context, invocation, purpose, content, assertCurrent });
      try { return await work(); }
      finally { try { assertCurrent(); } finally { this.frames.delete(native); } }
    });
  }
  invocation(native: Native) {
    const value = this.frames.get(native);
    if (!value) throw new MultimodalError("denied", "缺少本次原定时发布事务授权");
    value.assertCurrent();
    return Object.freeze({ context: value.context, invocation: value.invocation, purpose: value.purpose, content: value.content });
  }
  confirm(principal: CorePrincipal, id: string, input: unknown) {
    id = Id.parse(id); const data = SchedulePortalPublication.parse(input), content = this.installed(), runtime = content.runtime;
    return runtime.change(principal, "portal:publish", "schedule_publish", { ...data, id }, async context => {
      this.installed(content);
      const approved = await content.approvedPublicationIn(context, id, data.expectedRevision, false);
      const confirmation = ScheduledPublicationConfirmation.parse({ id, revision: approved.revision, tenantId: context.access.tenantId,
        enterpriseId: approved.enterpriseId, publisherId: context.access.userId, scheduleOperationId: data.operationId,
        publishOperationId: data.publishOperationId, approvedHash: requestFingerprint(approved), publishAt: new Date(approved.publishAt).toISOString(),
        confirmedAt: runtime.now(), note: data.note });
      const definition = scheduledPublicationDefinition(confirmation);
      if ((await context.store.portal.operation(data.publishOperationId)).status !== "absent")
        throw new MultimodalError("operation_conflict", "原发布号已占用，须核原结果");
      await this.natives.withNative(context, async native => {
        const existing = await scheduledPublicationsForContent(native, context.access.tenantId, id, approved.revision);
        for (const value of existing) {
          await readScheduledConfirmationReceipt(context, value.confirmation);
          if (value.rule.enabled || await hasScheduledDispatch(native, value))
            throw new MultimodalError("state_conflict", "该批准版已有待发布或已派发预约，请先核原号或明确取消");
        }
        const binding = await this.commands.confirmIn(native,
          { tenantId: context.access.tenantId, userId: context.access.userId, audience: "operator" }, definition);
        const original = await readScheduledBinding(native, context.access.tenantId, binding);
        if (!original.rule.enabled || requestFingerprint(original.confirmation) !== requestFingerprint(confirmation))
          throw new MultimodalError("state_conflict", "原定时计划与本次确认不同");
      });
      const current = await content.approvedPublicationIn(context, id, approved.revision, false);
      if (requestFingerprint(current) !== confirmation.approvedHash || Date.parse(runtime.now()) >= Date.parse(confirmation.publishAt))
        throw new MultimodalError("revision_conflict", "确认期间原批准版或未来发布时间已变化");
      // 不保存新内容版、不改发布指针、不发未来事件；规则、确认收据和审计由原事务一起提交。
      return runtime.receipt(context, data.operationId, "schedule_publish", [approved]);
    });
  }
  cancel(principal: CorePrincipal, input: unknown) {
    const data = CancelPortalPublication.parse(input), content = this.installed(), runtime = content.runtime;
    return runtime.change(principal, "portal:read", "cancel_schedule_publish", data, async context => {
      await this.natives.withNative(context, async native => {
        const original = await findScheduledPublication(native, context.access.tenantId, data.scheduleOperationId);
        if (!original || original.confirmation.publisherId !== context.access.userId)
          throw new MultimodalError("not_found", "原预约不存在或不属于当前本人");
        if (data.operationId === original.confirmation.publishOperationId) throw new MultimodalError("operation_conflict", "取消不能占用原发布号");
        await readScheduledConfirmationReceipt(context, original.confirmation);
        if (await readScheduledPublicationResult(context, original.confirmation))
          throw new MultimodalError("state_conflict", "已经实际发布，请使用原内容撤回入口");
        await this.commands.cancelIn(native, { tenantId: context.access.tenantId, userId: context.access.userId, audience: "operator" },
          original.confirmation, original.binding);
        const current = await readScheduledBinding(native, context.access.tenantId, original.binding);
        if (current.rule.enabled) throw new MultimodalError("state_conflict", "原预约尚未明确停用");
      });
      const original = await this.natives.withNative(context, native => findScheduledPublication(native, context.access.tenantId, data.scheduleOperationId));
      if (!original) throw new MultimodalError("state_conflict", "原预约关联在取消期间变化");
      return runtime.receipt(context, data.operationId, "cancel_schedule_publish", [await runtime.get(context, "content", original.confirmation.id)]);
    });
  }
  read(principal: CorePrincipal, scheduleOperationId: string) {
    scheduleOperationId = Id.parse(scheduleOperationId); const content = this.installed(), runtime = content.runtime;
    return runtime.run(principal, "portal:read", context => this.natives.withNative(context, async native => {
      const original = await findScheduledPublication(native, context.access.tenantId, scheduleOperationId);
      if (!original || original.confirmation.publisherId !== context.access.userId) throw new MultimodalError("not_found", "原预约不存在或不属于当前本人");
      return this.projectionIn(native, context, original, content);
    }), "original_receipt");
  }
  /** 刷新后按当前获权内容定位本人原预约；各批准版复用同一Native，不能返回其他发布者的号或正文。 */
  forContent(principal: CorePrincipal, id: string) {
    id = Id.parse(id); const content = this.installed(), runtime = content.runtime;
    return runtime.run(principal, "portal:read", context => this.natives.withNative(context, async native => {
      await runtime.get(context, "content", id);
      const candidates = await native.$queryRaw<Array<{ ruleId: string; version: number; definitionHash: string }>>`
        SELECT v.ruleId,v.version,v.definitionHash FROM automation_rule_versions v
        JOIN automation_rules r ON r.tenantId=v.tenantId AND r.id=v.ruleId
        WHERE v.tenantId=${context.access.tenantId} AND v.delegateUserId=${context.access.userId} AND r.createdBy=${context.access.userId}
          AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.coreId'))='multimodal'
          AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.id'))='portal.content.publish'
          AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.input.id.value'))=${id}
          AND JSON_UNQUOTE(JSON_EXTRACT(v.definition,'$.action.input.publisherId.value'))=${context.access.userId}
        ORDER BY v.publishedAt DESC,v.ruleId,v.version LIMIT 101 FOR UPDATE`;
      if (candidates.length > 100) throw new MultimodalError("state_conflict", "本人内容预约超出公共有界范围，须核原规则");
      const rows: Awaited<ReturnType<MultimodalScheduledPublishing<Native>["projectionIn"]>>[] = [];
      for (const candidate of candidates) {
        const original = await readScheduledBinding(native, context.access.tenantId,
          ScheduledPublicationBinding.parse({ kind: "automation", ...candidate }), false);
        if (original.confirmation.id !== id || original.confirmation.publisherId !== context.access.userId)
          throw new MultimodalError("denied", "本人预约索引与原内容或发布者不符");
        rows.push(await this.projectionIn(native, context, original, content));
      }
      // 空集也重新核当前内容读权；逐项投影不能另开事务或在撤权后释放旧结果。
      await runtime.get(context, "content", id); runtime.require(context, "portal:read"); return { rows };
    }), "original_receipt");
  }
  private async projectionIn(native: Native, context: PortalContext,
    original: Awaited<ReturnType<typeof readScheduledBinding>>, content: PortalContentService) {
    const runtime = content.runtime;
    runtime.require(context, "portal:read");
    if (original.confirmation.tenantId !== context.access.tenantId || original.confirmation.publisherId !== context.access.userId)
      throw new MultimodalError("not_found", "原预约不存在或不属于当前本人");
    const { receipt } = await readScheduledConfirmationReceipt(context, original.confirmation);
    await runtime.assertReceipt(context, receipt);
    const current = await runtime.get(context, "content", original.confirmation.id);
    const result = await readScheduledPublicationResult(context, original.confirmation);
    if (result) await runtime.assertReceipt(context, result);
    const dispatched = await hasScheduledDispatch(native, original);
    const changed = original.rule.publishedVersion !== original.binding.version || current.state !== "approved"
      || requestFingerprint(current) !== original.confirmation.approvedHash;
    runtime.require(context, "portal:read");
    return { confirmation: original.confirmation, binding: original.binding, receipt, publication: result ?? null,
      current: PortalContent.pick({ id: true, revision: true, state: true, availability: true }).strip().parse(current),
      state: result ? "published" as const : dispatched ? "unknown" as const : !original.rule.enabled ? "cancelled" as const
        : changed ? "changed" as const : "scheduled" as const,
      due: Date.parse(runtime.now()) >= Date.parse(original.confirmation.publishAt) };
  }
  private async assertPublishIn(context: PortalContext, id: string, input: Parameters<NonNullable<PortalSources["scheduledPublishing"]>["assertPublishIn"]>[2]) {
    const command = ContentDecision.parse(input), content = this.installed();
    if (command.action !== "publish") throw new MultimodalError("denied", "定时发布围栏只接受原发布动作");
    content.runtime.require(context, "portal:publish");
    await this.natives.withNative(context, async native => {
      const values = await scheduledPublicationsForContent(native, context.access.tenantId, id, command.expectedRevision);
      for (const value of values) {
        await readScheduledConfirmationReceipt(context, value.confirmation);
        const frame = this.frames.get(native), ownsNumber = command.operationId === value.confirmation.publishOperationId;
        const dispatched = await hasScheduledDispatch(native, value, frame?.invocation.executionId ?? null);
        if (!value.rule.enabled && !dispatched && !ownsNumber) continue;
        if (!frame || frame.context !== context || frame.purpose !== "execute" || !ownsNumber
          || requestFingerprint(command) !== requestFingerprint(scheduledPublicationDecision(value.confirmation)))
          throw new MultimodalError("state_conflict", "待发布须先取消；已派发只读原发布号，不能从人工入口换号或重发");
        frame.assertCurrent();
        const execution = await readScheduledExecution(native, frame.invocation, "execute");
        if (execution.binding.ruleId !== value.binding.ruleId || dispatched)
          throw new MultimodalError("state_conflict", "原批准版已有另一派发，须核原发布结果");
      }
    });
    content.runtime.require(context, "portal:publish");
  }
}
