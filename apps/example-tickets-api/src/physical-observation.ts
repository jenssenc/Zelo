/** 工单静态宿主的事务内物理观察及显式有界成本诊断。
 * MDL仅保护同Native结构；不缓存迁移账/权限/ready，诊断不含SQL或请求资料。
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { join, raw, sqltag as sql } from "@prisma/client/runtime/library";
import type { CorePostgresDataPlan } from "@rental-os/core-host/postgres-deployment";
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";

type Reader = Pick<CoreHostSqlTransaction, "$queryRaw">;
type Observation = ReturnType<CorePostgresDataPlan["readPhysical"]>;

type CostGroup = "schema" | "migrations" | "identity" | "authorization" | "basis" | "task" | "other";
type Counter = { count: number; elapsedMs: number };
type CostFrame = { active: boolean; queries: Record<CostGroup, { native: Counter; root: Counter }>;
  transactions: Counter; physical: { requests: number; hits: number; misses: number; root: number; facade: number;
    natives: number; plans: number; elapsedMs: number }; nativeSet: WeakSet<object>; planSet: WeakSet<object>;
  inFlight: number; writes: number; saturated: boolean };
const costs = new AsyncLocalStorage<CostFrame>();
const groups: CostGroup[] = ["schema", "migrations", "identity", "authorization", "basis", "task", "other"];
const count = (frame: CostFrame, value: number) => { if (value >= 1000000) { frame.saturated = true; return value; } return value + 1; };
const elapsed = (at: number) => Math.max(0, performance.now() - at);
const round = (value: number) => Math.round(value * 10) / 10;

/** Cumulative counters at an existing bounded runner checkpoint. Differences
 * locate actual queries inside each phase; inclusive durations are not summed
 * as wall time and no SQL, parameter or object identifier leaves this view. */
export function ticketsAiCostCheckpoint() {
  const frame = costs.getStore();
  if (!frame?.active) return undefined;
  return { queryUnit: "prisma_request", durations: "inclusive_cumulative",
    queries: Object.fromEntries(groups.map(group => [group, {
      count: frame.queries[group].native.count + frame.queries[group].root.count,
      elapsedMs: round(frame.queries[group].native.elapsedMs + frame.queries[group].root.elapsedMs)
    }])), transactions: frame.transactions.count, physicalMisses: frame.physical.misses,
    physicalHits: frame.physical.hits, inFlight: frame.inFlight };
}

/** One opt-in bounded summary per original request. It neither retries work nor
 * changes its clock/deadline; overlapping durations are explicitly cumulative. */
export function createTicketsAiCostObserver(enabled: boolean, report: (value: unknown) => void) {
  let remaining = 24;
  return async <T>(action: string, work: () => Promise<T>): Promise<T> => {
    if (!enabled || remaining < 1 || !["prepareApproval", "execute", "observeInterrupted", "result"].includes(action)) return work();
    remaining--;
    const frame: CostFrame = { active: true,
      queries: Object.fromEntries(groups.map(group => [group, { native: { count: 0, elapsedMs: 0 }, root: { count: 0, elapsedMs: 0 } }])) as CostFrame["queries"],
      transactions: { count: 0, elapsedMs: 0 }, physical: { requests: 0, hits: 0, misses: 0, root: 0, facade: 0,
        natives: 0, plans: 0, elapsedMs: 0 }, nativeSet: new WeakSet(), planSet: new WeakSet(), inFlight: 0, writes: 0, saturated: false };
    return costs.run(frame, async () => {
      const at = performance.now(); let outcome = "failed";
      try { const result = await work(); outcome = "returned"; return result; }
      finally {
        frame.active = false;
        const queries = Object.fromEntries(groups.map(group => [group, Object.fromEntries(["native", "root"].map(mode => {
          const counter = frame.queries[group][mode as "native" | "root"];
          return [mode, { count: counter.count, elapsedMs: round(counter.elapsedMs) }];
        }))]));
        // The reporter is observational: logging failure cannot alter an original result.
        try { report({ event: "tickets-ai-cost", action, outcome, elapsedMs: round(elapsed(at)),
          transactions: { scope: "ai_request_database", count: frame.transactions.count, elapsedMs: round(frame.transactions.elapsedMs) }, queries,
          physical: { ...frame.physical, elapsedMs: round(frame.physical.elapsedMs) },
          inFlight: frame.inFlight, writes: frame.writes, saturated: frame.saturated,
          queryUnit: "prisma_request", durations: "inclusive_cumulative" }); } catch {}
      }
    });
  };
}

/** Count the original root transaction method without replacing its Native or options. */
export function withTicketsAiTransactionCosts<T extends object>(database: T): T {
  return new Proxy(database, { get(target, key) {
    const member = Reflect.get(target, key);
    if (key === "$transaction" && typeof member === "function") return async (...args: unknown[]) => {
      const frame = costs.getStore();
      if (!frame?.active) return member.apply(target, args);
      const at = performance.now(); frame.transactions.count = count(frame, frame.transactions.count);
      try { return await member.apply(target, args); }
      finally { if (frame.active) frame.transactions.elapsedMs += elapsed(at); }
    };
    return typeof member === "function" ? member.bind(target) : member;
  } });
}

/** Called by the existing Prisma middleware. Only fixed categories leave this module. */
export async function observeTicketsAiQuery<T>(parameters: { action: string; model?: string; runInTransaction: boolean; args?: unknown }, next: () => Promise<T>): Promise<T> {
  const frame = costs.getStore();
  if (!frame?.active) return next();
  // Prisma 5.22 middleware receives [templateStrings, ...values] or [Sql],
  // before its engine args mapper. Inspect only static strings, never values.
  const head: unknown = Array.isArray(parameters.args) ? parameters.args[0] : undefined;
  const strings: unknown = Array.isArray(head) ? head : head && typeof head === "object" ? Reflect.get(head, "strings") : undefined;
  const query = Array.isArray(strings) && strings.length <= 1024 && strings.every(part => typeof part === "string")
    ? strings.join("?") : "", model = parameters.model ?? "";
  const group: CostGroup = /\b(?:pg_catalog|information_schema)\.|\bWHERE\s+1\s*=\s*0\b/iu.test(query) ? "schema" : /\b_prisma_migrations\b/u.test(query) ? "migrations"
    : /^(?:User|Role|UserRole|RolePermission|Permission|AuthSession|Tenant|Organization)$/u.test(model)
      || /\b(?:Tenant|User|Role|UserRole|RolePermission|Permission|auth_sessions)\b/u.test(query) ? "identity"
    : /^(?:TenantSubscription|TenantFeatureGrant|SubscriptionFeature|SubscriptionEvent|SubscriptionRequest)/u.test(model)
      || /\b(?:platform_(?:tenant_core_grants|member_core_assignments|core_bindings|core_deployment_admission)|subscription_[a-z_]+|tenant_(?:subscription[a-z_]*|feature_grants))\b/u.test(query) ? "authorization"
    : /^(?:AiTaskOriginalRequest|AiTaskActionInput|AiTaskPlanPolicy|AiTaskRunPlan)$/u.test(model)
      || /\bexample_ticket[a-z_]*\b/u.test(query) ? "basis" : /^Ai/u.test(model) ? "task" : "other";
  const counter = frame.queries[group][parameters.runInTransaction ? "native" : "root"], at = performance.now();
  counter.count = count(frame, counter.count); frame.inFlight++;
  if (/^(?:create|update|upsert|delete|executeRaw)/u.test(parameters.action)) frame.writes = count(frame, frame.writes);
  try { return await next(); }
  finally { frame.inFlight--; if (frame.active) counter.elapsedMs += elapsed(at); }
}

export function createTicketsPhysicalPlans(root: Reader) {
  const transactions = new WeakMap<Reader, Map<CorePostgresDataPlan, Observation>>();
  return <T extends CorePostgresDataPlan>(plan: T, native: Reader): T => {
    // These callers supply the original Prisma native. An autocommit root or
    // a query-only facade cannot retain metadata locks across observations.
    const rootRead = native === root || typeof Reflect.get(native, "$transaction") === "function";
    if (rootRead || typeof Reflect.get(native, "$executeRaw") !== "function") {
      return { ...plan, readPhysical: async (reader: Reader) => {
        const frame = costs.getStore(), at = performance.now();
        if (frame?.active) {
          frame.physical.requests = count(frame, frame.physical.requests);
          const key = rootRead ? "root" : "facade"; frame.physical[key] = count(frame, frame.physical[key]);
          if (!frame.planSet.has(plan)) { frame.planSet.add(plan); frame.physical.plans = count(frame, frame.physical.plans); }
        }
        // Autocommit/facade observations remain uncached; use the original reader.
        try { return await plan.readPhysical(reader); }
        finally { if (frame?.active) frame.physical.elapsedMs += elapsed(at); }
      } };
    }
    return { ...plan, readPhysical: async () => {
      const frame = costs.getStore(), at = performance.now();
      if (frame?.active) {
        frame.physical.requests = count(frame, frame.physical.requests);
        if (!frame.nativeSet.has(native)) { frame.nativeSet.add(native); frame.physical.natives = count(frame, frame.physical.natives); }
        if (!frame.planSet.has(plan)) { frame.planSet.add(plan); frame.physical.plans = count(frame, frame.physical.plans); }
      }
      let observations = transactions.get(native);
      if (!observations) { observations = new Map(); transactions.set(native, observations); }
      let observed = observations.get(plan);
      if (frame?.active) { const key = observed ? "hits" : "misses"; frame.physical[key] = count(frame, frame.physical[key]); }
      if (!observed) {
        const locked = new Map<string, Promise<unknown>>();
        const reader: Reader = { $queryRaw: async <R>(query: Parameters<Reader["$queryRaw"]>[0], ...parameters: unknown[]) => {
          // Only the statically selected physical readers supply these names.
          // No business statement, parameters or caller SQL enters this view.
          if (!query || typeof query !== "object" || !("sql" in query) || !("values" in query)
            || typeof query.sql !== "string" || !/^\s*(?:SELECT\b|WITH\s+target_tables\s+AS\s*\(\s*SELECT\b)/iu.test(query.sql)
            || !/\b(?:pg_catalog|information_schema)\./iu.test(query.sql) || parameters.length || !Array.isArray(query.values)
            || query.values.length < 1 || query.values.length > 256
            || query.values.some(name => typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/u.test(name)))
            throw Error("工单物理观察不是已登记的结构查询");
          const names = [...new Set(query.values as string[])].sort(), key = JSON.stringify(names);
          let holding = locked.get(key);
          if (!holding) {
            // The shared platform reader uses a single target_tables catalog CTE.
            // Lock the same registered names before that read as for direct SELECTs.
            // PostgreSQL retains ACCESS SHARE table locks until this native transaction
            // ends, including zero-row SELECTs. DDL cannot change the snapshot.
            holding = native.$queryRaw(sql`${join(names.map(name => sql`SELECT 1 FROM ${raw('"' + name + '"')} WHERE 1=0`), " UNION ALL ")}`);
            locked.set(key, holding);
          }
          await holding;
          return native.$queryRaw<R>(query);
        } };
        observed = plan.readPhysical(reader);
        observations.set(plan, observed);
      }
      // Consumers cannot mutate the retained original physical observation.
      try { return structuredClone(await observed); }
      finally { if (frame?.active) frame.physical.elapsedMs += elapsed(at); }
    } };
  };
}
