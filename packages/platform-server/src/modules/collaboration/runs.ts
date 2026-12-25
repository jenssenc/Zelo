/** 协作记录仅冻结对象/映射和02原执行定位。无调度、领取、业务重试或独立成功标记。
 * Core参加者在原prepare/execute/receipt事务消费；后继动作始终保留首步目标与原键。 */
import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { coreObjectKey } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CollaborationRunSchema, CollaborationReferenceSchema, type CollaborationRun, type CollaborationDefinition,
  type CollaborationRegistry } from "@rental-os/core-contracts/collaboration";
import type { AutomationActionInvocation, AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import { CoreEventEnvelopeSchema } from "@rental-os/core-contracts/events";
import { parseAutomationJson, readAutomationExecution, readAutomationVersion, type AutomationTransaction } from "../automation/store";
import { AutomationRuleDefinitionSchema } from "@rental-os/core-contracts/automation";
import { CollaborationObjects } from "./objects";
import { PostgresCollaborationStore } from "./store";

export interface CollaborationStepLink { stepId: string; eventId: string; automationExecutionId: string }
export class CollaborationRuns<Tx extends AutomationTransaction> {
  constructor(readonly registry: CollaborationRegistry, readonly objects: CollaborationObjects<Tx>) {}
  private definition(id: string, version: number) {
    const value = this.registry.resolve(id, version);
    if (!value) throw new NotFoundException("协作定义版本未装配");
    return value;
  }
  async read(transaction: Tx, tenantId: string, id: string): Promise<CollaborationRun | null> {
    const rows = await transaction.$queryRaw<Array<{ value: unknown }>>`
      SELECT "value" FROM collaboration_runs WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`;
    const value = rows[0] ? CollaborationRunSchema.parse(parseAutomationJson(rows[0].value)) : null;
    if (value && value.tenantId !== tenantId) throw new ForbiddenException("协作不属于当前租户");
    if (value && value.id !== id) throw new ForbiddenException("协作记录与原标识不一致");
    return value;
  }
  private async put(transaction: Tx, run: CollaborationRun, originalRevision: number) {
    const value = CollaborationRunSchema.parse(run), json = JSON.stringify(value);
    if (value.revision !== originalRevision + 1) throw new ConflictException("协作修订不连续");
    if (originalRevision === 0) {
      await transaction.$executeRaw`INSERT INTO collaboration_runs
        ("tenantId", "id", "definitionId", "definitionVersion", "sourceCoreId", "targetCoreId", "sourceEventId", "delegateUserId", "revision", "status", "value", "updatedAt")
        VALUES (${value.tenantId}, ${value.id}, ${value.definitionId}, ${value.definitionVersion}, ${value.source.coreId},
          ${this.definition(value.definitionId, value.definitionVersion).target.coreId}, ${value.sourceEventId}, ${value.delegateUserId},
          ${value.revision}, ${value.status}, CAST(${json} AS JSONB), ${new Date(value.updatedAt)})`;
    } else {
      const changed = await transaction.$executeRaw`UPDATE collaboration_runs SET "revision" = ${value.revision}, "status" = ${value.status},
        "value" = CAST(${json} AS JSONB), "updatedAt" = ${new Date(value.updatedAt)} WHERE "tenantId" = ${value.tenantId} AND "id" = ${value.id} AND "revision" = ${originalRevision}`;
      if (changed !== 1) throw new ConflictException("协作已被其他请求更新");
    }
  }
  /** 首步prepare时创建原事件的唯一协作；缺/多关联仅形成待人工状态，不创建客户或猜目标。 */
  async begin(transaction: Tx, invocation: AutomationActionInvocation, definitionId: string, definitionVersion: number): Promise<CollaborationRun> {
    const definition = this.definition(definitionId, definitionVersion), event = CoreEventEnvelopeSchema.parse(invocation.event);
    const first = definition.steps[0], { sequence: _sequence, ...source } = event.object;
    if (invocation.actor.tenantId !== event.tenantId || event.coreId !== first.trigger.coreId || event.type !== first.trigger.type
      || event.version !== first.trigger.version || invocation.actionVersion !== first.action.version)
      throw new ForbiddenException("协作来源不是所声明的原业务事件");
    await this.assertInvocation(transaction, invocation, definition, first.id);
    return this.objects.withObject(transaction, definition.source, { actor: invocation.actor,
      reference: CollaborationReferenceSchema.parse(source), purpose: "business", intent: "read", fields: definition.source.fields }, async () => {
      const previous = await transaction.$queryRaw<Array<{ value: unknown }>>`SELECT "value" FROM collaboration_runs
        WHERE "tenantId" = ${event.tenantId} AND "definitionId" = ${definitionId} AND "definitionVersion" = ${definitionVersion}
          AND "sourceEventId" = ${event.id} FOR UPDATE`;
      if (previous.length) {
        const run = CollaborationRunSchema.parse(parseAutomationJson(previous[0].value));
        if (run.delegateUserId !== invocation.actor.userId) throw new ForbiddenException("原协作委托不属于当前执行主体");
        await this.bind(transaction, run, invocation, first.id);
        return run;
      }
      const mappings = await new PostgresCollaborationStore(transaction, event.tenantId).bySource({ definitionId,
        definitionVersion, source, activeOnly: true });
      const now = new Date().toISOString();
      const run: CollaborationRun = { id: `collab_${randomUUID()}`, tenantId: event.tenantId, definitionId, definitionVersion,
        revision: 1, sourceEventId: event.id, delegateUserId: invocation.actor.userId, source,
        mapping: null, status: mappings.length === 0 ? "waiting_mapping" : mappings.length > 1 ? "mapping_conflict" : "linked",
        createdAt: now, updatedAt: now };
      // 这里只冻结先前明确建立的关系与原执行定位。目标暂不可用仍须保留同一协作；
      // 当前双边执行权在withReady的实际prepare/execute事务内重新核验。
      if (mappings.length === 1) run.mapping = mappings[0];
      await this.put(transaction, run, 0); await this.bind(transaction, run, invocation, first.id);
      return run;
    });
  }
  async bind(transaction: Tx, run: CollaborationRun, invocation: AutomationActionInvocation, stepId: string): Promise<void> {
    const definition = this.definition(run.definitionId, run.definitionVersion);
    await this.assertInvocation(transaction, invocation, definition, stepId);
    if (run.tenantId !== invocation.actor.tenantId || run.delegateUserId !== invocation.actor.userId || !invocation.event)
      throw new ForbiddenException("协作步骤的事件或委托不一致");
    const rows = await transaction.$queryRaw<Array<{ automationExecutionId: string; eventId: string }>>`
      SELECT "automationExecutionId", "eventId" FROM collaboration_steps WHERE "tenantId" = ${run.tenantId} AND "runId" = ${run.id} AND "stepId" = ${stepId}`;
    if (rows.length) {
      if (rows[0].automationExecutionId !== invocation.executionId || rows[0].eventId !== invocation.event.id)
        throw new ConflictException("本协作步骤已有原执行，禁止换规则或操作键重建");
      return;
    }
    const index = definition.steps.findIndex(step => step.id === stepId);
    if (index === 0 && invocation.event.id !== run.sourceEventId) throw new ForbiddenException("首步事件与协作来源不同");
    if (index > 0) {
      const predecessor = await this.step(transaction, run, definition.steps[index - 1].id);
      const execution = predecessor && await readAutomationExecution(transaction, run.tenantId, predecessor.automationExecutionId);
      // 后继事件须携带原协作ID及前步原事件因果，不能从任意相同客户事件接入。
      if (!execution || execution.status !== "success" || invocation.event.payload.collaborationId !== run.id
        || invocation.event.causeEventId !== predecessor!.eventId)
        throw new ConflictException("前步原结果尚未成功核定或后继事件因果不一致");
    }
    await transaction.$executeRaw`INSERT INTO collaboration_steps ("tenantId", "runId", "stepId", "eventId", "automationExecutionId")
      VALUES (${run.tenantId}, ${run.id}, ${stepId}, ${invocation.event.id}, ${invocation.executionId})`;
  }
  async step(transaction: Tx, run: CollaborationRun, stepId: string): Promise<CollaborationStepLink | null> {
    const rows = await transaction.$queryRaw<CollaborationStepLink[]>`SELECT "stepId", "eventId", "automationExecutionId" FROM collaboration_steps
      WHERE "tenantId" = ${run.tenantId} AND "runId" = ${run.id} AND "stepId" = ${stepId}`;
    return rows[0] ?? null;
  }
  /** 每次新动作核当前映射；原结果只核被冻结的引用与当前读权，不追随修正后的目标。 */
  async withReady<T>(transaction: Tx, run: CollaborationRun, invocation: AutomationActionInvocation,
    purpose: AutomationObservationPurpose, work: (run: CollaborationRun & { mapping: NonNullable<CollaborationRun["mapping"]> }) => Promise<T>): Promise<T> {
    if (!run.mapping || run.tenantId !== invocation.actor.tenantId || run.delegateUserId !== invocation.actor.userId)
      throw new ForbiddenException("协作尚未显式关联或原委托已变化");
    const definition = this.definition(run.definitionId, run.definitionVersion);
    if (purpose === "business") {
      const mapping = await new PostgresCollaborationStore(transaction, run.tenantId).mapping(run.mapping.id);
      const peers = await new PostgresCollaborationStore(transaction, run.tenantId).bySource({ definitionId: run.definitionId,
        definitionVersion: run.definitionVersion, source: run.source, activeOnly: true });
      if (!mapping?.active || mapping.revision !== run.mapping.revision || peers.length !== 1 || peers[0].id !== mapping.id
        || run.status !== "linked") throw new ConflictException("映射已经停用或修正，请人工核对原目标；不能自动改派");
    }
    return this.objects.withPair(transaction, definition, invocation.actor, { source: run.source, target: run.mapping.target },
      purpose, purpose === "business" ? "execute" : "read", async () => work({ ...run, mapping: run.mapping! }), true);
  }
  /** 明确为尚未派发的待关联记录选择当前唯一映射；不能改写已绑定目标或已派发步骤。 */
  async selectMapping(transaction: Tx, run: CollaborationRun, invocation: AutomationActionInvocation,
    mappingId: string, mappingRevision: number): Promise<CollaborationRun> {
    if (run.mapping) throw new ConflictException("已有冻结目标，不能用新映射覆盖");
    const links = await transaction.$queryRaw<CollaborationStepLink[]>`SELECT "stepId", "eventId", "automationExecutionId" FROM collaboration_steps
      WHERE "tenantId" = ${run.tenantId} AND "runId" = ${run.id}`;
    for (const link of links) {
      const execution = await readAutomationExecution(transaction, run.tenantId, link.automationExecutionId);
      if (!execution || execution.dispatchedAt) throw new ConflictException("步骤可能已经派发，只能核对原结果");
    }
    const store = new PostgresCollaborationStore(transaction, run.tenantId), mapping = await store.mapping(mappingId);
    const candidates = await store.bySource({ definitionId: run.definitionId, definitionVersion: run.definitionVersion,
      source: run.source, activeOnly: true });
    if (!mapping?.active || mapping.revision !== mappingRevision || candidates.length !== 1 || candidates[0].id !== mapping.id
      || coreObjectKey(mapping.source) !== coreObjectKey(run.source)) throw new ConflictException("选择的映射不是当前唯一有效关系");
    return this.objects.withPair(transaction, this.definition(run.definitionId, run.definitionVersion), invocation.actor,
      { source: run.source, target: mapping.target }, "business", "link", async () => {
        if (run.delegateUserId !== invocation.actor.userId) throw new ForbiddenException("只有原受权委托可确认本协作目标");
        const next: CollaborationRun = { ...run, mapping, status: "linked", revision: run.revision + 1, updatedAt: new Date().toISOString() };
        await this.put(transaction, next, run.revision);
        await store.audit(invocation.actor.userId, "collaboration.mapping.select", run.id, { mappingId, mappingRevision });
        return next;
      });
  }
  preparationHash(run: CollaborationRun, invocation: AutomationActionInvocation, domainFacts: string): string {
    return requestFingerprint({ collaborationId: run.id, revision: run.revision, mapping: run.mapping,
      source: run.source, eventId: invocation.event?.id, actionKey: invocation.actionKey, ruleHash: invocation.ruleHash, domainFacts });
  }
  private async assertInvocation(transaction: Tx, invocation: AutomationActionInvocation, definition: CollaborationDefinition, stepId: string) {
    const step = definition.steps.find(value => value.id === stepId), event = invocation.event;
    const execution = await readAutomationExecution(transaction, invocation.actor.tenantId, invocation.executionId);
    if (!step || !event || !execution || execution.actionKey !== invocation.actionKey || execution.eventId !== event.id
      || execution.ruleId !== invocation.ruleId || execution.ruleVersion !== invocation.ruleVersion
      || event.tenantId !== invocation.actor.tenantId || event.coreId !== step.trigger.coreId
      || event.type !== step.trigger.type || event.version !== step.trigger.version)
      throw new ForbiddenException("协作步骤缺少同源原自动化执行");
    const version = await readAutomationVersion(transaction, execution.tenantId, execution.ruleId, execution.ruleVersion);
    const events = await transaction.$queryRaw<Array<{ envelope: unknown }>>`SELECT "envelope" FROM automation_events
      WHERE "tenantId" = ${execution.tenantId} AND "id" = ${execution.eventId}`;
    const original = events.length === 1 ? CoreEventEnvelopeSchema.parse(parseAutomationJson(events[0].envelope)) : null;
    // 自动化只传当前获权字段；允许正文被收窄，但每个实际提供的值与事件身份必须仍来自原账。
    if (!original || requestFingerprint({ ...original, payload: {} }) !== requestFingerprint({ ...event, payload: {} })
      || Object.entries(event.payload).some(([key, value]) => !Object.hasOwn(original.payload, key)
        || requestFingerprint(value) !== requestFingerprint(original.payload[key])))
      throw new ForbiddenException("协作事件正文与原持久事实不同");
    const rule = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
    if (version.delegateUserId !== invocation.actor.userId || version.definitionHash !== invocation.ruleHash
      || rule.action.kind !== "core" || rule.action.coreId !== step.action.coreId
      || rule.action.id !== step.action.id || rule.action.version !== step.action.version)
      throw new ForbiddenException("协作动作与原发布规则不一致");
  }
}
