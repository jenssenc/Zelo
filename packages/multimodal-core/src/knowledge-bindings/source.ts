/** 只读MM04当前实际生效版本；管理读权、客户受众和三类后台投影分别复用原权威。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { assertOperationsEnterprises } from "../reporting/operations/access";
import { BindingSource, type KnowledgeBinding } from "./contracts";
import type { BindingContext } from "./ports";

export function unavailable(message = "来源版本或当前权限不可用"): never { throw new MultimodalError("not_found", message); }
export function denied(message = "当前身份不能办理知识来源绑定"): never { throw new MultimodalError("denied", message); }
export const same = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);
export function requireManagement(context: BindingContext, permission: "portal:read" | "portal:manage" | "portal:publish") {
  context.portal.runtime.require(context, permission);
  if (context.access.dataScope !== "all" || !context.access.portalPermissions.includes("portal:manage")) denied();
}
export async function publishedSourceIn(context: BindingContext, contentId: string, clock: () => Date) {
  const at = clock().toISOString();
  const current = await context.store.portal.get("content", contentId);
  const content = await context.store.portal.effectiveContent(contentId, at);
  if (!current || !content || current.tenantId !== context.access.tenantId || content.tenantId !== context.access.tenantId
    || current.availability !== "live" || current.publishedRevision === null || content.state !== "published"
    || content.revision > current.publishedRevision || content.revision < current.publicationFloorRevision
    || content.publishAt > at || content.expiresAt !== null && content.expiresAt <= at) return unavailable();
  const category = await context.store.portal.get("category", content.categoryId);
  if (!category || category.tenantId !== context.access.tenantId || !category.active || !category.contentKinds.includes(content.data.kind)) return unavailable();
  if (content.enterpriseId) {
    const enterprise = await context.store.find(content.enterpriseId);
    if (!enterprise || enterprise.tenantId !== context.access.tenantId || enterprise.state !== "active") return unavailable();
  }
  // 指纹包含原内容/媒体引用与受众；持久绑定只保存指纹，不复制正文或客户名单。
  const source = BindingSource.parse({ contentId: content.id, contentRevision: content.revision, categoryId: category.id,
    categoryRevision: category.revision, enterpriseId: content.enterpriseId, fingerprint: requestFingerprint({ content, category }) });
  return { source, content, category };
}
export async function managementSourceIn(context: BindingContext, contentId: string, clock: () => Date) {
  requireManagement(context, "portal:read");
  await context.portal.runtime.get(context, "content", contentId);
  return publishedSourceIn(context, contentId, clock);
}
export async function readableSourceIn(context: BindingContext, binding: KnowledgeBinding, clock: () => Date) {
  const { source, content } = await publishedSourceIn(context, binding.source.contentId, clock);
  if (!same(source, binding.source)) return unavailable();
  const { principal, access, portal } = context;
  if (binding.projection === "public") {
    if (content.audience.kind !== "public") return unavailable();
    await portal.publicContent.currentIn({ tenantId: access.tenantId, store: context.store }, content.id);
  } else if (binding.projection === "client") {
    if (principal.audience !== "client") return unavailable();
    await portal.publicContent.currentIn({ tenantId: access.tenantId, store: context.store, actor: context }, content.id);
  } else {
    if (principal.audience !== "operator") return unavailable();
    portal.runtime.require(context, "portal:read");
    if (binding.projection === "government") {
      if (!access.supervisionRead || access.dataScope !== "all") return unavailable();
    } else if (binding.projection === "operations") {
      assertOperationsEnterprises(access, source.enterpriseId ? [source.enterpriseId] : []);
    } else {
      if (!source.enterpriseId) return unavailable();
      await portal.runtime.enterprise(context, source.enterpriseId, false, false);
    }
  }
  return source;
}
