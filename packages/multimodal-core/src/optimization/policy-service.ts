/** 有限政策的人工治理与自动动作原事务参加者；没有独立队列、身份、执行器或操作账。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { optimizationHash } from "./observe";
import { ActivatePolicy, PolicyCommand, PolicyEvaluation, PolicyFacts, PolicyLocator, PolicyQuery, PolicyReceiptSchema, PolicySchema, PolicySimulation, PolicyStatus, PolicyUsage,
  PolicyUsageCommand, PolicyPauseImpact, PolicyPausePending, SavePolicy, SimulatePolicy, type CarrierPolicy, type PolicyPermission, type PolicyReceipt } from "./policy-contracts";
import type { CarrierPolicyDependencies, PolicyContext, PolicyExecution, PolicyExecutionIdentity, PolicyOriginalOutcome } from "./policy-ports";
import { effectivePolicyState, emptyPolicyUsage, evaluatePolicy, selectUniquePolicy, validatePolicyDefinition } from "./policy-rules";
import { PolicyInterventions, type PolicyCandidate, type PolicyManualOutcome } from "./policy-interventions";

/** 原政策动作的字段顺序与SHA依据保持，暂停观察不能改写原命令。 */
export function policyOperationFingerprint(principal: CorePrincipal, enterpriseId: string, action: PolicyReceipt["action"], id: string | null, input: unknown) {
  return optimizationHash([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, action, id, input]);
}
const deny = (message: string): never => { throw new MultimodalError("denied", message); };
export class MultimodalCarrierPolicyService {
  readonly interventions = new PolicyInterventions(this);
  constructor(readonly execution: PolicyExecution, readonly dependencies: CarrierPolicyDependencies, readonly clock: () => Date = () => new Date()) {}
  async authorizeIn(context: PolicyContext, enterpriseId: string, permission: PolicyPermission, write = false, newBusiness = false) {
    const { principal, access, store } = context;
    if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || principal.audience !== "operator" || !access.policyPermissions.includes(permission)) deny("当前身份缺少企业政策权限");
    const enterprise = await store.find(enterpriseId);
    if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见");
    if (write && access.supervisionRead) deny("监管身份不能管理企业经营政策");
    const scope = access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId
      || access.dataScope === "organization" && access.organizationId !== null && enterprise.organizationId === access.organizationId;
    const member = (await store.members(enterpriseId)).find(item => item.userId === access.userId && item.active);
    if (!scope || !member || write && !["administrator", "dispatch", "operations"].includes(member.role)) deny("当前企业成员或数据范围不允许办理政策");
    if (write && !["active", "suspended"].includes(enterprise.state) || newBusiness && enterprise.state !== "active") planConflict("当前企业不能承接新自动业务");
    return enterprise;
  }
  async assertReadIn(context: PolicyContext, policy: CarrierPolicy) {
    if (policy.tenantId !== context.access.tenantId) deny("政策不属于当前租户");
    await this.authorizeIn(context, policy.enterpriseId, "optimization:policy-read");
  }
  private async policyIn(context: PolicyContext, enterpriseId: string, id: string) {
    const value = await context.store.carrierPolicies.get(id);
    if (!value || value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原政策不存在或不可见");
    await this.assertReadIn(context, value); return value;
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: PolicyContext) => Promise<Result>) {
    return this.execution.run({ principal, permission: "optimization:policy-read", purpose: "business" }, async (store, access) => {
      const context = { principal, store, access }; await this.authorizeIn(context, enterpriseId, "optimization:policy-read"); return work(context);
    });
  }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = PolicyQuery.parse(input); return this.read(principal, enterpriseId, async context => {
      const result = await context.store.carrierPolicies.page(enterpriseId, query); for (const value of result.rows) await this.assertReadIn(context, value); return result;
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.read(principal, enterpriseId, async context => {
      const policy = await this.policyIn(context, enterpriseId, id), simulation = policy.lastSimulationId ? await context.store.carrierPolicies.simulation(policy.lastSimulationId) : null;
      const usage = await context.store.carrierPolicies.usages(id); let detailsAccess: "available" | "not_connected" | "restricted" = this.dependencies.sources ? "available" : "not_connected";
      if (this.dependencies.sources) try {
        for (const item of simulation?.samples ?? []) await this.dependencies.sources.assertReadIn(context, enterpriseId, item.locator);
        for (const item of usage) await this.dependencies.sources.assertReadIn(context, enterpriseId, { action: item.action, object: item.object, eventId: item.eventId });
      } catch (error) { if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; detailsAccess = "restricted"; }
      return PolicyStatus.parse({ policy, effectiveState: effectivePolicyState(policy, this.clock()), detailsAccess,
        simulation: detailsAccess === "available" ? simulation : null, usage: detailsAccess === "available" ? usage : null,
        automation: this.dependencies.authority && this.dependencies.sources && this.dependencies.actions?.[policy.definition.hosting.system] ? "available" : "not_connected" });
    });
  }
  async assertReceipt(context: PolicyContext, receipt: PolicyReceipt) {
    const policy = await this.policyIn(context, receipt.enterpriseId, receipt.policyId), version = await context.store.carrierPolicies.version(receipt.policyId, receipt.revision);
    if (receipt.tenantId !== context.access.tenantId || !version || version.tenantId !== policy.tenantId || version.enterpriseId !== policy.enterpriseId || version.state !== receipt.state) planConflict("原政策收据缺少准确版本");
    if (receipt.simulationId) {
      const simulation = await context.store.carrierPolicies.simulation(receipt.simulationId);
      if (!simulation || simulation.tenantId !== receipt.tenantId || simulation.policyId !== receipt.policyId || simulation.enterpriseId !== receipt.enterpriseId) planConflict("原政策收据缺少本次模拟");
    }
    const usageAction = ["reconcile_usage", "acknowledge_usage"].includes(receipt.action);
    if (usageAction !== Boolean(receipt.usage)) planConflict("原政策收据缺少对应的占额核对结果");
    if (receipt.usage) {
      const usage = await context.store.carrierPolicies.usageVersion(receipt.usage.id, receipt.usage.revision);
      if (!usage || usage.tenantId !== receipt.tenantId || usage.enterpriseId !== receipt.enterpriseId || usage.policyId !== receipt.policyId
        || usage.operationId !== receipt.usage.originalOperationId || usage.state !== receipt.usage.state) planConflict("原核对收据缺少准确占额版本");
      if (!this.dependencies.sources) planConflict("原业务读取权威未接入，不能释放核对收据");
      await this.dependencies.sources.assertReadIn(context, receipt.enterpriseId, { action: usage.action, object: usage.object, eventId: usage.eventId });
    }
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: PolicyPermission, action: PolicyReceipt["action"], id: string | null,
    input: Input, work: (context: PolicyContext) => Promise<{ policy: CarrierPolicy; simulationId?: string; usage?: PolicyUsage }>) {
    const fingerprint = policyOperationFingerprint(principal, enterpriseId, action, id, input),
      startsNewBusiness = ["save_policy", "submit_policy", "enable_policy", "resume_policy"].includes(action);
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness }, async (store, access) => {
      const context = { principal, store, access }; await this.authorizeIn(context, enterpriseId, permission, true, startsNewBusiness);
      const previous = await store.carrierPolicies.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        await this.assertReceipt(context, previous.receipt); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return PolicyReceiptSchema.parse(receipt);
      }
      const result = await work(context), receipt = PolicyReceiptSchema.parse({ operationId: input.operationId, tenantId: access.tenantId, enterpriseId, action,
        policyId: result.policy.id, revision: result.policy.revision, state: result.policy.state, simulationId: result.simulationId ?? null,
        ...(result.usage ? { usage: { id: result.usage.id, revision: result.usage.revision, originalOperationId: result.usage.operationId, state: result.usage.state } } : {}) });
      await store.carrierPolicies.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SavePolicy.parse(input), definition = validatePolicyDefinition(command.definition);
    return this.change(principal, enterpriseId, "optimization:policy-manage", "save_policy", command.id ?? null, command, async context => {
      const previous = command.id ? await this.policyIn(context, enterpriseId, command.id) : undefined;
      if (previous) { expectPlanRevision(previous, command.expectedRevision); if (!["draft", "paused", "expired"].includes(effectivePolicyState(previous, this.clock()))) planConflict("只可编辑草稿或已停止的新版本，不能覆盖运行中的政策"); }
      else if (command.expectedRevision !== 0) planConflict("新政策必须从修订0开始");
      if (previous && (previous.definition.quantityUnit !== definition.quantityUnit || previous.definition.periods.some((period, index) =>
        !definition.periods[index] || optimizationHash(period) !== optimizationHash(definition.periods[index])))
        && (await context.store.carrierPolicies.usages(previous.id)).some(item => item.state !== "not_submitted")) planConflict("有原累计事实的政策不能换计量单位或改旧周期清零；新周期只能在原序列后追加");
      const now = this.clock().toISOString(), policy = PolicySchema.parse({ id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId,
        revision: (previous?.revision ?? 0) + 1, version: (previous?.version ?? 0) + 1, state: "draft", definition, approval: null, lastSimulationId: null,
        createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now, evidence: command.evidence });
      await context.store.carrierPolicies.save(policy, previous?.revision ?? 0); return { policy };
    });
  }
  async evaluateIn(context: PolicyContext, policy: CarrierPolicy, locator: PolicyLocator, usage: PolicyUsage[]): Promise<PolicyEvaluation> {
    if (this.dependencies.sources) await this.dependencies.sources.assertReadIn(context, policy.enterpriseId, locator);
    const source = this.dependencies.sources ? await this.dependencies.sources.observeIn(context, policy.enterpriseId, locator) : { status: "not_connected" as const, reason: "原业务样本来源尚未接入" };
    if (source.status !== "available") return PolicyEvaluation.parse({ locator, facts: null, issues: [{ code: source.status, message: source.reason }], eligible: false,
      evaluatedAt: this.clock().toISOString(), inputHash: null, period: null, usage: { business: emptyPolicyUsage(), action: emptyPolicyUsage() }, remaining: null });
    const facts = PolicyFacts.parse(source.facts);
    if (facts.tenantId !== context.access.tenantId || facts.enterpriseId !== policy.enterpriseId || optimizationHash(facts.locator) !== optimizationHash(locator)) deny("原政策样本来源与当前租户、企业或对象修订不符");
    const result = evaluatePolicy(policy.definition, facts, usage, this.clock());
    if ((await context.store.carrierPolicies.businessUsages(policy.enterpriseId, facts.businessKey)).some(item => item.policyId !== policy.id && ["pending", "unknown"].includes(item.state))) {
      result.eligible = false; result.issues.push({ code: "source_unresolved", message: "同一业务来源在其他原政策中仍有未决动作，不能换政策绕过" });
    }
    return result;
  }
  preview(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const locator = PolicyLocator.parse(input); return this.read(principal, enterpriseId, async context => {
      const policy = await this.policyIn(context, enterpriseId, id); return this.evaluateIn(context, policy, locator, await context.store.carrierPolicies.usages(id));
    });
  }
  simulate(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = SimulatePolicy.parse(input);
    return this.change(principal, enterpriseId, "optimization:policy-manage", "simulate_policy", id, command, async context => {
      const previous = await this.policyIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (["revoked", "enabled"].includes(effectivePolicyState(previous, this.clock()))) planConflict("运行或撤销政策不能更新审核模拟");
      const usages = await context.store.carrierPolicies.usages(id), samples: PolicyEvaluation[] = [];
      if (new Set(command.samples.map(item => optimizationHash(item))).size !== command.samples.length) planConflict("模拟样本不能重复");
      for (const locator of command.samples) samples.push(await this.evaluateIn(context, previous, locator, usages));
      const now = this.clock().toISOString(), simulation = PolicySimulation.parse({ id: randomUUID(), tenantId: previous.tenantId, enterpriseId,
        policyId: id, policyRevision: previous.revision, definitionHash: optimizationHash(previous.definition), createdAt: now, createdBy: context.access.userId, samples, evidence: command.evidence });
      const policy: CarrierPolicy = { ...previous, revision: previous.revision + 1, lastSimulationId: simulation.id, updatedBy: context.access.userId, updatedAt: now, evidence: command.evidence };
      await context.store.carrierPolicies.save(policy, previous.revision); await context.store.carrierPolicies.saveSimulation(simulation); return { policy, simulationId: simulation.id };
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = PolicyCommand.parse(input);
    return this.change(principal, enterpriseId, "optimization:policy-manage", "submit_policy", id, command, async context => {
      const previous = await this.policyIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "draft" || !previous.lastSimulationId) planConflict("须先保存草稿及真实样本模拟");
      const policy: CarrierPolicy = { ...previous, state: "pending_review", revision: previous.revision + 1, updatedBy: context.access.userId, updatedAt: this.clock().toISOString(), evidence: command.evidence };
      await context.store.carrierPolicies.save(policy, previous.revision); return { policy };
    });
  }
  activate(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, resume = false) {
    const command = ActivatePolicy.parse(input);
    return this.change(principal, enterpriseId, "optimization:policy-approve", resume ? "resume_policy" : "enable_policy", id, command, async context => {
      const previous = await this.policyIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (effectivePolicyState(previous, this.clock()) !== (resume ? "paused" : "pending_review") || command.simulationId !== previous.lastSimulationId) planConflict("政策状态或原审核模拟已经变化");
      const { authority, actions, sources } = this.dependencies;
      if (!authority || !actions?.[previous.definition.hosting.system] || !sources) planConflict("正式企业委托、原主办动作或样本权威尚未接入，政策保持待启用");
      const simulation = await context.store.carrierPolicies.simulation(command.simulationId), hash = optimizationHash(previous.definition);
      if (!simulation || simulation.tenantId !== previous.tenantId || simulation.policyId !== previous.id || simulation.definitionHash !== hash
        || !simulation.samples.some(item => item.eligible) || !simulation.samples.some(item => !item.eligible && item.facts !== null)) planConflict("启用须具有本版本真实命中及拒绝样例");
      const usage = await context.store.carrierPolicies.usages(id);
      for (const sample of simulation.samples) {
        const current = await this.evaluateIn(context, previous, sample.locator, usage);
        if (sample.inputHash !== current.inputHash || sample.eligible !== current.eligible || optimizationHash(sample.issues) !== optimizationHash(current.issues)) throw new MultimodalError("revision_conflict", "样本依据或剩余额度已变化，须重新模拟");
      }
      const members = await context.store.members(enterpriseId);
      if (!members.some(item => item.active && item.userId === previous.definition.responsibleUserId && item.role === previous.definition.responsibilityRole)
        || !members.some(item => item.active && item.userId === previous.definition.escalation.userId)) planConflict("原责任岗位或接管人当前无效");
      const grant = await authority.assertGrantIn(context, enterpriseId, previous.definition), delegated = await authority.delegationIn(context, previous, "enable"), now = this.clock().toISOString();
      if (!grant.revision || !delegated.reference || delegated.authorityRevision !== grant.revision) planConflict("当前可授范围与正式企业委托版本不一致");
      if (Date.parse(previous.definition.validUntil) <= Date.parse(now)) planConflict("政策有效期已经结束");
      const policy = PolicySchema.parse({ ...previous, state: "enabled", revision: previous.revision + 1, updatedAt: now, updatedBy: context.access.userId, evidence: command.evidence,
        approval: { userId: context.access.userId, at: now, simulationId: simulation.id, definitionHash: hash, authorityRevision: grant.revision, delegationReference: delegated.reference, evidence: command.evidence } });
      await context.store.carrierPolicies.save(policy, previous.revision); return { policy, simulationId: simulation.id };
    });
  }
  /** 原减权暂停的读取准备；新占额属于在途观察，不能使暂停变成授予或撤销业务。 */
  async pauseImpactIn(context: PolicyContext, enterpriseId: string, id: string, throughPolicyRevision: number): Promise<PolicyPauseImpact> {
    const policy = await this.policyIn(context, enterpriseId, id);
    const usages = (await context.store.carrierPolicies.usages(id)).map(value => PolicyUsage.parse(value));
    if (usages.some(value => value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId || value.policyId !== policy.id))
      throw new MultimodalError("denied", "原政策占额包含其他租户、企业或政策");
    const selected = usages.filter(value => value.policyRevision <= throughPolicyRevision && (value.state === "pending" || value.state === "unknown")),
      counts = { pending: selected.filter(value => value.state === "pending").length, unknown: selected.filter(value => value.state === "unknown").length };
    let detailsAccess: "available" | "not_connected" | "restricted" = this.dependencies.sources ? "available" : "not_connected";
    if (this.dependencies.sources) try {
      for (const value of selected) await this.dependencies.sources.assertReadIn(context, enterpriseId, { action: value.action, object: value.object, eventId: value.eventId });
    } catch (error) {
      if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error; detailsAccess = "restricted";
    }
    const ordered = selected.sort((a, b) => a.id.localeCompare(b.id)), observedAt = this.clock().toISOString();
    return PolicyPauseImpact.parse({ policyId: policy.id, throughPolicyRevision, currentPolicyRevision: policy.revision, currentState: policy.state,
      effectiveState: effectivePolicyState(policy, this.clock()), observedAt, detailsAccess, totalUnsettled: selected.length, counts,
      pending: detailsAccess === "available" ? ordered.slice(0, 50).map(value => PolicyPausePending.strip().parse(value)) : null, truncated: selected.length > 50 });
  }
  pauseImpact(principal: CorePrincipal, enterpriseId: string, id: string, throughPolicyRevision: number) {
    return this.read(principal, enterpriseId, context => this.pauseImpactIn(context, enterpriseId, id, throughPolicyRevision));
  }
  async preparePauseIn(context: PolicyContext, enterpriseId: string, id: string, input: unknown) {
    const command = PolicyCommand.parse(input); await this.authorizeIn(context, enterpriseId, "optimization:policy-pause", true);
    const policy = await this.policyIn(context, enterpriseId, id); expectPlanRevision(policy, command.expectedRevision);
    if (policy.state !== "enabled") planConflict("只有原已启用政策可进入本次暂停");
    const impact = await this.pauseImpactIn(context, enterpriseId, id, policy.revision);
    await this.authorizeIn(context, enterpriseId, "optimization:policy-pause", true); return { policy, impact };
  }
  preparePause(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    return this.execution.run({ principal, permission: "optimization:policy-pause", purpose: "business" }, (store, access) =>
      this.preparePauseIn({ principal, store, access }, enterpriseId, id, input));
  }
  observePause(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    return this.execution.run({ principal, permission: "optimization:policy-read", purpose: "original_receipt", write: false }, (store, access) =>
      this.observePauseIn({ principal, store, access }, enterpriseId, id, input));
  }
  async observePauseIn(context: PolicyContext, enterpriseId: string, id: string, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: PolicyReceipt }> {
    const command = PolicyCommand.parse(input); await this.authorizeIn(context, enterpriseId, "optimization:policy-read");
    const original = await context.store.carrierPolicies.operation(command.operationId);
    if (original.status === "absent") return { status: "unknown" };
    const fingerprint = policyOperationFingerprint(context.principal, enterpriseId, "pause_policy", id, command);
    if (original.status !== "recorded" || original.receipt.actorId !== context.access.userId || original.receipt.fingerprint !== fingerprint)
      throw new MultimodalError("operation_conflict", "原暂停号已用于其他主体、政策或命令");
    const receipt = original.receipt;
    if (receipt.action !== "pause_policy" || receipt.policyId !== id || receipt.enterpriseId !== enterpriseId || receipt.revision !== command.expectedRevision + 1
      || receipt.state !== "paused" || receipt.simulationId !== null || receipt.usage)
      throw new MultimodalError("operation_conflict", "原暂停收据与本次政策版本不符");
    const paused = await context.store.carrierPolicies.version(id, receipt.revision), previous = await context.store.carrierPolicies.version(id, command.expectedRevision);
    if (!paused || !previous || paused.id !== id || previous.id !== id || paused.revision !== receipt.revision || previous.revision !== command.expectedRevision || previous.state !== "enabled" || paused.tenantId !== context.access.tenantId || previous.tenantId !== paused.tenantId
      || paused.enterpriseId !== enterpriseId || previous.enterpriseId !== enterpriseId || paused.state !== "paused" || paused.updatedBy !== receipt.actorId
      || paused.evidence !== command.evidence || paused.version !== previous.version || optimizationHash(paused.definition) !== optimizationHash(previous.definition)
      || optimizationHash(paused.approval) !== optimizationHash(previous.approval))
      throw new MultimodalError("operation_conflict", "原暂停缺少准确前后政策及原授权范围历史");
    await this.assertReceipt(context, receipt); const { actorId: _actor, fingerprint: _fingerprint, ...publicReceipt } = receipt;
    return { status: "recorded", receipt: PolicyReceiptSchema.parse(publicReceipt) };
  }
  stop(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, revoke = false) {
    const command = PolicyCommand.parse(input);
    return this.change(principal, enterpriseId, "optimization:policy-pause", revoke ? "revoke_policy" : "pause_policy", id, command, async context => {
      const previous = await this.policyIn(context, enterpriseId, id); expectPlanRevision(previous, command.expectedRevision);
      if (revoke ? previous.state === "revoked" : previous.state !== "enabled") planConflict("当前政策不能执行此停止动作");
      const policy: CarrierPolicy = { ...previous, state: revoke ? "revoked" : "paused", revision: previous.revision + 1, updatedAt: this.clock().toISOString(), updatedBy: context.access.userId, evidence: command.evidence };
      await context.store.carrierPolicies.save(policy, previous.revision); return { policy };
    });
  }
  /** 普通POST办理：只核原提交，操作号与原业务号分开，未知仍占额；不通过GET产生写入。 */
  reconcile(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = PolicyUsageCommand.parse(input);
    return this.change(principal, enterpriseId, "optimization:policy-manage", "reconcile_usage", id, command, async context => {
      const previous = await this.usageCommandIn(context, enterpriseId, id, command);
      const usage = await this.reconcileIn(context, enterpriseId, previous.intentKey);
      return { policy: await this.policyIn(context, enterpriseId, id), usage };
    });
  }
  acknowledge(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = PolicyUsageCommand.parse(input);
    return this.change(principal, enterpriseId, "optimization:policy-manage", "acknowledge_usage", id, command, async context => {
      const previous = await this.usageCommandIn(context, enterpriseId, id, command), review = previous.review;
      if (!review || review.resolvedAt || previous.state !== "unknown" || review.acknowledgement) planConflict("当前原占额没有待接管事项");
      if (review.assignedUserId !== context.access.userId) deny("仅原政策指定且当前有权的接管人可以确认接管");
      const now = this.clock().toISOString(), usage = PolicyUsage.parse({ ...previous, revision: previous.revision + 1, updatedAt: now,
        review: { ...review, acknowledgement: { userId: context.access.userId, at: now, evidence: command.evidence } } });
      await context.store.carrierPolicies.saveUsage(usage, previous.revision);
      return { policy: await this.policyIn(context, enterpriseId, id), usage };
    });
  }
  private async usageCommandIn(context: PolicyContext, enterpriseId: string, id: string, command: ReturnType<typeof PolicyUsageCommand.parse>) {
    const policy = await this.policyIn(context, enterpriseId, id); expectPlanRevision(policy, command.expectedRevision);
    const usage = await context.store.carrierPolicies.usageForOperation(command.originalOperationId);
    if (!usage || usage.tenantId !== context.access.tenantId || usage.enterpriseId !== enterpriseId || usage.policyId !== id) throw new MultimodalError("not_found", "本政策原占额不存在或不可见");
    expectPlanRevision(usage, command.expectedUsageRevision);
    if (!this.dependencies.sources) planConflict("原业务读取权威未接入，保留原占额");
    await this.dependencies.sources.assertReadIn(context, enterpriseId, { action: usage.action, object: usage.object, eventId: usage.eventId });
    return usage;
  }
  private async candidatesIn(context: PolicyContext, enterpriseId: string, locator: PolicyLocator): Promise<PolicyCandidate[]> {
    const repository = context.store.carrierPolicies;
    const candidates: PolicyCandidate[] = [], members = await context.store.members(enterpriseId), { authority, actions } = this.dependencies;
    for (const policy of await repository.enabled(enterpriseId)) {
      if (!policy.definition.actions.includes(locator.action) || effectivePolicyState(policy, this.clock()) !== "enabled") continue;
      const evaluation = await this.evaluateIn(context, policy, locator, await repository.usages(policy.id));
      if (evaluation.facts && await repository.usageForIntent(evaluation.facts.intentKey)) throw new MultimodalError("operation_conflict", "该原业务意图已有占额或执行结果，不能记录为新的未提交动作");
      if (evaluation.facts && await repository.interventionForIntent(evaluation.facts.intentKey)) throw new MultimodalError("operation_conflict", "原业务意图已转人工，不能换操作号自动重做");
      const issue = (code: string, message: string) => { evaluation.eligible = false; evaluation.issues.push({ code, message }); };
      if (!policy.approval || policy.approval.definitionHash !== optimizationHash(policy.definition)) issue("invalid_approval", "原政策缺少与当前范围一致的批准依据");
      if (!members.some(item => item.active && item.userId === policy.definition.responsibleUserId && item.role === policy.definition.responsibilityRole)
        || !members.some(item => item.active && item.userId === policy.definition.escalation.userId)) issue("responsibility_revoked", "原责任岗位或升级接管人已失效");
      if (!actions?.[policy.definition.hosting.system]) issue("action_unavailable", "原主办动作或结果参加者未接通，禁止回退其他执行方");
      if (!authority) issue("not_connected", "正式企业委托权威未接入");
      else if (policy.approval) {
        try {
          const delegated = await authority.delegationIn(context, policy, "execute");
          if (delegated.reference !== policy.approval.delegationReference || delegated.authorityRevision !== policy.approval.authorityRevision)
            issue("authority_revoked", "原政策授权人或正式委托版本已变化");
        } catch (error) {
          if (!(error instanceof MultimodalError) || !["denied", "not_found", "state_conflict"].includes(error.code)) throw error;
          issue("authority_revoked", "原授权或企业委托当前不能核实，须由指定人复核");
        }
      }
      candidates.push({ policy, evaluation });
    }
    const sourceHashes = candidates.filter(item => item.evaluation.facts).map(item => {
      const facts = item.evaluation.facts!; return optimizationHash([facts.intentKey, facts.businessKey, facts.inputHash]);
    });
    if (new Set(sourceHashes).size > 1) planConflict("同一原对象在政策观察中返回不同业务依据，不能选择执行方");
    return candidates;
  }
  /** 原自动化使用此入口保存真实拒因及接管依据；成功仍只委托executeIn，拒绝不占额或提交业务。 */
  async attemptIn(context: PolicyContext, enterpriseId: string, locatorInput: PolicyLocator, original: PolicyExecutionIdentity): Promise<PolicyManualOutcome | { status: "executed"; usage: PolicyUsage }> {
    await this.authorizeIn(context, enterpriseId, "optimization:policy-read");
    const locator = PolicyLocator.parse(locatorInput), repository = context.store.carrierPolicies;
    if (await repository.usageForOperation(original.operationId)) return { status: "executed", usage: await this.executeIn(context, enterpriseId, locator, original) };
    const previous = await this.interventions.recoverIn(context, enterpriseId, locator, original); if (previous) return previous;
    if (await repository.interventionForLocator(enterpriseId, locator)) throw new MultimodalError("operation_conflict", "原来源已转人工，不能换执行键再次自动办理");
    await this.authorizeIn(context, enterpriseId, "optimization:policy-read", true, true);
    const candidates = await this.candidatesIn(context, enterpriseId, locator);
    const selected = selectUniquePolicy(candidates);
    if (selected.status === "selected") return { status: "executed", usage: await this.executeIn(context, enterpriseId, locator, original) };
    if (selected.status === "ambiguous") {
      const priority = Math.max(...candidates.filter(item => item.evaluation.eligible).map(item => item.policy.definition.priority));
      for (const item of candidates.filter(item => item.evaluation.eligible && item.policy.definition.priority === priority)) {
        item.evaluation.eligible = false; item.evaluation.issues.push({ code: "policy_conflict", message: "多份原政策在相同最高优先级命中；未选择执行方，转原指定责任人" });
      }
    }
    return this.interventions.referIn(context, enterpriseId, locator, original, candidates.filter(item => item.evaluation.issues.length));
  }
  /** 严格执行参加者；中心常规自动化先走attemptIn。HTTP/模型没有执行入口。 */
  async executeIn(context: PolicyContext, enterpriseId: string, locatorInput: PolicyLocator, original: PolicyExecutionIdentity): Promise<PolicyUsage> {
    await this.authorizeIn(context, enterpriseId, "optimization:policy-read");
    const locator = PolicyLocator.parse(locatorInput), { authority, sources, actions } = this.dependencies;
    const recorded = await context.store.carrierPolicies.usageForOperation(original.operationId), { operationId: _operation, ...execution } = original;
    if (recorded) {
      if (recorded.enterpriseId !== enterpriseId || recorded.action !== locator.action || recorded.eventId !== locator.eventId
        || optimizationHash(recorded.object) !== optimizationHash(locator.object) || optimizationHash(recorded.execution) !== optimizationHash(execution)) throw new MultimodalError("operation_conflict", "原操作已绑定不同执行意图");
      return this.reconcileIn(context, enterpriseId, recorded.intentKey);
    }
    if ((await context.store.carrierPolicies.operation(original.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作已有其他结果，不能重做自动动作");
    if (await context.store.carrierPolicies.interventionForLocator(enterpriseId, locator)) throw new MultimodalError("operation_conflict", "原来源已转人工，不能再次自动执行");
    await this.authorizeIn(context, enterpriseId, "optimization:policy-read", true, true);
    if (!authority || !sources || !actions) planConflict("正式自动化参加者未接入");
    const candidates = await this.candidatesIn(context, enterpriseId, locator);
    const selected = selectUniquePolicy(candidates);
    if (selected.status !== "selected") planConflict(selected.status === "ambiguous" ? "多政策同优先级命中，必须转原接管人" : "没有满足原条件和累计额度的政策");
    const { policy, evaluation } = selected, facts = evaluation.facts!;
    const action = actions[policy.definition.hosting.system];
    if (!action) planConflict("原主办系统动作及结果通路尚未接入，不能本地抢跑");
    const members = await context.store.members(enterpriseId);
    if (!members.some(item => item.active && item.userId === policy.definition.responsibleUserId && item.role === policy.definition.responsibilityRole)
      || !members.some(item => item.active && item.userId === policy.definition.escalation.userId)) planConflict("原责任岗位或接管人当前已失效");
    const previous = await context.store.carrierPolicies.usageForIntent(facts.intentKey);
    if (previous) {
      if (previous.enterpriseId !== enterpriseId || previous.operationId !== original.operationId || previous.inputHash !== facts.inputHash || previous.action !== locator.action) throw new MultimodalError("operation_conflict", "同一原业务意图已由其他执行方或输入占用");
      return this.reconcileIn(context, enterpriseId, previous.intentKey);
    }
    const delegated = await authority.delegationIn(context, policy, "execute");
    if (delegated.reference !== policy.approval!.delegationReference || delegated.authorityRevision !== policy.approval!.authorityRevision) planConflict("原政策授权人或正式委托已变化");
    await authority.assertExecutorIn(context, policy, facts, original);
    const now = this.clock().toISOString(), usage = PolicyUsage.parse({ id: randomUUID(), tenantId: context.access.tenantId, enterpriseId, policyId: policy.id,
      policyRevision: policy.revision, revision: 1, action: locator.action, operationId: original.operationId, intentKey: facts.intentKey, businessKey: facts.businessKey,
      inputHash: facts.inputHash, object: locator.object, eventId: locator.eventId, period: evaluation.period, quantityUnit: facts.quantityUnit, amount: facts.amount,
      quantity: facts.quantity, state: "pending", originalReference: null, execution, stoppedPolicyRevision: null, createdAt: now, updatedAt: now, evidence: facts.evidence });
    await context.store.carrierPolicies.saveUsage(usage, 0);
    const outcome = await action.executeIn(context, policy, facts, original);
    return this.recordOutcomeIn(context, usage, outcome);
  }
  /** 暂停/撤权不代表原动作未执行，核对仍沿当前成员原结果读权，绝不再调用execute。 */
  async reconcileIn(context: PolicyContext, enterpriseId: string, intentKey: string): Promise<PolicyUsage> {
    await this.authorizeIn(context, enterpriseId, "optimization:policy-read");
    const usage = await context.store.carrierPolicies.usageForIntent(intentKey);
    if (!usage || usage.tenantId !== context.access.tenantId || usage.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原政策占额不可见");
    if (!this.dependencies.sources) planConflict("原业务读取权威未接入，不能释放历史结果");
    await this.dependencies.sources.assertReadIn(context, enterpriseId, { action: usage.action, object: usage.object, eventId: usage.eventId });
    if (["recorded", "not_submitted"].includes(usage.state)) return usage;
    // 核对会更新占额并可能暂停政策；监管兼有成员身份也不能以只读入口经营写。
    await this.authorizeIn(context, enterpriseId, "optimization:policy-manage", true);
    const policy = await context.store.carrierPolicies.version(usage.policyId, usage.policyRevision), action = policy && this.dependencies.actions?.[policy.definition.hosting.system];
    if (!action) planConflict("原主办动作结果权威尚未接入，保留原占用");
    return this.recordOutcomeIn(context, usage, await action.readResultIn(context, usage));
  }
  private async recordOutcomeIn(context: PolicyContext, previous: PolicyUsage, outcome: PolicyOriginalOutcome) {
    if (!["recorded", "unknown", "not_submitted"].includes(outcome.state)) throw new Error("原动作结果必须为已记录、待核或有确证的未提交");
    let stoppedPolicyRevision = previous.stoppedPolicyRevision, review = previous.review;
    const now = this.clock().toISOString();
    if (outcome.state === "unknown") {
      if (!review) {
        const original = await context.store.carrierPolicies.version(previous.policyId, previous.policyRevision);
        if (!original || original.tenantId !== previous.tenantId || original.enterpriseId !== previous.enterpriseId) planConflict("原占额缺少政策责任版本，保留原结果");
        review = { reason: "unknown", assignedUserId: original.definition.escalation.userId, openedAt: now,
          evidence: outcome.evidence, acknowledgement: null, resolvedAt: null };
      }
      const policy = await context.store.carrierPolicies.get(previous.policyId);
      if (policy?.state === "enabled" && policy.definition.escalation.pauseOn.includes("unknown")) {
        stoppedPolicyRevision = policy.revision + 1;
        await context.store.carrierPolicies.save({ ...policy, revision: stoppedPolicyRevision, state: "paused", updatedBy: context.access.userId,
          updatedAt: now, evidence: "原动作结果待核，按已批准政策暂停新动作" }, policy.revision);
      }
    }
    if (review && outcome.state !== "unknown") review = { ...review, resolvedAt: now };
    const usage = PolicyUsage.parse({ ...previous, revision: previous.revision + 1, state: outcome.state, originalReference: outcome.reference,
      stoppedPolicyRevision, review, evidence: outcome.evidence, updatedAt: now });
    await context.store.carrierPolicies.saveUsage(usage, previous.revision); return usage;
  }
}
