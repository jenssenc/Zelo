/** 适配原Core执行器；原授权、租户写锁、审计和末次复权保留，不另开事务。 */
import { withMultimodalNative } from "../postgres";
import type { ExecutionRequest, MultimodalAccess, MultimodalExecution, MultimodalRepository } from "../service";
import type { BindingContext, BindingExecution } from "./ports";
import { PostgresKnowledgeBindingsRepository } from "./postgres";
import { denied, same } from "./source";

type BoundContext = Pick<BindingContext, "portal" | "operations" | "knowledge" | "revalidate">;
type BindIn = (context: Omit<BindingContext, keyof BoundContext>) => Promise<BoundContext>;
/** 原号恢复参加根已打开的事务；普通办理也使用同一绑定寿命，不再次进入执行器。 */
export function withKnowledgeBindingContextIn<T>(request: ExecutionRequest, store: MultimodalRepository,
  access: MultimodalAccess, bindIn: BindIn, work: (context: BindingContext) => Promise<T>): Promise<T> {
  return withMultimodalNative(store, async native => {
    const principal = structuredClone(request.principal);
    if (access.userId !== principal.subjectId || access.tenantId !== principal.tenantId) denied();
    const base = { principal, store, access, native,
      bindings: new PostgresKnowledgeBindingsRepository(native, access.tenantId, request.write === true) };
    const bound = await bindIn(base); let active = true;
    const context: BindingContext = { ...base, ...bound, async revalidate() {
      if (!active || !same(principal, request.principal)) denied("知识绑定事务已结束或主体变化");
      await bound.revalidate();
      if (!active) denied();
    } };
    try { await context.revalidate(); const result = await work(context); await context.revalidate(); return result; }
    finally { active = false; }
  });
}
export function createKnowledgeBindingExecution(execution: MultimodalExecution, bindIn: BindIn): BindingExecution {
  return { run(request, work) {
    return execution.run(request, (store, access) => withKnowledgeBindingContextIn(request, store, access, bindIn, work));
  } };
}
