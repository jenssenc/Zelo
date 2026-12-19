/** 原执行器内的知识宿主适配；只传原Native与主体，不创建事务、AI上下文或C06授权。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../contracts";
import { multimodalNative } from "../postgres";
import type { BindingContext, BindingKnowledge } from "./ports";

export type KnowledgeBindingHostContext = Readonly<Pick<BindingContext, "principal" | "store" | "access" | "native">>;
export interface KnowledgeBindingHostBinding {
  knowledge?: BindingKnowledge;
  /** 宿主沿原身份权威复权；失败须抛出，不以知识端口存在替代当前授权。 */
  revalidate(context: KnowledgeBindingHostContext): Promise<void>;
}
export interface KnowledgeBindingHost {
  bindIn(context: KnowledgeBindingHostContext): Promise<KnowledgeBindingHostBinding>;
}

/** 返回值供原bindIn与portal/operations组合；事务寿命及C06范围、ACL、导入证明仍由原参加者管理。 */
export function createKnowledgeBindingHostAdapter(host?: KnowledgeBindingHost) {
  return async (context: KnowledgeBindingHostContext): Promise<Pick<BindingContext, "knowledge" | "revalidate">> => {
    const { principal, store, access, native } = context;
    if (!principal || !access) throw new MultimodalError("denied", "知识绑定缺少原当前主体");
    // 快照只用于校验；宿主收到的始终是原principal对象。
    const fixed = { tenantId: principal.tenantId, subjectId: principal.subjectId, audience: principal.audience };
    const samePrincipal = (value: CorePrincipal | undefined) => Boolean(value && value.tenantId === fixed.tenantId
      && value.subjectId === fixed.subjectId && value.audience === fixed.audience);
    const assertCurrent = () => {
      if (context.principal !== principal || context.store !== store || context.access !== access || context.native !== native
        || typeof fixed.tenantId !== "string" || !fixed.tenantId || typeof fixed.subjectId !== "string" || !fixed.subjectId
        || !["operator", "staff", "client"].includes(fixed.audience)
        || !samePrincipal(principal) || access.tenantId !== fixed.tenantId || access.userId !== fixed.subjectId
        || !samePrincipal(access.principal)) throw new MultimodalError("denied", "知识绑定原主体或上下文已变化");
      if (!native || typeof native !== "object" || "$transaction" in native
        || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function"
        || multimodalNative(context.store) !== context.native) throw new MultimodalError("denied", "知识绑定须使用同一原Native");
    };
    assertCurrent();
    const input: KnowledgeBindingHostContext = Object.freeze({ principal, store, access, native });
    let bound: KnowledgeBindingHostBinding | undefined;
    try {
      if (host) {
        if (typeof host.bindIn !== "function") throw new MultimodalError("denied", "知识绑定宿主未提供原上下文绑定");
        bound = await host.bindIn(input);
      }
    } finally { assertCurrent(); }
    if (host && (!bound || typeof bound.revalidate !== "function"))
      throw new MultimodalError("denied", "知识绑定宿主未提供当前身份复权");
    const knowledge = bound?.knowledge, revalidate = bound?.revalidate;
    assertCurrent();
    return { knowledge, async revalidate() {
      assertCurrent();
      try { if (bound && revalidate) await revalidate.call(bound, input); }
      finally { assertCurrent(); }
    } };
  };
}
