/** 公共宿主的诊断参加者：同一数据库/生命周期和原安装读取器。缺实际组合证据保持未检查。
 * 不读取.env，不建后台worker，不执行迁移/初始化，不解析原SQL或保留查询参数。 */
import { Module, type DynamicModule, type Type } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PlatformDiagnosticRecorder, PlatformDiagnosticsApplication, PlatformDiagnosticsModule,
  createPlatformDiagnosticsRuntime, PLATFORM_DIAGNOSTIC_RECORDER } from "@rental-os/platform-server/diagnostics";
import { PlatformIdentityRepository } from "@rental-os/platform-server/identity";
import { PlatformAuthenticationRepository } from "@rental-os/platform-server/authentication";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import type { DiagnosticLayer, DiagnosticPolicy } from "@rental-os/platform-contracts/diagnostics";
import { PlatformDatabaseClient, PlatformDatabaseModule } from "./database";
import { PlatformApplicationLifecycle } from "./lifecycle";
import { selectInstallation, observeInstallationInTransaction } from "./installation";
import { Prisma } from "../generated/client";
import { DIAGNOSTIC_TRANSACTION_OPTIONS, readDiagnosticRuntimeSettings } from "./diagnostic-settings";

const actions = ["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "create", "createMany",
  "update", "updateMany", "upsert", "delete", "deleteMany", "aggregate", "count", "groupBy", "queryRaw", "executeRaw", "runCommandRaw"];
const queryOperations = new Set(["db.raw.queryRaw", "db.raw.executeRaw", ...Prisma.dmmf.datamodel.models.flatMap(model =>
  actions.map(action => `db.${model.name}.${action}`))]);
const policyNames = { enabled: "ENABLED", sampleRate: "SAMPLE_RATE", maxEntries: "MAX_ENTRIES", retentionMs: "RETENTION_MS",
  slowRequestMs: "SLOW_REQUEST_MS", slowQueryMs: "SLOW_QUERY_MS", slowTransactionMs: "SLOW_TRANSACTION_MS", queueLagMs: "QUEUE_LAG_MS" } as const;
function readPolicy(): Partial<Omit<DiagnosticPolicy, "activation">> {
  const policy: Record<string, number | boolean> = {};
  for (const [key, suffix] of Object.entries(policyNames)) {
    const value = process.env[`PLATFORM_DIAGNOSTICS_${suffix}`];
    if (value === undefined) continue;
    if (key === "enabled") {
      if (!["true", "false"].includes(value)) throw new Error("diagnostic_policy_invalid");
      policy[key] = value === "true";
    } else {
      if (!/^(0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(value)) throw new Error("diagnostic_policy_invalid");
      policy[key] = Number(value);
    }
  }
  return policy;
}
const DIAGNOSTIC_RECORDER = PLATFORM_DIAGNOSTIC_RECORDER;
const DIAGNOSTIC_APPLICATION = Symbol("public.diagnostic-application");
@Module({})
class PublicDiagnosticRuntime {}

export function publicDiagnostics(lifecycleModule: Type<unknown>, selectedHost: boolean, operations: readonly string[] = [],
  authenticationModule?: DynamicModule) {
  // 调用受信装配时冻结贡献，不接HTTP输入；构造Recorder还核总数/码格式。
  const contributedOperations = [...operations];
  const key = process.env.PLATFORM_DIAGNOSTICS_CORRELATION_KEY;
  if (key !== undefined && !/^[a-f0-9]{64}$/iu.test(key)) throw new Error("diagnostic_correlation_key_invalid");
  const bridge = createPlatformDiagnosticsRuntime<[PlatformDatabaseClient]>({ imports: [PlatformDatabaseModule],
    operations: [...queryOperations, "db.transaction", "db.transaction.acquireAndBegin", "jobs.queued", "jobs.failed", "jobs.running", "jobs.unknown", ...contributedOperations],
    policy: readPolicy(), ...(key ? { correlationKey: Buffer.from(key, "hex") } : {}), observeRequests: true,
    attach: { inject: [PlatformDatabaseClient], useFactory: (recorder, database) => {
      database.attachQueryObservation((model, action, execute) => {
        if (!recorder.policy.enabled) return execute();
        const operation = `db.${model ?? "raw"}.${action}`;
        if (!queryOperations.has(operation)) return execute();
        return recorder.measureQuery(operation, () => ({ tenantId: getRequestIdentity()?.tenantId ?? "system", id: randomUUID() }), execute);
      });
    } } });
  const runtime: DynamicModule = { module: PublicDiagnosticRuntime, imports: [bridge.runtime, PlatformDatabaseModule, lifecycleModule,
    ...(authenticationModule ? [authenticationModule] : [])],
    providers: [{ provide: DIAGNOSTIC_APPLICATION, inject: [DIAGNOSTIC_RECORDER, PlatformDatabaseClient, PlatformApplicationLifecycle,
      ...(authenticationModule ? [PlatformAuthenticationRepository] : [])],
      useFactory: (recorder: PlatformDiagnosticRecorder, database: PlatformDatabaseClient, lifecycle: PlatformApplicationLifecycle,
        authentication?: PlatformAuthenticationRepository) => {
        const users = authentication ?? new PlatformIdentityRepository(database);
        const principals = new PlatformPrincipalAuthority<Prisma.TransactionClient>(users, Date.now, {
          read: (transaction, input) => users.readCurrentIdentityInPostgresTransaction(transaction, input)
        });
        const version = JSON.parse(readFileSync(resolve(__dirname, "../../../package.json"), "utf8")).version;
        return new PlatformDiagnosticsApplication<Prisma.TransactionClient>({ recorder, principals,
          source: { version: /^[0-9]+\.[0-9]+\.[0-9]+$/u.test(version) ? version : null, commit: null, selectionSha256: null },
          runtimeSettings: readDiagnosticRuntimeSettings(process.env.DATABASE_URL, selectedHost),
          transaction: work => recorder.transaction({ kind: "transaction", tenantId: principals.current().tenantId, id: randomUUID() },
            "db.transaction", "db.transaction.acquireAndBegin", callback => database.$transaction(callback,
              DIAGNOSTIC_TRANSACTION_OPTIONS), work),
          async readLayers(transaction) {
            const now = () => new Date().toISOString();
            const layers: DiagnosticLayer[] = [{ layer: "liveness", state: "available", reason: "observed", evidence: "process", observedAt: now() },
              { layer: "authorization", state: "available", reason: "observed", evidence: "current_principal", observedAt: now() },
              selectedHost ? { layer: "business", state: "not_checked", reason: "host_observation_required", evidence: "none", observedAt: null }
                : { layer: "business", state: "not_applicable", reason: "not_configured", evidence: "host", observedAt: now() }];
            try {
              await transaction.$queryRaw`SELECT 1`;
              layers.push({ layer: "dependencies", state: "available", reason: "observed", evidence: "database_connection", observedAt: now() });
            } catch {
              layers.push({ layer: "dependencies", state: "unknown", reason: "source_unavailable", evidence: "none", observedAt: null });
            }
            // 只读本维护主体租户的原作业索引，最多201条；不读payload/result或修改attempt。
            const tenantId = principals.current().tenantId;
            if (recorder.policy.enabled) try {
              const jobs = await transaction.$queryRaw<Array<{ status: string; scheduledAt: Date | null; createdAt: Date }>>`
                SELECT "status", "scheduledAt", "createdAt" FROM "AsyncJob" WHERE "tenantId"=${tenantId}
                  AND "status" IN ('queued','running','failed','unknown') ORDER BY "createdAt","id" LIMIT 201`;
              for (const status of ["queued", "running", "failed", "unknown"] as const) {
                const group = jobs.slice(0, 200).filter(job => job.status === status), oldest = group.length
                  ? Math.max(...group.map(job => Math.max(0, Date.now() - (job.scheduledAt ?? job.createdAt).getTime()))) : null;
                recorder.observe({ kind: "job", tenantId, id: `AsyncJob:${status}` }, { operation: `jobs.${status}`, observedAt: now(),
                  durationMs: null, state: status === "failed" ? "failed" : status === "unknown" ? "unknown" : "pending",
                  error: status === "unknown" ? "unknown" : status === "failed" ? "internal" : "none",
                  slow: oldest !== null && oldest >= recorder.policy.queueLagMs, count: group.length,
                  countCoverage: jobs.length > 200 ? "lower_bound" : "exact", oldestAgeMs: oldest });
              }
            } catch { /* 作业来源未观察到时没有零数量记录；不影响原请求或补造任务结果。 */ }
            if (lifecycle.diagnosticState === "draining") layers.push({ layer: "readiness", state: "unavailable", reason: "draining", evidence: "process", observedAt: now() });
            // selected根可能装配AI等不同数据计划；未提供其原观察时不能拿零能力物理表判就绪。
            if (selectedHost) return layers;
            let installation;
            try { installation = await observeInstallationInTransaction(database, selectInstallation({ profile: "platform" }), transaction); }
            catch { return layers; }
            const inspectedAt = installation.checked ? now() : null;
            const ready = installation.state === "ready" && installation.initialization.state === "initialized";
            const state = installation.state === "unknown" ? "unknown" : ready ? "available" : "unavailable";
            const reason = installation.state === "unknown" ? "source_unavailable" : ready ? "observed"
              : installation.state === "migration_incomplete" ? "migration_incomplete"
              : installation.state === "migration_pending" ? "migration_pending"
              : installation.state === "incompatible" ? "selection_unverified" : "initialization_required";
            layers.push({ layer: "installation", state, reason, evidence: "original_installation", observedAt: inspectedAt });
            if (lifecycle.diagnosticState !== "draining") layers.push({ layer: "readiness", state, reason, evidence: "original_installation", observedAt: inspectedAt });
            return layers;
          }
        });
      } }], exports: [DIAGNOSTIC_APPLICATION] };
  const http = PlatformDiagnosticsModule.register({ imports: [runtime], provider: { provide: DIAGNOSTIC_APPLICATION,
    inject: [DIAGNOSTIC_APPLICATION], useFactory: (application: PlatformDiagnosticsApplication) => application } });
  return { runtime, http, bridge };
}
