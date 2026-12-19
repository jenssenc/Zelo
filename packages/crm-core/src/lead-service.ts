/** 状态、归属与公海独立。原操作先核对，领取/分配以当前修订提交，历史不覆盖。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError, CrmIdSchema } from "./contracts";
import { CrmCustomerAccessCandidateQuerySchema } from "./customer-access-contracts";
import { AssignCrmLeadSchema, ClaimCrmLeadSchema, CreateCrmLeadSchema, CrmLeadHistoryQuerySchema,
  CrmLeadOptionsSchema, CrmLeadPoolQuerySchema, CrmLeadQuerySchema, CrmLeadReceiptSchema, CrmLeadSchema,
  FollowCrmLeadSchema, InvalidateCrmLeadSchema, RestoreCrmLeadSchema, ReturnCrmLeadToPoolSchema, UpdateCrmLeadSchema, AppendCrmLeadCorrectionSchema, HandoffCrmLeadHistorySchema, ArchiveCrmLeadSchema, UnarchiveCrmLeadSchema,
  type CrmLead, type CrmLeadReceipt, type CrmLeadVersion } from "./lead-contracts";
import type { CrmLeadAccess, CrmLeadExecution, CrmLeadOperation, CrmLeadRequest, CrmLeadUnit } from "./lead-ports";
import { CRM_MAX_PENDING_LEAD_TASKS, CrmLeadTaskQuerySchema, type CrmLeadTask, type CrmLeadTaskDisposition } from "./lead-task-contracts";
import { recordCrmLeadTask } from "./lead-task-service";

export class CrmLeadService {
  constructor(private readonly execution: CrmLeadExecution, private readonly clock: () => Date = () => new Date(),
    private readonly id: () => string = randomUUID) {}
  private run<T>(principal: CorePrincipal, action: CrmLeadOperation, work: (unit: CrmLeadUnit, access: CrmLeadAccess) => Promise<T>,
    purpose: "business" | "original_receipt" = "business", contactPath?: CrmLeadRequest["contactPath"], taskDisposition = false) {
    if (principal.audience !== "operator") throw new CrmError("denied", "线索需要租户后台身份");
    return this.execution.run({ principal, action, purpose, ...(contactPath ? { contactPath } : {}), ...(taskDisposition ? { taskDisposition: true } : {}) }, (unit, access) => {
      if (access.tenantId !== principal.tenantId || access.userId !== principal.subjectId)
        throw new CrmError("denied", "线索操作与当前主体不一致");
      return work(unit, access);
    });
  }
  options(principal: CorePrincipal) {
    return this.run(principal, "read", async (unit, access) => CrmLeadOptionsSchema.parse({ ...await unit.options(),
      readTenant: access.readTenant, assign: access.assign, assignTenant: access.assignTenant,
      readPool: access.readPool, claim: access.claim, returnPool: access.returnPool, contactPointsAvailable: access.contactPointsAvailable ?? false,
      leadTasksAvailable: access.leadTasksAvailable ?? false, leadTaskDispositionAvailable: access.leadTaskDispositionAvailable ?? false,
      leadCorrectionsAvailable: access.leadCorrectionsAvailable ?? false, leadHistoryHandoffAvailable: access.leadHistoryHandoffAvailable ?? false,
      leadArchivesAvailable: Boolean(access.leadArchivesAvailable && unit.archivesAvailable), archiveTenant: access.archiveTenant ?? false,
      leadOutreachAvailable: Boolean(access.leadOutreachAvailable && unit.outreach) }));
  }
  list(principal: CorePrincipal, input: unknown) {
    const query = CrmLeadQuerySchema.parse(input);
    return this.run(principal, "read", (unit, access) => {
      if (query.scope === "tenant" && !access.readTenant || query.scope === "own" && query.ownerId && query.ownerId !== access.userId)
        throw new CrmError("denied", "线索查询范围未获授权");
      return unit.list(query);
    });
  }
  pool(principal: CorePrincipal, input: unknown) {
    const query = CrmLeadPoolQuerySchema.parse(input);
    return this.run(principal, "pool-read", unit => unit.pool(query));
  }
  private async current(unit: CrmLeadUnit, id: string) {
    const lead = await unit.read(CrmIdSchema.parse(id));
    if (!lead) throw new CrmError("not_found", "线索不在当前获权范围");
    return CrmLeadSchema.parse(lead);
  }
  read(principal: CorePrincipal, id: string) { return this.run(principal, "read", unit => this.current(unit, id)); }
  archive(principal: CorePrincipal, id: string, input: unknown) { return this.changeArchive(principal, id, "archive", input); }
  unarchive(principal: CorePrincipal, id: string, input: unknown) { return this.changeArchive(principal, id, "unarchive", input); }
  private changeArchive(principal: CorePrincipal, id: string, action: "archive" | "unarchive", input: unknown) {
    CrmIdSchema.parse(id); const command = action === "archive" ? ArchiveCrmLeadSchema.parse(input) : UnarchiveCrmLeadSchema.parse(input);
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, `lead.${action}`, id, command]);
    return this.run(principal, action, async (unit, access) => {
      const original = await this.previous(unit, principal, command.operationId, fingerprint);
      if (original) { await this.current(unit, id); return original; }
      const current = await this.current(unit, id), managerId = current.state === "converted" ? current.historyOwnerId ?? current.ownerId : current.ownerId;
      if (managerId !== access.userId && !access.archiveTenant) throw new CrmError("not_found", "线索不在当前归档管理范围");
      if (current.archived === (action === "archive") || !unit.setArchived || !unit.archiveDependencies || !access.leadArchivesAvailable)
        throw new CrmError("state_conflict", "当前线索状态或版本不接受本次归档操作");
      if (current.revision !== command.expectedRevision || current.revision >= Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "线索状态或归属已变化，请重新读取");
      const now = this.clock(); await unit.archiveDependencies(id, now);
      let ownerId = current.ownerId;
      if (action === "unarchive") {
        const requested = "ownerId" in command && typeof command.ownerId === "string" ? command.ownerId : undefined;
        if (current.state === "converted") {
          if (requested && requested !== current.ownerId) throw new CrmError("state_conflict", "取消归档不能改写已转化线索原销售归属");
          if (!managerId) throw new CrmError("state_conflict", "原线索缺少可核定的历史管理人");
          await unit.member(managerId);
        } else {
          ownerId = requested ?? ownerId;
          if (!ownerId) throw new CrmError("state_conflict", "取消归档须核定有效负责人");
          if (ownerId !== current.ownerId && !access.assign) throw new CrmError("denied", "取消归档时变更负责人还须显式线索分配权限");
          await unit.member(ownerId);
        }
      }
      const next = CrmLeadSchema.parse({ ...current, ownerId, archived: action === "archive", revision: current.revision + 1,
        updatedBy: principal.subjectId, updatedAt: now.toISOString() });
      await unit.setArchived(next, current);
      return this.save(unit, principal, next, command.operationId, fingerprint, action === "archive" ? "archived" : "unarchived", { reason: command.reason });
    });
  }
  archiveCandidates(principal: CorePrincipal, id: string, input: unknown) {
    const query = CrmCustomerAccessCandidateQuerySchema.parse(input);
    return this.run(principal, "unarchive", async (unit, access) => {
      const lead = await this.current(unit, id);
      if (!lead.archived || lead.state === "converted" || !access.assign) throw new CrmError("denied", "当前线索不允许通过取消归档变更负责人");
      return unit.candidates(query);
    });
  }
  history(principal: CorePrincipal, id: string, input: unknown) {
    const { before, limit } = CrmLeadHistoryQuerySchema.parse(input);
    return this.run(principal, "read", async (unit, access) => {
      const lead = await this.current(unit, id), found = await unit.history(id, before, limit + 1);
      // 线索租户读权不包含待办方案的处置依据；沿当前主关联负责人和待办读权投影。
      const entries = found.slice(0, limit).map(version => {
        if (lead.ownerId === access.userId && access.readTaskHistory) return version;
        const { taskPlan: _privatePlan, ...visible } = version; return visible;
      });
      return { entries, next: found.length > limit ? entries.at(-1)?.lead.revision : undefined };
    });
  }
  candidates(principal: CorePrincipal, id: string, input: unknown) {
    const query = CrmCustomerAccessCandidateQuerySchema.parse(input);
    return this.run(principal, "assign", async unit => { const lead = await this.current(unit, id);
      if (lead.archived || lead.state === "converted") throw new CrmError("state_conflict", "当前线索不接受销售分配");
      return unit.candidates(query); });
  }
  private async previous(unit: CrmLeadUnit, principal: CorePrincipal, operationId: string, fingerprint: string) {
    const original = await unit.original(operationId); if (!original) return;
    if (original.actorId !== principal.subjectId || original.fingerprint !== fingerprint)
      throw new CrmError("operation_conflict", "原操作键已用于其他线索请求");
    return original.receipt;
  }
  private async save(unit: CrmLeadUnit, principal: CorePrincipal, lead: CrmLead, operationId: string,
    fingerprint: string, action: CrmLeadReceipt["action"], details: Pick<CrmLeadVersion, "reason" | "taskPlan" | "correction" | "historyHandoff"> = {}) {
    const receipt = CrmLeadReceiptSchema.parse({ operationId, leadId: lead.id, revision: lead.revision, action });
    await unit.append({ lead, action, actorId: principal.subjectId, at: lead.updatedAt, ...details });
    await unit.save({ actorId: principal.subjectId, fingerprint, receipt }); return receipt;
  }
  private instant(value: string) {
    const parsed = new Date(value); if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value)
      throw new CrmError("state_conflict", "线索时间不是实际有效日期"); return value;
  }
  create(principal: CorePrincipal, input: unknown) {
    const command = CreateCrmLeadSchema.parse(input), fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "lead.create", command]);
    return this.run(principal, "create", async unit => {
      const previous = await this.previous(unit, principal, command.operationId, fingerprint); if (previous) return previous;
      if (!await unit.sourceActive(command.sourceId)) throw new CrmError("state_conflict", "请选择当前有效线索来源");
      if (command.nextContactAt) this.instant(command.nextContactAt);
      const { operationId, ...fields } = command, now = this.clock().toISOString();
      const lead = CrmLeadSchema.parse({ ...fields, id: this.id(), tenantId: principal.tenantId, ownerId: principal.subjectId,
        state: "new", archived: false, invalidReason: null, conversionId: null, engagement: null, revision: 1,
        createdBy: principal.subjectId, updatedBy: principal.subjectId, createdAt: now, updatedAt: now });
      await unit.insert(lead); return this.save(unit, principal, lead, operationId, fingerprint, "created");
    });
  }
  private change<C extends { operationId: string; expectedRevision: number; taskPlan?: CrmLeadTaskDisposition[] }>(principal: CorePrincipal, id: string,
    operation: CrmLeadOperation, action: CrmLeadReceipt["action"], command: C,
    resolve: (unit: CrmLeadUnit, access: CrmLeadAccess, current: CrmLead, now: string) => Promise<{ lead: CrmLead; reason?: string }>,
    contactPath?: CrmLeadRequest["contactPath"]) {
    // 空方案不改变升级前请求的指纹，原编号仍可核回已经完成的无待办操作。
    const { taskPlan, ...legacyCommand } = command;
    CrmIdSchema.parse(id); const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, `lead.${action}`, id,
      taskPlan?.length ? command : legacyCommand]);
    return this.run(principal, operation, async (unit, access) => {
      const previous = await this.previous(unit, principal, command.operationId, fingerprint); if (previous) return previous;
      const current = await this.current(unit, id);
      if (current.archived || current.state === "converted") throw new CrmError("state_conflict", "归档或已转化线索不接受普通销售操作");
      if (current.revision !== command.expectedRevision || current.revision >= Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "线索资料或归属已变化，请重新读取");
      const now = this.clock().toISOString(), result = await resolve(unit, access, current, now);
      if (["invalidate", "assign", "return-pool", "restore"].includes(operation))
        await this.applyTaskPlan(unit, principal, current, result.lead, command.operationId, command.taskPlan ?? [], now);
      const lead = CrmLeadSchema.parse({ ...result.lead, revision: current.revision + 1, updatedBy: access.userId, updatedAt: now });
      await unit.update(lead, current); return this.save(unit, principal, lead, command.operationId, fingerprint, action,
        { ...(result.reason ? { reason: result.reason } : {}), ...(command.taskPlan?.length ? { taskPlan: command.taskPlan } : {}) });
    }, "business", contactPath, Boolean(command.taskPlan?.length));
  }
  private async applyTaskPlan(unit: CrmLeadUnit, principal: CorePrincipal, current: CrmLead, next: CrmLead,
    operationId: string, plan: CrmLeadTaskDisposition[], now: string) {
    if (!await unit.hasPendingTasks?.(current.id)) {
      if (plan.length) throw new CrmError("revision_conflict", "所选线索待办已处置，请重新读取");
      return;
    }
    if (!plan.length) throw new CrmError("state_conflict", "请为全部未完待办明确选择保留、转派、完成或取消");
    if (current.ownerId !== principal.subjectId || !unit.tasks)
      throw new CrmError("not_found", "当前待办方案须由原线索负责人按本人范围处理");
    const transferring = plan.some(entry => entry.action === "transfer");
    if (transferring && (!next.ownerId || next.ownerId === current.ownerId))
      throw new CrmError("state_conflict", "转派待办须选择不同且已获权的新负责人");
    const receiver = transferring ? next.ownerId! : undefined;
    const tasks = unit.tasks(current.id, receiver), count = await tasks.pendingCount();
    const rows = await tasks.list(CrmLeadTaskQuerySchema.parse({ state: "pending" }), CRM_MAX_PENDING_LEAD_TASKS + 1);
    if (count > CRM_MAX_PENDING_LEAD_TASKS || rows.length !== count || plan.length !== count || new Set(plan.map(entry => entry.taskId)).size !== count)
      throw new CrmError("revision_conflict", "待办集合已变化，请完整重核方案");
    for (const entry of plan) {
      const original = rows.find(row => row.id === entry.taskId);
      if (!original || original.revision !== entry.expectedRevision || original.revision >= Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "待办或当前修订已变化");
      let task: CrmLeadTask;
      if (entry.action === "transfer") {
        if (!next.ownerId || next.ownerId === current.ownerId || !tasks.reassign)
          throw new CrmError("state_conflict", "转派待办须选择不同且已获权的新负责人");
        task = await tasks.reassign(original.id, original.revision, next.ownerId, now);
      } else {
        if (entry.action === "retain" && (!next.ownerId || next.ownerId !== current.ownerId))
          throw new CrmError("state_conflict", "保留待办必须仍由当前负责人合法处理");
        task = { ...original, revision: original.revision + 1, updatedAt: now,
          ...(entry.action === "retain" ? {} : { state: entry.action === "complete" ? "completed" : "cancelled",
            resolution: { by: principal.subjectId, at: now, note: entry.reason } }) };
        await tasks.update(task, original.revision);
      }
      const digest = requestFingerprint([principal.tenantId, principal.subjectId, operationId, "lead-task-plan", original.id]);
      const childId = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
      await recordCrmLeadTask(tasks, principal, childId, requestFingerprint([operationId, current.id, next.ownerId, entry, original]), {
        task, action: entry.action === "transfer" ? "reassigned" : entry.action === "retain" ? "retained"
          : entry.action === "complete" ? "completed" : "cancelled",
        actorId: principal.subjectId, at: now, reason: entry.reason, leadOperationId: operationId });
    }
  }
  update(principal: CorePrincipal, id: string, input: unknown) {
    const command = UpdateCrmLeadSchema.parse(input);
    return this.change(principal, id, "update", "updated", command, async (unit, _access, current) => {
      if (current.state === "invalid") throw new CrmError("state_conflict", "无效线索须先恢复再修改");
      if (command.sourceId !== current.sourceId && !await unit.sourceActive(command.sourceId)) throw new CrmError("state_conflict", "新来源当前不可用");
      if (command.nextContactAt) this.instant(command.nextContactAt);
      const { operationId, expectedRevision, ...fields } = command; return { lead: { ...current, ...fields } };
    });
  }
  follow(principal: CorePrincipal, id: string, input: unknown) {
    const command = FollowCrmLeadSchema.parse(input);
    if (command.engagement && command.contactPath) throw new CrmError("state_conflict", "请选择实际接洽或当前可用联系路径作为跟进依据");
    return this.change(principal, id, "follow", "following", command, async (unit, _access, current, now) => {
      if (current.state !== "new" || !current.ownerId) throw new CrmError("state_conflict", "仅已分配的新建线索可开始跟进");
      if (command.contactPath) {
        const qualified = await unit.qualifyContactPath?.(id, command.contactPath.pointId, command.contactPath.channel);
        if (!qualified) throw new CrmError("state_conflict", "所选联系方式当前没有可用销售跟进依据");
        return { lead: { ...current, state: "following", contactPath: { ...command.contactPath, ...qualified, verifiedAt: now } } };
      }
      let engagement = current.engagement;
      if (command.engagement) {
        if (this.instant(command.engagement.occurredAt) > now) throw new CrmError("state_conflict", "不能把未来接洽写成已发生事实");
        engagement = { ...command.engagement, recordedBy: principal.subjectId, recordedAt: now };
      }
      if (!engagement) throw new CrmError("state_conflict", "尚无可用联系路径，请先记录实际已发生的接洽依据");
      const lead: CrmLead = { ...current, state: "following", engagement }; delete lead.contactPath; return { lead };
    }, command.contactPath);
  }
  invalidate(principal: CorePrincipal, id: string, input: unknown) {
    const command = InvalidateCrmLeadSchema.parse(input);
    return this.change(principal, id, "invalidate", "invalidated", command, async (_unit, _access, current) => {
      if (current.state !== "new" && current.state !== "following") throw new CrmError("state_conflict", "当前线索不能重复标无效");
      return { lead: { ...current, state: "invalid", invalidReason: command.reason, nextContactAt: null }, reason: command.reason };
    });
  }
  assign(principal: CorePrincipal, id: string, input: unknown) {
    const command = AssignCrmLeadSchema.parse(input);
    return this.change(principal, id, "assign", "assigned", command, async (unit, _access, current) => {
      if (current.state === "invalid" || command.ownerId === current.ownerId) throw new CrmError("state_conflict", "请恢复无效线索或选择不同接收人");
      await unit.member(command.ownerId, command.taskPlan.some(entry => entry.action === "transfer"));
      return { lead: { ...current, ownerId: command.ownerId }, reason: command.reason };
    });
  }
  returnPool(principal: CorePrincipal, id: string, input: unknown) {
    const command = ReturnCrmLeadToPoolSchema.parse(input);
    return this.change(principal, id, "return-pool", "returned", command, async (_unit, _access, current) => {
      if (!current.ownerId || current.state === "invalid") throw new CrmError("state_conflict", "仅有效已分配线索可退回公海");
      return { lead: { ...current, ownerId: null, state: "new", nextContactAt: null }, reason: command.reason };
    });
  }
  restore(principal: CorePrincipal, id: string, input: unknown) {
    const command = RestoreCrmLeadSchema.parse(input);
    return this.change(principal, id, "restore", "restored", command, async (unit, access, current) => {
      if (current.state !== "invalid") throw new CrmError("state_conflict", "仅无效线索可沿原编号恢复");
      if (command.ownerId === null && !access.returnPool) throw new CrmError("denied", "恢复到公海需要独立退回公海权限");
      if (command.ownerId) await unit.member(command.ownerId, command.taskPlan.some(entry => entry.action === "transfer"));
      return { lead: { ...current, state: "new", invalidReason: null, ownerId: command.ownerId }, reason: command.reason };
    });
  }
  noteCorrection(principal: CorePrincipal, id: string, input: unknown) {
    const command = AppendCrmLeadCorrectionSchema.parse(input);
    CrmIdSchema.parse(id);
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "lead.correction-noted", id, command]);
    return this.run(principal, "correct", async (unit, access) => {
      const previous = await this.previous(unit, principal, command.operationId, fingerprint); if (previous) return previous;
      const current = await this.current(unit, id);
      if ((current.historyOwnerId ?? current.ownerId) !== access.userId) throw new CrmError("not_found", "纠错说明只用于当前本人管理的线索历史");
      if (current.state !== "converted" || !current.conversionId || current.archived || !unit.noteCorrection)
        throw new CrmError("state_conflict", "仅有效已转化线索可追加纠错说明");
      if (current.revision !== command.expectedRevision || current.revision >= Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "线索历史修订已变化，请重新读取");
      const lead = { ...current, revision: current.revision + 1, updatedAt: this.clock().toISOString(), updatedBy: access.userId };
      await unit.noteCorrection(lead, current);
      return this.save(unit, principal, lead, command.operationId, fingerprint, "correction-noted",
        { reason: command.reason, correction: { conversionId: current.conversionId, note: command.note } });
    });
  }
  historyCandidates(principal: CorePrincipal, id: string, input: unknown) {
    const query = CrmCustomerAccessCandidateQuerySchema.parse(input);
    return this.run(principal, "handoff-history", async (unit, access) => {
      const current = await this.current(unit, id);
      if ((current.historyOwnerId ?? current.ownerId) !== access.userId) throw new CrmError("not_found", "线索历史不在当前本人管理范围");
      if (current.state !== "converted" || !current.conversionId || current.archived)
        throw new CrmError("state_conflict", "当前线索不接受历史管理交接");
      return unit.candidates(query);
    });
  }
  handoffHistory(principal: CorePrincipal, id: string, input: unknown) {
    const command = HandoffCrmLeadHistorySchema.parse(input);
    CrmIdSchema.parse(id);
    const fingerprint = requestFingerprint([principal.tenantId, principal.subjectId, "lead.history-handed-over", id, command]);
    return this.run(principal, "handoff-history", async (unit, access) => {
      const previous = await this.previous(unit, principal, command.operationId, fingerprint); if (previous) return previous;
      const current = await this.current(unit, id), fromId = current.historyOwnerId ?? current.ownerId;
      if (fromId !== access.userId) throw new CrmError("not_found", "线索历史不在当前本人管理范围");
      if (current.state !== "converted" || !current.conversionId || current.archived || !unit.handoffHistory || command.historyOwnerId === fromId)
        throw new CrmError("state_conflict", "仅有效已转化线索可交接给其他历史管理人");
      if (current.revision !== command.expectedRevision || current.revision >= Number.MAX_SAFE_INTEGER)
        throw new CrmError("revision_conflict", "线索历史或管理归属已变化，请重新读取");
      await unit.member(command.historyOwnerId);
      // 管理权单独交接；销售主关联及其活动、附件、联系点和待办仍沿原对象授权。
      const lead = { ...current, historyOwnerId: command.historyOwnerId, revision: current.revision + 1,
        updatedAt: this.clock().toISOString(), updatedBy: access.userId };
      await unit.handoffHistory(lead, current);
      return this.save(unit, principal, lead, command.operationId, fingerprint, "history-handed-over",
        { reason: command.reason, historyHandoff: { fromId, toId: command.historyOwnerId, conversionId: current.conversionId } });
    });
  }
  claim(principal: CorePrincipal, id: string, input: unknown) {
    const command = ClaimCrmLeadSchema.parse(input);
    return this.change(principal, id, "claim", "claimed", command, async (unit, access, current) => {
      if (current.state !== "new" || current.ownerId) throw new CrmError("state_conflict", "线索已被领取或不满足公海条件");
      await unit.member(access.userId); return { lead: { ...current, ownerId: access.userId } };
    });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    CrmIdSchema.parse(operationId);
    return this.run(principal, "read", async unit => {
      const original = await unit.original(operationId);
      return original?.actorId === principal.subjectId ? { status: "recorded" as const, receipt: original.receipt } : { status: "unavailable" as const };
    }, "original_receipt");
  }
}
