/** 同租户单一官网渠道。匿名读取当前租户品牌和已发布内容，撤回后保留租户品牌并使用默认内容。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ChangeWebsiteChannel, defaultWebsiteChannel, effectiveWebsiteBrand, PublicWebsiteChannel, SaveWebsiteChannel, WebsiteTenantBrand,
  websiteChannelId, WebsiteChannelView, type PortalRecordOf } from "./contracts";
import type { PortalContext, PortalReadContext, PortalSources } from "./ports";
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
/** 租户标识只认宿主确认的站点。旧上传路径还须精确匹配租户代码，非法字段单独回退。 */
async function tenantBrandIn(context: PortalReadContext, read: PortalSources["websiteBrandIn"]) {
  if (!read) return;
  const { tenantCode, appearance } = await read(context);
  const image = (raw?: string) => {
    const parsed = WebsiteTenantBrand.shape.logo.safeParse(raw?.trim());
    if (!parsed.success) return "";
    const path = parsed.data;
    return path.startsWith("/branding/") || path.startsWith(`/api/client/v1/public/website-assets/${tenantCode}/`) ? path : "";
  };
  const name = WebsiteTenantBrand.shape.brandName.safeParse(appearance.brandName);
  const color = appearance.themeColor?.trim().replace(/^#([\da-f])([\da-f])([\da-f])$/i, "#$1$1$2$2$3$3");
  const brand = WebsiteTenantBrand.parse({ brandName: name.success ? name.data : "", logo: image(appearance.brandLogoUrl),
    favicon: image(appearance.faviconUrl), themeColor: WebsiteTenantBrand.shape.themeColor.safeParse(color).success ? color : "" });
  return { tenantCode, brand };
}

export async function publishedWebsiteIn(context: PortalReadContext, read?: PortalSources["websiteBrandIn"]) {
  const row = await current(context);
  const tenant = await tenantBrandIn(context, read);
  const project = (revision: number, channel: typeof defaultWebsiteChannel) => PublicWebsiteChannel.parse({
    revision, ...(tenant && { tenantCode: tenant.tenantCode }), profile: { ...channel, ...effectiveWebsiteBrand(channel, tenant?.brand) },
  });
  if (!row || row.publishedRevision === null) return project(0, defaultWebsiteChannel);
  const revision = row.publishedRevision;
  const source = revision === row.revision ? row : await context.store.portal.version("website_channel", websiteChannelId, revision);
  if (!source || source.tenantId !== context.tenantId || source.id !== websiteChannelId || source.state !== "published"
    || source.revision !== revision || source.publishedRevision !== revision || revision > row.revision) return conflict("官网发布版本不一致");
  return project(revision, source.draft);
}

export class WebsiteChannelService {
  constructor(private readonly runtime: PortalRuntime) {}
  read(principal: CorePrincipal) {
    return this.runtime.run(principal, "portal:read", async context => {
      operator(context);
      const scope = { store: context.store, tenantId: context.access.tenantId };
      const row = await current(scope);
      const tenant = await tenantBrandIn(scope, this.runtime.sources.websiteBrandIn);
      return WebsiteChannelView.parse({ revision: row?.revision ?? 0, state: row?.state ?? "default",
        ...(tenant && { tenantBrand: tenant.brand }),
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
