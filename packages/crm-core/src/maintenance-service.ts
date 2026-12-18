import { crmPlatformData } from "./platform-data-port";
/** 本人维护草稿、原发布和动作映射；到期依据单独审计，名单不授联系资格，实际运输沿原触达执行者。 */
import { randomUUID } from "node:crypto";
import { HttpException } from "@nestjs/common";
import type { CoreManifest, CorePrincipal } from "@rental-os/core-contracts";
import { combineAutomationEvents, registerPlatformEvents } from "@rental-os/core-contracts/platform-events";
import { AutomationRulesApplication, PlatformAutomationManagementAuthority, AUTOMATION_TRANSACTION_OPTIONS, parseAutomationSchedule,
  type AutomationDatabase, type AutomationIdentityReader, type StoredAutomationRule } from "@rental-os/platform-server/automation";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { PlatformCoreAccess, PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import { createCrmEvents } from "./events";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmCustomerRepository } from "./customer-postgres";
import { resolveCrmCustomerId } from "./customer-merge-location";
import { createCrmMaintenanceAuthority } from "./maintenance-platform";
import { PostgresCrmMaintenance } from "./maintenance-postgres";
import { PostgresCrmMaintenanceControls, crmMaintenanceTakeoverScope } from "./maintenance-control-postgres";
import { crmMaintenanceBasisReadable, readCrmMaintenanceMatches } from "./maintenance-evaluation";
import { createCrmMaintenanceActions } from "./maintenance-actions";
import type { CrmOutreachChannel } from "./outreach-delivery-service";
import { createCrmMaintenanceAutomationActions, crmMaintenanceAutomationDefinition } from "./maintenance-definition";
import { CrmMaintenanceInputSchema, CreateCrmMaintenanceSchema, UpdateCrmMaintenanceSchema, PublishCrmMaintenanceSchema, DisableCrmMaintenanceSchema,
  CrmMaintenanceRecipeSchema, CrmMaintenanceReceiptSchema, CrmMaintenanceReceiptLookupSchema, CrmMaintenancePageSchema, CrmMaintenanceReadSchema,
  CrmMaintenanceQuerySchema, CrmMaintenancePreviewSchema, CrmMaintenancePublicationSchema, CrmMaintenanceTriggerQuerySchema, CrmMaintenanceTriggerPageSchema,
  CrmMaintenanceOptionsSchema, TakeoverCrmMaintenanceSchema, PreviewCrmMaintenanceResumeSchema, ResumeCrmMaintenanceSchema,
  CrmMaintenanceTakeoverSchema, CrmMaintenanceResumePreviewSchema, CrmMaintenanceTakeoverHistorySchema,
  SaveCrmMaintenanceDueDateSchema, RevokeCrmMaintenanceDueDateSchema, CrmMaintenanceDueDateSchema, CrmMaintenanceDueDateListSchema,
  CrmMaintenanceDueDateReceiptSchema, CrmMaintenanceDueDateReceiptLookupSchema, CrmMaintenanceDueDateVersionSchema, CrmMaintenanceDueDateHistorySchema,
  type CrmMaintenanceRecipe, type CrmMaintenanceInput, type CrmMaintenanceReceipt, type CrmMaintenanceDueDateReceipt } from "./maintenance-contracts";
export interface CrmMaintenanceDependencies<Tx extends PlatformCoreTransaction> {
  database: AutomationDatabase<Tx>; principals: PlatformPrincipalAuthority<Tx>; users: AutomationIdentityReader<Tx>;
  access: PlatformCoreAccess<Tx>; audit: PlatformCoreBusinessAudit<Tx>; manifest: CoreManifest;
  workerState?: () => "disabled" | "stopped" | "running"; eventHandoffConfigured: boolean;
  channel?: CrmOutreachChannel<Tx>; outreachWorkerState?: () => "disabled" | "stopped" | "running";
}
export class CrmMaintenanceService<Tx extends PlatformCoreTransaction> {
  private readonly authority;
  private readonly actions;
  constructor(private readonly input: CrmMaintenanceDependencies<Tx>, private readonly clock: () => Date = () => new Date()) {
    this.authority = createCrmMaintenanceAuthority(input); this.actions = createCrmMaintenanceActions(input, clock);
  }
  private status() { return { worker: this.input.workerState?.() ?? "unavailable" as const,
    outreachWorker: this.input.channel ? this.input.outreachWorkerState?.() ?? "unavailable" as const : "unavailable" as const,
    eventHandoff: this.input.eventHandoffConfigured ? "configured" as const : "unavailable" as const }; }
  private now() { const at = this.clock(); if (!Number.isFinite(at.getTime())) throw new CrmError("state_conflict", "维护时钟不可核定"); return at; }
  private run<T>(principal: CorePrincipal, action: "read" | "manage" | "publish" | "date-read" | "date-manage" | "takeover" | "resume" | "control-read", purpose: "business" | "original_receipt",
    work: (tx: Tx, store: PostgresCrmMaintenance, settings: PostgresCrmRepository, fields: (definition: CrmMaintenanceInput, controlRead?: boolean) => Promise<void>, takeoverAvailable: boolean) => Promise<T>) {
    return this.input.database.$transaction(async tx => {
      try {
        const leases = [await this.authority.human(tx, principal, action, purpose)], settings = new PostgresCrmRepository(tx, principal.tenantId, async () => { throw Error("Maintenance cannot modify CRM settings"); });
        await settings.lockSettings();
        const result = await work(tx, new PostgresCrmMaintenance(tx, principal.tenantId, principal.subjectId), settings,
          async (definition, controlRead) => { leases.push(await this.authority.human(tx, principal, controlRead ? "control-read" : action, purpose, definition)); }, leases[0].takeoverAvailable);
        for (const lease of leases) await lease.revalidate(); return result;
      } catch (error) {
        if (error instanceof HttpException && error.getStatus() === 403) throw new CrmError("denied", "当前身份或公共维护委托资格已失效");
        if (error instanceof HttpException && error.getStatus() === 409) throw new CrmError("state_conflict", "原公共规则已变化，请先读取原状态");
        if (error instanceof HttpException && error.getStatus() === 400) throw new CrmError("state_conflict", "维护委托不符合当前公开规则与容量限制");
        throw error;
      }
    }, AUTOMATION_TRANSACTION_OPTIONS);
  }
  private async own(store: PostgresCrmMaintenance, id: string) {
    CrmIdSchema.parse(id); const value = await store.read(id); if (!value) throw new CrmError("not_found", "维护配方不在当前本人范围");
    if (value.publication && requestFingerprint(value.publication) !== requestFingerprint(await store.version(id, value.publication.version))) throw new CrmError("state_conflict", "维护映射与冻结版本不同");
    return value;
  }
  private definition(input: unknown) {
    const value = CrmMaintenanceInputSchema.parse(input);
    if (value.action?.kind === "outreach" && (value.scenario.kind === "welcome" || new Set(value.action.targets.map(target => target.customerId)).size !== value.action.targets.length))
      throw new CrmError("state_conflict", "欢迎先建立负责人任务；维护外发每个客户只能选择一个原关系授权");
    if (new Set(value.criteria.tagsAll).size !== value.criteria.tagsAll.length) throw new CrmError("state_conflict", "维护标签条件不能重复");
    if (value.scenario.kind === "welcome" && (value.criteria.minimumAgeDays || value.criteria.sinceContactDays))
      throw new CrmError("state_conflict", "新客户欢迎只处理未来创建事件，不能设建档或未联系天数来回放历史");
    return value;
  }
  private fingerprint(principal: CorePrincipal, action: string, id: string | null, command: unknown) { return requestFingerprint([principal.tenantId, principal.subjectId, "crm.maintenance." + action, id, command]); }
  private async persist(tx: Tx, store: PostgresCrmMaintenance, previous: CrmMaintenanceRecipe | undefined, next: CrmMaintenanceRecipe,
    operationId: string, fingerprint: string, action: CrmMaintenanceReceipt["action"]) {
    await store.save(previous, next);
    const result = CrmMaintenanceReceiptSchema.parse({ operationId, recipeId: next.id, revision: next.revision, action, version: next.publication?.version ?? null });
    await store.receipt(result, fingerprint);
    await this.input.audit.recordCoreBusinessReceipt(tx, { tenantId: store.tenantId, userId: store.ownerId, coreId: "crm", targetType: "crm-maintenance-recipe",
      targetId: next.id, operationId, revision: next.revision, fingerprint, state: action });
    await new PostgresCrmMaintenanceControls(tx, store.tenantId, store.ownerId).assertRecipe(next); return result;
  }
  query(principal: CorePrincipal, input: unknown) {
    const query = CrmMaintenanceQuerySchema.parse(input);
    return this.run(principal, "read", "business", async (tx, store, _settings, fields) => {
      // 原配方至多100份；先核当前字段和每个关系，再分页/计数，旧目标ID不能通过列表泄露。
      const current = await store.list(0, 100), rows = [];
      if (current.total !== current.rows.length) throw new CrmError("state_conflict", "当前维护配方不能完整核定");
      for (const recipe of current.rows) {
        try {
          await this.verifyRead(tx, principal, recipe, fields); rows.push(recipe);
        } catch (error) {
          if (!(error instanceof CrmError && ["denied", "not_found"].includes(error.code))) throw error;
        }
      }
      return CrmMaintenancePageSchema.parse({ rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length, ...this.status() });
    });
  }
  options(principal: CorePrincipal, input: unknown) {
    CrmMaintenanceQuerySchema.pick({}).strict().parse(input);
    return this.run(principal, "manage", "business", async (_tx, _store, settings) => {
      const config = await settings.settings(), pipeline = config && await settings.pipeline(config.pipelineVersion);
      if (!config || !pipeline) throw new CrmError("not_initialized", "原来源或销售流程不可核定");
      return CrmMaintenanceOptionsSchema.parse({ sources: config.sources.filter(source => source.active).map(source => ({ id: source.id, name: source.name })),
        pipelineVersion: pipeline.version, stages: pipeline.stages.map(stage => ({ id: stage.id, name: stage.name })) });
    });
  }
  read(principal: CorePrincipal, id: string, input: unknown) {
    CrmMaintenanceQuerySchema.pick({}).strict().parse(input);
    return this.run(principal, "read", "business", async (tx, store, _settings, fields, takeoverAvailable) => {
      const recipe = await this.own(store, id); await this.verifyRead(tx, principal, recipe, fields);
      const takeover = await new PostgresCrmMaintenanceControls(tx, store.tenantId, store.ownerId).assertRecipe(recipe);
      let visibleTakeover;
      if (takeover && takeoverAvailable) {
        try {
          for (const version of [takeover.scope.version, ...(takeover.resumedVersion ? [takeover.resumedVersion] : [])]) {
            const publication = await store.version(id, version); await fields(publication.definition, true); await this.actions.verifyRead(tx, principal, publication.definition);
          }
          visibleTakeover = takeover;
        } catch (error) {
          if (!(error instanceof CrmError && ["denied", "not_found"].includes(error.code) || error instanceof HttpException && error.getStatus() === 403)) throw error;
        }
      }
      return CrmMaintenanceReadSchema.parse({ recipe, ...this.status(), takeoverAvailable, ...(visibleTakeover ? { takeover: visibleTakeover } : {}) });
    });
  }
  private async verifyRead(tx: Tx, principal: CorePrincipal, recipe: CrmMaintenanceRecipe, fields: (definition: CrmMaintenanceInput) => Promise<void>) {
    for (const definition of [recipe.definition, ...(recipe.publication ? [recipe.publication.definition] : [])]) {
      await fields(definition); await this.actions.verifyRead(tx, principal, definition);
    }
  }
  private stopRules(tx: Tx) {
    return new AutomationRulesApplication({ $transaction: <T>(work: (same: Tx) => Promise<T>) => work(tx) }, new PlatformAutomationManagementAuthority(this.input.principals),
      combineAutomationEvents(createCrmEvents(this.input.manifest), registerPlatformEvents([])), createCrmMaintenanceAutomationActions(this.input.manifest), {
        assertDefinition: async () => { throw new CrmError("denied", "人工停止不修改发布内容"); }, assertExecution: async () => { throw new CrmError("denied", "人工停止不读取其他执行"); }
      });
  }
  private async publicRule(tx: Tx, principal: CorePrincipal, recipe: CrmMaintenanceRecipe) {
    if (!recipe.publication) throw new CrmError("state_conflict", "该配方没有原维护发布范围");
    const [row] = await crmPlatformData(tx).readAutomationRule2<StoredAutomationRule[]>([principal.tenantId, recipe.publication.ruleId]);
    if (!row || row.createdBy !== principal.subjectId || !Number.isSafeInteger(row.revision) || row.revision < 1
      || !Number.isSafeInteger(row.publishedVersion) || row.publishedVersion! < recipe.publication.ruleVersion || row.publishedVersion! > 1000)
      throw new CrmError("state_conflict", "原公共维护规则或不可变版本不能核定");
    return row;
  }
  private async held(store: PostgresCrmMaintenance, id: string, command: ReturnType<typeof PreviewCrmMaintenanceResumeSchema.parse>) {
    const recipe = await this.own(store, id);
    if (recipe.revision !== command.expectedRevision || recipe.revision === Number.MAX_SAFE_INTEGER || recipe.takeover?.id !== command.takeoverId
      || recipe.takeover.revision !== command.expectedTakeoverRevision) throw new CrmError("revision_conflict", "人工接管或维护草稿已变化，请重读");
    if (recipe.state !== "paused" || recipe.takeover.state !== "held") throw new CrmError("state_conflict", "该维护范围没有待恢复的人工接管");
    const controls = new PostgresCrmMaintenanceControls(store.tx, store.tenantId, store.ownerId), takeover = await controls.read(command.takeoverId);
    return { recipe, controls, takeover };
  }
  private matchHash(rows: Awaited<ReturnType<typeof readCrmMaintenanceMatches>>) {
    return requestFingerprint(rows.map(row => ({ customerId: row.customerId, customerRevision: row.customerRevision, basisHash: row.basisHash })));
  }
  takeover(principal: CorePrincipal, id: string, input: unknown) {
    const command = TakeoverCrmMaintenanceSchema.parse(input), fingerprint = this.fingerprint(principal, "takeover", id, command);
    return this.run(principal, "takeover", "original_receipt", async (tx, store) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const current = await this.own(store, id), at = this.now();
      if (current.revision !== command.expectedRevision || current.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "维护已变化，请重读");
      if (!current.publication || current.takeover?.state === "held") throw new CrmError("state_conflict", "接管须有原发布范围，原接管不能重复建立");
      if (new Date(command.until).toISOString() !== command.until || Date.parse(command.until) <= at.getTime() || Date.parse(command.until) > at.getTime() + 365 * 86400000)
        throw new CrmError("state_conflict", "接管期限须在未来且不超过365天；到期后仍须显式恢复");
      const rule = await this.publicRule(tx, principal, current), disabled = await this.stopRules(tx).disable(rule.id, rule.revision);
      const controls = new PostgresCrmMaintenanceControls(tx, store.tenantId, store.ownerId), takeover = CrmMaintenanceTakeoverSchema.parse({ id: randomUUID(),
        recipeId: id, ownerId: principal.subjectId, revision: 1, state: "held", takenBy: principal.subjectId, takenAt: at.toISOString(), until: command.until,
        reason: command.reason, scope: crmMaintenanceTakeoverScope(current.publication) });
      await controls.save(undefined, takeover);
      const next = CrmMaintenanceRecipeSchema.parse({ ...current, revision: current.revision + 1, state: "paused", ruleRevision: disabled.revision,
        takeover: { id: takeover.id, revision: takeover.revision, state: takeover.state }, updatedAt: at.toISOString() });
      return this.persist(tx, store, current, next, command.operationId, fingerprint, "taken-over");
    });
  }
  resumePreview(principal: CorePrincipal, id: string, input: unknown) {
    const command = PreviewCrmMaintenanceResumeSchema.parse(input);
    return this.run(principal, "resume", "business", async (tx, store, _settings, fields) => {
      const { recipe, controls, takeover } = await this.held(store, id, command); await fields(recipe.definition); await this.actions.verifyRead(tx, principal, recipe.definition);
      const at = this.now(), rows = await readCrmMaintenanceMatches(tx, principal.tenantId, principal.subjectId, recipe.definition, at), rule = await this.publicRule(tx, principal, recipe);
      const preview = await controls.preview({ id: randomUUID(), recipeId: id, ownerId: principal.subjectId, recipeRevision: recipe.revision,
        takeoverId: takeover.id, takeoverRevision: takeover.revision, definitionHash: recipe.definitionHash, matchesHash: this.matchHash(rows),
        ruleRevision: rule.revision, observedAt: at.toISOString(), expiresAt: new Date(at.getTime() + 300000).toISOString() });
      return CrmMaintenanceResumePreviewSchema.parse({ rows, total: rows.length, observedAt: preview.observedAt, definitionHash: recipe.definitionHash,
        futureEventsOnly: recipe.definition.scenario.kind === "welcome", previewId: preview.id, recipeRevision: recipe.revision,
        takeoverId: takeover.id, takeoverRevision: takeover.revision, expiresAt: preview.expiresAt });
    });
  }
  resume(principal: CorePrincipal, id: string, input: unknown) {
    const command = ResumeCrmMaintenanceSchema.parse(input), fingerprint = this.fingerprint(principal, "resume", id, command);
    return this.run(principal, "resume", "business", async (tx, store, settings, fields) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const { recipe, controls, takeover } = await this.held(store, id, command), at = this.now(); await fields(recipe.definition);
      const preview = await controls.originalPreview(id, command.previewId), rule = await this.publicRule(tx, principal, recipe);
      const matches = await readCrmMaintenanceMatches(tx, principal.tenantId, principal.subjectId, recipe.definition, at);
      if (preview.recipeRevision !== recipe.revision || preview.takeoverId !== takeover.id || preview.takeoverRevision !== takeover.revision
        || preview.definitionHash !== recipe.definitionHash || preview.matchesHash !== this.matchHash(matches) || preview.ruleRevision !== rule.revision
        || new Date(preview.observedAt).toISOString() !== preview.observedAt || new Date(preview.expiresAt).toISOString() !== preview.expiresAt
        || Date.parse(preview.expiresAt) - Date.parse(preview.observedAt) !== 300000 || preview.observedAt > at.toISOString() || preview.expiresAt <= at.toISOString())
        throw new CrmError("revision_conflict", "恢复预览、当前候选或原公共规则已变化，请重新预览");
      // 公共规则可能已在门面之外变化；只用当前原规则修订发布新版本，不接回任何旧运行。
      const published = await this.publishVersion(tx, store, settings, principal, recipe, command, fields, rule.publishedVersion! + 1, rule.revision);
      const resumed = CrmMaintenanceTakeoverSchema.parse({ ...takeover, revision: 2, state: "resumed", resumedAt: at.toISOString(), resumedBy: principal.subjectId,
        resumedVersion: published.publication!.version, resumedPublicationHash: requestFingerprint(published.publication), resumeReason: command.reason });
      await controls.save(takeover, resumed);
      const next = CrmMaintenanceRecipeSchema.parse({ ...published, takeover: { id: resumed.id, revision: resumed.revision, state: resumed.state } });
      const result = await this.persist(tx, store, recipe, next, command.operationId, fingerprint, "resumed"); await controls.consumePreview(id, preview.id); return result;
    });
  }
  takeoverHistory(principal: CorePrincipal, id: string, input: unknown) {
    const query = CrmMaintenanceQuerySchema.parse(input);
    return this.run(principal, "control-read", "original_receipt", async (tx, store, _settings, fields) => {
      await this.own(store, id); const rows = [];
      for (const entry of await new PostgresCrmMaintenanceControls(tx, store.tenantId, store.ownerId).history(id)) {
        try {
          for (const version of [entry.scope.version, ...(entry.resumedVersion ? [entry.resumedVersion] : [])]) {
            const publication = await store.version(id, version); await fields(publication.definition); await this.actions.verifyRead(tx, principal, publication.definition);
          }
          rows.push(entry);
        } catch (error) { if (!(error instanceof CrmError && ["denied", "not_found"].includes(error.code))) throw error; }
      }
      return CrmMaintenanceTakeoverHistorySchema.parse({ rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length });
    });
  }
  preview(principal: CorePrincipal, input: unknown) {
    const definition = this.definition(input);
    return this.run(principal, "manage", "business", async (tx, _store, _settings, fields) => {
      await fields(definition); const at = this.now(), rows = await readCrmMaintenanceMatches(tx, principal.tenantId, principal.subjectId, definition, at);
      return CrmMaintenancePreviewSchema.parse({ rows, total: rows.length, observedAt: at.toISOString(), definitionHash: requestFingerprint(definition), futureEventsOnly: definition.scenario.kind === "welcome" });
    });
  }
  create(principal: CorePrincipal, input: unknown) {
    const command = CreateCrmMaintenanceSchema.parse(input), fingerprint = this.fingerprint(principal, "create", null, command);
    return this.run(principal, "manage", "business", async (tx, store, _settings, fields) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const { operationId: _operation, reason: _reason, ...values } = command, definition = this.definition(values); await fields(definition);
      const at = this.now().toISOString(), next = CrmMaintenanceRecipeSchema.parse({ id: randomUUID(), ownerId: principal.subjectId, revision: 1, state: "draft",
        definition, definitionHash: requestFingerprint(definition), publication: null, ruleRevision: null, createdAt: at, updatedAt: at });
      return this.persist(tx, store, undefined, next, command.operationId, fingerprint, "created");
    });
  }
  update(principal: CorePrincipal, id: string, input: unknown) {
    const command = UpdateCrmMaintenanceSchema.parse(input), fingerprint = this.fingerprint(principal, "update", id, command);
    return this.run(principal, "manage", "business", async (tx, store, _settings, fields) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const current = await this.own(store, id);
      if (current.revision !== command.expectedRevision || current.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "维护已变化，请重读");
      if (current.state === "active") throw new CrmError("state_conflict", "先停用原委托，再修改配方");
      const { operationId: _operation, reason: _reason, expectedRevision: _revision, ...values } = command, definition = this.definition(values); await fields(definition);
      return this.persist(tx, store, current, CrmMaintenanceRecipeSchema.parse({ ...current, definition, definitionHash: requestFingerprint(definition), revision: current.revision + 1,
        updatedAt: this.now().toISOString() }), command.operationId, fingerprint, "updated");
    });
  }
  publish(principal: CorePrincipal, id: string, input: unknown) {
    const command = PublishCrmMaintenanceSchema.parse(input), fingerprint = this.fingerprint(principal, "publish", id, command);
    return this.run(principal, "publish", "business", async (tx, store, settings, fields) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const current = await this.own(store, id);
      if (current.takeover?.state === "held") throw new CrmError("state_conflict", "维护范围正在人工接管，必须重新预览并显式恢复");
      const next = await this.publishVersion(tx, store, settings, principal, current, command, fields);
      return this.persist(tx, store, current, next, command.operationId, fingerprint, "published");
    });
  }
  private async publishVersion(tx: Tx, store: PostgresCrmMaintenance, settings: PostgresCrmRepository, principal: CorePrincipal,
    current: CrmMaintenanceRecipe, command: ReturnType<typeof PublishCrmMaintenanceSchema.parse>, fields: (definition: CrmMaintenanceInput) => Promise<void>,
    version = (current.publication?.version ?? 0) + 1, ruleRevision = current.ruleRevision) {
      const id = current.id, at = this.now(); await fields(current.definition);
      if (current.revision !== command.expectedRevision || current.revision === Number.MAX_SAFE_INTEGER || current.definitionHash !== command.draftHash) throw new CrmError("revision_conflict", "维护发布条件已变化，请重读并预览");
      if (current.state === "active" || this.status().worker !== "running" || current.definition.scenario.kind === "welcome" && !this.input.eventHandoffConfigured)
        throw new CrmError("state_conflict", "实际Worker及所需事件交接须就绪，原配方须先停用");
      if (version > 1000 || ![command.startsAt, command.endsAt].every(value => new Date(value).toISOString() === value)
        || new Set(command.weekdays).size !== command.weekdays.length || Date.parse(command.startsAt) <= at.getTime() || Date.parse(command.endsAt) <= Date.parse(command.startsAt))
        throw new CrmError("state_conflict", "维护委托须从未来开始，期限和星期不得重复");
      await this.actions.verifyPublication(tx, principal, current.definition, command.startsAt);
      const executionLease = current.definition.action ? await this.authority.delegate(tx,
        { tenantId: principal.tenantId, userId: principal.subjectId, audience: "operator" }, "business", current.definition) : undefined;
      const config = await settings.settings(); if (!config) throw new CrmError("not_initialized", "CRM尚未完成配置");
      const schedule = current.definition.scenario.kind === "welcome" ? null : parseAutomationSchedule({ kind: "daily", timeZone: config.timeZone,
        localTime: command.localTime, weekdays: command.weekdays, startsAt: command.startsAt, endsAt: command.endsAt, missingTime: "skip", repeatedTime: "earlier",
        catchUp: "skip", catchUpLimit: 1, catchUpHours: 24, overlap: "skip" });
      const definition = crmMaintenanceAutomationDefinition({ name: current.definition.name, recipeId: id, version, definitionHash: current.definitionHash, schedule, startsAt: command.startsAt, endsAt: command.endsAt });
      const rules = new AutomationRulesApplication({ $transaction: <T>(work: (same: Tx) => Promise<T>) => work(tx) }, new PlatformAutomationManagementAuthority(this.input.principals),
        combineAutomationEvents(createCrmEvents(this.input.manifest), registerPlatformEvents([])), createCrmMaintenanceAutomationActions(this.input.manifest), {
          assertDefinition: async (same, user, supplied) => {
            if (same !== tx || user.id !== principal.subjectId || user.tenantId !== principal.tenantId || requestFingerprint(supplied) !== requestFingerprint(definition)) throw new CrmError("denied", "维护发布必须沿原操作者与固定定义");
            await fields(current.definition);
          }, assertExecution: async () => { throw new CrmError("denied", "维护发布不能读取其他执行"); }
        });
      const saved = await rules.save({ ...(current.publication ? { id: current.publication.ruleId, revision: ruleRevision! } : {}), definition });
      const published = await rules.publish(saved.id, saved.revision, requestFingerprint(definition));
      if (published.publishedVersion !== version || published.delegateUserId !== principal.subjectId || published.publishedHash !== requestFingerprint(definition)) throw new CrmError("state_conflict", "原公共维护发布版本不一致");
      const publication = CrmMaintenancePublicationSchema.parse({ recipeId: id, version, definition: current.definition, definitionHash: current.definitionHash, schedule,
        startsAt: command.startsAt, endsAt: command.endsAt, ruleId: published.id, ruleVersion: published.publishedVersion, ruleHash: published.publishedHash, publishedBy: principal.subjectId, publishedAt: published.updatedAt,
        ...(executionLease ? { delegationHash: executionLease.signature } : {}) });
      const next = CrmMaintenanceRecipeSchema.parse({ ...current, publication, ruleRevision: published.revision, state: "active", revision: current.revision + 1, updatedAt: at.toISOString() });
      await store.appendVersion(publication); await executionLease?.revalidate(); return next;
  }
  disable(principal: CorePrincipal, id: string, input: unknown) {
    const command = DisableCrmMaintenanceSchema.parse(input), fingerprint = this.fingerprint(principal, "disable", id, command);
    return this.run(principal, "publish", "original_receipt", async (tx, store) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const current = await this.own(store, id);
      if (current.revision !== command.expectedRevision || current.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "维护已变化，请重读");
      if (!current.publication || current.state !== "active") throw new CrmError("state_conflict", "该配方没有活动委托");
      const disabled = await this.stopRules(tx).disable(current.publication.ruleId, current.ruleRevision!);
      return this.persist(tx, store, current, CrmMaintenanceRecipeSchema.parse({ ...current, revision: current.revision + 1, state: "paused",
        ruleRevision: disabled.revision, updatedAt: this.now().toISOString() }), command.operationId, fingerprint, "disabled");
    });
  }
  triggers(principal: CorePrincipal, id: string, input: unknown) {
    const query = CrmMaintenanceTriggerQuerySchema.parse(input);
    return this.run(principal, "read", "business", async (tx, store, _settings, fields) => {
      const recipe = await this.own(store, id), at = this.now();
      if (!recipe.publication) return CrmMaintenanceTriggerPageSchema.parse({ rows: [], total: 0, observedAt: at.toISOString(), version: null });
      await fields(recipe.publication.definition);
      const previous = await store.triggers(id, recipe.publication.version), customers = new PostgresCrmCustomerRepository(tx, principal.tenantId, async () => { throw Error("Maintenance read only"); });
      const rows = [], matches = recipe.publication.definition.scenario.kind === "welcome" ? null
        : new Set((await readCrmMaintenanceMatches(tx, principal.tenantId, principal.subjectId, recipe.publication.definition, at)).map(m => `${m.customerId}:${m.basisHash}`));
      for (const entry of previous) {
        const customer = await customers.customer(entry.customerId, principal.subjectId);
        if (!customer || customer.archived || customer.mergedIntoId || !await crmMaintenanceBasisReadable(tx, principal.tenantId, principal.subjectId, customer.id, entry.basis)) continue;
        const current = matches ? matches.has(`${entry.customerId}:${entry.basisHash}`)
          : (await readCrmMaintenanceMatches(tx, principal.tenantId, principal.subjectId, recipe.publication.definition, at,
            entry.basis.kind === "created" ? { customerId: entry.customerId, eventId: entry.basis.eventId, at: entry.basis.at } : undefined)).some(m => m.basisHash === entry.basisHash);
        const eligible = current && recipe.state === "active" && Date.parse(recipe.publication.endsAt) > at.getTime();
        const effect = recipe.publication.definition.action ? await this.actions.original(tx, principal, recipe.publication, entry,
          { revalidate: () => fields(recipe.publication!.definition) }) : undefined;
        if (!query.includeExited && (entry.state !== "pending" || !eligible && !effect)) continue;
        rows.push({ ...entry, name: customer.name, currentlyMatches: eligible, ...(effect ? { effect } : {}) });
      }
      return CrmMaintenanceTriggerPageSchema.parse({ rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length, observedAt: at.toISOString(), version: recipe.publication.version });
    });
  }
  outreachOptions(principal: CorePrincipal, input: unknown) {
    CrmMaintenanceQuerySchema.pick({}).strict().parse(input);
    return this.run(principal, "manage", "business", tx => this.actions.options(tx, principal));
  }
  receipt(principal: CorePrincipal, id: string, input: unknown) {
    CrmIdSchema.parse(id); CrmMaintenanceQuerySchema.pick({}).strict().parse(input);
    return this.run(principal, "read", "original_receipt", async (_tx, store) => { const receipt = await store.original(id);
      return CrmMaintenanceReceiptLookupSchema.parse(receipt ? { status: "recorded", receipt } : { status: "unavailable" }); });
  }
  private async customer(tx: Tx, principal: CorePrincipal, id: string, editable = false) {
    CrmIdSchema.parse(id); const value = await new PostgresCrmCustomerRepository(tx, principal.tenantId, async () => { throw Error("Maintenance cannot modify customer"); }).customer(id, principal.subjectId);
    if (!value || value.mergedIntoId) throw new CrmError("not_found", "到期依据的客户不在当前本人范围");
    if (editable && value.archived) throw new CrmError("state_conflict", "已归档客户不能新增或纠正到期依据"); return value;
  }
  private async originalCustomer(tx: Tx, principal: CorePrincipal, id: string) {
    const currentId = await resolveCrmCustomerId(tx, principal.tenantId, id);
    if (!currentId) throw new CrmError("not_found", "原到期依据的最终客户不可读");
    return this.customer(tx, principal, currentId);
  }
  dueDates(principal: CorePrincipal, customerId: string, input: unknown) {
    CrmMaintenanceQuerySchema.pick({}).strict().parse(input);
    return this.run(principal, "date-read", "business", async (tx, store) => { const customer = await this.originalCustomer(tx, principal, customerId);
      return CrmMaintenanceDueDateListSchema.parse({ rows: await store.dueDates(customerId),
        ...(customer.id !== customerId ? { historyOnly: true, currentCustomerId: customer.id } : {}) }); });
  }
  saveDueDate(principal: CorePrincipal, customerId: string, id: string | null, input: unknown) {
    const command = SaveCrmMaintenanceDueDateSchema.parse(input), fingerprint = this.fingerprint(principal, "due-date-save", id, { customerId, command });
    return this.run(principal, "date-manage", "business", async (tx, store) => {
      const original = await store.dueDateOriginal(command.operationId, fingerprint); if (original) { await this.originalCustomer(tx, principal, original.customerId); return original; }
      await this.customer(tx, principal, customerId, true); if (id) CrmIdSchema.parse(id);
      const dates = await store.dueDates(customerId), previous = id ? dates.find(date => date.id === id) : undefined;
      if (id && !previous) throw new CrmError("not_found", "到期依据不在当前本人范围");
      if (command.expectedRevision !== (previous?.revision ?? 0) || (previous?.revision ?? 0) >= 1000) throw new CrmError("revision_conflict", "到期依据已变化，请重读");
      if (!previous && dates.length >= 20) throw new CrmError("state_conflict", "该客户到期依据已达保留上限");
      if (new Date(command.expiresAt).toISOString() !== command.expiresAt) throw new CrmError("state_conflict", "到期日期必须实际有效");
      const { operationId: _operation, expectedRevision: _revision, reason: _reason, ...values } = command, at = this.now().toISOString();
      const next = CrmMaintenanceDueDateSchema.parse({ ...values, id: previous?.id ?? randomUUID(), customerId, ownerId: principal.subjectId,
        revision: command.expectedRevision + 1, revoked: false, createdAt: previous?.createdAt ?? at, updatedAt: at,
        ...(previous?.mergeOrigin ? { mergeOrigin: previous.mergeOrigin } : {}) });
      await store.saveDueDate(previous, next, command.reason);
      const result = CrmMaintenanceDueDateReceiptSchema.parse({ operationId: command.operationId, customerId, dueDateId: next.id, revision: next.revision, action: "saved" });
      return this.dateReceipt(tx, store, result, fingerprint);
    });
  }
  revokeDueDate(principal: CorePrincipal, customerId: string, id: string, input: unknown) {
    CrmIdSchema.parse(id); const command = RevokeCrmMaintenanceDueDateSchema.parse(input), fingerprint = this.fingerprint(principal, "due-date-revoke", id, { customerId, command });
    return this.run(principal, "date-manage", "original_receipt", async (tx, store) => {
      const original = await store.dueDateOriginal(command.operationId, fingerprint); if (original) { await this.originalCustomer(tx, principal, original.customerId); return original; }
      await this.customer(tx, principal, customerId); const previous = (await store.dueDates(customerId)).find(date => date.id === id);
      if (!previous) throw new CrmError("not_found", "到期依据不在当前本人范围");
      if (previous.revision !== command.expectedRevision || previous.revision >= 1000) throw new CrmError("revision_conflict", "到期依据已变化，请重读");
      const next = CrmMaintenanceDueDateSchema.parse({ ...previous, revoked: true, revision: previous.revision + 1, updatedAt: this.now().toISOString() });
      await store.saveDueDate(previous, next, command.reason);
      return this.dateReceipt(tx, store, CrmMaintenanceDueDateReceiptSchema.parse({ operationId: command.operationId, customerId, dueDateId: id, revision: next.revision, action: "revoked" }), fingerprint);
    });
  }
  private async dateReceipt(tx: Tx, store: PostgresCrmMaintenance, result: CrmMaintenanceDueDateReceipt, fingerprint: string) {
    await store.dueDateReceipt(result, fingerprint); await this.input.audit.recordCoreBusinessReceipt(tx, { tenantId: store.tenantId, userId: store.ownerId,
      coreId: "crm", targetType: "crm-maintenance-due-date", targetId: result.dueDateId, operationId: result.operationId, revision: result.revision, fingerprint, state: result.action }); return result;
  }
  dueDateReceipt(principal: CorePrincipal, id: string, input: unknown) {
    CrmIdSchema.parse(id); CrmMaintenanceQuerySchema.pick({}).strict().parse(input);
    return this.run(principal, "date-read", "original_receipt", async (tx, store) => { const receipt = await store.dueDateOriginal(id);
      if (receipt) await this.originalCustomer(tx, principal, receipt.customerId);
      return CrmMaintenanceDueDateReceiptLookupSchema.parse(receipt ? { status: "recorded", receipt } : { status: "unavailable" }); });
  }
  dueDateHistory(principal: CorePrincipal, customerId: string, id: string, input: unknown) {
    CrmIdSchema.parse(id); const query = CrmMaintenanceQuerySchema.parse(input);
    return this.run(principal, "date-read", "business", async (tx, store) => {
      await this.originalCustomer(tx, principal, customerId); if (!(await store.dueDates(customerId)).some(date => date.id === id)) throw new CrmError("not_found", "到期依据历史不在当前范围");
      const rows = await tx.$queryRaw<Array<{ revision: number | bigint; value: unknown }>>`SELECT revision,value FROM "crm_maintenance_due_date_versions"
        WHERE "tenant_id"=${principal.tenantId} AND "due_date_id"=${id} ORDER BY revision DESC LIMIT ${query.limit} OFFSET ${query.offset}`;
      const [count] = await tx.$queryRaw<Array<{ total: number | bigint }>>`SELECT COUNT(*)::int AS total FROM "crm_maintenance_due_date_versions" WHERE "tenant_id"=${principal.tenantId} AND "due_date_id"=${id}`;
      return CrmMaintenanceDueDateHistorySchema.parse({ total: Number(count?.total ?? 0), rows: rows.map(row => {
        const value = CrmMaintenanceDueDateVersionSchema.parse(typeof row.value === "string" ? JSON.parse(row.value) : row.value);
        if (value.date.id !== id || value.date.customerId !== customerId || value.date.ownerId !== principal.subjectId || value.actorId !== principal.subjectId
          || value.date.revision !== Number(row.revision)) throw new CrmError("state_conflict", "原到期依据历史不一致"); return value;
      }) });
    });
  }
}
