import { crmPlatformData } from "./platform-data-port";
/** CRM标准自动化参加者：同事务确认创建事实、核原发布委托、调用原客户待办并读原键。
 * 只贡献CRM动作，不领取公共队列、不启动worker、不执行外发或替代公共审批/预算。 */
import { createHash } from "node:crypto";
import { ForbiddenException } from "@nestjs/common";
import type { CoreManifest, CorePrincipal } from "@rental-os/core-contracts";
import { CoreEventEnvelopeSchema, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { AutomationRuleDefinitionSchema, type AutomationActionInvocation, type AutomationAuthorityRequest,
  registerCoreAutomationActions, type AutomationActor, type AutomationObservationPurpose, type CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import type { PlatformCoreAccess, PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { AUTOMATION_TRANSACTION_OPTIONS, parseAutomationJson, readAutomationExecution, readAutomationVersion, withAutomationDelegate,
  automationActionInput, type AutomationDatabase, type AutomationIdentityReader, type AutomationCoreParticipants,
  type AutomationEventHandoff, type AutomationEventCommitAuthority } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError, CrmIdSchema } from "./contracts";
import { createCrmEvents, crmCustomerCreatedEvent } from "./events";
import { createCrmAutomationActions, crmFirstFollowUpConfig } from "./automation-definition";
import { createCrmAutomationAuthority } from "./automation-platform";
import { CrmAutomationRulesService } from "./automation-rule-service";
import { CrmAutomationExecutionService } from "./automation-execution-service";
import { CrmFirstFollowUpEffectSchema } from "./automation-contracts";
import { PostgresCrmCustomerRepository, type CrmCustomerPostgresAuthority } from "./customer-postgres";
import { CreateCrmCustomerTaskSchema } from "./customer-task-contracts";
import { createPostgresCrmCustomerTaskExecution } from "./customer-task-postgres";
import { CrmCustomerTaskService } from "./customer-task-service";
import { CrmCustomerReceiptSchema } from "./customer-contracts";
import { createCrmMaintenanceAutomation } from "./maintenance-automation";
import type { CrmOutreachChannel } from "./outreach-delivery-service";

export { CrmAutomationRulesService } from "./automation-rule-service";
export { CrmAutomationExecutionService } from "./automation-execution-service";
export { createCrmEvents, crmCustomerCreatedEvent } from "./events";
export { createCrmAutomationActions, crmFirstFollowUpDefinition } from "./automation-definition";
export { createCrmOutreachAutomation } from "./outreach-automation";
export { createCrmOutreachAutomationActions, crmOutreachAutomationDefinition } from "./outreach-automation-definition";
export { CrmOutreachAutomationService } from "./outreach-automation-service";
export { createCrmSegmentAutomation } from "./segment-automation";
export { createCrmSegmentAutomationActions, crmSegmentAutomationDefinition } from "./segment-automation-definition";
export { CrmMaintenanceService } from "./maintenance-service";
export { createCrmMaintenanceAutomationActions, crmMaintenanceAutomationDefinition } from "./maintenance-definition";
export const crmFirstFollowUpOperationId = (key: string) => {
  if (!/^automation:[a-f0-9]{64}$/u.test(key)) throw new ForbiddenException("自动化动作必须使用原公共actionKey");
  return `auto${createHash("sha256").update(`crm-first-follow-up:${key}`).digest("hex").slice(0, 32)}`;
};
const principal = (actor: AutomationActor): CorePrincipal => ({ tenantId: actor.tenantId, subjectId: actor.userId, audience: "operator" });
const denied = (error: unknown): never => {
  if (error instanceof CrmError && ["denied", "not_found"].includes(error.code)) throw new ForbiddenException("当前CRM对象不可读");
  throw error;
};

export function createCrmAutomation<Tx extends PlatformCoreTransaction>(input: {
  database: AutomationDatabase<Tx>; users: AutomationIdentityReader<Tx>; principals: PlatformPrincipalAuthority<Tx>;
  access: PlatformCoreAccess<Tx>; audit: PlatformCoreBusinessAudit<Tx>; manifest: CoreManifest;
  /** 由宿主唯一公共Runtime提供；未接入时仅保存草稿，禁止发布，不回放旧客户。 */
  handoff?: () => AutomationEventHandoff<Tx>;
  workerState?: () => "disabled" | "stopped" | "running";
  channel?: CrmOutreachChannel<Tx>; outreachWorkerState?: () => "disabled" | "stopped" | "running";
}, clock: () => Date = () => new Date()) {
  const events = createCrmEvents(input.manifest), actions = createCrmAutomationActions(input.manifest);
  const authority = createCrmAutomationAuthority(input);
  const repository = (tx: Tx, tenantId: string) => new PostgresCrmCustomerRepository(tx, tenantId, async () => { throw Error("crm_automation_customer_read_only"); });
  const active = new WeakMap<Tx, { request: AutomationAuthorityRequest; purpose: "prepare" | "execute" | "read_original_result" }>();

  async function originalCustomer(tx: Tx, event: Readonly<CoreEventEnvelope>, receiptReference: string) {
    const value = CoreEventEnvelopeSchema.parse(event);
    if (value.coreId !== CRM_CORE_ID || value.type !== "customer.created" || value.version !== 1 || value.object.coreId !== CRM_CORE_ID
      || value.object.tenantId !== value.tenantId || value.object.objectType !== "customer" || value.object.container
      || value.object.revision !== "1" || value.object.sequence !== null || value.rootEventId !== value.id || value.causeEventId !== null || value.depth !== 0
      || value.payload.createdAt !== value.occurredAt || Object.keys(value.payload).length !== 2 || typeof value.payload.createdBy !== "string")
      throw new ForbiddenException("原客户创建事件来源不一致");
    const store = repository(tx, value.tenantId);
    const customer = await store.customer(CrmIdSchema.parse(value.object.objectId), value.payload.createdBy);
    if (!customer || customer.mergedIntoId || customer.createdBy !== value.payload.createdBy || customer.createdAt !== value.payload.createdAt)
      throw new ForbiddenException("原客户已变更归属或无法核定创建事实");
    const receipts = await tx.$queryRaw<Array<{ operationId: string; actorId: string; fingerprint: string; result: unknown }>>`
      SELECT "operation_id" AS "operationId","actor_id" AS "actorId",fingerprint,result FROM "crm_customer_operations"
      WHERE "tenant_id"=${value.tenantId} AND "operation_id"=${receiptReference}
        AND "actor_id"=${customer.createdBy}`;
    // eventId是摘要，不可逆推出operationId；后续观察从原公共事件保存的receiptReference核定。
    if (receipts.length !== 1) throw new ForbiddenException("原客户创建收据不可用");
    const receipt = { ...CrmCustomerReceiptSchema.parse(parseAutomationJson(receipts[0].result)), tenantId: value.tenantId,
      actorId: receipts[0].actorId, fingerprint: receipts[0].fingerprint };
    if (receipt.operationId !== receipts[0].operationId || receipt.action !== "created" || receipt.customerId !== customer.id || receipt.revision !== 1)
      throw new ForbiddenException("原客户创建收据关联不一致");
    const reconstructed = crmCustomerCreatedEvent({ ...customer, revision: 1, archived: false }, receipt);
    if (requestFingerprint(reconstructed) !== requestFingerprint({ ...value, coreVersion: reconstructed.coreVersion }))
      throw new ForbiddenException("创建事件与原不可变事实不一致");
    return customer;
  }
  async function storedEvent(tx: Tx, tenantId: string, eventId: string) {
    const rows = await crmPlatformData(tx).readAutomationEvent<Array<{ envelope: unknown; fingerprint: string; receiptReference: string | null }>>([tenantId, eventId]);
    if (rows.length !== 1 || !rows[0].receiptReference) throw new ForbiddenException("CRM原事件或原收据引用不可用");
    const event = CoreEventEnvelopeSchema.parse(parseAutomationJson(rows[0].envelope));
    if (event.tenantId !== tenantId || event.id !== eventId || requestFingerprint(event) !== rows[0].fingerprint)
      throw new ForbiddenException("CRM原事件指纹不一致");
    return { event, receiptReference: rows[0].receiptReference };
  }
  const source: AutomationEventCommitAuthority<Tx> = { async confirm(tx, event, reference) {
    if (!reference) throw new ForbiddenException("客户创建事件必须绑定原收据");
    const customer = await originalCustomer(tx, event, reference);
    if (customer.revision !== 1 || customer.archived) throw new ForbiddenException("新事件只能在原创建事务中交接");
  } };
  const created: CrmCustomerPostgresAuthority<Tx>["created"] = input.handoff ? async (tx, customer, receipt) => {
    const event = crmCustomerCreatedEvent(customer, receipt);
    await input.handoff!().append(tx, event, receipt.operationId);
  } : undefined;

  async function eventFields(tx: Tx, actor: AutomationActor, event: CoreEventEnvelope, purpose: AutomationObservationPurpose) {
    const lease = await authority.delegate(tx, actor, purpose), stored = await storedEvent(tx, actor.tenantId, event.id);
    if (requestFingerprint(stored.event) !== requestFingerprint(event)) throw new ForbiddenException("执行事件不是原冻结事件");
    const customer = await originalCustomer(tx, event, stored.receiptReference);
    if (customer.ownerId !== actor.userId || purpose === "business" && customer.archived)
      throw new ForbiddenException("客户已转交或归档，原自动跟进不可继续");
    await lease.revalidate(); return ["createdBy", "createdAt"];
  }
  async function execution(tx: Tx, request: AutomationAuthorityRequest, purpose: AutomationObservationPurpose,
    projection: "original_result" | "metadata" = "original_result") {
    const row = await readAutomationExecution(tx, request.actor.tenantId, request.executionId);
    if (!row || row.ruleId !== request.ruleId || row.ruleVersion !== request.ruleVersion || row.actionKey !== request.actionKey
      || row.attempt !== request.attempt || !row.eventId || request.actionVersion !== 1
      || purpose === "original_receipt" && projection === "original_result" && row.dispatchedAt === null)
      throw new ForbiddenException("CRM动作与原公共执行定位不一致");
    const mapping = await tx.$queryRaw<Array<{ ruleId: string }>>`SELECT "rule_id" AS "ruleId" FROM "crm_first_followup_rules"
      WHERE "tenant_id"=${request.actor.tenantId} AND "owner_id"=${request.actor.userId} AND "rule_id"=${request.ruleId} FOR UPDATE`;
    if (mapping.length !== 1) throw new ForbiddenException("CRM原模板不在委托人本人范围");
    const version = await readAutomationVersion(tx, request.actor.tenantId, row.ruleId, row.ruleVersion);
    if (version.definitionHash !== request.ruleHash || version.delegateUserId !== request.actor.userId)
      throw new ForbiddenException("CRM动作与原发布委托不一致");
    const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition)); crmFirstFollowUpConfig(definition);
    const original = await storedEvent(tx, request.actor.tenantId, row.eventId);
    await eventFields(tx, request.actor, original.event, purpose);
    return { row, ...original, definition, invocation: { ...request, event: original.event,
      input: automationActionInput(definition, original.event, actions) } satisfies AutomationActionInvocation };
  }
  async function effect(tx: Tx, tenantId: string, customerId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string; ownerId: string; eventId: string; actionKey: string; operationId: string;
      state: string; taskId: string | null; value: unknown }>>`SELECT id,"owner_id" AS "ownerId","event_id" AS "eventId","action_key" AS "actionKey",
        "operation_id" AS "operationId",state,"task_id" AS "taskId",value FROM "crm_first_followup_effects"
      WHERE "tenant_id"=${tenantId} AND "customer_id"=${customerId} FOR UPDATE`;
    if (!rows.length) return;
    const value = CrmFirstFollowUpEffectSchema.parse(parseAutomationJson(rows[0].value));
    if (rows.length !== 1 || value.customerId !== customerId || Object.entries(rows[0]).some(([key, entry]) => key !== "value" && value[key as keyof typeof value] !== entry)
      || value.operationId !== crmFirstFollowUpOperationId(value.actionKey) || (value.state === "task_created") !== (value.taskId !== null))
      throw new CrmError("state_conflict", "首次跟进去重凭据不一致");
    return value;
  }
  async function plan(tx: Tx, invocation: AutomationActionInvocation, purpose: AutomationObservationPurpose = "business") {
    const grant = active.get(tx);
    if (!grant || requestFingerprint(grant.request) !== requestFingerprint(Object.fromEntries(Object.entries(invocation)
      .filter(([key]) => key !== "event" && key !== "input")))) throw new ForbiddenException("CRM动作必须在原受信事务回调内");
    const original = await execution(tx, invocation, purpose);
    if (requestFingerprint(original.invocation) !== requestFingerprint(invocation)) throw new ForbiddenException("CRM动作参数不是原规则和事件绑定");
    const customer = await originalCustomer(tx, original.event, original.receiptReference), lease = await authority.delegate(tx, invocation.actor, purpose);
    const previous = await effect(tx, invocation.actor.tenantId, customer.id);
    if (previous && (previous.ownerId !== invocation.actor.userId || previous.eventId !== original.event.id))
      throw new ForbiddenException("原首次跟进凭据不属于当前客户创建事实");
    const command = CreateCrmCustomerTaskSchema.parse({ operationId: crmFirstFollowUpOperationId(invocation.actionKey), title: invocation.input.title,
      dueAt: new Date(Date.parse(customer.createdAt) + Number(invocation.input.delayHours) * 3_600_000).toISOString() });
    const facts = purpose === "business" && !previous ? await tx.$queryRaw<Array<{ pending: bigint | number; activity: bigint | number }>>`
      SELECT (SELECT COUNT(*)::int FROM "crm_customer_tasks" WHERE "tenant_id"=${invocation.actor.tenantId} AND "customer_id"=${customer.id} AND state='pending') AS pending,
        (SELECT COUNT(*)::int FROM "crm_manual_activities" WHERE "tenant_id"=${invocation.actor.tenantId} AND "object_type"='customer'
          AND "object_id"=${customer.id} AND revoked=FALSE) AS activity` : [{ pending: 0, activity: 0 }];
    if (facts.length !== 1 || [facts[0].pending, facts[0].activity].some(value => !Number.isSafeInteger(Number(value)) || Number(value) < 0))
      throw new CrmError("state_conflict", "客户首次跟进事实不完整");
    const state = Number(facts[0].pending) ? "existing_task" as const : Number(facts[0].activity) ? "existing_activity" as const : "task_created" as const;
    // markDispatched递增attempt，但不改变原动作意图；围栏本身由原Queue再次核定。
    const { attempt: _attempt, ...identity } = invocation;
    return { customer, command, previous, state, lease, hash: requestFingerprint([identity, customer.revision, lease.bindingSignature, previous ?? null, state, command]) };
  }
  function tasks(tx: Tx, invocation: AutomationActionInvocation, lease: Awaited<ReturnType<typeof authority.delegate>>) {
    const actor = principal(invocation.actor);
    return { actor, service: new CrmCustomerTaskService(createPostgresCrmCustomerTaskExecution({
      database: { $transaction: <Result>(work: (same: Tx) => Promise<Result>) => work(tx) }, audit: input.audit,
      authorize: async (same, request) => {
        const grant = active.get(same);
        if (same !== tx || !grant || request.principal !== actor || request.customerId !== invocation.event?.object.objectId
          || request.action !== (grant.purpose === "execute" ? "create" : "read")
          || request.purpose !== (grant.purpose === "execute" ? "business" : "original_receipt"))
          throw new ForbiddenException("自动化参加者只允许原客户待办创建或原结果读取");
        await lease.revalidate(); return { tenantId: actor.tenantId, userId: actor.subjectId, revalidate: lease.revalidate };
      }
    })) };
  }
  const participant: CoreAutomationActionParticipant<Tx> = { coreId: CRM_CORE_ID, actionId: "customer.first-follow-up", version: 1,
    withCurrentAuthority: (request, purpose, work) => input.database.$transaction(tx => withAutomationDelegate(tx, input.users, request.actor, async () => {
      const lease = await authority.delegate(tx, request.actor, purpose === "read_original_result" ? "original_receipt" : "business");
      active.set(tx, { request: structuredClone(request), purpose });
      try { const result = await work(tx); await lease.revalidate(); return result; } finally { active.delete(tx); }
    }), AUTOMATION_TRANSACTION_OPTIONS),
    async prepare(tx, invocation) {
      const planned = await plan(tx, invocation); await planned.lease.revalidate();
      return { state: "ready", preparationHash: planned.hash, approvalReference: null };
    },
    async execute(tx, invocation, prepared) {
      if (active.get(tx)?.purpose !== "execute") throw new ForbiddenException("首次跟进尚未进入原派发事务");
      const planned = await plan(tx, invocation);
      if (prepared.preparationHash !== planned.hash || prepared.approvalReference !== null) throw new CrmError("revision_conflict", "首次跟进准备依据已变化");
      if (planned.previous) return { state: "succeeded", reference: { type: "crm.first-followup-effect", id: planned.previous.id } };
      const original = tasks(tx, invocation, planned.lease);
      const receipt = planned.state === "task_created" ? await original.service.create(original.actor, planned.customer.id, planned.command) : undefined;
      const value = CrmFirstFollowUpEffectSchema.parse({ id: `effe${createHash("sha256").update(JSON.stringify([invocation.actor.tenantId, planned.customer.id, "first-follow-up"])).digest("hex").slice(0, 32)}`,
        customerId: planned.customer.id, ownerId: invocation.actor.userId, eventId: invocation.event!.id, actionKey: invocation.actionKey,
        operationId: planned.command.operationId, state: planned.state, taskId: receipt?.taskId ?? null, at: new Date().toISOString() });
      await tx.$executeRaw`INSERT INTO "crm_first_followup_effects" ("tenant_id","customer_id",id,"owner_id","event_id","action_key","operation_id",state,"task_id",value)
        VALUES (${invocation.actor.tenantId},${value.customerId},${value.id},${value.ownerId},${value.eventId},${value.actionKey},${value.operationId},${value.state},${value.taskId},CAST(${JSON.stringify(value)} AS JSONB))`;
      await input.audit.recordCoreBusinessReceipt(tx, { tenantId: invocation.actor.tenantId, userId: value.ownerId, coreId: CRM_CORE_ID,
        targetType: "crm-first-followup-effect", targetId: value.id, operationId: value.operationId, revision: 1,
        fingerprint: requestFingerprint(value), state: value.state });
      await planned.lease.revalidate(); return { state: "succeeded", reference: { type: "crm.first-followup-effect", id: value.id } };
    },
    async readOriginalResult(tx, invocation) {
      if (active.get(tx)?.purpose !== "read_original_result") throw new ForbiddenException("首次跟进恢复只能读原结果");
      const planned = await plan(tx, invocation, "original_receipt"), previous = planned.previous;
      if (!previous) return { state: "unknown", reference: null };
      if (previous.state === "task_created") {
        const original = tasks(tx, invocation, planned.lease), result = await original.service.receipt(original.actor, planned.customer.id, previous.operationId);
        if (result.status !== "recorded" || result.receipt.taskId !== previous.taskId || result.receipt.action !== "created" || result.receipt.revision !== 1)
          return { state: "unknown", reference: { type: "crm.first-followup-effect", id: previous.id } };
      }
      await planned.lease.revalidate(); return { state: "succeeded", reference: { type: "crm.first-followup-effect", id: previous.id } };
    }
  };
  const cores: AutomationCoreParticipants<Tx> = { events, actions, sources: [{ coreId: CRM_CORE_ID, authority: source }], participants: [participant],
    async assertDefinition(tx, user, definition) {
      crmFirstFollowUpConfig(definition);
      const lease = await authority.delegate(tx, { tenantId: user.tenantId, userId: user.id, audience: "operator" }, "business");
      await lease.revalidate();
    }, eventFields: (tx, actor, event, purpose) => eventFields(tx, actor, event, purpose).catch(denied),
    async assertExecution(tx, user, id, purpose) {
      const row = await readAutomationExecution(tx, user.tenantId, id);
      if (!row) throw new ForbiddenException("CRM原执行不可见");
      const version = await readAutomationVersion(tx, user.tenantId, row.ruleId, row.ruleVersion);
      await execution(tx, { actor: { tenantId: user.tenantId, userId: user.id, audience: "operator" }, actionKey: row.actionKey,
        executionId: row.id, ruleId: row.ruleId, ruleVersion: row.ruleVersion, ruleHash: version.definitionHash, actionVersion: 1, attempt: row.attempt }, purpose);
    }
  };
  const rules = new CrmAutomationRulesService({ ...input, authority, events, actions, ruleAccess: {
    assertDefinition: cores.assertDefinition,
    async assertExecution(tx, user, id) {
      const row = await readAutomationExecution(tx, user.tenantId, id);
      if (!row) throw new ForbiddenException("CRM原执行不可见");
      await cores.assertExecution(tx, user, id, row.dispatchedAt ? "original_receipt" : "business");
    }
  }, eventHandoffConfigured: Boolean(input.handoff) });
  const executions = new CrmAutomationExecutionService({ ...input, authority, events, actions,
    async observe(tx, actor, id) {
      const row = await readAutomationExecution(tx, actor.tenantId, id);
      if (!row) throw new CrmError("not_found", "当前CRM原执行不可读");
      // 元数据可读已排队/已停止的原实例；不因此授readOriginalResult或再次派发许可。
      try {
        const mapping = await tx.$queryRaw<Array<{ ruleId: string }>>`SELECT "rule_id" AS "ruleId" FROM "crm_first_followup_rules"
          WHERE "tenant_id"=${actor.tenantId} AND "owner_id"=${actor.subjectId} AND "rule_id"=${row.ruleId} FOR UPDATE`;
        if (mapping.length !== 1) throw new CrmError("not_found", "当前CRM原执行不可读");
        const version = await readAutomationVersion(tx, actor.tenantId, row.ruleId, row.ruleVersion);
        const original = await execution(tx, { actor: { tenantId: actor.tenantId, userId: actor.subjectId, audience: "operator" },
          actionKey: row.actionKey, executionId: id, ruleId: row.ruleId, ruleVersion: row.ruleVersion,
          ruleHash: version.definitionHash, actionVersion: 1, attempt: row.attempt }, "original_receipt", "metadata");
        const customer = await originalCustomer(tx, original.event, original.receiptReference);
        return { customerId: customer.id, customerName: customer.name };
      } catch (error) {
        // 全局读权已由执行门面先核；其他负责人/其他Core的对象定位不暴露存在与否。
        if (error instanceof ForbiddenException || error instanceof CrmError && ["denied", "not_found"].includes(error.code))
          throw new CrmError("not_found", "当前CRM原执行不可读");
        throw error;
      }
    }
  });
  const maintenance = createCrmMaintenanceAutomation({ ...input, eventHandoffConfigured: Boolean(input.handoff) }, {
    async read(tx, tenantId, eventId) {
      const original = await storedEvent(tx, tenantId, eventId); await originalCustomer(tx, original.event, original.receiptReference); return original.event;
    }
  }, clock);
  const combinedActions = registerCoreAutomationActions([{ manifest: input.manifest, contribution: { coreId: CRM_CORE_ID,
    implementationVersion: input.manifest.version, actions: [...actions.entries, ...maintenance.cores.actions.entries].map(entry => {
      const { coreId: _core, implementationVersion: _version, permissionCodes: _permissions, ...definition } = entry; return definition;
    }) } }]);
  // 同一个原客户创建权威确认首次跟进和维护动作组合；宿主不跨参加者猜测事件可授权哪些动作。
  const combined: AutomationCoreParticipants<Tx> = { ...cores, actions: combinedActions, participants: [...cores.participants, ...maintenance.cores.participants],
    assertDefinition: (tx, user, definition) => definition.action.kind === "core" && definition.action.id === "customer.maintenance.evaluate"
      ? maintenance.cores.assertDefinition(tx, user, definition) : cores.assertDefinition(tx, user, definition),
    async assertExecution(tx, user, id, purpose) {
      const row = await readAutomationExecution(tx, user.tenantId, id); if (!row) throw new ForbiddenException("CRM原执行不可读");
      const version = await readAutomationVersion(tx, user.tenantId, row.ruleId, row.ruleVersion), definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
      return definition.action.kind === "core" && definition.action.id === "customer.maintenance.evaluate"
        ? maintenance.cores.assertExecution(tx, user, id, purpose) : cores.assertExecution(tx, user, id, purpose);
    }
  };
  return { cores: combined, rules, executions, created, maintenance: maintenance.service,
    eventRetention: { id: "crm.first-followup", async retain(tx: Tx, tenantId: string, eventId: string) {
      if (await maintenance.eventRetention.retain(tx, tenantId, eventId)) return true;
      if ((await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_first_followup_effects" WHERE "tenant_id"=${tenantId} AND "event_id"=${eventId} LIMIT 1`).length) return true;
      return Boolean((await crmPlatformData(tx).readPlatformFact3<Array<{ id: string }>>([tenantId, eventId])).length);
    } },
    executionRetention: { id: "crm.first-followup", async retain(tx: Tx, tenantId: string, executionId: string) {
      if (await maintenance.executionRetention.retain(tx, tenantId, executionId)) return true;
      const row = await readAutomationExecution(tx, tenantId, executionId);
      if ((await tx.$queryRaw<Array<{ id: string }>>`SELECT "operation_id" AS id FROM "crm_automation_execution_operations"
        WHERE "tenant_id"=${tenantId} AND "execution_id"=${executionId} LIMIT 1`).length) return true;
      return Boolean(row && (await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_first_followup_effects"
        WHERE "tenant_id"=${tenantId} AND "action_key"=${row.actionKey} LIMIT 1`).length);
    } }
  };
}
