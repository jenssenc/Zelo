import { crmPlatformData } from "./platform-data-port";
/** 分群是原公共Worker的一个CRM动作；原执行围栏、版本和同事务委托缺一即拒绝，不另建队列。 */
import { ForbiddenException } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { registerCoreEvents } from "@rental-os/core-contracts/events";
import type { AutomationAuthorityRequest, AutomationActionInvocation, AutomationObservationPurpose, CoreAutomationActionParticipant } from "@rental-os/core-contracts/automation";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { withAutomationDelegate, readAutomationExecution, readAutomationVersion, parseAutomationJson, automationActionInput,
  previewAutomationSchedule, AUTOMATION_TRANSACTION_OPTIONS, type AutomationCoreParticipants, type StoredAutomationRule } from "@rental-os/platform-server/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CrmError } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmSegments } from "./segment-postgres";
import { createCrmSegmentAuthority } from "./segment-platform";
import { readCrmSegmentMatches } from "./segment-evaluation";
import { createCrmSegmentAutomationActions, crmSegmentAutomationConfig, crmSegmentAutomationDefinition } from "./segment-automation-definition";
import { CrmSegmentService, type CrmSegmentInputDependencies } from "./segment-service";

export function createCrmSegmentAutomation<Tx extends PlatformCoreTransaction>(input: CrmSegmentInputDependencies<Tx>, clock: () => Date = () => new Date()) {
  const authority = createCrmSegmentAuthority(input), actions = createCrmSegmentAutomationActions(input.manifest), events = registerCoreEvents([]);
  const actor = (request: AutomationAuthorityRequest): CorePrincipal => ({ tenantId: request.actor.tenantId, subjectId: request.actor.userId, audience: "operator" });
  const store = (tx: Tx, request: AutomationAuthorityRequest) => new PostgresCrmSegments(tx, request.actor.tenantId, request.actor.userId);
  const now = () => { const value = clock(); if (!Number.isFinite(value.getTime())) throw new CrmError("state_conflict", "分群执行时钟不可核定"); return value; };
  async function locate(tx: Tx, request: AutomationAuthorityRequest, purpose: AutomationObservationPurpose) {
    const row = await readAutomationExecution(tx, request.actor.tenantId, request.executionId, true);
    if (request.actor.audience !== "operator" || !row || row.ruleId !== request.ruleId || row.ruleVersion !== request.ruleVersion
      || row.actionKey !== request.actionKey || row.attempt !== request.attempt || request.actionVersion !== 1 || row.eventId !== null || !row.scheduledFor)
      throw new ForbiddenException("分群动作不属于原公共定时执行");
    const version = await readAutomationVersion(tx, request.actor.tenantId, row.ruleId, row.ruleVersion), definition = parseAutomationJson(version.definition);
    const config = crmSegmentAutomationConfig(definition), repository = store(tx, request), segment = await repository.read(config.segmentId);
    if (!segment) throw new ForbiddenException("原分群不在当前本人范围");
    const publication = await repository.version(segment.id, config.version), scheduledFor = row.scheduledFor.toISOString();
    const expected = crmSegmentAutomationDefinition({ name: publication.definition.name, segmentId: segment.id, version: publication.version,
      definitionHash: publication.definitionHash, schedule: publication.schedule });
    const triggerKey = requestFingerprint({ schedule: scheduledFor, request: "original" });
    const actionKey = `automation:${requestFingerprint({ tenantId: request.actor.tenantId, ruleId: request.ruleId, version: request.ruleVersion, trigger: triggerKey })}`;
    if (publication.ruleId !== request.ruleId || publication.ruleVersion !== request.ruleVersion || publication.ruleHash !== request.ruleHash
      || version.delegateUserId !== request.actor.userId || version.definitionHash !== request.ruleHash || requestFingerprint(definition) !== requestFingerprint(expected)
      || row.triggerKey !== triggerKey || actionKey !== request.actionKey || config.definitionHash !== publication.definitionHash
      || previewAutomationSchedule(publication.schedule, new Date(row.scheduledFor.getTime() - 1).toISOString(), scheduledFor, 1).occurrences[0]?.at !== scheduledFor)
      throw new ForbiddenException("分群输入、原期间或不可变发布来源不一致");
    if (purpose === "business") {
      const [actual] = await crmPlatformData(tx).readAutomationRule2<StoredAutomationRule[]>([request.actor.tenantId, request.ruleId]);
      if (!actual || actual.createdBy !== request.actor.userId || !Boolean(actual.enabled) || actual.revision !== segment.ruleRevision
        || actual.publishedVersion !== request.ruleVersion || requestFingerprint(parseAutomationJson(actual.draft)) !== request.ruleHash
        || segment.state !== "active" || requestFingerprint(segment.publication) !== requestFingerprint(publication) || segment.definitionHash !== publication.definitionHash)
        throw new ForbiddenException("原分群已停用或发布依据变化");
      const at = now(); if (at.getTime() < row.scheduledFor.getTime() || at.getTime() >= row.scheduledFor.getTime() + 60000)
        throw new CrmError("state_conflict", "原分群分钟已过期，不补算积压期间");
    }
    const invocation = { ...request, event: null, input: automationActionInput(expected, null, actions) } satisfies AutomationActionInvocation;
    const operationId = `se${requestFingerprint(["crm.segment.evaluate", request.actionKey]).slice(0, 32)}`;
    const fingerprint = requestFingerprint([request.actor.tenantId, request.actor.userId, "crm.segment.evaluate", request.actionKey, publication, scheduledFor]);
    return { row, repository, segment, publication, invocation, operationId, fingerprint };
  }
  type Lease = Awaited<ReturnType<typeof authority.delegate>>;
  const active = new WeakMap<Tx, { request: AutomationAuthorityRequest; purpose: "prepare" | "execute" | "read_original_result"; lease: Lease }>();
  async function plan(tx: Tx, invocation: AutomationActionInvocation, purpose: AutomationObservationPurpose) {
    const proof = active.get(tx), { event: _event, input: _input, ...request } = invocation;
    if (!proof || requestFingerprint(request) !== requestFingerprint(proof.request)
      || (proof.purpose === "read_original_result") !== (purpose === "original_receipt")) throw new ForbiddenException("分群只在原公共执行事务内消费");
    const original = await locate(tx, request, purpose);
    if (requestFingerprint(original.invocation) !== requestFingerprint(invocation)) throw new ForbiddenException("分群动作参数不是原规则");
    const { attempt: _attempt, ...identity } = request;
    const hash = requestFingerprint([identity, original.publication, proof.lease.signature]);
    await proof.lease.revalidate(); return { ...original, proof, hash };
  }
  const participant: CoreAutomationActionParticipant<Tx> = { coreId: CRM_CORE_ID, actionId: "customer.segment.evaluate", version: 1,
    withCurrentAuthority: (request, purpose, work) => input.database.$transaction(tx => withAutomationDelegate(tx, input.users, request.actor, async () => {
      const observation = purpose === "read_original_result" ? "original_receipt" : "business";
      const base = await authority.delegate(tx, request.actor, observation);
      await new PostgresCrmRepository(tx, request.actor.tenantId, async () => { throw Error("Segment cannot modify settings"); }).lockSettings();
      const original = await locate(tx, request, observation), lease = await authority.delegate(tx, request.actor, observation, original.publication.definition.criteria);
      active.set(tx, { request: structuredClone(request), purpose, lease });
      try { const result = await work(tx); await locate(tx, request, observation); await lease.revalidate(); await base.revalidate(); return result; }
      finally { active.delete(tx); }
    }), AUTOMATION_TRANSACTION_OPTIONS),
    async prepare(tx, invocation) {
      // 公共Engine在派发围栏提交后、原动作事务内再次调用prepare，必须支持这次当前事实复验。
      if (!["prepare", "execute"].includes(active.get(tx)?.purpose ?? "")) throw new ForbiddenException("分群尚未进入原准备或执行复验回调");
      const original = await plan(tx, invocation, "business");
      await readCrmSegmentMatches(tx, invocation.actor.tenantId, invocation.actor.userId, original.publication.definition, now());
      await original.proof.lease.revalidate(); return { state: "ready", preparationHash: original.hash, approvalReference: null };
    },
    async execute(tx, invocation, prepared) {
      if (active.get(tx)?.purpose !== "execute") throw new ForbiddenException("分群尚未进入原派发事务");
      const original = await plan(tx, invocation, "business");
      if (prepared.preparationHash !== original.hash || prepared.approvalReference !== null || original.row.dispatchedAt === null
        || original.row.preparationHash !== original.hash || original.row.approvalReference !== null)
        throw new CrmError("revision_conflict", "原分群准备或公共派发围栏不一致");
      const existing = await original.repository.evaluation(invocation.actionKey, original.fingerprint);
      if (existing) return { state: "succeeded", reference: { type: "crm.segment-evaluation", id: existing.id } };
      const at = now(), matches = await readCrmSegmentMatches(tx, invocation.actor.tenantId, invocation.actor.userId, original.publication.definition, at);
      const result = await original.repository.evaluate({ id: original.operationId, operationId: original.operationId, segmentId: original.segment.id,
        version: original.publication.version, ownerId: invocation.actor.userId, actionKey: invocation.actionKey, executionId: invocation.executionId,
        observedAt: at.toISOString() }, original.fingerprint, matches);
      await input.audit.recordCoreBusinessReceipt(tx, { tenantId: invocation.actor.tenantId, userId: invocation.actor.userId, coreId: CRM_CORE_ID,
        targetType: "crm-customer-segment", targetId: original.segment.id, operationId: result.operationId,
        revision: original.segment.revision, fingerprint: original.fingerprint, state: "evaluated" });
      await original.proof.lease.revalidate(); return { state: "succeeded", reference: { type: "crm.segment-evaluation", id: result.id } };
    },
    async readOriginalResult(tx, invocation) {
      const original = await plan(tx, invocation, "original_receipt"), result = await original.repository.evaluation(invocation.actionKey, original.fingerprint);
      await original.proof.lease.revalidate(); return result ? { state: "succeeded", reference: { type: "crm.segment-evaluation", id: result.id } }
        : { state: "unknown", reference: null };
    }
  };
  const cores: AutomationCoreParticipants<Tx> = { events, actions, sources: [], participants: [participant],
    async eventFields() { throw new ForbiddenException("维护分群只消费原定时时点"); },
    async assertDefinition(tx, user, definition) {
      const config = crmSegmentAutomationConfig(definition), principal: CorePrincipal = { tenantId: user.tenantId, subjectId: user.id, audience: "operator" };
      const base = await authority.human(tx, principal, "read");
      await new PostgresCrmRepository(tx, user.tenantId, async () => { throw Error("Segment read only"); }).lockSettings();
      const segment = await new PostgresCrmSegments(tx, user.tenantId, user.id).read(config.segmentId);
      if (!segment?.publication || requestFingerprint(definition) !== segment.publication.ruleHash)
        throw new ForbiddenException("维护分群通过本Core的固定发布入口管理");
      const lease = await authority.human(tx, principal, "read", "business", segment.publication.definition.criteria);
      await lease.revalidate(); await base.revalidate();
    },
    async assertExecution(tx, user, id, purpose) {
      const base = await authority.human(tx, { tenantId: user.tenantId, subjectId: user.id, audience: "operator" }, "read", purpose);
      const row = await readAutomationExecution(tx, user.tenantId, id); if (!row) throw new ForbiddenException("原分群执行不可读");
      const version = await readAutomationVersion(tx, user.tenantId, row.ruleId, row.ruleVersion);
      const request: AutomationAuthorityRequest = { actor: { tenantId: user.tenantId, userId: user.id, audience: "operator" }, actionKey: row.actionKey,
        executionId: id, ruleId: row.ruleId, ruleVersion: row.ruleVersion, ruleHash: version.definitionHash, actionVersion: 1, attempt: row.attempt };
      const original = await locate(tx, request, purpose), lease = await authority.human(tx, actor(request), "read", purpose, original.publication.definition.criteria);
      await lease.revalidate(); await base.revalidate();
    }
  };
  return { cores, service: new CrmSegmentService(input, clock), executionRetention: { id: "crm.customer-segment",
    async retain(tx: Tx, tenantId: string, executionId: string) {
      return Boolean((await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_customer_segment_evaluations"
        WHERE "tenant_id"=${tenantId} AND (value #>> '{executionId}')=${executionId} LIMIT 1`).length);
    } } };
}
