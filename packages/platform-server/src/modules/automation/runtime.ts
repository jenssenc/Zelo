/** 静态宿主的一次性自动化装配。复用原数据库/会话/诊断与动作参加者，不读取env、不创建第二身份或执行器。 */
import { ForbiddenException } from "@nestjs/common";
import { registerCoreEvents, type CoreEventRegistry, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { AutomationEventEnvelopeSchema, registerPlatformEvents, combineAutomationEvents, automationTriggerSourceKey,
  isPlatformEvent, type AutomationEventEnvelope, type PlatformEventEnvelope, type PlatformEventRegistry } from "@rental-os/core-contracts/platform-events";
import { registerCoreAutomationActions, AutomationRuleDefinitionSchema, AutomationRuleSuggestionSchema, type AutomationRuleSuggestion, type CoreAutomationRegistry,
  type CoreAutomationActionParticipant, type AutomationRuleDefinition, type AutomationActor,
  type AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { PlatformDiagnosticRecorder } from "../../diagnostics/recorder";
import { hasEffectivePermission } from "../../permission-match";
import type { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import { PlatformAutomationManagementAuthority, withAutomationDelegate, assertCoreAutomationDelegation,
  type AutomationIdentityTransaction, type AutomationIdentityReader, type CoreAutomationDelegation } from "./authority";
import { AutomationEventHandoff, type AutomationEventCommitAuthority, type AutomationPlatformEventCommitAuthority,
  type AutomationOutboundHandoff, type AutomationEventRetention, type AutomationExecutionRetention } from "./events";
import { AutomationEngine } from "./engine";
import { AutomationQueue } from "./queue";
import { AutomationRulesApplication, type AutomationRuleAccess } from "./rules";
import { AutomationObservations } from "./observations";
import { AutomationScheduler } from "./scheduler";
import { AutomationWorker } from "./worker";
import { AutomationControls } from "./controls";
import { validateAutomationDefinition } from "./definition";
import { parseAutomationJson, readAutomationExecution, readAutomationVersion, type AutomationDatabase, type StoredAutomationEvent } from "./store";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";

/** 当前Core开通/成员/对象/字段由原宿主权威复核；目录声明仅供结构校验。 */
export interface AutomationCoreParticipants<Tx extends AutomationIdentityTransaction> {
  events: CoreEventRegistry;
  actions: CoreAutomationRegistry;
  sources: readonly { coreId: string; authority: AutomationEventCommitAuthority<Tx> }[];
  participants: readonly CoreAutomationActionParticipant<Tx>[];
  /** 原工厂签发且绑定同版静态动作的Core范围；不改变通用自动化管理HTTP的权限。 */
  delegations?: readonly CoreAutomationDelegation<Tx>[];
  assertDefinition(transaction: Tx, user: SystemUserRow, definition: AutomationRuleDefinition): Promise<void>;
  eventFields(transaction: Tx, actor: AutomationActor, event: CoreEventEnvelope, purpose: AutomationObservationPurpose): Promise<readonly string[]>;
  /** 已派发观察按当前原结果读权/委托人/对象字段ACL和可读数据版本；不隐含要求仍可执行新动作。 */
  assertExecution(transaction: Tx, user: SystemUserRow, executionId: string, purpose: AutomationObservationPurpose): Promise<void>;
}
/** 平台能力拥有自己的正式事实/字段权威；仅订阅站内通知，不取得Core动作权。 */
export interface AutomationPlatformParticipants<Tx extends AutomationIdentityTransaction> {
  events: PlatformEventRegistry;
  sources: readonly { source: string; authority: AutomationPlatformEventCommitAuthority<Tx>;
    assertDefinition(transaction: Tx, user: SystemUserRow, definition: AutomationRuleDefinition): Promise<void>;
    eventFields(transaction: Tx, actor: AutomationActor, event: PlatformEventEnvelope, purpose: AutomationObservationPurpose): Promise<readonly string[]>;
    /** 同根原scheduler明确推进时读取原期限/收据；只能在所给Native交接事件，不调用外部运输。 */
    collect?(transaction: Tx, tenantId: string, definition: AutomationRuleDefinition): Promise<number>;
  }[];
}
export function createPlatformAutomation<Tx extends AutomationIdentityTransaction>(options: {
  database: AutomationDatabase<Tx>; identities: AutomationIdentityReader<Tx>; principals: PlatformPrincipalAuthority<Tx>;
  cores?: AutomationCoreParticipants<Tx>; diagnostics?: PlatformDiagnosticRecorder;
  platform?: AutomationPlatformParticipants<Tx>;
  /** 静态装配建议；读取仍走原管理及Core权威，不接请求提供的定义或动态生成器。 */
  suggestions?: readonly AutomationRuleSuggestion[];
  outbound?: readonly AutomationOutboundHandoff<Tx>[];
  eventRetention?: readonly AutomationEventRetention<Tx>[];
  executionRetention?: readonly AutomationExecutionRetention<Tx>[];
  worker?: { enabled: boolean; intervalMs: number; onError(code: "automation_worker_unavailable"): void };
}) {
  const cores = options.cores, coreEvents = cores?.events ?? registerCoreEvents([]), actions = cores?.actions ?? registerCoreAutomationActions([]);
  const events = combineAutomationEvents(coreEvents, options.platform?.events ?? registerPlatformEvents([]));
  const suggestionIds = new Set<string>();
  const suggestions = AutomationRuleSuggestionSchema.array().max(12).parse(options.suggestions ?? []).map(suggestion => {
    if (suggestionIds.has(suggestion.id)) throw new Error("automation_suggestion_duplicate");
    suggestionIds.add(suggestion.id);
    return { ...suggestion, definition: validateAutomationDefinition(suggestion.definition, events, actions) };
  });
  const authorities = new Map<string, AutomationEventCommitAuthority<Tx>>();
  const eventCores = new Set(cores?.sources?.length ? coreEvents.entries.map(event => event.coreId) : []);
  for (const source of cores?.sources ?? []) {
    if (authorities.has(source.coreId) || !eventCores.has(source.coreId))
      throw new Error("automation_source_registration_invalid");
    authorities.set(source.coreId, source.authority);
  }
  const platformSources = new Map<string, NonNullable<typeof options.platform>["sources"][number]>();
  const eventSources = new Set(options.platform?.sources?.length ? options.platform.events.entries.map(event => event.source) : []);
  for (const source of options.platform?.sources ?? []) {
    if (platformSources.has(source.source) || !eventSources.has(source.source)
      || typeof source.authority.confirm !== "function" || typeof source.assertDefinition !== "function" || typeof source.eventFields !== "function")
      throw new Error("automation_platform_source_registration_invalid");
    platformSources.set(source.source, Object.freeze({ source: source.source,
      authority: Object.freeze({ confirm: source.authority.confirm.bind(source.authority) }),
      assertDefinition: source.assertDefinition.bind(source), eventFields: source.eventFields.bind(source),
      ...(source.collect ? { collect: source.collect.bind(source) } : {}) }));
  }
  const management = new PlatformAutomationManagementAuthority(options.principals);
  const eventFields = async (transaction: Tx, actor: AutomationActor, event: AutomationEventEnvelope,
    purpose: AutomationObservationPurpose = "business") => {
    if (isPlatformEvent(event)) {
      const source = platformSources.get(event.source);
      if (!source) throw new ForbiddenException("当前宿主未提供平台事件权威");
      return source.eventFields(transaction, actor, event, purpose);
    }
    if (!cores) throw new ForbiddenException("当前宿主未提供事件对象权威");
    return cores.eventFields(transaction, actor, event, purpose);
  };
  const assertDefinition: AutomationRuleAccess<Tx>["assertDefinition"] = async (transaction, user, definition) => {
    const event = definition.trigger.kind !== "schedule" ? events.resolve(automationTriggerSourceKey(definition.trigger)!, definition.trigger.type, definition.trigger.version) : null;
    const action = definition.action.kind === "core" ? actions.resolve(definition.action.coreId, definition.action.id, definition.action.version) : null;
    if (definition.trigger.kind !== "schedule" && !event || definition.action.kind === "core" && !action
      || [...(event?.permissionCodes ?? []), ...(action?.permissionCodes ?? [])].some(code => !hasEffectivePermission(user.permissions, code)))
      throw new ForbiddenException("当前事件/动作目录或权限不可用");
    if (definition.trigger.kind === "platform_event") {
      const source = platformSources.get(definition.trigger.source);
      if (!source || definition.action.kind !== "notification") throw new ForbiddenException("平台事件仅提供已登记的经营通知");
      return source.assertDefinition(transaction, user, definition);
    }
    if (event || action) {
      if (!cores) throw new ForbiddenException("当前宿主未装配所选Core自动化权威");
      await cores.assertDefinition(transaction, user, definition);
    }
  };
  const access: AutomationRuleAccess<Tx> = { assertDefinition, async assertExecution(transaction, user, id) {
    const execution = await readAutomationExecution(transaction, user.tenantId, id);
    if (!execution) throw new ForbiddenException("当前执行不可见");
    const version = await readAutomationVersion(transaction, user.tenantId, execution.ruleId, execution.ruleVersion);
    const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
    const purpose = execution.dispatchedAt ? "original_receipt" : "business";
    // 原结果投影不返回规则正文；重新发布/新请求仍走assertDefinition的当前业务与字段权限。
    if (purpose === "business") await assertDefinition(transaction, user, definition);
    if (definition.trigger.kind === "platform_event") {
      if (version.delegateUserId !== user.id || !execution.eventId || definition.action.kind !== "notification")
        throw new ForbiddenException("平台通知仅当前原委托人可读");
      const rows = await transaction.$queryRaw<StoredAutomationEvent[]>`SELECT * FROM automation_events
        WHERE "tenantId" = ${user.tenantId} AND "id" = ${execution.eventId}`;
      if (rows.length !== 1) throw new ForbiddenException("平台事件原结果不可用");
      const event = AutomationEventEnvelopeSchema.parse(parseAutomationJson(rows[0].envelope));
      if (!isPlatformEvent(event) || event.source !== definition.trigger.source || requestFingerprint(event) !== rows[0].fingerprint)
        throw new ForbiddenException("平台事件原来源不一致");
      await eventFields(transaction, { tenantId: user.tenantId, userId: user.id, audience: "operator" }, event, purpose);
      return;
    }
    if (definition.trigger.kind === "event" || definition.action.kind === "core") {
      if (!cores) throw new ForbiddenException("当前宿主未提供原结果权威");
      await cores.assertExecution(transaction, user, id, purpose);
    }
    else if (version.delegateUserId !== user.id) throw new ForbiddenException("站内通知执行仅当前原委托人可见");
  } };
  const queue = new AutomationQueue(options.database);
  const handoff = new AutomationEventHandoff(events, authorities,
    (transaction, event, version, state) => queue.materializeEvent(transaction, event, version, state), options.diagnostics, options.outbound,
    new Map([...platformSources].map(([source, participant]) => [source, participant.authority])));
  const delegations = new Map<string, CoreAutomationDelegation<Tx>>();
  for (const delegation of cores?.delegations ?? []) {
    assertCoreAutomationDelegation(delegation, actions);
    const key = `${delegation.coreId}:${delegation.actionId}:${delegation.version}`;
    if (delegations.has(key)) throw new Error("automation_core_delegation_duplicate");
    delegations.set(key, delegation);
  }
  const engine = new AutomationEngine(queue, events, actions, cores?.participants ?? [], {
    withDelegate: (transaction, actor, work) => withAutomationDelegate(transaction, options.identities, actor, work),
    withCoreDelegate: (transaction, request, work) => {
      const action = request.action, delegation = delegations.get(`${action.coreId}:${action.id}:${action.version}`);
      return delegation ? delegation.withDelegate(transaction, options.identities, request, work)
        : withAutomationDelegate(transaction, options.identities, request.invocation.actor, work);
    }, eventFields
  }, options.diagnostics);
  const rules = new AutomationRulesApplication(options.database, management, events, actions, access);
  const scheduler = new AutomationScheduler(queue, platformSources.size ? async (transaction, tenantId, definition) => {
    if (definition.trigger.kind !== "platform_event") return 0;
    const source = platformSources.get(definition.trigger.source);
    if (!source?.collect) return 0;
    const count = await source.collect(transaction, tenantId, definition);
    if (!Number.isInteger(count) || count < 0 || count > 50) throw new Error("automation_platform_collection_invalid");
    return count;
  } : undefined);
  const worker = new AutomationWorker(engine, scheduler, options.worker ?? { enabled: false, intervalMs: 5000, onError: () => undefined });
  const observations = new AutomationObservations(options.database, management,
    { event: (transaction, user, event) => eventFields(transaction, { tenantId: user.tenantId, userId: user.id, audience: "operator" }, event) }, access);
  const controls = new AutomationControls(options.database, management, queue, engine, scheduler, worker, access, eventFields,
    options.eventRetention, options.executionRetention);
  return { handoff, queue, engine, rules, scheduler, worker, observations, controls,
    async catalog() {
      return options.database.$transaction(transaction => management.withCurrent(transaction, async user => {
        const visibleSuggestions: AutomationRuleSuggestion[] = [];
        for (const suggestion of suggestions) {
          try { await assertDefinition(transaction, user, suggestion.definition); }
          catch (error) {
            // 仅明确无权隐藏建议；数据库/依赖失败必须保留失败态，不能伪装成无建议。
            if (error instanceof ForbiddenException) continue;
            throw error;
          }
          visibleSuggestions.push(structuredClone(suggestion));
        }
        return {
          events: events.entries.filter(event => event.permissionCodes.every(code => hasEffectivePermission(user.permissions, code))),
          actions: actions.entries.filter(action => action.permissionCodes.every(code => hasEffectivePermission(user.permissions, code))),
          suggestions: visibleSuggestions,
          notification: { channel: "IN_APP", recipient: "delegate" }, worker: worker.state
        };
      }));
    } };
}
export type PlatformAutomationRuntime<Tx extends AutomationIdentityTransaction = AutomationIdentityTransaction> = ReturnType<typeof createPlatformAutomation<Tx>>;
