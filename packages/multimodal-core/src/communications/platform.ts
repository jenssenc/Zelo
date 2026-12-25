import { readMultimodalPlatformFact } from "../platform-facts";
/** 消费宿主唯一Automation：原收据确认事件，同事务追加收件引用，当前对象复权后读取。没有新worker或第二Runtime。 */
import { ForbiddenException } from "@nestjs/common";
import type { CoreManifest } from "@rental-os/core-contracts";
import { registerCoreEvents, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { registerCoreAutomationActions, AutomationRuleDefinitionSchema } from "@rental-os/core-contracts/automation";
import type { CoreAutomationAction, CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import { combineAutomationEvents, registerPlatformEvents } from "@rental-os/core-contracts/platform-events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { parseAutomationJson, readAutomationExecution, readAutomationVersion, withAutomationDelegate,
  type AutomationCoreParticipants, type AutomationEventHandoff, type AutomationEventRetention, type AutomationIdentityReader,
  type AutomationIdentityTransaction, type AutomationOutboundHandoff, type CoreAutomationDelegation } from "@rental-os/platform-server/automation";
import { MultimodalError } from "../contracts";
import { CommunicationEvent, type CommunicationAudience } from "./contracts";
import { communicationEnvelope, communicationEvents, communicationEventType, communicationEventFields, createCommunicationEventContribution } from "./events";
import { PublishingEvent } from "./publishing/contracts";
import { createPublishingEventContribution, readPublishingEvent, publishingEnvelope } from "./publishing/events";
import { PostgresCommunicationRepository } from "./postgres";
import type { CommunicationAccess, CommunicationContext, CommunicationStore } from "./ports";
import type { MultimodalCommunicationService } from "./service";
import { multimodalSql as mmSql, multimodalSqlArguments as mmSqlArguments } from "../postgres-sql";


/** 原规则确认与宿主运行共用这一份Core目录；动作由已装配的同源参加者明确供给。 */
export function createMultimodalCommunicationCatalog(manifest: CoreManifest, actions: readonly CoreAutomationAction[] = []) {
  const original = createCommunicationEventContribution(manifest.version), publishing = createPublishingEventContribution(manifest.version);
  const events = registerCoreEvents([{ manifest, contribution: { ...original, events: [...original.events, ...publishing.events] } }]);
  const registered = registerCoreAutomationActions([{ manifest,
    contribution: { coreId: manifest.id, implementationVersion: manifest.version, actions: [...actions] } }]);
  return { manifestFingerprint: requestFingerprint(manifest), events, actions: registered,
    ruleEvents: combineAutomationEvents(events, registerPlatformEvents([])) };
}
export type MultimodalCommunicationCatalog = ReturnType<typeof createMultimodalCommunicationCatalog>;

export function createMultimodalCommunicationPlatform<Tx extends AutomationIdentityTransaction>(input: {
  manifest: CoreManifest; identities: AutomationIdentityReader<Tx>; service: MultimodalCommunicationService;
  catalog?: MultimodalCommunicationCatalog;
  reporting?: { participant: CoreAutomationActionParticipant<Tx>; delegation?: CoreAutomationDelegation<Tx>;
    access: Pick<AutomationCoreParticipants<Tx>, "assertDefinition" | "assertExecution"> };
  scheduledPublishing?: { participant: CoreAutomationActionParticipant<Tx>; delegation: CoreAutomationDelegation<Tx>;
    access: Pick<AutomationCoreParticipants<Tx>, "assertDefinition" | "assertExecution"> };
  repository(transaction: Tx, tenantId: string, writable: boolean): CommunicationStore & { communications: PostgresCommunicationRepository };
  accessForUser(transaction: Tx, user: SystemUserRow, purpose: "business" | "original_receipt"): Promise<CommunicationAccess>;
  /** 读取原账号及业务受众；缺客户正式权威不把operator转换成client。 */
  recipient(transaction: Tx, tenantId: string, userId: string, audience: CommunicationAudience): Promise<CommunicationContext | undefined>;
  handoff(): Pick<AutomationEventHandoff<Tx>, "append">;
  additionalSource?: { confirm(transaction: Tx, event: CoreEventEnvelope, receiptReference: string): Promise<void>;
    recipients(transaction: Tx, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> };
}) {
  const catalog = input.catalog ?? createMultimodalCommunicationCatalog(input.manifest);
  if (catalog.manifestFingerprint !== requestFingerprint(input.manifest)) throw new Error("multimodal_automation_catalog_source_invalid");
  const { events, actions } = catalog;
  const contributions = [input.reporting, input.scheduledPublishing].filter((value): value is NonNullable<typeof value> => value !== undefined);
  const actionContribution = (definition: import("@rental-os/core-contracts/automation").AutomationRuleDefinition) => {
    const action = definition.action;
    return action.kind === "core" ? contributions.find(({ participant }) => action.coreId === participant.coreId
      && action.id === participant.actionId && action.version === participant.version
      && Boolean(actions.resolve(action.coreId, action.id, action.version))) : undefined;
  };
  if (actions.entries.length !== contributions.length || new Set(contributions.map(({ participant }) =>
    `${participant.coreId}:${participant.actionId}:${participant.version}`)).size !== contributions.length
    || contributions.some(({ participant }) => !actions.resolve(participant.coreId, participant.actionId, participant.version)))
    throw new Error("multimodal_automation_participant_registration_invalid");
  const readSupportSource = async (tx: Tx, event: CoreEventEnvelope, reference: string) => {
    const repository = input.repository(tx, event.tenantId, false), operation = await repository.communications.operation(reference);
    if (operation.status !== "recorded" || operation.receipt.communications.kind !== "support") throw new Error("通知缺少同事务客服原收据");
    const receipt = operation.receipt, value = await repository.communications.supportVersion(receipt.communications.id, receipt.communications.revision);
    const types: Record<string, CommunicationEvent["type"]> = { create: "support_opened", create_assign: "support_assigned", reply: "support_replied", assign: "support_assigned",
      accept_assignment: "support_assignment_accepted", reject_assignment: "support_assignment_rejected", resolve: "support_resolved",
      follow_up: "support_followed_up", close: "support_closed", reopen: "support_reopened", request_recalculation: "support_recalculation_requested",
      approve_suggestion: "suggestion_decided", revoke_suggestion: "suggestion_decided" };
    const type = types[receipt.communications.action];
    if (!value || !type || receipt.tenantId !== event.tenantId || receipt.enterpriseId !== value.enterpriseId) throw new Error("客服原事件缺少对应业务版本");
    const original = communicationEnvelope({ tenantId: value.tenantId, enterpriseId: value.enterpriseId, operationId: reference, type, requesterUserId: value.requesterUserId,
      record: { kind: "support", id: value.id, revision: value.revision, state: value.state }, evidence: "原客服操作及版本", occurredAt: value.updatedAt }, input.manifest.version);
    if (requestFingerprint(original) !== requestFingerprint(event)) throw new Error("客服事件与原业务收据不一致");
    return value;
  };
  const authority = { async confirm(tx: Tx, event: Readonly<CoreEventEnvelope>, reference: string | null) {
    if (event.coreId !== "multimodal" || reference === null || !communicationEventType(event.type) && !readPublishingEvent(event)) throw new Error("通知缺少正式业务来源");
    if (event.object.objectType === "support") { await readSupportSource(tx, event, reference); return; }
    if (!input.additionalSource) throw new Error("通知对应的原业务事件权威尚未装配");
    await input.additionalSource.confirm(tx, event, reference);
  } };
  const eventFields: AutomationCoreParticipants<Tx>["eventFields"] = (tx, actor, event, purpose = "business") =>
    withAutomationDelegate(tx, input.identities, actor, async user => {
      const access = await input.accessForUser(tx, user, purpose), context: CommunicationContext = { store: input.repository(tx, actor.tenantId, false), access,
        principal: { tenantId: actor.tenantId, subjectId: actor.userId, audience: actor.audience } };
      await input.service.assertEvent(context, event);
      const publishing = readPublishingEvent(event); if (publishing) { await input.accessForUser(tx, user, purpose); return ["operationId", "recordId", "revision", "state", "enterpriseId"]; }
      const type = communicationEventType(event.type); if (!type) throw new ForbiddenException("原消息类型未登记");
      await input.accessForUser(tx, user, purpose); return communicationEventFields(type);
    });
  const cores: AutomationCoreParticipants<Tx> = { events, actions, sources: [{ coreId: "multimodal", authority }], participants: contributions.map(value => value.participant),
    delegations: contributions.flatMap(value => value.delegation ? [value.delegation] : []),
    async assertDefinition(tx, user, definition) {
      const contribution = actionContribution(definition);
      if (contribution) return contribution.access.assertDefinition(tx, user, definition);
      if (definition.trigger.kind !== "event" || definition.trigger.coreId !== "multimodal" || !events.resolve("multimodal", definition.trigger.type, definition.trigger.version)
        || definition.action.kind !== "notification") throw new ForbiddenException("本Core仅登记明确业务事件的通知订阅");
      await input.accessForUser(tx, user, "business");
    }, eventFields,
    async assertExecution(tx, user, id, purpose = "business") {
      const execution = await readAutomationExecution(tx, user.tenantId, id);
      if (!execution || purpose !== (execution.dispatchedAt ? "original_receipt" : "business")) throw new ForbiddenException("原通知执行不可见");
      const version = await readAutomationVersion(tx, user.tenantId, execution.ruleId, execution.ruleVersion);
      const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
      const contribution = actionContribution(definition);
      if (contribution) return contribution.access.assertExecution(tx, user, id, purpose);
      if (!execution.eventId) throw new ForbiddenException("原通知事件缺失");
      if (version.delegateUserId !== user.id || definition.trigger.kind !== "event" || definition.trigger.coreId !== "multimodal" || definition.action.kind !== "notification")
        throw new ForbiddenException("仅当前原委托人可读该业务通知执行");
      const rows = await readMultimodalPlatformFact<Array<{ envelope: unknown }>>(tx, "communications.platform.1", [user.tenantId, execution.eventId]);
      if (rows.length !== 1) throw new ForbiddenException("原通知事件缺失");
      await eventFields(tx, { tenantId: user.tenantId, userId: user.id, audience: "operator" }, parseAutomationJson(rows[0].envelope), purpose);
    }
  };
  const outbound: AutomationOutboundHandoff<Tx> = { id: "multimodal.inbox", async append(tx, event, state) {
    if (event.format !== "zelo-core-event-1" || event.coreId !== "multimodal") return;
    if (state !== "recorded") throw new Error("原业务事件顺序待核，不能自动通知");
    const type = communicationEventType(event.type), publishing = readPublishingEvent(event); if (!type && !publishing) throw new Error("未登记的多式联运通知类型");
    const repository = input.repository(tx, event.tenantId, true), candidates: Array<{ userId: string; audience: CommunicationAudience }> = [];
    let requiredRecipient: string | undefined;
    if (event.object.objectType === "support") {
      const value = await repository.communications.support(event.object.objectId); if (!value) throw new Error("客服通知缺少原业务");
      if (type === "support_recalculation_requested") {
        if (!value.governance || !value.assignedUserId || value.state !== "closed" || String(value.revision) !== event.object.revision)
          throw new MultimodalError("state_conflict", "治理事项的重算通知缺少当前责任人或关闭依据");
        requiredRecipient = value.assignedUserId;
      }
      candidates.push({ userId: value.requesterUserId, audience: value.requesterAudience });
      if (value.assignedUserId) candidates.push({ userId: value.assignedUserId, audience: "operator" });
      else if (value.enterpriseId) for (const member of await repository.members(value.enterpriseId)) {
        if (member.active && ["administrator", "business", "operations"].includes(member.role)) candidates.push({ userId: member.userId, audience: "operator" });
      }
      if (value.pendingAssignment?.assignedUserId) candidates.push({ userId: value.pendingAssignment.assignedUserId, audience: "operator" });
      else if (value.pendingAssignment?.enterpriseId) for (const member of await repository.members(value.pendingAssignment.enterpriseId)) {
        if (member.active && ["administrator", "business", "operations"].includes(member.role)) candidates.push({ userId: member.userId, audience: "operator" });
      }
      if (value.pendingAssignment) candidates.push({ userId: value.pendingAssignment.requestedBy, audience: "operator" });
    } else {
      if (!input.additionalSource) throw new Error("原业务通知接收范围尚未装配");
      candidates.push(...await input.additionalSource.recipients(tx, event));
    }
    const receivers = [...new Map(candidates.map(candidate => [JSON.stringify([candidate.userId, candidate.audience]), candidate])).values()];
    if (receivers.length > 500) throw new Error("单事件收件范围超过有界批次");
    for (const receiver of receivers) {
      const context = await input.recipient(tx, event.tenantId, receiver.userId, receiver.audience); if (!context) continue;
      try { await input.service.assertEvent(context, event); }
      catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
      if (!publishing) {
        const preference = (await repository.communications.subscriptions(receiver.userId, receiver.audience)).find(row => row.topic === communicationEvents[type!].topic);
        if (preference ? !preference.enabled || !preference.channels.includes("in_app") : communicationEvents[type!].topic === "news") continue;
      }
      await repository.communications.receive(event, receiver.userId, receiver.audience);
      if (receiver.audience === "operator" && receiver.userId === requiredRecipient) requiredRecipient = undefined;
    }
    // 通知本身就是此次操作。责任人撤权或停订时回滚通知与收据，已完成的复核仍然有效。
    if (requiredRecipient) throw new MultimodalError("state_conflict", "责任人当前无法接收重算通知，请核对站内订阅和在岗权限");
  } };
  const retention: AutomationEventRetention<Tx> = { id: "multimodal.inbox", async retain(tx, tenantId, eventId) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(...mmSqlArguments(mmSql`SELECT id FROM "multimodal_message_recipients" WHERE tenant_id=${tenantId} AND event_id=${eventId} LIMIT 1`));
    return rows.length > 0;
  } };
  return { cores, outbound, retention, async appendPublishing(tx: Tx, inputEvent: PublishingEvent) {
    const event = PublishingEvent.parse(inputEvent); await input.handoff().append(tx, publishingEnvelope(event, input.manifest.version), event.operationId);
  }, async append(tx: Tx, inputEvent: CommunicationEvent) {
    const event = CommunicationEvent.parse(inputEvent);
    const envelope = communicationEnvelope(event, input.manifest.version);
    const result = await input.handoff().append(tx, envelope, event.operationId);
    // 催办本身就是投递，缺收件参加者、无人获权或全员停订均不能产生成功收据。
    if (event.type === "supervision_reminded" && (result.state !== "recorded" || result.id !== envelope.id
      || !await retention.retain(tx, event.tenantId, envelope.id)))
      throw new MultimodalError("state_conflict", "本轮暂无可接收站内催办的企业经办人，请核对授权和订阅");
  } };
}

/** 同一宿主的显式组合，只分派已登记Core；多式联运事件不借组合获得其他Core动作权。 */
export function combineMultimodalAutomation<Tx extends AutomationIdentityTransaction>(original: AutomationCoreParticipants<Tx>, multimodal: AutomationCoreParticipants<Tx>): AutomationCoreParticipants<Tx> {
  if (original.events.entries.some(event => event.coreId === "multimodal") || original.actions.entries.some(action => action.coreId === "multimodal"))
    throw new Error("多式联运自动化目录已登记");
  const belongs = (definition: import("@rental-os/core-contracts/automation").AutomationRuleDefinition) =>
    definition.trigger.kind === "event" && definition.trigger.coreId === "multimodal"
    || definition.action.kind === "core" && definition.action.coreId === "multimodal";
  return { events: { get entries() { return [...original.events.entries, ...multimodal.events.entries]; },
    resolve: (coreId, type, version) => coreId === "multimodal" ? multimodal.events.resolve(coreId, type, version) : original.events.resolve(coreId, type, version) },
    actions: { get entries() { return [...original.actions.entries, ...multimodal.actions.entries]; },
      resolve: (coreId, id, version) => coreId === "multimodal" ? multimodal.actions.resolve(coreId, id, version) : original.actions.resolve(coreId, id, version) },
    sources: [...original.sources, ...multimodal.sources], participants: [...original.participants, ...multimodal.participants],
    delegations: [...(original.delegations ?? []), ...(multimodal.delegations ?? [])],
    assertDefinition: (tx, user, definition) => belongs(definition)
      ? multimodal.assertDefinition(tx, user, definition) : original.assertDefinition(tx, user, definition),
    eventFields: (tx, actor, event, purpose) => (event.coreId === "multimodal" ? multimodal : original).eventFields(tx, actor, event, purpose),
    async assertExecution(tx, user, id, purpose) {
      const execution = await readAutomationExecution(tx, user.tenantId, id); if (!execution) throw new ForbiddenException("原自动化执行不可见");
      const version = await readAutomationVersion(tx, user.tenantId, execution.ruleId, execution.ruleVersion), rule = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
      return (belongs(rule) ? multimodal : original).assertExecution(tx, user, id, purpose);
    }
  };
}
