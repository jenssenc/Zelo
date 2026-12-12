/** MM04统一入口；HTTP、后台、客户及T22共用这些服务，宿主仍拥有Auth/Guard/ALS和唯一执行器。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../enterprise-contracts";
import { PortalPageQuery, PortalReceipt, PortalRecordKind, type PortalRecord, type PortalPermission } from "./contracts";
import type { PortalContext, PortalExecution, PortalSources, StoredPortalReceipt } from "./ports";
import { deny, PortalRuntime } from "./runtime";
import { PortalContentService } from "./content";
import { PortalPublicService } from "./public";
import { PortalCommunityService } from "./community";
import { PortalCooperationService } from "./cooperation";
export class MultimodalPortalService {
  readonly runtime: PortalRuntime; readonly content: PortalContentService; readonly publicContent: PortalPublicService;
  readonly community: PortalCommunityService; readonly cooperation: PortalCooperationService;
  constructor(execution: PortalExecution, sources: PortalSources = {}, clock: () => Date = () => new Date()) {
    this.runtime = new PortalRuntime(execution, sources, clock); this.content = new PortalContentService(this.runtime);
    this.publicContent = new PortalPublicService(this.runtime); this.community = new PortalCommunityService(this.runtime, this.publicContent); this.cooperation = new PortalCooperationService(this.runtime, this.publicContent);
  }
  private permission(principal: CorePrincipal, kind: PortalRecord["kind"]): PortalPermission {
    return principal.audience === "client" ? "portal:self" : kind === "cooperation" ? "portal-cooperation:manage" : ["comment", "report"].includes(kind) ? "portal-moderation:manage" : "portal:read";
  }
  page(principal: CorePrincipal, kind: PortalRecord["kind"], input: unknown) {
    PortalRecordKind.parse(kind); const query = PortalPageQuery.parse(input);
    return this.runtime.run(principal, this.permission(principal, kind), async context => {
      const client = principal.audience === "client";
      if (client && !["comment", "report", "cooperation"].includes(kind)) deny("本人列表不开放内容后台或其他用户偏好");
      if (!client && kind === "preference") deny("兴趣偏好只通过本人入口读取");
      if (!client && query.enterpriseId) {
        if (kind !== "content") deny("仅展示资料使用企业范围");
        await this.runtime.enterprise(context, query.enterpriseId, false, true);
      } else if (!client && kind !== "category" && (context.access.dataScope !== "all" || kind === "content" && !context.access.supervisionRead && !["portal:manage", "portal:review", "portal:publish"].some(p => context.access.portalPermissions.includes(p as PortalPermission)))) deny("请选择当前获权企业");
      // 阅读计数仅用于公开内容排序，管理端与本人列表遵循 PortalPage。
      const { rows, total } = await context.store.portal.page(kind, query, client ? { kind: "self", userId: context.access.userId } : { kind: "admin", enterpriseId: query.enterpriseId ?? null });
      return { rows, total };
    });
  }
  get(principal: CorePrincipal, kind: PortalRecord["kind"], id: string) {
    PortalRecordKind.parse(kind); return this.runtime.run(principal, this.permission(principal, kind), context => this.runtime.get(context, kind, Id.parse(id)));
  }
  history(principal: CorePrincipal, kind: PortalRecord["kind"], id: string, input: unknown) {
    const query = PortalPageQuery.pick({ offset: true, limit: true }).parse(input); PortalRecordKind.parse(kind);
    return this.runtime.run(principal, this.permission(principal, kind), async context => {
      await this.runtime.get(context, kind, id); return context.store.portal.history(kind, id, query.offset, query.limit);
    });
  }
  preference(principal: CorePrincipal) {
    return this.runtime.run(principal, "portal:self", async context => ({ preference: await context.store.portal.preference(context.access.userId) ?? null }));
  }
  saveContentDraft(principal: CorePrincipal, input: unknown) { return this.content.saveContentDraft(principal, input); }
  assertReceipt(context: PortalContext, receipt: StoredPortalReceipt) {
    this.runtime.require(context, context.principal.audience === "client" ? "portal:self" : "portal:read"); return this.runtime.assertReceipt(context, receipt);
  }
  receipt(principal: CorePrincipal, operationId: string) {
    Id.parse(operationId);
    return this.runtime.run(principal, principal.audience === "client" ? "portal:self" : "portal:read", async context => {
      const previous = await context.store.portal.operation(operationId);
      if (previous.status !== "recorded" || previous.receipt.actorId !== context.access.userId) return { status: "unavailable" } as const;
      await this.assertReceipt(context, previous.receipt);
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt;
      return { status: "recorded", receipt: PortalReceipt.parse(receipt) } as const;
    }, "original_receipt");
  }
}
