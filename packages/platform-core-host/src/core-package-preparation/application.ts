/** SaaS 固定候选预览、准备与原结果读取，复用原预检和当前主体事务。
 * 网络与材料读取先完成，发布前后重核材料，物理观察复用原主体事务，失应答沿同一摘要回读。
 * 宿主存储回包按原 SHA 和完整候选指纹核对，无法核定的发布结果保持 unknown。
 * 新候选一直 pending，实际迁移、运行版本与授权分别由原部署和业务入口维护。 */
import { isDeepStrictEqual } from "node:util";
import { CoreAccessError, type CoreDeployedCatalogue } from "@rental-os/core-host";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import { GitHubCoreReadError } from "@rental-os/core-contracts/github";
import { CORE_ARCHIVE_LIMITS } from "@rental-os/core-contracts/archive";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import type { CorePackageDeploymentSource, CorePackageLegacyApiRoutes } from "../core-package-ports";
import { CorePackageArtifactSchema, type CorePackageArtifact, type CorePackageArtifactAccess, type CorePackageArtifactSource } from "../core-package-preflight/ports";
import { composePlatformCorePackagePreflight } from "../core-package-preflight/application";
import type { PlatformCoreTransaction, PlatformCoreUsers } from "../ports";
import type { CorePackagePublicationAudit } from "../core-package-audit";
import { createCorePackagePreparationBundle } from "./bundle";
import {
  CorePackagePreparationRequestSchema, CorePackagePrepareRequestSchema, CorePackagePreparationQuerySchema,
  CorePackagePreparationRecordSchema,
  type CorePackagePreparationApplication, type CorePackagePreparationBundle, type CorePackagePreparationMaterialsSource,
  type CorePackagePreparationRequest, type CorePackagePreparationResult, type CorePackagePreparationStore,
  type CorePackagePreparationUnavailable, type CorePackageDeploymentSourceGuard
} from "./ports";

type Snapshot = Awaited<ReturnType<CorePackageDeploymentSource["read"]>>;
// 准备事务须在发布前后重核当前完整安装材料及原主体；与普通业务事务分开设定有界期限。
const PREPARATION_TRANSACTION_TIMEOUT_MS = 30_000;
const unavailable = (code: string, message: string): CorePackagePreparationUnavailable => ({ status: "unavailable", error: { code, message } });
function requireManager(user: SystemUserRow): void {
  if (!user.isSaasAdmin || !user.permissions.includes("*") && !user.permissions.includes("system:tenant:manage"))
    throw new CoreAccessError("denied", "当前主体缺少 SaaS Core 候选准备权限");
}
function identityReference() {
  const identity = getRequestIdentity();
  return { tenantId: identity?.tenantId, userId: identity?.userId, audience: identity?.audience,
    accessSession: identity?.accessSession && { ...identity.accessSession } };
}

function verifiedRecord(sha256: string, value: unknown) {
  const parsed = CorePackagePreparationRecordSchema.safeParse(value);
  if (!parsed.success || parsed.data.sha256 !== sha256 || requestFingerprint(parsed.data.plan) !== sha256)
    return undefined;
  return parsed.data;
}

export function composePlatformCorePackagePreparation<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>;
  users: PlatformCoreUsers<Tx>;
  audit?: CorePackagePublicationAudit<Tx>;
  catalogue: CoreDeployedCatalogue;
  deployment?: CorePackageDeploymentSource;
  artifacts?: CorePackageArtifactSource;
  materials?: CorePackagePreparationMaterialsSource;
  store?: CorePackagePreparationStore;
  legacyApiRoutes?: CorePackageLegacyApiRoutes;
  now?: () => number;
}): CorePackagePreparationApplication & { deploymentSourceGuard: CorePackageDeploymentSourceGuard } {
  const principals = new PlatformPrincipalAuthority<Tx>(input.users, input.now ?? Date.now, input.users.currentIdentity);
  const legacyApiRoutes = structuredClone(input.legacyApiRoutes ?? {});

  async function build(request: CorePackagePreparationRequest): Promise<CorePackagePreparationUnavailable
    | { status: "ready"; bundle: CorePackagePreparationBundle; snapshot: NonNullable<Snapshot>;
      principal: ReturnType<typeof identityReference>; sourceLease?: CorePackageArtifactAccess }> {
    const principal = identityReference();
    let artifact: CorePackageArtifact | undefined, snapshot: Snapshot, sourceFailure: unknown;
    const preflight = composePlatformCorePackagePreflight({ ...input, legacyApiRoutes,
      artifacts: input.artifacts && { authorize: reference => input.artifacts!.authorize?.(reference) ?? Promise.resolve(undefined), async read(reference) {
        try {
          const value = await input.artifacts!.read(reference), parsed = CorePackageArtifactSchema.safeParse(value);
          if (parsed.success && parsed.data.bytes.length <= CORE_ARCHIVE_LIMITS.totalBytes)
            artifact = { ...parsed.data, bytes: Buffer.from(parsed.data.bytes) };
          return artifact ?? value;
        } catch (error) { sourceFailure = error; throw error; }
      } },
      deployment: input.deployment && { async read() {
        snapshot = structuredClone(await input.deployment!.read());
        return snapshot;
      } }
    });
    const checked = request.operation === "install" ? await preflight.install(request.package) : await preflight.update(request.package);
    if (checked.status === "unavailable") {
      if (sourceFailure instanceof GitHubCoreReadError) return { status: "unavailable", error: {
        code: sourceFailure.code, message: sourceFailure.message,
        ...(sourceFailure.retryAfterSeconds === undefined ? {} : { retryAfterSeconds: sourceFailure.retryAfterSeconds }) } };
      return checked;
    }
    if (checked.plan.status === "unavailable") return checked.plan;
    const result = checked.plan.result;
    if (!result.ok) return unavailable("preflight_rejected", result.issues.map(issue => `[${issue.owner}] ${issue.message}`).join("。"));
    if (!artifact || !snapshot) return unavailable("preparation_unavailable", "缺少原包字节或当前部署材料");
    const sourceLease = await input.artifacts?.authorize?.(request.package.reference);
    if (!input.materials) return unavailable("materials_unavailable", "宿主尚未提供原平台迁移及实际 Core 包材料");
    let bundle: CorePackagePreparationBundle;
    try {
      bundle = await createCorePackagePreparationBundle({ request, artifact, base: snapshot.lock, candidate: result.candidate,
        materials: input.materials, legacyApiRoutes, privateRelease: sourceLease?.privateRelease });
    } catch (error) {
      if (error instanceof CoreAccessError) throw error;
      return unavailable("materials_invalid", "原包、迁移或目录映射与固定候选不一致，请核对原版本及摘要");
    }
    if (!isDeepStrictEqual(principal, identityReference())) throw new CoreAccessError("denied", "候选准备的原主体或会话已变化");
    await sourceLease?.revalidate();
    return { status: "ready", bundle, snapshot, principal, sourceLease };
  }

  async function locked<T>(work: (transaction: Tx, revalidate: () => Promise<void>) => Promise<T>): Promise<T> {
    const original = identityReference();
    return input.database.$transaction(async transaction => {
      const actor = principals.current(), lease = await principals.lock(transaction, actor, actor.tenantId);
      requireManager(lease.user);
      const revalidate = async () => {
        if (!isDeepStrictEqual(original, identityReference())) throw new CoreAccessError("denied", "原准备会话已变化");
        requireManager(await lease.revalidate());
      };
      try { return await work(transaction, revalidate); }
      finally { await revalidate(); }
    }, { isolationLevel: "ReadCommitted", timeout: PREPARATION_TRANSACTION_TIMEOUT_MS });
  }
  async function sameSnapshot(transaction: Tx, expected: NonNullable<Snapshot>): Promise<void> {
    if (!input.deployment?.readInTransaction)
      throw new CoreAccessError("core_unavailable", "部署来源尚未提供当前事务的材料及物理状态读取");
    let current: Snapshot;
    try { current = await input.deployment.readInTransaction(transaction); }
    catch { throw new CoreAccessError("core_unavailable", "当前部署读取失败，请沿同一摘要核对原候选结果"); }
    if (!isDeepStrictEqual(expected, current))
      throw new CoreAccessError("revision_conflict", "部署或原数据已变化，请沿原候选摘要读取结果并重新核对");
  }

  return {
    deploymentSourceGuard: {
      async withAccess(sha256, dispatch) {
        const query = CorePackagePreparationQuerySchema.parse({ sha256 });
        const original = await locked(async () => {
          if (!input.store) throw new CoreAccessError("core_unavailable", "缺少原候选存储，不能派发部署");
          const result = input.store.read(query.sha256);
          const record = result.status === "recorded" && verifiedRecord(query.sha256, result.record);
          if (!record) throw new CoreAccessError("core_unavailable", "原候选及全部文件不可核定，不能派发部署");
          return record;
        });
        // 沿原预检重建同一计划：新权限、缓存、来源、当前组合与全部材料分别复核。
        const built = await build(original.plan.request);
        if (built.status !== "ready") throw new CoreAccessError("core_unavailable", "当前候选或来源不满足部署前置，请保留原运行组合");
        if (built.bundle.sha256 !== query.sha256 || !isDeepStrictEqual(built.bundle.plan, original.plan))
          throw new CoreAccessError("revision_conflict", "原候选或私有来源已变化，不能使用旧准备结果部署");
        return locked(async (transaction, revalidate) => {
          const check = async () => {
            if (!isDeepStrictEqual(built.principal, identityReference())) throw new CoreAccessError("denied", "部署原主体或会话已变化");
            await revalidate();
            await sameSnapshot(transaction, built.snapshot);
            const current = input.store!.read(query.sha256);
            if (current.status !== "recorded" || !isDeepStrictEqual(current.record, original))
              throw new CoreAccessError("operation_conflict", "派发前原候选记录或文件已变化");
            await built.sourceLease?.revalidate(transaction);
          };
          await check();
          // 回调由原受权执行器供给，须自行核部署/许可、记录原派发并处理 unknown/恢复。
          // 此处不运行包代码、不切换实例、不自动重试；保持本地权限锁直到原派发返回。
          return dispatch(structuredClone(original), transaction, check);
        });
      }
    },
    async preview(value) {
      const request = CorePackagePreparationRequestSchema.parse(value), built = await build(request);
      if (built.status !== "ready") return built;
      return locked(async transaction => {
        if (!isDeepStrictEqual(built.principal, identityReference())) throw new CoreAccessError("denied", "预览的原主体或会话已变化");
        await sameSnapshot(transaction, built.snapshot);
        await built.sourceLease?.revalidate(transaction);
        return { status: "ready" as const, sha256: built.bundle.sha256, plan: built.bundle.plan };
      });
    },
    async prepare(value) {
      const request = CorePackagePrepareRequestSchema.parse(value), built = await build(request.request);
      if (built.status !== "ready") return built;
      if (built.bundle.sha256 !== request.expectedSha256)
        throw new CoreAccessError("revision_conflict", "当前候选与原选择的摘要不同，请核对原结果");
      if (!input.store) return unavailable("preparation_store_unavailable", "宿主尚未提供独占候选准备目录");
      let dispatched = false;
      return locked(async (transaction, revalidate) => {
        if (!isDeepStrictEqual(built.principal, identityReference())) throw new CoreAccessError("denied", "准备的原主体或会话已变化");
        await sameSnapshot(transaction, built.snapshot);
        await built.sourceLease?.revalidate(transaction);
        if (input.audit) {
          await input.audit.recordPublicationAttempt(transaction, { kind: "preparation", sha256: request.expectedSha256 });
          await sameSnapshot(transaction, built.snapshot);
          await revalidate();
          await built.sourceLease?.revalidate(transaction);
        }
        let result: CorePackagePreparationResult;
        dispatched = true;
        try { result = input.store!.prepare(built.bundle); }
        catch (error) {
          if (error instanceof CoreAccessError) throw error;
          result = { status: "unknown", sha256: request.expectedSha256, error: {
            code: "preparation_unknown", message: "候选准备尚无确定结果，请按同一摘要核对原回执" } };
        }
        await sameSnapshot(transaction, built.snapshot);
        if (result.status === "unavailable") {
          // 存储已调用，原目录不可核定时保留本次摘要供回读。
          return { status: "unknown" as const, sha256: request.expectedSha256, error: result.error };
        }
        if (result.status === "prepared" || result.status === "already_prepared") {
          const record = verifiedRecord(request.expectedSha256, result.record);
          if (!record) return { status: "unknown" as const, sha256: request.expectedSha256, error: {
            code: "preparation_unknown", message: "存储结果与原候选摘要或计划不可核定，请读取同一摘要"
          } };
          return { status: result.status, record };
        }
        if (result.status === "unknown" && result.sha256 !== request.expectedSha256)
          throw new CoreAccessError("operation_conflict", "准备失应答必须保留原候选摘要");
        return result;
      }).catch(error => {
        // 文件发布后的数据库失应答保留原摘要，交由原候选回执核对。
        if (!dispatched || error instanceof CoreAccessError && error.code === "operation_conflict") throw error;
        return { status: "unknown" as const, sha256: request.expectedSha256, error: {
          code: "preparation_unknown", message: "候选文件或审计提交尚无确定结果，请读取同一摘要"
        } };
      });
    },
    async receipt(value) {
      const query = CorePackagePreparationQuerySchema.parse(value);
      return locked(async () => {
        if (!input.store) return unavailable("preparation_store_unavailable", "宿主尚未提供原候选结果读取");
        const result = input.store.read(query.sha256);
        if (result.status !== "recorded") return result;
        const record = verifiedRecord(query.sha256, result.record);
        if (!record) throw new CoreAccessError("operation_conflict", "原候选记录与请求摘要或计划指纹不一致");
        if (record.plan.privateRelease && getRequestIdentity()?.tenantId !== "tenant_platform")
          throw new CoreAccessError("denied", "私有候选原结果只向平台管理主体开放");
        return { status: "recorded" as const, record };
      });
    }
  };
}
