/** 本人分群草稿/预览/发布门面；定时计算沿原公共规则，不从名单页直接派发客户触达。 */
import { randomUUID } from "node:crypto";
import { HttpException } from "@nestjs/common";
import type { CoreManifest, CorePrincipal } from "@rental-os/core-contracts";
import { registerCoreEvents } from "@rental-os/core-contracts/events";
import { combineAutomationEvents, registerPlatformEvents } from "@rental-os/core-contracts/platform-events";
import { AutomationRulesApplication, PlatformAutomationManagementAuthority, AUTOMATION_TRANSACTION_OPTIONS, parseAutomationSchedule,
  type AutomationDatabase, type AutomationIdentityReader } from "@rental-os/platform-server/automation";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { PlatformCoreAccess, PlatformCoreBusinessAudit, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import { PostgresCrmRepository } from "./postgres";
import { PostgresCrmCustomerRepository } from "./customer-postgres";
import { createCrmSegmentAuthority } from "./segment-platform";
import { PostgresCrmSegments } from "./segment-postgres";
import { crmSegmentContactBasisReadable, readCrmSegmentMatches } from "./segment-evaluation";
import { createCrmSegmentAutomationActions, crmSegmentAutomationDefinition } from "./segment-automation-definition";
import { CrmSegmentInputSchema, CreateCrmSegmentSchema, UpdateCrmSegmentSchema, PublishCrmSegmentSchema, DisableCrmSegmentSchema,
  CrmSegmentSchema, CrmSegmentReceiptSchema, CrmSegmentReceiptLookupSchema, CrmSegmentPageSchema, CrmSegmentReadSchema,
  CrmSegmentQuerySchema, CrmSegmentPreviewSchema, CrmSegmentPublicationSchema, CrmSegmentMemberQuerySchema, CrmSegmentMemberPageSchema,
  type CrmSegment, type CrmSegmentInput, type CrmSegmentReceipt } from "./segment-contracts";

export interface CrmSegmentInputDependencies<Tx extends PlatformCoreTransaction> {
  database: AutomationDatabase<Tx>; principals: PlatformPrincipalAuthority<Tx>; users: AutomationIdentityReader<Tx>;
  access: PlatformCoreAccess<Tx>; audit: PlatformCoreBusinessAudit<Tx>; manifest: CoreManifest;
  workerState?: () => "disabled" | "stopped" | "running";
}
export class CrmSegmentService<Tx extends PlatformCoreTransaction> {
  private readonly authority;
  constructor(private readonly input: CrmSegmentInputDependencies<Tx>, private readonly clock: () => Date = () => new Date()) {
    this.authority = createCrmSegmentAuthority(input);
  }
  private worker() { return this.input.workerState?.() ?? "unavailable" as const; }
  private now() { const value = this.clock(); if (!Number.isFinite(value.getTime())) throw new CrmError("state_conflict", "分群时钟不可核定"); return value; }
  private run<T>(principal: CorePrincipal, action: "read" | "manage" | "publish", purpose: "business" | "original_receipt",
    work: (tx: Tx, store: PostgresCrmSegments, settings: PostgresCrmRepository,
      fields: (definition: CrmSegmentInput) => Promise<void>) => Promise<T>) {
    return this.input.database.$transaction(async tx => {
      try {
        const leases = [await this.authority.human(tx, principal, action, purpose)], settings = new PostgresCrmRepository(tx, principal.tenantId,
          async () => { throw Error("Segment cannot change CRM settings"); });
        await settings.lockSettings();
        const result = await work(tx, new PostgresCrmSegments(tx, principal.tenantId, principal.subjectId), settings,
          async definition => { leases.push(await this.authority.human(tx, principal, action, purpose, definition.criteria)); });
        for (const lease of leases) await lease.revalidate(); return result;
      } catch (error) {
        // 仅将事务提交前的明确公共拒绝转换为本Core错误；驱动/连接/COMMIT未知继续保留原键。
        if (error instanceof HttpException && error.getStatus() === 403) throw new CrmError("denied", "当前原身份或公共自动化委托资格已失效");
        if (error instanceof HttpException && error.getStatus() === 409) throw new CrmError("state_conflict", "原公共规则已变化，请读取原状态后处理");
        if (error instanceof HttpException && error.getStatus() === 400) throw new CrmError("state_conflict", "分群委托不符合当前公共规则及容量限制");
        throw error;
      }
    }, AUTOMATION_TRANSACTION_OPTIONS);
  }
  private async own(store: PostgresCrmSegments, id: string) {
    CrmIdSchema.parse(id); const value = await store.read(id); if (!value) throw new CrmError("not_found", "维护分群不在当前本人范围");
    if (value.publication && requestFingerprint(value.publication) !== requestFingerprint(await store.version(id, value.publication.version)))
      throw new CrmError("state_conflict", "分群原发布映射与冻结版本不同");
    return value;
  }
  private definition(input: unknown) {
    const value = CrmSegmentInputSchema.parse(input);
    if (new Set(value.criteria.tagsAll).size !== value.criteria.tagsAll.length) throw new CrmError("state_conflict", "分群人工标签条件不能重复");
    return value;
  }
  private fingerprint(principal: CorePrincipal, action: string, id: string | null, command: unknown) {
    return requestFingerprint([principal.tenantId, principal.subjectId, "crm.segment." + action, id, command]);
  }
  private async persist(tx: Tx, store: PostgresCrmSegments, previous: CrmSegment | undefined, next: CrmSegment,
    operationId: string, fingerprint: string, action: CrmSegmentReceipt["action"]) {
    await store.save(previous, next);
    const result = CrmSegmentReceiptSchema.parse({ operationId, segmentId: next.id, revision: next.revision, action, version: next.publication?.version ?? null });
    await store.receipt(result, fingerprint);
    await this.input.audit.recordCoreBusinessReceipt(tx, { tenantId: store.tenantId, userId: store.ownerId, coreId: "crm",
      targetType: "crm-customer-segment", targetId: next.id, operationId, revision: next.revision, fingerprint, state: action }); return result;
  }
  query(principal: CorePrincipal, input: unknown) {
    const query = CrmSegmentQuerySchema.parse(input);
    return this.run(principal, "read", "business", async (_tx, store) => CrmSegmentPageSchema.parse({ ...await store.list(query.offset, query.limit), worker: this.worker() }));
  }
  read(principal: CorePrincipal, id: string, input: unknown) {
    CrmSegmentQuerySchema.pick({}).strict().parse(input);
    return this.run(principal, "read", "original_receipt", async (_tx, store) => CrmSegmentReadSchema.parse({ segment: await this.own(store, id), worker: this.worker() }));
  }
  preview(principal: CorePrincipal, input: unknown) {
    const definition = this.definition(input);
    return this.run(principal, "manage", "business", async (tx, _store, _settings, fields) => {
      await fields(definition); const at = this.now(), rows = await readCrmSegmentMatches(tx, principal.tenantId, principal.subjectId, definition, at);
      return CrmSegmentPreviewSchema.parse({ rows, total: rows.length, observedAt: at.toISOString(), definitionHash: requestFingerprint(definition) });
    });
  }
  create(principal: CorePrincipal, input: unknown) {
    const command = CreateCrmSegmentSchema.parse(input), fingerprint = this.fingerprint(principal, "create", null, command);
    return this.run(principal, "manage", "business", async (tx, store, _settings, fields) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const { operationId: _operation, reason: _reason, ...values } = command, definition = this.definition(values); await fields(definition);
      const at = this.now().toISOString(), next = CrmSegmentSchema.parse({ id: randomUUID(), ownerId: principal.subjectId, revision: 1,
        state: "draft", definition, definitionHash: requestFingerprint(definition), publication: null, ruleRevision: null, createdAt: at, updatedAt: at });
      return this.persist(tx, store, undefined, next, command.operationId, fingerprint, "created");
    });
  }
  update(principal: CorePrincipal, id: string, input: unknown) {
    const command = UpdateCrmSegmentSchema.parse(input), fingerprint = this.fingerprint(principal, "update", id, command);
    return this.run(principal, "manage", "business", async (tx, store, _settings, fields) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const current = await this.own(store, id);
      if (current.revision !== command.expectedRevision || current.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "分群已变化，请重读");
      if (current.state === "active") throw new CrmError("state_conflict", "先停用原委托，再修改分群条件；原版本保持");
      const { operationId: _operation, reason: _reason, expectedRevision: _revision, ...values } = command;
      const definition = this.definition(values); await fields(definition);
      const next = CrmSegmentSchema.parse({ ...current, definition, definitionHash: requestFingerprint(definition),
        revision: current.revision + 1, updatedAt: this.now().toISOString() });
      return this.persist(tx, store, current, next, command.operationId, fingerprint, "updated");
    });
  }
  publish(principal: CorePrincipal, id: string, input: unknown) {
    const command = PublishCrmSegmentSchema.parse(input), fingerprint = this.fingerprint(principal, "publish", id, command);
    return this.run(principal, "publish", "business", async (tx, store, settings, fields) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const current = await this.own(store, id), at = this.now(); await fields(current.definition);
      if (current.revision !== command.expectedRevision || current.revision === Number.MAX_SAFE_INTEGER || current.definitionHash !== command.draftHash)
        throw new CrmError("revision_conflict", "分群发布条件已变化，请重读并预览");
      if (current.state === "active" || this.worker() !== "running") throw new CrmError("state_conflict", "原委托须先停用，且实际公共Worker必须运行才能发布");
      if (new Set(command.weekdays).size !== command.weekdays.length || Date.parse(command.startsAt) <= at.getTime()
        || command.endsAt !== null && Date.parse(command.endsAt) <= Date.parse(command.startsAt))
        throw new CrmError("state_conflict", "分群排期须从未来开始，日期范围和星期不得重复");
      const config = await settings.settings(); if (!config) throw new CrmError("not_initialized", "CRM尚未完成配置");
      const version = (current.publication?.version ?? 0) + 1;
      const schedule = parseAutomationSchedule({ kind: "daily", timeZone: config.timeZone, localTime: command.localTime, weekdays: command.weekdays,
        startsAt: command.startsAt, endsAt: command.endsAt, missingTime: "skip", repeatedTime: "earlier", catchUp: "skip", catchUpLimit: 1,
        catchUpHours: 24, overlap: "skip" });
      const definition = crmSegmentAutomationDefinition({ name: current.definition.name, segmentId: id, version, definitionHash: current.definitionHash, schedule });
      const native = { $transaction: <T>(work: (same: Tx) => Promise<T>) => work(tx) };
      const actions = createCrmSegmentAutomationActions(this.input.manifest);
      const rules = new AutomationRulesApplication(native, new PlatformAutomationManagementAuthority(this.input.principals),
        combineAutomationEvents(registerCoreEvents([]), registerPlatformEvents([])), actions, {
          assertDefinition: async (same, user, supplied) => {
            if (same !== tx || user.id !== principal.subjectId || user.tenantId !== principal.tenantId
              || requestFingerprint(supplied) !== requestFingerprint(definition)) throw new CrmError("denied", "分群发布必须沿原操作者及固定定义");
            await fields(current.definition);
          }, assertExecution: async () => { throw new CrmError("denied", "分群发布不能读取其他执行"); }
        });
      const saved = await rules.save({ ...(current.publication ? { id: current.publication.ruleId, revision: current.ruleRevision! } : {}), definition });
      const published = await rules.publish(saved.id, saved.revision, requestFingerprint(definition));
      if (published.publishedVersion !== version || published.delegateUserId !== principal.subjectId || published.publishedHash !== requestFingerprint(definition))
        throw new CrmError("state_conflict", "原公共发布版本不一致");
      const publication = CrmSegmentPublicationSchema.parse({ segmentId: id, version, definition: current.definition, definitionHash: current.definitionHash,
        schedule, ruleId: published.id, ruleVersion: published.publishedVersion, ruleHash: published.publishedHash,
        publishedBy: principal.subjectId, publishedAt: published.updatedAt });
      const next = CrmSegmentSchema.parse({ ...current, publication, ruleRevision: published.revision, state: "active", revision: current.revision + 1, updatedAt: at.toISOString() });
      await store.save(current, next); await store.appendVersion(publication);
      const result = CrmSegmentReceiptSchema.parse({ operationId: command.operationId, segmentId: id, revision: next.revision, action: "published", version });
      await store.receipt(result, fingerprint); await this.input.audit.recordCoreBusinessReceipt(tx, { tenantId: principal.tenantId, userId: principal.subjectId,
        coreId: "crm", targetType: "crm-customer-segment", targetId: id, operationId: command.operationId, revision: next.revision, fingerprint, state: "published" }); return result;
    });
  }
  disable(principal: CorePrincipal, id: string, input: unknown) {
    const command = DisableCrmSegmentSchema.parse(input), fingerprint = this.fingerprint(principal, "disable", id, command);
    return this.run(principal, "publish", "original_receipt", async (tx, store) => {
      const original = await store.original(command.operationId, fingerprint); if (original) return original;
      const current = await this.own(store, id);
      if (current.revision !== command.expectedRevision || current.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "分群已变化，请重读");
      if (!current.publication || current.state !== "active") throw new CrmError("state_conflict", "该分群没有活动委托");
      const rules = new AutomationRulesApplication({ $transaction: <T>(work: (same: Tx) => Promise<T>) => work(tx) },
        new PlatformAutomationManagementAuthority(this.input.principals), combineAutomationEvents(registerCoreEvents([]), registerPlatformEvents([])),
        createCrmSegmentAutomationActions(this.input.manifest), { assertDefinition: async () => { throw new CrmError("denied", "停用不修改发布内容"); },
          assertExecution: async () => { throw new CrmError("denied", "停用不读取其他执行"); } });
      const disabled = await rules.disable(current.publication.ruleId, current.ruleRevision!);
      const next = CrmSegmentSchema.parse({ ...current, revision: current.revision + 1, state: "paused", ruleRevision: disabled.revision, updatedAt: this.now().toISOString() });
      return this.persist(tx, store, current, next, command.operationId, fingerprint, "disabled");
    });
  }
  members(principal: CorePrincipal, id: string, input: unknown) {
    const query = CrmSegmentMemberQuerySchema.parse(input);
    return this.run(principal, "read", "business", async (tx, store, _settings, fields) => {
      const segment = await this.own(store, id), at = this.now();
      if (!segment.publication) return CrmSegmentMemberPageSchema.parse({ rows: [], total: 0, observedAt: at.toISOString(), version: null });
      await fields(segment.publication.definition);
      const matches = await readCrmSegmentMatches(tx, principal.tenantId, principal.subjectId, segment.publication.definition, at), selected = new Set(matches.map(row => row.customerId));
      const members = await store.members(id, segment.publication.version), rows = [];
      const customers = new PostgresCrmCustomerRepository(tx, principal.tenantId, async () => { throw Error("Segment members read only"); });
      for (const member of members) {
        if (!query.includeExited && (member.state !== "active" || !selected.has(member.customerId))) continue;
        const customer = await customers.customer(member.customerId, principal.subjectId); if (!customer) continue;
        if (!await crmSegmentContactBasisReadable(tx, principal.tenantId, principal.subjectId, customer.id, member.lastContact)) continue;
        rows.push({ ...member, name: customer.name, currentlyMatches: selected.has(member.customerId) });
      }
      return CrmSegmentMemberPageSchema.parse({ rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length, observedAt: at.toISOString(), version: segment.publication.version });
    });
  }
  receipt(principal: CorePrincipal, id: string, input: unknown) {
    CrmIdSchema.parse(id); CrmSegmentQuerySchema.pick({}).strict().parse(input);
    return this.run(principal, "read", "original_receipt", async (_tx, store) => {
      const receipt = await store.original(id); return CrmSegmentReceiptLookupSchema.parse(receipt ? { status: "recorded", receipt } : { status: "unavailable" });
    });
  }
}
