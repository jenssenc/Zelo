/** 同租户单一官网渠道。修订另存原版本，匿名读只沿已发布指针，撤回后回到内置品牌。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ChangeWebsiteChannel, defaultWebsiteChannel, PublicWebsiteChannel, SaveWebsiteChannel,
  websiteChannelId, WebsiteChannelView, type PortalRecordOf } from "./contracts";
import type { PortalContext, PortalReadContext } from "./ports";
import { conflict, deny, expected, type PortalRuntime } from "./runtime";

function operator(context: PortalContext) {
  const { access } = context;
  if (context.principal.audience !== "operator" || access.dataScope !== "all" || !access.operationsRead
    || !access.operationsPermissions?.includes("platform-operations:read")) deny("仅授权平台运营可维护官网渠道");
}
async function current({ store, tenantId }: PortalReadContext) {
  const row = await store.portal.get("website_channel", websiteChannelId);
  if (row && (row.tenantId !== tenantId || row.id !== websiteChannelId)) conflict("官网渠道归属不一致");
  return row;
}
export async function publishedWebsiteIn(context: PortalReadContext) {
  const row = await current(context);
  if (!row || row.publishedRevision === null) return PublicWebsiteChannel.parse({ revision: 0, profile: defaultWebsiteChannel });
  const revision = row.publishedRevision;
  const source = revision === row.revision ? row : await context.store.portal.version("website_channel", websiteChannelId, revision);
  if (!source || source.tenantId !== context.tenantId || source.id !== websiteChannelId || source.state !== "published"
    || source.revision !== revision || source.publishedRevision !== revision || revision > row.revision) return conflict("官网发布版本不一致");
  return PublicWebsiteChannel.parse({ revision, profile: source.draft });
}

export class WebsiteChannelService {
  constructor(private readonly runtime: PortalRuntime) {}
  read(principal: CorePrincipal) {
    return this.runtime.run(principal, "portal:read", async context => {
      operator(context);
      const row = await current({ store: context.store, tenantId: context.access.tenantId });
      return WebsiteChannelView.parse({ revision: row?.revision ?? 0, state: row?.state ?? "default",
        draft: row?.draft ?? defaultWebsiteChannel, publishedRevision: row?.publishedRevision ?? null });
    });
  }
  change(principal: CorePrincipal, action: "save" | "publish" | "withdraw", raw: unknown) {
    const saved = action === "save" ? SaveWebsiteChannel.parse(raw) : undefined;
    const command = saved ?? ChangeWebsiteChannel.parse(raw);
    const operation = "website_" + action;
    return this.runtime.change(principal, action === "save" ? "portal:manage" : "portal:publish", operation, command, async context => {
      operator(context);
      const previous = await current({ store: context.store, tenantId: context.access.tenantId });
      expected(previous, command.expectedRevision);
      if (action === "publish" && previous?.state !== "draft") conflict("请先保存待发布的草稿");
      if (action === "withdraw" && !previous?.publishedRevision) conflict("当前没有已上线的配置");
      const stamp = this.runtime.stamp(context, previous);
      const record: PortalRecordOf<"website_channel"> = { ...stamp, id: websiteChannelId, kind: "website_channel",
        draft: saved?.draft ?? previous!.draft,
        state: action === "save" ? "draft" : action === "publish" ? "published" : "withdrawn",
        publishedRevision: action === "save" ? previous?.publishedRevision ?? null : action === "publish" ? stamp.revision : null };
      await context.store.portal.save(record, command.expectedRevision);
      return this.runtime.receipt(context, command.operationId, operation, [record]);
    });
  }
}
