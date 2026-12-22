/** 目标及研究计划仅保存候选。来源每次重核，缺项保持草稿；不伪造模型、批准或运行成功。 */
import { randomUUID } from "node:crypto";
import { HttpException } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmAgentGoals } from "./agent-goal-postgres";
import type { createCrmAgentGoalAuthority } from "./agent-goal-platform";
import type { CrmAiResearchReader } from "./ai-research-postgres";
import type { createCrmAgentGoalBoundary } from "./agent-goal-boundary";
import { CrmAgentResearchTaskRequestSchema } from "./agent-task-contracts";
import { CRM_AI_RESEARCH_TOOL_VERSION } from "./ai-research-contracts";
import { CrmAgentGoalDefinitionSchema, CrmAgentGoalSchema, CrmAgentGoalReadSchema, CrmAgentGoalReceiptSchema, CrmAgentGoalReceiptLookupSchema,
  CrmAgentGoalPageSchema, CrmAgentGoalQuerySchema, CrmAgentGoalHistoryQuerySchema, CrmAgentGoalHistorySchema, CreateCrmAgentGoalSchema,
  SaveCrmAgentGoalSchema, SaveCrmAgentPlanSchema, ArchiveCrmAgentGoalSchema, CrmAgentPlanDraftSchema, type CrmAgentGoal, type CrmAgentGoalDefinition,
  AnswerCrmAgentGoalSchema, CrmAgentGoalInputCodeSchema, CrmAgentGoalLocatorSchema, CrmAgentGoalLocatorPageSchema, CrmAgentGoalOptionsSchema,
  type CrmAgentGoalReceipt, type CrmAgentPlanStep } from "./agent-goal-contracts";

const questions = { subjects: "这次目标明确研究哪些本人客户或线索？", deadline: "这个目标在哪个有效时点结束？", success: "用什么可核的结果和数量衡量目标？",
  limits: "请分别核定步骤、模型、重规划、来源查询和外发的上限。", allowed_tools: "允许使用哪些已登记的研究工具？", stop_conditions: "达到哪些条件应停止？",
  scope: "这次使用明确对象、受控发现画像，还是本人已发布分群？", target_profile: "请补充有界的行业、地区或需求检索条件。",
  sources: "允许哪些已登记来源及字段？目标选择不授连接执行权。", review_cycle: "何时复核目标，之后间隔多少天？", contact_boundary: "请核定联系目的、允许渠道、审核模式和总频率。",
  human_handling: "哪些事项交当前本人处理，多久内处理？" } as const;

export class CrmAgentGoalService<Tx extends PlatformCoreTransaction> {
  constructor(private readonly input: { database: CoreHostSqlClient<Tx>; authority: ReturnType<typeof createCrmAgentGoalAuthority<Tx>>;
    research: CrmAiResearchReader<Tx>; boundary?: ReturnType<typeof createCrmAgentGoalBoundary<Tx>>;
    audit: PlatformCoreBusinessAudit<Tx>; clock?: () => Date }) {}
  private now() { const value = (this.input.clock ?? (() => new Date()))(); if (!Number.isFinite(value.getTime())) throw new CrmError("state_conflict", "目标时钟不可核定"); return value; }
  private run<T>(who: CorePrincipal, action: "read" | "manage", purpose: "business" | "original_receipt",
    work: (tx: Tx, store: PostgresCrmAgentGoals, context: { boundaryAvailable: boolean }) => Promise<T>) {
    return this.input.database.$transaction(async tx => {
      try {
        const lease = await this.input.authority.human(tx, who, action, purpose);
        await new PostgresCrmRepository(tx, who.tenantId, async () => { throw new CrmError("denied", "目标不能更改配置"); }).lockSettings();
        const result = await work(tx, new PostgresCrmAgentGoals(tx, who.tenantId, who.subjectId), lease); await lease.revalidate(); return result;
      } catch (error) {
        if (error instanceof HttpException && error.getStatus() === 403) throw new CrmError("denied", "当前原身份或CRM目标资格已失效");
        throw error;
      }
    }, { isolationLevel: "ReadCommitted", timeout: 5000 });
  }
  private async sources(tx: Tx, who: CorePrincipal, definition: CrmAgentGoalDefinition) {
    if (definition.boundary || definition.subjects.some(subject => subject.contacts || subject.activities || subject.tasks)) {
      const lease = await this.input.authority.human(tx, who, "read", "business", "0.13.0");
      if (definition.boundary) {
        if (!this.input.boundary) throw new CrmError("denied", "当前宿主尚未装配目标范围观察");
        await this.input.boundary.observe(tx, who, definition.boundary);
      }
      await lease.revalidate();
    }
    for (const subject of [...definition.subjects].sort((a, b) => (a.objectType + a.id).localeCompare(b.objectType + b.id)))
      await this.input.research.readOn(tx, who, subject.objectType === "customer" ? "crm.customer.context.read" : "crm.lead.context.read",
        { [subject.objectType === "customer" ? "customerId" : "leadId"]: subject.id, expectedRevision: subject.expectedRevision,
          ...(subject.objectType === "customer" ? { contacts: subject.contacts } : {}), activities: subject.activities, tasks: subject.tasks });
  }
  private definition(raw: unknown) {
    const value = CrmAgentGoalDefinitionSchema.parse(raw);
    if (value.deadline && (!Number.isFinite(Date.parse(value.deadline)) || new Date(value.deadline).toISOString() !== value.deadline))
      throw new CrmError("state_conflict", "目标截止时间须为实际有效时点");
    if (new Set(value.subjects.map(subject => subject.objectType + ":" + subject.id)).size !== value.subjects.length
      || new Set(value.allowedTools).size !== value.allowedTools.length || new Set(value.exclusions).size !== value.exclusions.length
      || new Set(value.stopConditions).size !== value.stopConditions.length) throw new CrmError("state_conflict", "目标范围、工具或条件不得重复");
    if (value.mode === "maintenance" && value.success?.kind === "leads_admitted"
      || value.mode === "acquisition" && value.success?.kind === "customer_followups") throw new CrmError("state_conflict", "成功口径须与目标模式一致");
    for (const subject of value.subjects) {
      if (subject.objectType === "lead" && subject.contacts?.length) throw new CrmError("denied", "线索目标不授企业联系人资料权");
      for (const selected of [subject.contacts, subject.activities, subject.tasks]) if (selected && new Set(selected.map(row => row.id)).size !== selected.length)
        throw new CrmError("state_conflict", "目标选定资料不得重复");
    }
    const boundary = value.boundary;
    if (boundary) {
      if (boundary.scope.kind === "discovery" && value.mode !== "acquisition" || boundary.scope.kind === "segment" && value.mode !== "maintenance"
        || boundary.sources.length && boundary.scope.kind !== "discovery") throw new CrmError("denied", "目标模式、发现来源和维护范围不吻合");
      if (new Set(boundary.sources.map(source => source.id)).size !== boundary.sources.length
        || boundary.human && new Set(boundary.human.points).size !== boundary.human.points.length)
        throw new CrmError("state_conflict", "目标来源或人工处理点不得重复");
      if (boundary.review && (!Number.isFinite(Date.parse(boundary.review.nextAt)) || new Date(boundary.review.nextAt).toISOString() !== boundary.review.nextAt
        || value.deadline && Date.parse(boundary.review.nextAt) > Date.parse(value.deadline)))
        throw new CrmError("state_conflict", "目标复核须在有效期限内");
      if (boundary.outreach?.mode === "per_message_review" && boundary.human && !boundary.human.points.includes("outbound_review"))
        throw new CrmError("state_conflict", "逐次审核模式须保留外发人工审核点");
    }
    return value;
  }
  private missing(goal: CrmAgentGoal) {
    const value = goal.definition, boundary = value.boundary, missing: Array<typeof CrmAgentGoalInputCodeSchema._type | "plan_steps"> = [];
    if ((!boundary || boundary.scope.kind === "selected") && !value.subjects.length) missing.push("subjects");
    if (!value.deadline || Date.parse(value.deadline) <= this.now().getTime()) missing.push("deadline");
    if (!value.success) missing.push("success"); if (Object.values(value.limits).some(limit => limit === null)) missing.push("limits");
    if (!value.allowedTools.length) missing.push("allowed_tools"); if (!value.stopConditions.length) missing.push("stop_conditions");
    if (!boundary) missing.push("scope", "review_cycle", "human_handling");
    else {
      if (boundary.scope.kind === "discovery") {
        const target = boundary.scope.target;
        if (![target.industries, target.regions, target.needTerms].some(terms => terms.length)) missing.push("target_profile");
        if (!boundary.sources.length || !(value.limits.sourceQueries && value.limits.sourceQueries > 0)) missing.push("sources");
      }
      if (!boundary.review || Date.parse(boundary.review.nextAt) <= this.now().getTime()) missing.push("review_cycle");
      if (!boundary.human || !["plan_publication", "unverified_fact", "disputed_reply", "boundary_extension"].every(point => boundary.human!.points.includes(point as typeof boundary.human.points[number]))) missing.push("human_handling");
    }
    if ((value.limits.outboundMessages ?? 0) > 0 && (!boundary?.outreach?.channels.length || !boundary.human
      || boundary.outreach.mode === "per_message_review" && !boundary.human.points.includes("outbound_review"))) missing.push("contact_boundary");
    if (!goal.plan?.steps.length) missing.push("plan_steps"); return missing;
  }
  private view(goal: CrmAgentGoal) {
    const missing = this.missing(goal), code = missing.find(value => value !== "plan_steps");
    const inputRequest = goal.state === "draft" && code ? { key: requestFingerprint(["crm.agent-goal.input", goal.id, goal.revision, code]),
      code, expectedRevision: goal.revision, question: questions[code], state: "draft_needs_input" } : null;
    return CrmAgentGoalReadSchema.parse({ goal, missing, inputRequest, planning: "unavailable", execution: "unavailable" });
  }
  private async own(tx: Tx, store: PostgresCrmAgentGoals, who: CorePrincipal, id: string) {
    CrmIdSchema.parse(id); const value = await store.read(id); if (!value) throw new CrmError("not_found", "目标不在本人范围");
    this.definition(value.definition); if (value.plan) this.plans(value.definition, value.plan.steps);
    await this.sources(tx, who, value.definition); return value;
  }
  private plans(definition: CrmAgentGoalDefinition, steps: CrmAgentPlanStep[]) {
    if (steps.length > (definition.limits.steps ?? 0) || new Set(steps.map(step => step.id)).size !== steps.length)
      throw new CrmError("state_conflict", "先核定有限步骤额度，步骤标识不得重复");
    const known = new Map(steps.map(step => [step.id, step])), finished = new Set<string>();
    for (const step of steps) {
      const subject = definition.subjects.find(value => value.objectType === step.subject.objectType && value.id === step.subject.id);
      const expected = step.subject.objectType === "customer" ? "crm.customer.context.read" : "crm.lead.context.read";
      if (!subject || requestFingerprint(subject) !== requestFingerprint(step.subject) || step.toolCode !== expected || !definition.allowedTools.includes(step.toolCode)
        || new Set(step.dependsOn).size !== step.dependsOn.length || step.dependsOn.some(id => !known.has(id) || id === step.id))
        throw new CrmError("denied", "候选步骤超出目标原范围、工具或依赖");
    }
    while (finished.size < steps.length) {
      const ready = steps.filter(step => !finished.has(step.id) && step.dependsOn.every(id => finished.has(id)));
      if (!ready.length) throw new CrmError("state_conflict", "候选计划依赖存在环"); for (const step of ready) finished.add(step.id);
    }
    return steps;
  }
  private fingerprint(who: CorePrincipal, action: string, id: string | null, command: unknown) {
    return requestFingerprint([who.tenantId, who.subjectId, "crm.agent-goal." + action, id, command]);
  }
  private async save(tx: Tx, store: PostgresCrmAgentGoals, previous: CrmAgentGoal | undefined, next: CrmAgentGoal,
    operationId: string, fingerprint: string, action: CrmAgentGoalReceipt["action"], who: CorePrincipal) {
    await store.save(previous, next, action); const result = CrmAgentGoalReceiptSchema.parse({ operationId, goalId: next.id, revision: next.revision,
      action, planVersion: next.plan?.version ?? null }); await store.receipt(result, fingerprint);
    await this.input.audit.recordCoreBusinessReceipt(tx, { tenantId: store.tenantId, userId: store.ownerId, coreId: "crm", targetType: "crm-agent-goal",
      targetId: next.id, operationId, revision: next.revision, fingerprint, state: action });
    // 目标写入和审计之后再次观察新范围；归档仅保留原事实，不重新释放失效来源。
    if (action !== "archived") await this.sources(tx, who, next.definition); return result;
  }
  create(who: CorePrincipal, raw: unknown) {
    const command = CreateCrmAgentGoalSchema.parse(raw), fingerprint = this.fingerprint(who, "create", null, command);
    return this.run(who, "manage", "business", async (tx, store) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const definition = this.definition(command.definition); await this.sources(tx, who, definition); const at = this.now().toISOString();
      const next = CrmAgentGoalSchema.parse({ id: randomUUID(), ownerId: who.subjectId, revision: 1, state: "draft", definition,
        definitionHash: requestFingerprint(definition), plan: null, lastPlanVersion: 0, createdAt: at, updatedAt: at });
      return this.save(tx, store, undefined, next, command.operationId, fingerprint, "created", who);
    });
  }
  update(who: CorePrincipal, id: string, raw: unknown) {
    const command = SaveCrmAgentGoalSchema.parse(raw), fingerprint = this.fingerprint(who, "update", id, command);
    return this.run(who, "manage", "business", async (tx, store) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      // 草稿范围失效时仍可移除旧引用；只核当前所有权，再完整核新范围，不释放旧正文。
      const current = await store.read(CrmIdSchema.parse(id)); if (!current) throw new CrmError("not_found", "目标不在本人范围");
      this.revision(current, command.expectedRevision); const definition = this.definition(command.definition); await this.sources(tx, who, definition);
      const { inputAnswer: _oldAnswer, ...retained } = current;
      return this.save(tx, store, current, { ...retained, definition, definitionHash: requestFingerprint(definition), plan: null,
        revision: current.revision + 1, updatedAt: this.now().toISOString() }, command.operationId, fingerprint, "updated", who);
    });
  }
  answer(who: CorePrincipal, id: string, raw: unknown) {
    const command = AnswerCrmAgentGoalSchema.parse(raw), fingerprint = this.fingerprint(who, "answer", id, command);
    return this.run(who, "manage", "business", async (tx, store) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const current = await store.read(CrmIdSchema.parse(id)); if (!current) throw new CrmError("not_found", "目标不在本人范围");
      this.revision(current, command.expectedRevision); const request = this.view(current).inputRequest;
      if (!request || request.key !== command.questionKey) throw new CrmError("revision_conflict", "原缺项问题已变化，请重新读取");
      const lease = await this.input.authority.human(tx, who, "manage", "business", "0.13.0"), definition = this.definition(command.definition);
      await this.sources(tx, who, definition); const at = this.now().toISOString(), definitionHash = requestFingerprint(definition);
      const next: CrmAgentGoal = { ...current, definition, definitionHash, plan: null, revision: current.revision + 1, updatedAt: at,
        inputAnswer: { questionKey: request.key, code: request.code, note: command.answer, at, by: who.subjectId, definitionHash } };
      if (this.missing(next).includes(request.code)) throw new CrmError("state_conflict", "补充说明须同时核定所问结构字段，文字本身不授执行权");
      const result = await this.save(tx, store, current, next, command.operationId, fingerprint, "updated", who); await lease.revalidate(); return result;
    });
  }
  private revision(value: CrmAgentGoal, expected: number) {
    if (value.revision !== expected || value.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "目标修订已变化");
    if (value.state !== "draft") throw new CrmError("state_conflict", "已归档目标不能修改或规划");
  }
  savePlan(who: CorePrincipal, id: string, raw: unknown) {
    const command = SaveCrmAgentPlanSchema.parse(raw), fingerprint = this.fingerprint(who, "plan", id, command);
    return this.run(who, "manage", "business", async (tx, store) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const current = await this.own(tx, store, who, id); this.revision(current, command.expectedRevision);
      if (current.lastPlanVersion === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "计划版本已达上限");
      const at = this.now().toISOString(), plan = CrmAgentPlanDraftSchema.parse({ version: current.lastPlanVersion + 1, goalDefinitionHash: current.definitionHash,
        toolVersion: CRM_AI_RESEARCH_TOOL_VERSION, steps: this.plans(current.definition, command.steps), createdAt: at, createdBy: who.subjectId, state: "draft" });
      return this.save(tx, store, current, { ...current, plan, lastPlanVersion: plan.version, revision: current.revision + 1, updatedAt: at },
        command.operationId, fingerprint, "plan_saved", who);
    });
  }
  archive(who: CorePrincipal, id: string, raw: unknown) {
    const command = ArchiveCrmAgentGoalSchema.parse(raw), fingerprint = this.fingerprint(who, "archive", id, command);
    return this.run(who, "manage", "business", async (tx, store) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const current = await store.read(CrmIdSchema.parse(id)); if (!current) throw new CrmError("not_found", "目标不在本人范围");
      this.revision(current, command.expectedRevision); return this.save(tx, store, current, { ...current, state: "archived", revision: current.revision + 1,
        updatedAt: this.now().toISOString() }, command.operationId, fingerprint, "archived", who);
    });
  }
  read(who: CorePrincipal, id: string) { return this.run(who, "read", "business", async (tx, store) => this.view(await this.own(tx, store, who, id))); }
  options(who: CorePrincipal) { return this.run(who, "read", "business", async (_tx, _store, context) => CrmAgentGoalOptionsSchema.parse({
    sources: this.input.boundary?.descriptors() ?? [], boundaryEditing: context.boundaryAvailable && this.input.boundary ? "ready" : "unavailable",
    sourceConnection: "not_authorized_by_goal", knowledge: "unavailable" })); }
  private async locatorOn(tx: Tx, store: PostgresCrmAgentGoals, who: CorePrincipal, id: string) {
    const goal = await store.read(CrmIdSchema.parse(id)); if (!goal) throw new CrmError("not_found", "目标不在本人范围");
    let scopeStatus: "current" | "requires_reselection" = "current";
    try { this.definition(goal.definition); await this.sources(tx, who, goal.definition); }
    catch (error) { if (!(error instanceof CrmError) || !["denied", "not_found", "revision_conflict"].includes(error.code)) throw error; scopeStatus = "requires_reselection"; }
    return CrmAgentGoalLocatorSchema.parse({ id: goal.id, revision: goal.revision, state: goal.state, createdAt: goal.createdAt, updatedAt: goal.updatedAt, scopeStatus });
  }
  locator(who: CorePrincipal, id: string) { return this.run(who, "read", "business", (tx, store) => this.locatorOn(tx, store, who, id)); }
  locators(who: CorePrincipal, raw: unknown) {
    const query = CrmAgentGoalQuerySchema.parse(raw);
    return this.run(who, "read", "business", async (tx, store) => {
      const values = await store.list(query.before, query.includeArchived, query.limit + 1), rows = [];
      for (const goal of values.slice(0, query.limit)) rows.push(await this.locatorOn(tx, store, who, goal.id));
      const last = rows.at(-1); return CrmAgentGoalLocatorPageSchema.parse({ rows, next: values.length > query.limit && last ? { id: last.id, createdAt: last.createdAt } : null });
    });
  }
  query(who: CorePrincipal, raw: unknown) {
    const query = CrmAgentGoalQuerySchema.parse(raw);
    return this.run(who, "read", "business", async (tx, store) => {
      const visible: CrmAgentGoal[] = []; let cursor = query.before, exhausted = false;
      for (let batch = 0; batch < 10 && visible.length <= query.limit; batch++) {
        const values = await store.list(cursor, query.includeArchived, 100);
        for (const value of values) {
          try { this.definition(value.definition); if (value.plan) this.plans(value.definition, value.plan.steps);
            await this.sources(tx, who, value.definition); visible.push(value); }
          catch (error) { if (!(error instanceof CrmError) || !["denied", "not_found", "revision_conflict"].includes(error.code)) throw error; }
          cursor = { id: value.id, createdAt: value.createdAt }; if (visible.length > query.limit) break;
        }
        if (visible.length > query.limit || values.length < 100) { exhausted = values.length < 100; break; }
      }
      if (!exhausted && visible.length <= query.limit) throw new CrmError("state_conflict", "目标范围核定未完成，请缩小查询或处理旧范围");
      const rows = visible.slice(0, query.limit), last = rows.at(-1);
      return CrmAgentGoalPageSchema.parse({ rows: rows.map(value => this.view(value)), next: visible.length > query.limit && last ? { id: last.id, createdAt: last.createdAt } : null });
    });
  }
  history(who: CorePrincipal, id: string, raw: unknown) {
    const query = CrmAgentGoalHistoryQuerySchema.parse(raw);
    return this.run(who, "read", "business", async (tx, store) => {
      // 历史只含版本元数据；原范围失效仍可定位及修复，但不读取任何旧正文。
      if (!await store.read(CrmIdSchema.parse(id))) throw new CrmError("not_found", "目标不在本人范围");
      const values = await store.history(id, query.before, query.limit);
      const rows = values.slice(0, query.limit); return CrmAgentGoalHistorySchema.parse({ rows, next: values.length > query.limit ? rows.at(-1)!.revision : null });
    });
  }
  receipt(who: CorePrincipal, id: string) { CrmIdSchema.parse(id); return this.run(who, "read", "original_receipt", async (_tx, store) => {
    const receipt = await store.original(id); return CrmAgentGoalReceiptLookupSchema.parse(receipt ? { status: "recorded", receipt } : { status: "unavailable" });
  }); }
  private async researchSourceOn(tx: Tx, who: CorePrincipal, raw: unknown, purpose: "business" | "original_receipt", minimumDataVersion: string) {
    if (!tx || "$transaction" in tx) throw new CrmError("denied", "研究Task来源须在当前原事务中核定");
    const request = CrmAgentResearchTaskRequestSchema.parse(raw);
    const lease = await this.input.authority.human(tx, who, purpose === "business" ? "run" : "read", purpose, minimumDataVersion);
    await new PostgresCrmRepository(tx, who.tenantId, async () => { throw new CrmError("denied", "研究Task来源不能更改配置"); }).lockSettings();
    const store = new PostgresCrmAgentGoals(tx, who.tenantId, who.subjectId), current = await store.read(request.goalId);
    if (!current) throw new CrmError("not_found", "原研究目标不在本人范围");
    const original = await store.version(request.goalId, request.expectedRevision);
    if (!original.plan || original.plan.version !== request.expectedPlanVersion) throw new CrmError("revision_conflict", "原研究计划版本不吻合");
    this.definition(original.definition); this.plans(original.definition, original.plan.steps);
    if (purpose === "business") {
      this.revision(current, request.expectedRevision);
      if (requestFingerprint(current) !== requestFingerprint(original) || this.missing(current).length
        || current.definition.boundary?.scope.kind !== "selected" || current.definition.limits.outboundMessages !== 0
        || current.definition.limits.sourceQueries !== 0 || !current.plan?.steps.length)
        throw new CrmError("state_conflict", "先核定当前完整的只读研究计划；模型、发现与外发不由本入口启动");
      await this.sources(tx, who, current.definition);
    }
    const inputHash = requestFingerprint({ goalId: original.id, revision: original.revision, definitionHash: original.definitionHash, plan: original.plan });
    await lease.revalidate(); return { request, inputHash, original };
  }
  /** 原公共Task创建/收据参加者在其自己的事务中使用；不另开事务、不创建Task、不释放目标正文。 */
  async researchTaskSourceOn(tx: Tx, who: CorePrincipal, raw: unknown, purpose: "business" | "original_receipt") {
    const source = await this.researchSourceOn(tx, who, raw, purpose, "0.14.0");
    return { ...source.request, inputHash: source.inputHash, expiresAt: source.original.definition.deadline };
  }
  /** 原Run参加者只取选定引用及限额；原收据目的不重新读取旧客户正文或授新工作。 */
  async researchRunSourceOn(tx: Tx, who: CorePrincipal, raw: unknown, purpose: "business" | "original_receipt" = "business") {
    const source = await this.researchSourceOn(tx, who, raw, purpose, "0.15.0");
    return { ...source.request, inputHash: source.inputHash, expiresAt: source.original.definition.deadline!,
      steps: source.original.plan!.steps, limits: source.original.definition.limits };
  }
}
