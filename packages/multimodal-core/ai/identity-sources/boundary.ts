/** 只在原Core仓储登记的Native内读取；不创建事务、身份或长期可复用的授权。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AI_EXECUTION_CONTEXT_SCHEMAS, validateAiLeafSchemaValue } from "@rental-os/platform-contracts/ai-gateway";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError, type Permission } from "../../src/contracts";
import { withMultimodalNative, type MultimodalSqlTransaction } from "../../src/postgres";
import type { ExecutionRequest, MultimodalAccess, MultimodalRepository } from "../../src/service";
import type { CommonReadContext } from "../common/ports";

export function denied(message = "当前身份或原主体关系不能读取本次材料"): never { throw new MultimodalError("denied", message); }
export const same = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);
export interface IdentitySourceBinding<Tx extends MultimodalSqlTransaction = MultimodalSqlTransaction> {
  native: Tx;
  store: MultimodalRepository;
  principal: CorePrincipal;
  /** 原Core宿主authorize参加者，保留会话、Core绑定、当前权限及主体锁。 */
  authorizeIn(native: Tx, request: ExecutionRequest): Promise<MultimodalAccess & { revalidate(): Promise<void> }>;
}
export interface IdentityReadScope<Tx extends MultimodalSqlTransaction> {
  readonly native: Tx;
  readonly store: MultimodalRepository;
  readonly principal: CorePrincipal;
  assertCurrent(): void;
  read<T>(permission: Permission, work: (access: MultimodalAccess) => Promise<T>): Promise<T>;
  tool<T>(call: CommonReadContext, work: () => Promise<T>): Promise<T>;
}
export async function withIdentityReadScopeIn<Tx extends MultimodalSqlTransaction, T>(input: IdentitySourceBinding<Tx>,
  work: (scope: IdentityReadScope<Tx>) => Promise<T>): Promise<T> {
  return withMultimodalNative(input.store, async native => {
    if (native !== input.native || "$transaction" in native || !["client", "operator"].includes(input.principal.audience)) denied();
    const principal = structuredClone(input.principal), fixed = requestFingerprint(principal);
    let active = true;
    const assertCurrent = () => { if (!active || input.native !== native || requestFingerprint(input.principal) !== fixed) denied("原身份读取参加者已结束或主体变化"); };
    const leases: Array<{ revalidate(): Promise<void> }> = [];
    const scope: IdentityReadScope<Tx> = {
      native: input.native, store: input.store, principal, assertCurrent,
      async read(permission, callback) {
        assertCurrent();
        const access = await input.authorizeIn(input.native, { principal, permission, purpose: "business", targetAudience: principal.audience === "client" ? "client" : "operator" });
        assertCurrent();
        if (access.userId !== principal.subjectId || access.tenantId !== principal.tenantId) denied();
        leases.push(access); const result = await callback(access);
        await access.revalidate(); assertCurrent(); return result;
      },
      async tool(call, callback) {
        const before = requestFingerprint({ principal: call.principal, context: call.context });
        const check = async () => {
          assertCurrent(); call.signal.throwIfAborted(); await call.revalidate(); assertCurrent();
          const context = call.context;
          if (call.native !== native || !same(principal, call.principal)
            || !validateAiLeafSchemaValue(AI_EXECUTION_CONTEXT_SCHEMAS.AiExecutionContext, context, AI_EXECUTION_CONTEXT_SCHEMAS)
            || context.audience !== principal.audience || context.actor.kind !== "user" || context.actor.userId !== principal.subjectId
            || context.scope.kind !== "tenant" || context.scope.tenantId !== principal.tenantId
            || before !== requestFingerprint({ principal: call.principal, context })) denied();
        };
        await check(); const result = await callback(); await check(); return result;
      }
    };
    try { const result = await work(scope); for (const lease of leases) { await lease.revalidate(); assertCurrent(); } return result; }
    finally { active = false; }
  });
}
