/** 运营治理草稿持久化与原MM20移交参加者；独立读权、责任授权、原对象/字段在每次事务复核。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { CommunicationReceipt, SupportCase } from "../../communications/contracts";
import { assertOperationsFields, OperationsRow, OperationsSourcePage } from "../operations/contracts";
import { OperationsCaseAssignee, OperationsCaseAssigneePage, OperationsCaseAssigneeQuery, OperationsCaseContent, OperationsCaseDetail, OperationsCaseDraft, OperationsCaseDraftReceipt, OperationsCasePage, OperationsCasePreview, OperationsCaseQuery,
  OperationsCaseSubmissionResult, PrepareOperationsCaseSubmission, SaveOperationsCaseDraft, SubmitOperationsCase } from "./contracts";
import { assertOperationsCaseDraft, operationsCaseContentHash } from "./postgres";
import type { OperationsCaseAccess, OperationsCaseContext, OperationsCaseExecution, OperationsCaseSources, OperationsCaseStore, StoredOperationsCaseDraftReceipt } from "./ports";
import type { z } from "zod";
const denied = (): never => { throw new MultimodalError("denied", "缺少独立运营治理或当前来源/责任范围授权"); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const sourceKey = (value: { dataset: string; enterpriseId: string; id: string }) => `${value.dataset}:${value.enterpriseId}:${value.id}`;
export class OperationsCaseService {
  constructor(readonly execution: OperationsCaseExecution, private readonly sources: OperationsCaseSources, private readonly clock: () => Date = () => new Date()) {}
  private context(principal: CorePrincipal, store: OperationsCaseStore, access: OperationsCaseAccess, write: boolean): OperationsCaseContext {
    if (principal.audience !== "operator" || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId || !access.operationsRead
      || access.dataScope !== "all" || !access.operationsPermissions?.includes("platform-operations:read") || !access.communicationPermissions.includes("support:read")
      || write && !access.communicationPermissions.includes("support:manage")) return denied();
    return { principal, store, access };
  }
  private run<T>(principal: CorePrincipal, write: boolean, work: (context: OperationsCaseContext) => Promise<T>, original = false) {
    return this.execution.run({ principal, permission: write ? "support:manage" : "support:read", purpose: original ? "original_receipt" : "business", write, startsNewBusiness: false },
      (store, access) => work(this.context(principal, store, access, write)));
  }
  private content(value: OperationsCaseDraft) { return OperationsCaseContent.parse(Object.fromEntries(Object.keys(OperationsCaseContent.shape).map(key => [key, value[key as keyof OperationsCaseDraft]]))); }
  private async visibleSources(context: OperationsCaseContext, content: z.infer<typeof OperationsCaseContent>, fresh: boolean, saved?: OperationsCaseDraft) {
    if (new Set(content.sources.map(sourceKey)).size !== content.sources.length) conflict("原来源不得重复");
    const { store, access } = context, authority = await this.sources.authority(store, access);
    if (authority.tenantId !== access.tenantId || authority.userId !== access.userId || !authority.version || !authority.enterpriseIds.includes(content.responsibleEnterpriseId)) return denied();
    const enterprise = await store.find(content.responsibleEnterpriseId);
    if (!enterprise || enterprise.tenantId !== access.tenantId || !["active", "suspended"].includes(enterprise.state)) return denied();
    const snapshots: OperationsRow[] = [];
    for (const source of content.sources) {
      if (!authority.enterpriseIds.includes(source.enterpriseId) || !authority.datasets.includes(source.dataset)) return denied();
      const page = OperationsSourcePage.parse(await this.sources.page(store, { ...access, operationsEnterpriseIds: authority.enterpriseIds }, source.enterpriseId,
        { dataset: source.dataset, enterpriseId: source.enterpriseId, recordId: source.id, offset: 0, limit: 1 }));
      if (page.total !== 1 || page.rows.length !== 1 || page.missing.length) return denied();
      const row = page.rows[0];
      if (sourceKey(row) !== sourceKey(source)) return denied();
      assertOperationsFields(row);
      if (fresh && (row.revision !== source.revision || row.sourceVersion !== source.sourceVersion)) throw new MultimodalError("revision_conflict", "原治理来源已变化，请重新读取");
      const snapshot = saved?.sourceSnapshots.find(value => sourceKey(value) === sourceKey(source));
      if (snapshot?.fields.some(field => !authority.fields.includes(field.code))) return denied();
      snapshots.push({ ...row, fields: row.fields.filter(field => authority.fields.includes(field.code)) });
    }
    return { enterprise, snapshots };
  }
  private async scope(context: OperationsCaseContext, content: z.infer<typeof OperationsCaseContent>, fresh: boolean, saved?: OperationsCaseDraft) {
    const { access } = context, { enterprise, snapshots } = await this.visibleSources(context, content, fresh, saved);
    const responsibility = await this.sources.responsibilityIn(context, content, !fresh ? saved?.sourceSnapshots : undefined);
    if (responsibility.tenantId !== access.tenantId || responsibility.userId !== access.userId || responsibility.enterpriseId !== content.responsibleEnterpriseId
      || responsibility.assigneeUserId !== content.assigneeUserId || !responsibility.version || responsibility.version.length > 191
      || requestFingerprint(responsibility.sources) !== requestFingerprint(content.sources)) return denied();
    return { enterprise, snapshots, responsibility };
  }
  private async loadDraft(context: OperationsCaseContext, enterpriseId: string, id: string) {
    OperationsCaseDraft.shape.enterpriseId.parse(enterpriseId); OperationsCaseDraft.shape.id.parse(id);
    const value = await context.store.operationsCases.get(enterpriseId, id);
    if (!value || value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId) return denied();
    assertOperationsCaseDraft(value);
    return value;
  }
  private async draft(context: OperationsCaseContext, enterpriseId: string, id: string) {
    const value = await this.loadDraft(context, enterpriseId, id);
    // 只有未提交草稿的原作者可以在接手人失效后重新选人。保存、预览、提交继续核验实际接收人。
    if (value.submission) {
      await this.sources.assertCaseIn(context, value.submission.originalReceipt.communications.id);
      await this.visibleSources(context, this.content(value), false, value);
    } else if (value.createdBy === context.access.userId && value.updatedBy === context.access.userId && this.sources.assertDraftAuthorIn) {
      await this.sources.assertDraftAuthorIn(context);
      await this.visibleSources(context, this.content(value), false, value);
    } else {
      await this.scope(context, this.content(value), false, value);
    }
    return value;
  }
  private async draftReceipt(context: OperationsCaseContext, value: StoredOperationsCaseDraftReceipt) {
    if (value.enterprise.tenantId !== context.access.tenantId || value.reporting.value.enterpriseId !== value.enterprise.id) return denied();
    assertOperationsCaseDraft(value.reporting.value); await this.draft(context, value.enterprise.id, value.reporting.value.id);
    await this.visibleSources(context, this.content(value.reporting.value), false, value.reporting.value);
    return OperationsCaseDraftReceipt.parse({ operationId: value.operationId, enterprise: value.enterprise, reporting: value.reporting });
  }
  /** 中心唯一operations在同Native调用；重核当前主体/来源并释放原草稿收据，不再次进入execution。 */
  async assertReceiptIn(context: OperationsCaseContext, storedReceipt: StoredOperationsCaseDraftReceipt) {
    this.context(context.principal, context.store, context.access, false);
    if (storedReceipt.actorId !== context.access.userId) return denied();
    return this.draftReceipt(context, storedReceipt);
  }
  save(principal: CorePrincipal, input: unknown) {
    const command = SaveOperationsCaseDraft.parse(input);
    return this.run(principal, true, async context => {
      const fingerprint = requestFingerprint({ actor: context.access.userId, action: "operations-case-draft", command }), old = await context.store.operationsCases.operation(command.operationId);
      if (old.status !== "absent") {
        if (old.status !== "recorded" || old.receipt.actorId !== context.access.userId || old.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已用于其他办理");
        return this.draftReceipt(context, old.receipt);
      }
      const { operationId, id, expectedRevision, ...content } = command, previous = id ? await this.draft(context, content.responsibleEnterpriseId, id) : undefined;
      if ((previous?.revision ?? 0) !== expectedRevision) throw new MultimodalError("revision_conflict", "运营草稿已变化");
      if (previous && previous.state !== "draft") conflict("已提交材料不能覆盖，请沿原事项跟进");
      if (Date.parse(content.dueAt) <= this.clock().getTime()) conflict("拟定期限须晚于当前时间");
      const scope = await this.scope(context, content, true), now = this.clock().toISOString();
      const value = OperationsCaseDraft.parse({ ...content, id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId: content.responsibleEnterpriseId,
        revision: expectedRevision + 1, state: "draft", sourceSnapshots: scope.snapshots, responsibilityVersion: scope.responsibility.version, contentHash: "0".repeat(64),
        createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now, submission: null });
      value.contentHash = operationsCaseContentHash(value); assertOperationsCaseDraft(value); await context.store.operationsCases.save(value, expectedRevision);
      const receipt: StoredOperationsCaseDraftReceipt = { operationId, enterprise: scope.enterprise, reporting: { kind: "operations_case_draft", value }, actorId: context.access.userId, fingerprint };
      await context.store.operationsCases.saveReceipt(receipt); return this.draftReceipt(context, receipt);
    });
  }
  page(principal: CorePrincipal, input: unknown) {
    const query = OperationsCaseQuery.parse(input); return this.run(principal, false, async context => {
      const authority = await this.sources.authority(context.store, context.access);
      if (authority.tenantId !== context.access.tenantId || authority.userId !== context.access.userId || !authority.enterpriseIds.includes(query.enterpriseId)) return denied();
      const page = await context.store.operationsCases.page(query); for (const value of page.rows) await this.draft(context, query.enterpriseId, value.id); return OperationsCasePage.parse(page);
    });
  }
  assignees(principal: CorePrincipal, enterpriseId: string, input: unknown = {}) {
    OperationsCaseDraft.shape.enterpriseId.parse(enterpriseId);
    const query = OperationsCaseAssigneeQuery.parse(input);
    return this.run(principal, false, async context => {
      const permitted = () => {
        this.context(principal, context.store, context.access, true);
        if (!context.access.communicationPermissions.includes("support:assign")) return denied();
      };
      permitted();
      const authority = await this.sources.authority(context.store, context.access), enterprise = await context.store.find(enterpriseId);
      if (authority.tenantId !== context.access.tenantId || authority.userId !== context.access.userId || !authority.enterpriseIds.includes(enterpriseId)
        || !authority.version || authority.version.length > 191 || new Set(authority.enterpriseIds).size !== authority.enterpriseIds.length
        || !enterprise || enterprise.tenantId !== context.access.tenantId || enterprise.id !== enterpriseId || enterprise.state !== "active") return denied();
      if (!this.sources.responsibilityCandidates) throw new MultimodalError("state_conflict", "原客服接手候选尚未装配");
      const candidates = (await this.sources.responsibilityCandidates(context, enterpriseId)).map(row => OperationsCaseAssignee.parse(row));
      if (new Set(candidates.map(row => row.userId)).size !== candidates.length) conflict("原接手候选重复，请重新核对企业成员");
      const term = query.search?.toLocaleLowerCase();
      const selected = candidates.filter(row => !term || row.userId.toLocaleLowerCase().includes(term) || row.name?.toLocaleLowerCase().includes(term))
        .sort((a, b) => a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0);
      await context.access.revalidate?.();
      permitted();
      const latest = await this.sources.authority(context.store, context.access);
      if (requestFingerprint(latest) !== requestFingerprint(authority)) throw new MultimodalError("revision_conflict", "运营范围或接手规则已变化，请重新读取");
      const rows = selected.slice(query.offset, query.offset + query.limit), next = query.offset + rows.length;
      return OperationsCaseAssigneePage.parse({ tenantId: context.access.tenantId, enterpriseId, enterpriseRevision: enterprise.revision,
        authorityVersion: requestFingerprint({ authority: authority.version, enterpriseRevision: enterprise.revision, candidates }),
        query, rows, ...(query.selectedUserId ? { selected: candidates.find(row => row.userId === query.selectedUserId) ?? null } : {}),
        total: selected.length, nextOffset: next < selected.length ? next : null });
    });
  }
  detail(principal: CorePrincipal, enterpriseId: string, id: string) {
    return this.run(principal, false, async context => {
      const value = await this.draft(context, enterpriseId, id); let original = null;
      if (value.submission) {
        const caseId = value.submission.originalReceipt.communications.id;
        original = SupportCase.parse(await context.store.communications.support(caseId)); if (original.tenantId !== context.access.tenantId) return denied();
      }
      return OperationsCaseDetail.parse({ draft: value, original });
    });
  }
  /** 供中心唯一operations读取分派；同号其他结果不能当作本草稿未执行。 */
  originalReceipt(principal: CorePrincipal, enterpriseId: string, operationId: string) {
    OperationsCaseDraft.shape.enterpriseId.parse(enterpriseId); OperationsCaseDraftReceipt.shape.operationId.parse(operationId);
    return this.run(principal, false, async context => {
      const original = await context.store.operationsCases.operation(operationId);
      if (original.status === "absent") return { status: "unavailable" as const };
      if (original.status !== "recorded" || original.receipt.actorId !== context.access.userId || original.receipt.enterprise.id !== enterpriseId)
        throw new MultimodalError("operation_conflict", "原操作号不属于当前运营草稿");
      return { status: "recorded" as const, receipt: await this.draftReceipt(context, original.receipt) };
    }, true);
  }
  async prepareIn(principal: CorePrincipal, store: OperationsCaseStore, access: OperationsCaseAccess, input: unknown) {
    const selection = PrepareOperationsCaseSubmission.parse(input), context = this.context(principal, store, access, true);
    if (!access.communicationPermissions.includes("support:assign")) return denied();
    const value = await this.loadDraft(context, selection.enterpriseId, selection.draftId);
    if (value.state !== "draft" || value.revision !== selection.expectedRevision) throw new MultimodalError("revision_conflict", "运营草稿已变化或提交");
    const scope = await this.scope(context, this.content(value), true, value);
    if (Date.parse(value.dueAt) <= this.clock().getTime()) conflict("拟定期限已过，请修订原草稿");
    if (value.responsibilityVersion !== scope.responsibility.version || requestFingerprint(value.sourceSnapshots) !== requestFingerprint(scope.snapshots)) throw new MultimodalError("revision_conflict", "原责任授权或治理来源已变化");
    return OperationsCasePreview.parse({ command: { ...selection, draftHash: requestFingerprint(value), responsibilityVersion: scope.responsibility.version }, draft: value, financialOrPermissionExecution: false });
  }
  prepare(principal: CorePrincipal, input: unknown) { return this.run(principal, false, context => this.prepareIn(principal, context.store, context.access, input)); }
  private async submitted(context: OperationsCaseContext, command: SubmitOperationsCase, draft: OperationsCaseDraft) {
    const saved = draft.submission;
    if (!saved || saved.operationId !== command.operationId || saved.submittedRevision !== command.expectedRevision || saved.inputHash !== requestFingerprint(command)) throw new MultimodalError("operation_conflict", "原提交号与草稿绑定不一致");
    const result = await context.store.communications.operation(command.operationId);
    if (result.status !== "recorded" || result.receipt.actorId !== context.access.userId) throw new MultimodalError("operation_conflict", "缺少匹配原分派收据");
    const receipt = CommunicationReceipt.parse(Object.fromEntries(Object.keys(CommunicationReceipt.shape).map(key => [key, result.receipt[key as keyof typeof result.receipt]])));
    if (requestFingerprint(receipt) !== requestFingerprint(saved.originalReceipt) || receipt.communications.kind !== "support"
      || receipt.communications.action !== "create_assign" || receipt.communications.actorAudience !== "operator" || receipt.communications.targets.length)
      throw new MultimodalError("operation_conflict", "原创建待接手收据已不一致");
    await this.sources.assertCaseIn(context, receipt.communications.id);
    const original = SupportCase.parse(await context.store.communications.supportVersion(receipt.communications.id, receipt.communications.revision));
    if (original.id !== receipt.communications.id || original.revision !== receipt.communications.revision || original.tenantId !== context.access.tenantId
      || original.enterpriseId !== receipt.enterpriseId || original.requesterUserId !== context.access.userId || original.requesterAudience !== "operator"
      || original.title !== draft.title || original.description !== draft.description || !original.pendingAssignment
      || original.pendingAssignment.enterpriseId !== draft.responsibleEnterpriseId || original.pendingAssignment.assignedUserId !== draft.assigneeUserId
      || original.pendingAssignment.dueAt !== draft.dueAt || original.pendingAssignment.requestedBy !== context.access.userId)
      conflict("原事项、当前责任或待接手目标与批准材料不符");
    return OperationsCaseSubmissionResult.parse({ operationId: command.operationId, tenantId: context.access.tenantId, enterpriseId: draft.enterpriseId, draftId: draft.id,
      draftRevision: draft.revision, originalReceipt: receipt, caseId: original.id, caseRevision: original.revision, state: original.state,
      currentResponsibility: { enterpriseId: original.enterpriseId, assignedUserId: original.assignedUserId, dueAt: original.dueAt }, pendingAssignment: original.pendingAssignment,
      sourceUpdatedAt: original.updatedAt, receiptReference: `multimodal:operation:${command.operationId}`, financialOrPermissionExecution: false });
  }
  async observeIn(principal: CorePrincipal, store: OperationsCaseStore, access: OperationsCaseAccess, input: unknown) {
    const command = SubmitOperationsCase.parse(input), context = this.context(principal, store, access, false), value = await this.draft(context, command.enterpriseId, command.draftId);
    if (value.submission) return { status: "recorded" as const, receipt: await this.submitted(context, command, value) };
    if ((await store.operationsCases.operation(command.operationId)).status !== "absent") throw new MultimodalError("operation_conflict", "原操作号已有其他结果，不能补认分派");
    return { status: "unavailable" as const };
  }
  observe(principal: CorePrincipal, input: unknown) { return this.run(principal, false, context => this.observeIn(principal, context.store, context.access, input), true); }
  async submitIn(principal: CorePrincipal, store: OperationsCaseStore, access: OperationsCaseAccess, input: unknown) {
    const command = SubmitOperationsCase.parse(input), context = this.context(principal, store, access, true), previous = await this.observeIn(principal, store, access, command);
    if (previous.status === "recorded") return previous.receipt;
    const { draftHash: _hash, responsibilityVersion: _version, ...selection } = command, preview = await this.prepareIn(principal, store, access, selection);
    if (requestFingerprint(preview.command) !== requestFingerprint(command)) throw new MultimodalError("revision_conflict", "原处理材料已变化");
    if (!this.sources.submitIn) conflict("MM20运营事项同事务创建及分派入口尚未接入，请保留原草稿");
    const originalReceipt = CommunicationReceipt.parse(await this.sources.submitIn!(context, command, preview.draft));
    const value = OperationsCaseDraft.parse({ ...preview.draft, state: "submitted", revision: preview.draft.revision + 1, updatedBy: access.userId, updatedAt: this.clock().toISOString(),
      submission: { operationId: command.operationId, submittedRevision: preview.draft.revision, inputHash: requestFingerprint(command), originalReceipt, submittedAt: this.clock().toISOString() } });
    assertOperationsCaseDraft(value); const result = await this.submitted(context, command, value); await store.operationsCases.save(value, preview.draft.revision); return result;
  }
  submit(principal: CorePrincipal, input: unknown) {
    return this.execution.run({ principal, permission: "support:assign", purpose: "business", write: true, startsNewBusiness: true },
      (store, access) => this.submitIn(principal, store, access, input));
  }
}
