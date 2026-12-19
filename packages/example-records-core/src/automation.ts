/** records正式事件/归档动作适配。原收据确认事实，BusinessComponentsService保留对象/字段版本与唯一动作权威。
 * 只由静态宿主装配；后台委托沿原当前身份和Core准入，不伪造浏览器会话、不读模型、不登记任意代码。 */
import { createHash } from "node:crypto";
import { ForbiddenException } from "@nestjs/common";
import { isCoreVersionSupported, type CoreManifest, type CorePrincipal } from "@rental-os/core-contracts";
import { registerCoreEvents, CORE_EVENT_FORMAT, CoreEventEnvelopeSchema, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { registerCoreAutomationActions, AutomationRuleDefinitionSchema, type AutomationActionInvocation, type AutomationActor,
  type CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import { ActionInputSchema, BusinessComponentsError } from "@rental-os/core-contracts/business-components";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { BusinessComponentsService, PostgresBusinessStateStore, businessDigest,
  type BusinessTransaction } from "@rental-os/platform-server/business-components";
import { AUTOMATION_TRANSACTION_OPTIONS, automationActionInput, parseAutomationJson, readAutomationEventEnvelope, readAutomationExecution, readAutomationVersion, withAutomationDelegate,
  type AutomationCoreParticipants, type AutomationDatabase, type AutomationEventHandoff,
  type AutomationIdentityReader, type AutomationIdentityTransaction } from "@rental-os/platform-server/automation";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { CORE_ID, CORE_VERSION, DATA_READABLE } from "./contracts";
import { RECORD_OBJECT } from "./business-definition";
import { ItemPostgresRepository, type SqlTransaction } from "./postgres";
import type { StoredReceipt } from "./service";

/** 原Core操作键上限36；此同源确定映射在准备/执行/恢复中始终相同，不是失败后换键重发。 */
export const recordsAutomationOperationId = (actionKey: string) => `auto${createHash("sha256").update(`records-automation:${actionKey}`).digest("hex").slice(0, 32)}`;
const actorPrincipal = (actor: AutomationActor): CorePrincipal => ({ tenantId: actor.tenantId, subjectId: actor.userId, audience: "operator" });
type Transaction = AutomationIdentityTransaction & PlatformCoreTransaction & SqlTransaction;

export function createRecordsAutomation<Tx extends Transaction>(input: {
  database: AutomationDatabase<Tx>; identities: AutomationIdentityReader<Tx>; access: PlatformCoreAccess<Tx>;
  business: BusinessComponentsService<Tx>; manifest: CoreManifest;
  /** 平台自动化事件只读窄端口；L2/L3 分库宿主可注入远端桥接实现，避免 Core 事务直查平台 automation_events。 */
  readEvent?: (tx: Tx, tenantId: string, eventId: string) => Promise<CoreEventEnvelope | null>;
}) {
  const readEvent = input.readEvent ?? (async (tx: Tx, tenantId: string, eventId: string) => {
    const raw = await readAutomationEventEnvelope<CoreEventEnvelope>(tx, tenantId, eventId);
    return raw ? CoreEventEnvelopeSchema.parse(raw) : null;
  });
  const events = registerCoreEvents([{ manifest: input.manifest, contribution: { coreId: CORE_ID, implementationVersion: CORE_VERSION,
    events: [{ type: "record.changed", version: 1, objectType: "record", title: "记录已提交", ordering: "object_sequence",
      readPermissions: [{ resource: "item", action: "read" }], fields: [
        { id: "recordId", type: "text", maxLength: 36, required: true, nullable: false },
        { id: "revision", type: "number", required: true, nullable: false }] }] } }]);
  const actions = registerCoreAutomationActions([{ manifest: input.manifest, contribution: { coreId: CORE_ID, implementationVersion: CORE_VERSION,
    actions: [{ id: "record.archive", version: 1, title: "归档本人记录", approval: "not_required", retry: "never",
      permissions: [{ resource: "item", action: "read" }, { resource: "item", action: "archive" }], input: [
        { id: "recordId", type: "text", maxLength: 36, required: true, nullable: false },
        { id: "revision", type: "number", required: true, nullable: false },
        { id: "definitionRevision", type: "number", required: true, nullable: false }
      ] }] } }]);
  const active = new WeakMap<Tx, AutomationActionInvocation>();
  const repository = (tx: Tx, tenantId: string) => new ItemPostgresRepository(tx, tenantId, async () => { throw new Error("records_receipt_read_only"); });
  const context = <T>(tx: Tx, actor: AutomationActor, purpose: "business" | "original_receipt",
    work: (value: BusinessTransaction<Tx>) => Promise<T>) => withAutomationDelegate(tx, input.identities, actor, async user => {
      const check = async () => {
        if (!hasEffectivePermission(user.permissions, RECORD_OBJECT.permissions.read)) throw new ForbiddenException("当前记录读取权已失效");
        if (purpose === "business") {
          await input.access.requireMember(tx, user, CORE_ID); await input.access.requireBusinessAdmission(tx, CORE_ID);
        }
        const binding = await input.access.binding(tx, { tenantId: actor.tenantId, coreId: CORE_ID });
        if (!binding || !isCoreVersionSupported(binding.dataVersion, DATA_READABLE)) throw new ForbiddenException("原记录绑定不可读");
      };
      await check();
      const store = new PostgresBusinessStateStore(tx, CORE_ID, user.tenantId, RECORD_OBJECT.id, user.id);
      await store.lock();
      const allows = (permission: string) => hasEffectivePermission(user.permissions, permission);
      const value = await work({ native: tx, store, access: { tenantId: user.tenantId, userId: user.id, user, allows,
        require(permission) { if (!allows(permission)) throw new ForbiddenException("当前记录字段或动作权限已失效"); } } });
      await check(); return value;
    }).catch(error => {
      if (error instanceof BusinessComponentsError && ["denied", "not_found"].includes(error.code))
        throw new ForbiddenException("当前记录或字段不可见");
      throw error;
    });
  // 同Tx调用原服务；run只加入已受权事务，绝不另开根事务或调用低层apply绕过字段/扩展版本。
  const joinedService = (tx: Tx, actor: AutomationActor): BusinessComponentsService<Tx> => new BusinessComponentsService<Tx>({
    run: (principal, object, purpose, work) => {
      if (principal.tenantId !== actor.tenantId || principal.subjectId !== actor.userId || principal.audience !== "operator"
        || object.coreId !== CORE_ID || object.id !== RECORD_OBJECT.id) throw new ForbiddenException("原记录主体不一致");
      return context(tx, actor, purpose, work);
    },
    join: (native, principal, object, purpose, work) => {
      if (native !== tx) throw new ForbiddenException("记录动作不能切换事务");
      return joinedService(tx, actor).execution.run(principal, object, purpose, work);
    }
  }, input.business.port);

  async function envelope(tx: Tx, receipt: StoredReceipt): Promise<CoreEventEnvelope> {
    const id = `records:${createHash("sha256").update(receipt.operationId).digest("hex")}`, invocation = active.get(tx);
    const loaded = await readEvent(tx, receipt.item.tenantId, id);
    const previous = loaded ? CoreEventEnvelopeSchema.parse(loaded) : undefined;
    if (previous && previous.tenantId !== receipt.item.tenantId) throw new ForbiddenException("原事件租户与当前记录不一致");
    const cause = invocation?.event;
    return { format: CORE_EVENT_FORMAT, id, tenantId: receipt.item.tenantId, coreId: CORE_ID, coreVersion: CORE_VERSION,
      type: "record.changed", version: 1, object: { tenantId: receipt.item.tenantId, coreId: CORE_ID, objectType: "record",
        objectId: receipt.item.id, revision: String(receipt.item.revision), sequence: receipt.item.revision },
      occurredAt: new Date(receipt.item.updatedAt).toISOString(), rootEventId: cause?.rootEventId ?? previous?.rootEventId ?? id,
      causeEventId: cause?.id ?? previous?.causeEventId ?? null, depth: cause ? cause.depth + 1 : previous?.depth ?? 0,
      payload: { recordId: receipt.item.id, revision: receipt.item.revision } };
  }
  const source = { async confirm(tx: Tx, event: CoreEventEnvelope, reference: string | null) {
    const receipt = reference === null ? undefined : await repository(tx, event.tenantId).receipt(reference);
    if (!receipt || requestFingerprint(await envelope(tx, receipt)) !== requestFingerprint(event))
      throw new Error("records_event_original_receipt_mismatch");
  } };
  async function prepared(tx: Tx, invocation: AutomationActionInvocation) {
    const service = joinedService(tx, invocation.actor);
    const definition = await service.describe(actorPrincipal(invocation.actor));
    const record = await service.get(actorPrincipal(invocation.actor), String(invocation.input.recordId));
    const command = ActionInputSchema.parse({ operationId: recordsAutomationOperationId(invocation.actionKey), actionId: "archive",
      objectId: invocation.input.recordId, expectedRevision: invocation.input.revision, definitionRevision: invocation.input.definitionRevision,
      extensionRevision: record.extensionRevision, values: {} });
    return context(tx, invocation.actor, "business", async current => {
      await service.validateAction(current, command);
      const facts = await service.port.inspect(tx, current.access, command);
      return { command: { ...command, expectedFacts: facts.facts }, hash: businessDigest({ command, facts: facts.facts,
        definitionRevision: definition.definitionRevision, ruleHash: invocation.ruleHash }) };
    });
  }
  const participant: CoreAutomationActionParticipant<Tx> = { coreId: CORE_ID, actionId: "record.archive", version: 1,
    withCurrentAuthority: (invocation, purpose, work) => input.database.$transaction(tx => context(tx, invocation.actor,
      purpose === "read_original_result" ? "original_receipt" : "business", () => work(tx)), AUTOMATION_TRANSACTION_OPTIONS),
    async prepare(tx, invocation) {
      try { return { state: "ready", preparationHash: (await prepared(tx, invocation)).hash, approvalReference: null }; }
      catch (error) {
        if (error instanceof BusinessComponentsError || error instanceof ForbiddenException) return { state: "rejected", code: "records_original_precondition" };
        throw error;
      }
    },
    async execute(tx, invocation, preparation) {
      const current = await prepared(tx, invocation);
      if (current.hash !== preparation.preparationHash || preparation.approvalReference !== null) throw new Error("records_preparation_changed");
      active.set(tx, invocation);
      try {
        const receipt = await joinedService(tx, invocation.actor).execute(actorPrincipal(invocation.actor), current.command);
        return { state: "succeeded", reference: { type: "example-records.operation", id: receipt.operationId } };
      } finally { active.delete(tx); }
    },
    async readOriginalResult(tx, invocation) {
      const receipt = await joinedService(tx, invocation.actor).receipt(actorPrincipal(invocation.actor), recordsAutomationOperationId(invocation.actionKey));
      return receipt.status === "recorded" ? { state: "succeeded", reference: { type: "example-records.operation", id: receipt.operationId } }
        : { state: "unknown", reference: null };
    }
  };
  const eventFields: AutomationCoreParticipants<Tx>["eventFields"] = (tx, actor, event, purpose = "business") => context(tx, actor, purpose, async current => {
    if (event.coreId !== CORE_ID || event.object.objectType !== RECORD_OBJECT.id || event.tenantId !== actor.tenantId)
      throw new ForbiddenException("当前记录事件不可见");
    await input.business.port.get(tx, current.access, event.object.objectId);
    // 不释放标题/描述/扩展值；最少版本字段也须先通过当前对象与正式字段定义观察。
    await input.business.definition(current); return ["recordId", "revision"];
  });
  const cores: AutomationCoreParticipants<Tx> = { events, actions, sources: [{ coreId: CORE_ID, authority: source }], participants: [participant],
    async assertDefinition(tx, user, definition) {
      await context(tx, { tenantId: user.tenantId, userId: user.id, audience: "operator" }, "business", async current => {
        await input.business.definition(current);
        if (definition.action.kind === "core") current.access.require(`${CORE_ID}:item:archive`);
      });
    }, eventFields,
    async assertExecution(tx, user, id, purpose = "business") {
      const actor: AutomationActor = { tenantId: user.tenantId, userId: user.id, audience: "operator" };
      const execution = await readAutomationExecution(tx, actor.tenantId, id);
      if (!execution || purpose !== (execution.dispatchedAt ? "original_receipt" : "business"))
        throw new ForbiddenException("记录执行或观察用途不符");
      const version = await readAutomationVersion(tx, actor.tenantId, execution.ruleId, execution.ruleVersion);
      // 原动作收据归原操作者；管理权不扩展成查看别人的结果权。
      if (version.delegateUserId !== actor.userId) throw new ForbiddenException("仅原委托人可读该记录执行");
      let event: CoreEventEnvelope | null = null;
      if (execution.eventId) {
        const loaded = await readEvent(tx, actor.tenantId, execution.eventId);
        if (!loaded) throw new ForbiddenException("原事件缺失");
        event = CoreEventEnvelopeSchema.parse(loaded);
        if (event.tenantId !== actor.tenantId) throw new ForbiddenException("原事件不属于当前租户");
        await eventFields(tx, actor, event, purpose);
      }
      const rule = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition));
      if (rule.action.kind === "core") {
        const values = automationActionInput(rule, event, actions);
        await context(tx, actor, purpose, async current => {
          await input.business.port.get(tx, current.access, String(values.recordId));
          await input.business.definition(current);
        });
      }
    }
  };
  return { cores, async afterAudit(tx: Tx, reference: { tenantId: string; operationId: string }, handoff: AutomationEventHandoff<Tx>) {
    const receipt = await repository(tx, reference.tenantId).receipt(reference.operationId);
    if (!receipt) throw new Error("records_committed_receipt_missing");
    await handoff.append(tx, await envelope(tx, receipt), receipt.operationId);
  } };
}
