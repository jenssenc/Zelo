/** 官网业务参加原执行器；统一当前权限、原操作防重、不可变版本和原收据，不启动嵌套事务。 */
import { randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { Id } from "../enterprise-contracts";
import { PortalReceipt, type PortalPermission, type PortalRecord, type PortalRecordOf } from "./contracts";
import type { PortalContext, PortalExecution, PortalSources, StoredPortalReceipt } from "./ports";
export function deny(message: string): never { throw new MultimodalError("denied", message); }
export function conflict(message: string): never { throw new MultimodalError("state_conflict", message); }
export function missing(): never { throw new MultimodalError("not_found", "资料不存在或当前不可见"); }
export function expected(value: PortalRecord | undefined, revision: number) {
  if ((value?.revision ?? 0) !== revision) throw new MultimodalError("revision_conflict", "版本已变化，请重新读取资料");
}
export class PortalRuntime {
  constructor(readonly execution: PortalExecution, readonly sources: PortalSources = {}, readonly clock: () => Date = () => new Date()) {}
  now() { return this.clock().toISOString(); }
  require(context: PortalContext, permission: PortalPermission) {
    const { principal, access } = context;
    if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !access.portalPermissions.includes(permission)) deny("官网权限或当前身份已变化");
    if (permission === "portal:self") { if (principal.audience !== "client") deny("本人官网操作须使用客户会话"); }
    else if (principal.audience !== "operator" || !access.portalPermissions.includes("portal:read")) deny("须使用获权运营会话");
    if (!["portal:self", "portal:read", "portal-enterprise:manage"].includes(permission) && access.dataScope !== "all") deny("公共内容办理需要完整运营范围");
  }
  run<T>(principal: CorePrincipal, permission: PortalPermission, work: (context: PortalContext) => Promise<T>, purpose: "business" | "original_receipt" = "business") {
    return this.execution.run({ principal, permission, purpose, targetAudience: permission === "portal:self" ? "client" : "operator" }, async (store, access) => {
      const context = { store, access, principal }; this.require(context, permission); return work(context);
    });
  }
  async enterprise(context: PortalContext, enterpriseId: string, write = false, review = false) {
    const { store, access } = context, value = await store.find(Id.parse(enterpriseId));
    if (!value || value.tenantId !== access.tenantId) return missing();
    if (write && (access.supervisionRead || access.globalRead || access.operationsRead)) deny("平台和监管账号不能代物流企业修订或提交展示稿");
    if (review && access.dataScope === "all" && (access.portalPermissions.includes("portal:review") || access.portalPermissions.includes("portal:publish") || access.supervisionRead)) return value;
    const within = access.dataScope === "all" || access.dataScope === "own" && value.createdBy === access.userId || access.dataScope === "organization" && access.organizationId !== null && value.organizationId === access.organizationId;
    const member = (await store.members(enterpriseId)).find(m => m.active && m.userId === access.userId);
    if (!within || !member) return missing();
    if (write && (!['administrator', 'business'].includes(member.role) || value.state !== "active")) deny("当前企业岗位或经营状态不能编辑展示稿");
    return value;
  }
  async visible<K extends PortalRecord["kind"]>(context: PortalContext, value: PortalRecordOf<K> | undefined): Promise<PortalRecordOf<K>> {
    if (!value || value.tenantId !== context.access.tenantId) return missing();
    const record: PortalRecord = value;
    if (context.principal.audience !== "client" && record.kind === "preference") return missing();
    if (context.principal.audience === "client") {
      const owner = record.kind === "cooperation" ? record.requesterUserId : record.kind === "comment" ? record.authorId : record.kind === "report" ? record.reporterId : record.kind === "preference" ? record.userId : null;
      if (owner !== context.access.userId) return missing();
    } else if (record.kind === "content" && record.enterpriseId) await this.enterprise(context, record.enterpriseId, false, true);
    else if (context.access.dataScope !== "all") return missing();
    return value;
  }
  async get<K extends PortalRecord["kind"]>(context: PortalContext, kind: K, id: string) {
    return this.visible(context, await context.store.portal.get(kind, Id.parse(id)));
  }
  stamp(context: PortalContext, previous?: PortalRecord) {
    const at = this.now(); return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, revision: (previous?.revision ?? 0) + 1,
      createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? at, updatedBy: context.access.userId, updatedAt: at };
  }
  receipt(context: PortalContext, operationId: string, action: string, records: PortalRecord[], readCounted?: boolean): PortalReceipt {
    return PortalReceipt.parse({ domain: "portal", operationId, tenantId: context.access.tenantId, enterpriseId: records[0]?.kind === "content" ? records[0].enterpriseId : null,
      actorAudience: context.principal.audience, action, records: records.map(({ kind, id, revision }) => ({ kind, id, revision })), ...(readCounted === undefined ? {} : { readCounted }) });
  }
  async assertReceipt(context: PortalContext, receipt: StoredPortalReceipt | PortalReceipt) {
    if (receipt.tenantId !== context.access.tenantId || receipt.actorAudience !== context.principal.audience) deny("原收据范围已变化");
    for (const ref of receipt.records) {
      if (ref.kind === "website_channel" && (context.principal.audience !== "operator" || !context.access.operationsRead
        || !context.access.operationsPermissions?.includes("platform-operations:read") || context.access.dataScope !== "all")) deny("官网渠道读取权限已变化");
      if (context.principal.audience === "operator" && ref.kind === "cooperation") this.require(context, "portal-cooperation:manage");
      if (context.principal.audience === "operator" && ["comment", "report"].includes(ref.kind)) this.require(context, "portal-moderation:manage");
      // 阅读只返回原计数事实，不能借收据重新获得已撤回正文。
      if (receipt.action === "record_read") continue;
      await this.get(context, ref.kind, ref.id);
    }
  }
  change<T extends { operationId: string }>(principal: CorePrincipal, permission: PortalPermission, action: string, input: T, work: (context: PortalContext) => Promise<PortalReceipt>, startsNewBusiness = false) {
    const fingerprint = requestFingerprint({ actor: principal.subjectId, permission, action, input });
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness, targetAudience: permission === "portal:self" ? "client" : "operator" }, async (store, access) => {
      return this.performChangeIn({ store, access, principal }, permission, action, input, work, fingerprint);
    });
  }
  /** 已受权的原Native参加者复用同一防重/收据，不调用会另开根事务的run。 */
  changeIn<T extends { operationId: string }>(context: PortalContext, permission: PortalPermission, action: string, input: T,
    work: (context: PortalContext) => Promise<PortalReceipt>) {
    const fingerprint = requestFingerprint({ actor: context.principal.subjectId, permission, action, input });
    return this.performChangeIn(context, permission, action, input, work, fingerprint);
  }
  private async performChangeIn<T extends { operationId: string }>(context: PortalContext, permission: PortalPermission, action: string,
    input: T, work: (context: PortalContext) => Promise<PortalReceipt>, fingerprint: string) {
    const { store, access, principal } = context, operationId = input.operationId;
    const assertCurrent = () => {
      this.require(context, permission);
      if (context.store !== store || context.access !== access || context.principal !== principal || input.operationId !== operationId
        || requestFingerprint({ actor: principal.subjectId, permission, action, input }) !== fingerprint)
        throw new MultimodalError("operation_conflict", "原操作输入或事务主体已变化");
    };
    assertCurrent(); const previous = await store.portal.operation(operationId); assertCurrent();
    if (previous.status !== "absent") {
      if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint)
        throw new MultimodalError("operation_conflict", "操作号已用于其他请求，须核对原结果");
      await this.assertReceipt(context, previous.receipt); assertCurrent();
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return PortalReceipt.parse(receipt);
    }
    const receipt = await work(context); assertCurrent();
    await store.portal.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); assertCurrent(); return receipt;
  }
  async files(context: PortalContext, media: Parameters<NonNullable<PortalSources["files"]>["assertIn"]>[1], purpose: Parameters<NonNullable<PortalSources["files"]>["assertIn"]>[2], audience?: Parameters<NonNullable<PortalSources["files"]>["assertIn"]>[3], use?: Parameters<NonNullable<PortalSources["files"]>["assertIn"]>[4]) {
    if (!media.length) return;
    if (!this.sources.files) conflict("公共文件 ACL 接点 PortalSources.files 未接入");
    await this.sources.files!.assertIn(context, media, purpose, audience, use);
  }
}
