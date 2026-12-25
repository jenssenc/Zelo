/** 公开投影在分页前校验受众，在每次详情、分享、文件和目标访问时复核当前发布指针。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { TransportQuery, transportPublicProjection } from "../transport-resources/contracts";
import { PORTAL_PUBLIC_ARRAY_LIMIT, PortalPageQuery, PortalRevision, PublicPortalCategory, PublicPortalContent, PublicPortalSchedule, type PortalContent } from "./contracts";
import type { PortalReadContext, PortalScope } from "./ports";
import { deny, missing, PortalRuntime } from "./runtime";
export class PortalPublicService {
  constructor(readonly runtime: PortalRuntime) {}
  async scope(context: PortalReadContext, query: PortalPageQuery): Promise<Extract<PortalScope, { kind: "public" }>> {
    const actor = context.actor;
    if (actor) {
      this.runtime.require(actor, "portal:self");
      if (actor.access.tenantId !== context.tenantId || actor.store !== context.store) deny("公开站点绑定与客户当前范围不符");
    }
    const preference = actor ? await context.store.portal.preference(actor.access.userId) : undefined;
    const at = this.runtime.now();
    return { kind: "public", at, client: Boolean(actor), customerIds: actor && this.runtime.sources.customers ? await this.runtime.sources.customers.currentIn(actor) : [],
      interests: preference?.enabled ? preference.categoryIds : [], windowFrom: new Date(Date.parse(at) - Number(query.windowDays) * 86400000).toISOString() };
  }
  async currentIn(context: PortalReadContext, id: string, archive: boolean | "readable" = false) {
    const current = await context.store.portal.get("content", id);
    if (!current || current.tenantId !== context.tenantId || current.publishedRevision === null || ["withdrawn", "deleted"].includes(current.availability)) return missing();
    const content = await context.store.portal.effectiveContent(id, this.runtime.now());
    if (!content || content.tenantId !== context.tenantId || content.id !== id || content.state !== "published"
      || content.revision < current.publicationFloorRevision || content.revision > current.publishedRevision) return missing();
    const scope = await this.scope(context, PortalPageQuery.parse({}));
    const historical = current.availability !== "live" || content.expiresAt !== null && Date.parse(content.expiresAt) <= Date.parse(scope.at);
    if (Date.parse(content.publishAt) > Date.parse(scope.at) || historical && (!archive || !content.archiveReadable)
      || archive === true && !content.archiveReadable) return missing();
    const category = await context.store.portal.get("category", content.categoryId);
    if (!category?.active || !category.contentKinds.includes(content.data.kind)) return missing();
    if (content.enterpriseId && (await context.store.find(content.enterpriseId))?.state !== "active") return missing();
    if (content.audience.kind === "clients" && !scope.client || content.audience.kind === "customers" && !scope.customerIds.some(
      pair => content.audience.kind === "customers" && pair.enterpriseId === content.audience.enterpriseId && content.audience.customerIds.includes(pair.customerId))) return missing();
    return { content, current, category, scope };
  }
  async project(context: PortalReadContext, content: PortalContent, archived: boolean, recommendation = "公共发布顺序") {
    const category = await context.store.portal.get("category", content.categoryId); if (!category?.active) return missing();
    const details: Array<{ label: string; value: string }> = [], data = content.data;
    if (data.kind === "enterprise") details.push({ label: "服务方式", value: data.serviceModes.join("、") }, { label: "服务地区", value: data.regions.join("、") });
    if (data.kind === "service") {
      details.push(...[{ label: "服务类别", value: data.serviceType }, { label: "服务地区", value: data.regions }, { label: "适用货物", value: data.cargo },
        { label: "服务流程", value: data.process }, { label: "提交材料", value: data.materials.join("\n") }, { label: "交付条件", value: data.deliveryConditions }]);
      const price = data.price.kind === "published" ? await this.runtime.sources.prices?.readIn(context, content) : undefined;
      details.push({ label: "价格", value: price?.status === "available" ? price.description : "请询价，以企业正式报价为准" });
    }
    if (data.kind === "opportunity") details.push({ label: "合作类型", value: data.cooperationType }, { label: "合作地区", value: data.region }, { label: "合作要求", value: data.requirements },
      { label: "所需材料", value: data.materials.join("\n") }, { label: "申请截止", value: data.deadline }, { label: "受理部门", value: data.department });
    if ("contact" in data) details.push({ label: "联系人", value: data.contact.name }, { label: "联系电话", value: data.contact.phone }, { label: "地址", value: data.contact.address }, ...(data.contact.email ? [{ label: "联系邮箱", value: data.contact.email }] : []));
    if (data.kind === "download") details.push({ label: "系统", value: data.operatingSystem }, { label: "版本", value: data.releaseVersion }, { label: "系统要求", value: data.systemRequirements },
      { label: "更新说明", value: data.changeNotes }, { label: "安装说明", value: data.instructions }, { label: "应用权限", value: data.permissions.map(p => `${p.name}：${p.purpose}`).join("\n") });
    if (data.kind === "external_link") details.push({ label: "提供方", value: data.provider });
    const media = await Promise.all(content.media.map(async (item, index) => {
      const value = await this.runtime.sources.files?.readIn(context, content, item);
      const path = value?.status === "available" && /^\/(?!\/)/.test(value.path) && !/[\u0000-\u0020\u007f\\]/.test(value.path)
        ? `${context.actor ? "/my" : "/public"}/portal/content/${content.id}/versions/${content.revision}/media/${index}` : null;
      return { kind: item.kind, caption: item.caption, path };
    }));
    const target = !archived && (data.kind === "download" || data.kind === "external_link") ? await this.runtime.sources.targets?.readIn(context, content) : undefined;
    let targetAvailable = false;
    if (target?.status === "available") try { const url = new URL(target.url); targetAvailable = url.protocol === "https:" && !url.username && !url.password && !/[\u0000-\u0020\u007f\\]/.test(target.url); } catch { targetAvailable = false; }
    return PublicPortalContent.parse({ id: content.id, revision: content.revision, categoryId: content.categoryId, categoryName: category.name, title: content.title,
      summary: content.summary, body: content.body, contentKind: data.kind, enterpriseId: content.enterpriseId, sourceName: content.sourceName, sourceObservedAt: content.sourceObservedAt,
      publishedAt: content.publishedAt, originalPublishedAt: content.originalPublishedAt, expiresAt: content.expiresAt, archived, priority: content.priority, commentsEnabled: !archived && content.commentsEnabled,
      details, media, target: data.kind === "download" || data.kind === "external_link" ? data.kind : null, targetAvailable, recommendation,
      opportunity: data.kind === "opportunity" ? { deadline: data.deadline, requiredMaterials: data.materials } : null,
      serviceRequest: data.kind === "service" ? { routeId: data.serviceType === "transport" ? "transport-draft" : "service-draft", enterpriseId: data.enterpriseId } : null });
  }
  async pageIn(context: PortalReadContext, input: unknown) {
    const query = PortalPageQuery.parse(input); if (query.from && query.until && Date.parse(query.from) > Date.parse(query.until)) deny("查询起止时间无效");
    const scope = await this.scope(context, query), ordering = query.sort === "interest" && !scope.interests.length ? "public" : query.sort;
    const result = await context.store.portal.page("content", { ...query, sort: ordering }, scope);
    const rows = await Promise.all(result.rows.map(async record => {
      if (record.kind !== "content") throw new Error("公开内容查询类型不符");
      const { content, current } = await this.currentIn(context, record.id, query.archive);
      if (content.revision !== record.revision) throw new Error("同事务公开版本发生不一致");
      const explanation = ordering === "popular" ? `过去 ${query.windowDays} 天内 ${result.reads?.[record.id] ?? 0} 位已登录读者；同一读者只计一次`
        : ordering === "interest" && scope.interests.includes(record.categoryId) ? "匹配你启用的兴趣分类；可在兴趣设置关闭"
        : ordering === "latest" ? "按发布生效时间排序" : "按置顶优先级、发布生效时间排序";
      return this.project(context, content, current.availability === "archived" || Boolean(content.expiresAt && Date.parse(content.expiresAt) <= Date.parse(scope.at)), explanation);
    }));
    return { rows, total: result.total, ordering, window: ordering === "popular" ? { from: scope.windowFrom, until: scope.at, metric: "distinct_authenticated_readers" as const } : null };
  }
  /** revision只锁定当前仍可读的生效版本；不按旧链接读取历史版本或扩大归档可见性。 */
  async detailIn(context: PortalReadContext, id: string, archive = false, revision?: number) {
    if (revision !== undefined) PortalRevision.parse(revision);
    const { content, current } = await this.currentIn(context, id, archive);
    if (revision !== undefined && content.revision !== revision) return missing();
    return this.project(context, content, current.availability === "archived" || Boolean(content.expiresAt && Date.parse(content.expiresAt) <= Date.parse(this.runtime.now())));
  }
  async categoriesIn(context: PortalReadContext) {
    const scope = await this.scope(context, PortalPageQuery.parse({}));
    const rows: Array<ReturnType<typeof PublicPortalCategory.parse>> = [];
    let total = 0;
    do {
      const page = await context.store.portal.page("category", PortalPageQuery.parse({ offset: rows.length, limit: 100 }), scope); total = page.total;
      if (!context.actor && total > PORTAL_PUBLIC_ARRAY_LIMIT) throw new Error("公开分类超出传输范围");
      if (!page.rows.length && rows.length < total) throw new Error("分类分页缺少原记录");
      rows.push(...page.rows.map(record => { if (record.tenantId !== context.tenantId || record.kind !== "category") return missing(); return PublicPortalCategory.parse({ id: record.id, name: record.name, contentKinds: record.contentKinds, order: record.order }); }));
    } while (rows.length < total);
    return { rows, total };
  }
  async targetIn(context: PortalReadContext, id: string, revision: number) {
    const { content } = await this.currentIn(context, id);
    if (content.revision !== revision || content.data.kind !== "download" && content.data.kind !== "external_link") return missing();
    const target = await this.runtime.sources.targets?.readIn(context, content);
    if (target?.status !== "available") return { status: "unavailable" } as const;
    let url: URL; try { url = new URL(target.url); } catch { return { status: "unavailable" } as const; }
    if (url.protocol !== "https:" || url.username || url.password || /[\u0000-\u0020\u007f\\]/.test(target.url)) return { status: "unavailable" } as const;
    return { status: "available", url: url.toString(), provider: target.provider, content: { id, revision } } as const;
  }
  /** 仅给宿主文件流适配使用，不把结果序列化为公开JSON或生成可长期复用的私有地址。 */
  async mediaIn(context: PortalReadContext, id: string, revision: number, index: number) {
    const { content } = await this.currentIn(context, id, "readable");
    if (content.revision !== revision || !Number.isInteger(index) || index < 0 || index >= content.media.length) return missing();
    const media = content.media[index], result = await this.runtime.sources.files?.readIn(context, content, media);
    if (result?.status !== "available" || !/^\/(?!\/)/.test(result.path) || /[\u0000-\u0020\u007f\\]/.test(result.path)) return { status: "unavailable" } as const;
    return { status: "available", internalFilePath: result.path, kind: media.kind, caption: media.caption, cacheControl: "private, no-store" } as const;
  }
  async commentsIn(context: PortalReadContext, id: string) {
    const { content, scope } = await this.currentIn(context, id);
    if (!content.commentsEnabled) return [];
    const values = await context.store.portal.comments(id, scope, context.actor?.access.userId);
    const approved = new Set(values.filter(v => v.state === "approved" && !v.parentId).map(v => v.id));
    return values.filter(value => (value.state === "approved" || value.authorId === context.actor?.access.userId) && (!value.parentId || approved.has(value.parentId))).map(value => ({
      id: value.id, revision: value.revision, parentId: value.parentId, body: value.body, createdAt: value.createdAt, author: value.authorId === context.actor?.access.userId ? "我" : "读者", state: value.state }));
  }
  async schedulesIn(context: PortalReadContext, input: unknown) {
    await this.scope(context, PortalPageQuery.parse({}));
    const query = TransportQuery.omit({ kind: true, state: true }).parse(input), page = await context.store.portal.schedules({ ...query, kind: "schedule" });
    const rows = await Promise.all(page.rows.map(async record => {
      const current = await context.store.transportResources.get(record.id);
      if (!current || current.tenantId !== context.tenantId || record.tenantId !== context.tenantId || current.publishedVersion !== record.revision || record.data.kind !== "schedule") return missing();
      const projected = transportPublicProjection(record);
      const node = async (ref: { id: string; version: number }) => {
        const value = await context.store.transportResources.version(ref);
        return value?.kind === "node" && value.state === "published" ? { id: value.id, version: value.revision, title: value.title } : { ...ref, title: "节点资料暂不可用" };
      };
      const enterprise = record.enterpriseId ? await context.store.find(record.enterpriseId) : undefined; if (!enterprise || enterprise.state !== "active") return missing();
      return PublicPortalSchedule.parse({ id: record.id, version: record.revision, enterpriseId: record.enterpriseId, enterpriseName: enterprise.legalName, title: record.title, source: projected.source,
        cargo: record.data.limits.cargoDescription, dangerousGoods: record.data.limits.dangerousGoods, temperatureRequirements: record.data.limits.temperatureRequirements, containerTypes: record.data.limits.containerTypes,
        maximumWeightTonnes: record.data.limits.maximumWeightTonnes, maximumVolumeM3: record.data.limits.maximumVolumeM3,
        mode: record.data.mode, code: record.data.code, departureAt: record.data.departureAt, arrivalAt: record.data.arrivalAt, cutoffAt: record.data.cutoffAt,
        capacities: record.data.capacities, capacityBasis: record.data.capacityBasis, movementState: record.data.movementState, from: await node(record.data.from), to: await node(record.data.to),
        booking: { routeId: "transport-booking-request", params: { id: record.id, version: String(record.revision) } },
        bookingAvailable: record.data.movementState !== "cancelled" && Date.parse(record.data.cutoffAt ?? record.data.departureAt) > Date.parse(this.runtime.now()) });
    })); return { rows, total: page.total };
  }
  page(principal: CorePrincipal, input: unknown) { return this.runtime.run(principal, "portal:self", actor => this.pageIn({ tenantId: actor.access.tenantId, store: actor.store, actor }, input)); }
  detail(principal: CorePrincipal, id: string, archive = false, revision?: number) { return this.runtime.run(principal, "portal:self", actor => this.detailIn({ tenantId: actor.access.tenantId, store: actor.store, actor }, id, archive, revision)); }
  /** MM20投递、站内检索及分享读取都应调用此当前受众窄口；失效内容返回unavailable。 */
  async currentAudienceIn(context: PortalReadContext, id: string) {
    const current = await context.store.portal.get("content", id);
    if (!current || current.tenantId !== context.tenantId || current.availability !== "live" || current.publishedRevision === null) return { status: "unavailable" } as const;
    const value = await context.store.portal.effectiveContent(id, this.runtime.now());
    if (!value || Date.parse(value.publishAt) > Date.parse(this.runtime.now()) || value.expiresAt && Date.parse(value.expiresAt) <= Date.parse(this.runtime.now())
      || value.enterpriseId && (await context.store.find(value.enterpriseId))?.state !== "active") return { status: "unavailable" } as const;
    const category = await context.store.portal.get("category", value.categoryId);
    if (!category?.active || !category.contentKinds.includes(value.data.kind)) return { status: "unavailable" } as const;
    return { status: "available", id, revision: value.revision, categoryId: value.categoryId, audience: value.audience } as const;
  }
}
