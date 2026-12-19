/** 普通绑定管理与原收据；保存为草稿，启用复核MM04/C06/导入证据，撤回不删除历史。 */
import { randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { multimodalNative } from "../postgres";
import { Id } from "../enterprise-contracts";
import { BindingDecision, BindingPage, BindingPreview, BindingQuery, BindingReceipt, BindingReceiptLookup,
  KnowledgeBinding, SaveKnowledgeBinding } from "./contracts";
import type { BindingContext, BindingExecution, StoredBindingReceipt } from "./ports";
import { bindingEvidenceIn } from "./knowledge";
import { denied, managementSourceIn, requireManagement, same, unavailable } from "./source";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export class MultimodalKnowledgeBindingsService {
  constructor(readonly execution: BindingExecution, readonly clock: () => Date = () => new Date()) {}
  private run<T>(principal: CorePrincipal, permission: "portal:read" | "portal:manage" | "portal:publish", write: boolean,
    work: (context: BindingContext) => Promise<T>, purpose: "business" | "original_receipt" = "business") {
    const fixed = requestFingerprint(principal);
    return this.execution.run({ principal, permission, write, purpose, targetAudience: "operator" }, async context => {
      if (!same(context.principal, principal) || context.access.userId !== principal.subjectId || context.access.tenantId !== principal.tenantId) denied();
      requireManagement(context, permission); await context.revalidate();
      const result = await work(context);
      await context.revalidate(); requireManagement(context, permission);
      if (fixed !== requestFingerprint(principal) || !same(context.principal, principal)) denied();
      return result;
    });
  }
  private async load(context: BindingContext, id: string) {
    const value = await context.bindings.get(Id.parse(id));
    if (!value || value.tenantId !== context.access.tenantId) return unavailable();
    return KnowledgeBinding.parse(value);
  }
  private async previewIn(context: BindingContext, value: KnowledgeBinding) {
    const readiness = await bindingEvidenceIn(context, value, this.clock);
    return BindingPreview.parse({ ...readiness, binding: value, previewHash: requestFingerprint({ binding: value, ...readiness }) });
  }
  private receipt(context: BindingContext, value: KnowledgeBinding, operationId: string, action: BindingReceipt["action"]) {
    return BindingReceipt.parse({ domain: "knowledge_binding", operationId, tenantId: context.access.tenantId,
      enterpriseId: value.source.enterpriseId, actorAudience: "operator", id: value.id, revision: value.revision, action, state: value.state });
  }
  /** 根原号读取与本服务恢复共用同Native权限、当前绑定及脱敏收据投影。 */
  async assertReceiptIn(context: BindingContext, receipt: StoredBindingReceipt): Promise<BindingReceipt> {
    requireManagement(context, "portal:read"); await context.revalidate();
    if (multimodalNative(context.store) !== context.native || context.principal.audience !== "operator"
      || context.principal.tenantId !== context.access.tenantId || context.principal.subjectId !== context.access.userId
      || receipt.actorId !== context.access.userId || receipt.tenantId !== context.access.tenantId || receipt.actorAudience !== context.principal.audience) denied();
    const value = await this.load(context, receipt.id);
    if (receipt.revision > value.revision || value.source.enterpriseId !== receipt.enterpriseId) denied();
    await context.revalidate(); requireManagement(context, "portal:read");
    const { actorId: _actor, fingerprint: _hash, ...body } = receipt;
    return BindingReceipt.parse(body);
  }
  private change(principal: CorePrincipal, permission: "portal:manage" | "portal:publish", action: BindingReceipt["action"],
    input: { operationId: string }, work: (context: BindingContext) => Promise<BindingReceipt>) {
    const fingerprint = requestFingerprint({ actor: principal.subjectId, audience: principal.audience, permission, action, input });
    return this.run(principal, permission, true, async context => {
      const old = await context.operations.operation(input.operationId);
      if (old.status !== "absent") {
        if (old.status !== "recorded" || old.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "操作号已被使用，请核对原结果");
        return this.assertReceiptIn(context, old.receipt);
      }
      const receipt = await work(context);
      await context.operations.saveReceipt({ ...receipt, actorId: context.access.userId, fingerprint });
      return receipt;
    });
  }
  page(principal: CorePrincipal, input: unknown) {
    const query = BindingQuery.parse(input);
    return this.run(principal, "portal:read", false, async context => BindingPage.parse(await context.bindings.page(query)));
  }
  get(principal: CorePrincipal, id: string) { return this.run(principal, "portal:read", false, context => this.load(context, id)); }
  history(principal: CorePrincipal, id: string, input: unknown) {
    const query = BindingQuery.pick({ offset: true, limit: true }).parse(input);
    return this.run(principal, "portal:read", false, async context => {
      await this.load(context, id);
      const page = BindingPage.parse(await context.bindings.history(id, query.offset, query.limit));
      if (page.rows.some(row => row.id !== id || row.tenantId !== context.access.tenantId)) denied();
      return page;
    });
  }
  source(principal: CorePrincipal, contentId: string) {
    return this.run(principal, "portal:read", false, async context => {
      const { source, content, category } = await managementSourceIn(context, Id.parse(contentId), this.clock);
      return { source, title: content.title, categoryName: category.name };
    });
  }
  save(principal: CorePrincipal, input: unknown) {
    const parsed = SaveKnowledgeBinding.parse(input);
    return this.change(principal, "portal:manage", "save", parsed, async context => {
      const previous = parsed.id ? await this.load(context, parsed.id) : undefined;
      if ((previous?.revision ?? 0) !== parsed.expectedRevision) throw new MultimodalError("revision_conflict", "绑定已变化，请重新读取");
      const { source, content } = await managementSourceIn(context, parsed.contentId, this.clock);
      if (source.contentRevision !== parsed.expectedContentRevision || source.categoryRevision !== parsed.expectedCategoryRevision) conflict("原发布内容或分类已变化");
      if (previous && (previous.source.contentId !== source.contentId || previous.source.enterpriseId !== source.enterpriseId)) conflict("不能把原绑定改为另一份资料");
      if (parsed.projection === "public" && content.audience.kind !== "public" || parsed.projection === "enterprise" && !source.enterpriseId) denied("来源不支持所选知识用途");
      const now = this.clock().toISOString();
      const value = KnowledgeBinding.parse({ id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId,
        revision: parsed.expectedRevision + 1, state: "draft", projection: parsed.projection, source, document: parsed.document,
        evidence: null, note: parsed.note, createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now,
        updatedBy: context.access.userId, updatedAt: now });
      // 修订立即停止旧绑定的新检索；历史版本保留，不能沿旧active记录绕过本次修订。
      await context.bindings.save(value, parsed.expectedRevision);
      return this.receipt(context, value, parsed.operationId, "save");
    });
  }
  preview(principal: CorePrincipal, id: string) {
    return this.run(principal, "portal:read", false, async context => this.previewIn(context, await this.load(context, id)));
  }
  decide(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = BindingDecision.parse(input), command = { ...parsed, id: Id.parse(id) };
    return this.change(principal, "portal:publish", parsed.action, command, async context => {
      const old = await this.load(context, id);
      if (old.revision !== parsed.expectedRevision) throw new MultimodalError("revision_conflict", "绑定已变化");
      if (old.state === "withdrawn" && parsed.action === "withdraw" || old.state === "active" && parsed.action === "activate") conflict("绑定状态不允许该动作");
      const preview = await this.previewIn(context, old);
      if (preview.previewHash !== parsed.previewHash) conflict("预览已变化，请重新读取");
      if (parsed.action === "activate") {
        await managementSourceIn(context, old.source.contentId, this.clock);
        if (preview.status !== "ready" || !preview.evidence) conflict("当前来源或知识证据尚不可用");
        const duplicates = await context.bindings.candidates(old.source.categoryId, old.projection);
        if (duplicates.some(row => row.id !== old.id && row.document.documentId === old.document.documentId)) conflict("同分类和用途已有该文档的活动绑定，请核对原绑定");
      }
      const value = KnowledgeBinding.parse({ ...old, revision: old.revision + 1,
        state: parsed.action === "activate" ? "active" : "withdrawn", evidence: parsed.action === "activate" ? preview.evidence : old.evidence,
        note: parsed.note, updatedAt: this.clock().toISOString(), updatedBy: context.access.userId });
      await context.bindings.save(value, old.revision);
      if (parsed.action === "activate" && !same(preview.evidence, (await bindingEvidenceIn(context, value, this.clock)).evidence)) conflict("提交前来源或ACL已变化");
      return this.receipt(context, value, parsed.operationId, parsed.action);
    });
  }
  originalReceipt(principal: CorePrincipal, operationId: string) {
    Id.parse(operationId);
    return this.run(principal, "portal:read", false, async context => {
      const result = await context.operations.operation(operationId);
      if (result.status !== "recorded") return BindingReceiptLookup.parse({ status: "unavailable" });
      return BindingReceiptLookup.parse({ status: "recorded", receipt: await this.assertReceiptIn(context, result.receipt) });
    }, "original_receipt");
  }
}
