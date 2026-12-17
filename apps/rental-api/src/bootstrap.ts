/** 独立启动只读取进程配置与明确的部署锁。导入不监听、不读 .env；bootstrap 的调用者负责执行授权。
 * 原 body/身份/员工路由/Guard/请求作用域依序装配，退出交给唯一生命周期排空。 */
import "reflect-metadata";
import { ShutdownSignal, ValidationPipe, type DynamicModule } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import type { Server } from "node:net";
import { isAbsolute, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { CORE_CONTRACT_VERSION, CoreDeploymentLockSchema, type CoreDeploymentLock } from "@rental-os/core-contracts";
import { CoreCapabilityActivationLockSchema, type CoreCapabilityActivationLock } from "@rental-os/core-contracts/capability-activation";
import type { CoreAiContribution } from "@rental-os/core-contracts/ai";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { coreAiTemplateDigest } from "@rental-os/platform-core-host";
import { requestIdentityMiddleware } from "@rental-os/platform-server";
import { createRentalStaffApiRouting } from "@rental-os/rental-core/staff-routing";
import { AI_STAFF_INSPECTION_HTTP_DRAFT, AI_INSPECTION_RECOGNITION_TASK_HTTP_DRAFT } from "@rental-os/shared";
import type { createRentalHttpRequestScope } from "./http-request-scope";
import { attachRentalBootstrapIngress, type RentalBootstrapIngress } from "./bootstrap-ingress";
import { RentalApplicationLifecycle } from "./lifecycle";
import { createRentalHostPortableHttp } from "./openapi";
import { readCorePackageOrdinaryFile } from "@rental-os/platform-core-host/core-package-preflight";
import type { RentalHostAssembly } from "./assembly";

export interface RentalBootstrapExtension {
  createIngress(application: NestExpressApplication): RentalBootstrapIngress | Promise<RentalBootstrapIngress>;
}

type RentalStartupProgress = {
  fixed: boolean;
  phase: "configuration" | "lock" | "materials" | "registration" | "assembly" | "initialization" | "listen" | "receipt";
  startedAt: number;
  phaseStartedAt: number;
  failureReported?: true;
};

function enterRentalStartupPhase(progress: RentalStartupProgress, phase: RentalStartupProgress["phase"]): void {
  progress.phase = phase;
  progress.phaseStartedAt = performance.now();
  // 同步包核验或原初始化尚未返回时，外层监督器仍须能定位最后进入的阶段。
  // 这些记录只表示开始，不确认监听，也不输出部署配置、业务资料或底层错误。
  if (progress.fixed) process.stderr.write(JSON.stringify({ type: "zelo-candidate-api-startup-phase", phase,
    elapsedMs: Math.round(progress.phaseStartedAt - progress.startedAt) }) + "\n");
}

function reportRentalStartupFailure(progress: RentalStartupProgress, error: unknown): void {
  if (!progress.fixed || progress.failureReported) return;
  progress.failureReported = true;
  const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
  const reason = code === "RENTAL_STARTUP_STOPPED" ? "stopped"
    : progress.phase === "listen" && code === "EADDRINUSE" ? "port_in_use"
    : progress.phase === "listen" && (code === "EACCES" || code === "EADDRNOTAVAIL") ? "address_unavailable"
    : progress.phase === "initialization" && code === "core_unavailable" ? "data_unavailable" : "failed";
  // 监督器继承 stderr。只投影阶段和稳定原因，排空前先留下原失败以免关停遮住它。
  const now = performance.now();
  process.stderr.write(JSON.stringify({ type: "zelo-candidate-api-startup-failed", phase: progress.phase, reason,
    elapsedMs: Math.round(now - progress.startedAt), phaseElapsedMs: Math.round(now - progress.phaseStartedAt) }) + "\n");
}

async function runRentalStartup<T>(fixed: boolean, start: (progress: RentalStartupProgress) => Promise<T>): Promise<T> {
  const startedAt = performance.now();
  const progress: RentalStartupProgress = { fixed, phase: "configuration", startedAt, phaseStartedAt: startedAt };
  enterRentalStartupPhase(progress, "configuration");
  try { return await start(progress); }
  catch (error) {
    reportRentalStartupFailure(progress, error);
    throw error;
  }
}

type CandidateListeningSignal = {
  controlsShutdown: boolean;
  attach(application: NestExpressApplication, port: number): {
    ready(): Promise<void>;
    assertStarting(): void;
    finishStartup(): void;
    listening(standardConversations: ReturnType<typeof describeRentalStandardConversations>): Promise<void>;
    failed(): Promise<void>;
  };
};

/** 只投影原工厂产出的模板身份与发布快照摘要；不读取配置、数据库或模型。
 * 监督器用此纯投影生成预期值，监听方必须从实际组装实例取得输入。 */
export function describeRentalStandardConversations(aiMode: "enabled" | "disabled",
  contribution?: CoreAiContribution, publication?: unknown) {
  const format = "rental-standard-conversations-1" as const;
  if (aiMode === "disabled") {
    if (contribution !== undefined || publication !== undefined) throw new Error("普通宿主不能报告标准 AI 模板装配");
    return Object.freeze({ format, state: "not_applicable" as const });
  }
  if (contribution === undefined && publication === undefined)
    return Object.freeze({ format, state: "not_selected" as const });
  if (contribution?.coreId !== "rental" || !contribution.presets.length
    || !publication || typeof publication !== "object" || !("state" in publication) || publication.state !== "configured"
    || !("revision" in publication) || typeof publication.revision !== "string" || !publication.revision
    || !("configurations" in publication) || !publication.configurations || typeof publication.configurations !== "object"
    || Array.isArray(publication.configurations)) throw new Error("标准模板缺少原贡献或同一发布快照");
  const templates = contribution.presets.map(preset => {
    const reference = { coreId: contribution.coreId, presetId: preset.id, templateVersion: preset.version };
    return Object.freeze({ ...reference, templateDigest: coreAiTemplateDigest(contribution, reference) });
  }).sort((left, right) => left.presetId < right.presetId ? -1 : left.presetId > right.presetId ? 1
    : left.templateVersion < right.templateVersion ? -1 : left.templateVersion > right.templateVersion ? 1 : 0);
  return Object.freeze({ format, state: "bound" as const, implementationVersion: contribution.implementationVersion,
    publicationSha256: requestFingerprint(publication), templates: Object.freeze(templates) });
}

function readRentalStandardConversationAssembly(application: NestExpressApplication, assemblyToken: symbol,
  lock: CoreDeploymentLock, aiMode: "enabled" | "disabled") {
  const host = application.get<RentalHostAssembly>(assemblyToken);
  if (host.rental.aiMode !== aiMode || !isDeepStrictEqual([...host.catalogue.registrations.values()].map(item => item.manifest),
    lock.cores.map(item => item.manifest))) throw new Error("实际 API 组装与本次 Core 集合、顺序或 AI 模式不同");
  if (aiMode === "disabled") {
    if (host.ai !== undefined) throw new Error("普通 API 意外装配了 AI 参加者");
    return describeRentalStandardConversations(aiMode);
  }
  const binding = host.ai;
  if (!binding || typeof binding !== "object" || !("rental" in binding) || binding.rental !== host.rental
    || !("guard" in binding) || binding.guard !== host.guard || !("database" in binding) || binding.database !== host.rental.database
    || !("configuration" in binding) || binding.configuration !== host.rental.configuration
    || !("lock" in binding) || !isDeepStrictEqual(binding.lock, lock)) throw new Error("AI 参加者不属于实际 API 的唯一原装配");
  const publication = "standardPublication" in binding ? binding.standardPublication : undefined;
  return describeRentalStandardConversations(aiMode, host.catalogue.registrations.get("rental")?.ai, publication);
}

/** 固定开发候选由本次 API 进程报告实际监听及已读取锁，不探测可能仍在运行的旧服务。
 * 新监督器显式协商关闭通道；旧监督器仍可断开只用于监听回执的 IPC。 */
async function candidateListeningSignal(bytes: Buffer, lockPath: string): Promise<CandidateListeningSignal | undefined> {
  const expected = process.env.ZELO_DEV_API_LOCK_SHA256;
  if (expected === undefined) return;
  const lockSha256 = createHash("sha256").update(bytes).digest("hex"), send = process.send?.bind(process);
  if (expected !== lockSha256 || !send || !process.connected)
    throw new Error("固定候选 API 的锁摘要或启动通道不一致");
  const contextSha256 = process.env.ZELO_DEV_API_CONTEXT_SHA256;
  const contextPath = resolve(__dirname, "../../../rental-host.context.json");
  const requireSelectedMaterials = async () => {
    if (!bytes.equals(await readCorePackageOrdinaryFile(lockPath, 8 * 1024 * 1024)))
      throw new Error("固定候选 API 的部署锁在启动期间变化");
    if (contextSha256 === undefined) return;
    const contextBytes = await readCorePackageOrdinaryFile(contextPath, 8 * 1024 * 1024);
    if (!/^[a-f0-9]{64}$/u.test(contextSha256) || createHash("sha256").update(contextBytes).digest("hex") !== contextSha256)
      throw new Error("固定候选 API 的运行上下文与本次监督器选择不同");
    const context: unknown = JSON.parse(contextBytes.toString("utf8"));
    if (!context || typeof context !== "object" || !("format" in context) || context.format !== "rental-host-context-1"
      || !("deploymentLockSha256" in context) || context.deploymentLockSha256 !== lockSha256)
      throw new Error("固定候选 API 的运行上下文没有绑定本次部署锁");
  };
  await requireSelectedMaterials();
  const control = process.env.ZELO_DEV_API_CONTROL;
  if (control !== undefined && control !== "graceful-v1") throw new Error("固定候选 API 的进程控制协议未知");
  const message = (value: Record<string, unknown>) => new Promise<void>((resolve, reject) => {
    send({ ...value, ...(contextSha256 !== undefined ? { contextSha256 } : {}) }, error => {
      if (error) reject(new Error("固定候选 API 启动回执发送失败"));
      else resolve();
    });
  });
  return { controlsShutdown: Boolean(control), attach(application, port) {
    const lifecycle = control ? application.get(RentalApplicationLifecycle) : undefined;
    const server = application.getHttpServer() as Server;
    let watchingServer = false, serverFailureReported = false;
    let finishStartup!: () => void;
    const startupFinished = new Promise<void>(resolve => { finishStartup = resolve; });
    let stopping = false, startupFailed = false;
    if (control) {
      const closeApplication = application.close.bind(application);
      let applicationClosing: Promise<void> | undefined;
      // IPC 失联可能与监听回执发送失败同时到达；bootstrap 的异常关闭也复用同一次排空。
      application.close = () => applicationClosing ??= Promise.resolve().then(() => closeApplication());
    }
    let closing: Promise<void> | undefined;
    const detach = () => {
      process.off("message", requested);
      process.off("disconnect", disconnected);
      if (control) for (const signal of Object.values(ShutdownSignal)) process.off(signal, disconnected);
      if (watchingServer) {
        server.off("error", serverFailed);
        server.off("close", serverClosed);
      }
    };
    const close = (): Promise<void> => closing ??= (async () => {
      stopping = true;
      // 先阻止原生命周期继续权限预热、作业启动和新请求；不能等整个 init 返回后才通知它。
      // 立即收取停止失败，避免等待启动围栏期间出现无人处理的拒绝，完整关闭仍须报告失败。
      const admissionStopped = Promise.allSettled([Promise.resolve().then(() => lifecycle?.requestStop())]);
      // Nest HTTP init/listen 与 close 不自带同一串行围栏。先等当前启动步骤退出，
      // 再沿原 close 排空，不能让关停后的异步初始化继续监听或启动作业。
      await startupFinished;
      let cleanup: "complete" | "incomplete" = (await admissionStopped).some(result => result.status === "rejected")
        ? "incomplete" : "complete";
      try {
        await application.close();
        if (server.listening) throw new Error("原应用关闭后 API 仍在监听");
      }
      catch { cleanup = "incomplete"; }
      if (cleanup === "incomplete") process.stderr.write(JSON.stringify({ type: "zelo-candidate-api-cleanup-failed", cleanup }) + "\n");
      // 回执只确认原入口、请求、作业及连接的 close 链返回，不确认业务回滚或执行结果。
      if (process.connected) {
        try { await message({ type: "zelo-candidate-api-stopped", lockSha256, port, cleanup }); }
        catch { cleanup = "incomplete"; }
      }
      detach();
      process.exitCode = cleanup === "complete" && !startupFailed ? 0 : 1;
      if (process.connected) process.disconnect();
    })();
    function requested(value: unknown): void {
      if (!value || typeof value !== "object" || !("type" in value) || value.type !== "zelo-candidate-api-stop") return;
      if (!("lockSha256" in value) || value.lockSha256 !== lockSha256 || !("port" in value) || value.port !== port
        || contextSha256 !== undefined && (!("contextSha256" in value) || value.contextSha256 !== contextSha256)) {
        process.stderr.write(JSON.stringify({ type: "zelo-candidate-api-stop-rejected", reason: "identity_mismatch" }) + "\n");
        return;
      }
      void close();
    }
    function disconnected(): void { void close(); }
    function listenerFailed(reason: "server_error" | "server_closed"): void {
      startupFailed = true;
      if (serverFailureReported) return;
      serverFailureReported = true;
      process.stderr.write(JSON.stringify({ type: "zelo-candidate-api-listener-failed", reason }) + "\n");
      if (process.connected) void message({ type: "zelo-candidate-api-listener-failed", lockSha256, port, reason }).catch(() => {
        // 通知失应答仍排空本实例；不能把发送失败或断线解释成已关闭。
      });
      // 端口已关闭并不意味着原任务或连接已排空。仍沿同一应用的生命周期结束本次运行。
      void close();
    }
    function serverFailed(): void { listenerFailed("server_error"); }
    function serverClosed(): void { if (!stopping) listenerFailed("server_closed"); }
    if (control) {
      process.on("message", requested);
      // 监督器失联也排空同一应用；不会另建宿主或继续无人持有的服务。
      process.once("disconnect", disconnected);
      // 与 IPC 共用同一个 close Promise，避免终端同时通知父子进程时重复销毁。
      // 选装 ingress 只包装 close，仍先于 Native/DB 排空；此处统一负责关闭回执和退出。
      for (const signal of Object.values(ShutdownSignal)) process.on(signal, disconnected);
    }
    const assertStarting = () => {
      if (control && (stopping || !process.connected))
        throw Object.assign(new Error("固定候选启动已收到停止请求或监督器已失联"), { code: "RENTAL_STARTUP_STOPPED" });
    };
    return { assertStarting, finishStartup,
      async ready() {
        assertStarting();
        await requireSelectedMaterials();
        assertStarting();
        // 只确认应用已接管关闭通道；尚未初始化或监听，不是启动成功回执。
        if (control) await message({ type: "zelo-candidate-api-control", lockSha256, port, shutdown: control });
        assertStarting();
      },
      async listening(standardConversations) {
        assertStarting();
        await requireSelectedMaterials();
        assertStarting();
        if (!server.listening) throw new Error("固定候选 API 在回执前已停止监听");
        if (control && !watchingServer) {
          watchingServer = true;
          server.on("error", serverFailed);
          server.once("close", serverClosed);
        }
        await message({ type: "zelo-candidate-api-listening", lockSha256, port, standardConversations,
          ...(control ? { shutdown: control } : {}) });
        assertStarting();
      },
      async failed() {
        startupFailed = true;
        finishStartup();
        if (control) await close();
        else await application.close();
      }
    };
  } };
}

/** 固定候选只使用两个 Client 各自归档的原 Node-API 引擎，禁止进程配置替换路径或引擎模式。 */
export function requirePinnedRentalPrismaRuntime(environment: NodeJS.ProcessEnv): void {
  for (const key of ["PRISMA_QUERY_ENGINE_LIBRARY", "PRISMA_QUERY_ENGINE_BINARY"]) {
    if (environment[key] !== undefined) throw new Error(`固定候选不接受 ${key} 覆盖随包引擎`);
  }
  if (environment.PRISMA_CLIENT_ENGINE_TYPE !== undefined && environment.PRISMA_CLIENT_ENGINE_TYPE !== "library")
    throw new Error("固定候选只接受原 Prisma library 引擎模式");
}

/** 与原宿主相同的完整 origin 约束；CORS 从不代替业务权限。 */
export function rentalCorsOrigins(value = ""): Array<string | RegExp> {
  const origins: Array<string | RegExp> = [/^http:\/\/localhost:\d+$/, /^http:\/\/127\.0\.0\.1:\d+$/];
  for (const entry of value.split(",").map(part => part.trim()).filter(Boolean)) {
    const url = new URL(entry), local = ["localhost", "127.0.0.1"].includes(url.hostname);
    if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password
      || url.pathname !== "/" || url.search || url.hash || url.hostname.includes("*")) {
      throw new Error("CORS_ALLOWED_ORIGINS 必须是完整 HTTPS origin，不含路径或通配符");
    }
    if (!origins.includes(url.origin)) origins.push(url.origin);
  }
  return origins;
}

export function readRentalStartupConfiguration<Mode extends "enabled" | "disabled" = "disabled">(
  environment: NodeJS.ProcessEnv, aiMode: Mode = "disabled" as Mode) {
  for (const key of ["PLATFORM_DATA_SOURCE", "RENTAL_OS_DATA_SOURCE", "INFRA_DATA_SOURCE"]) {
    if (environment[key] !== undefined && environment[key]?.trim().toLowerCase() !== "mysql")
      throw new Error(`${key} 须使用 mysql，独立 Rental 宿主不回退内存模式`);
  }
  try {
    const database = new URL(environment.DATABASE_URL ?? "");
    if (database.protocol !== "mysql:" || !database.hostname || database.pathname.length < 2) throw new Error();
  } catch { throw new Error("Rental 宿主须提供明确的 MySQL DATABASE_URL"); }
  if (!environment.AUTH_TOKEN_SECRET?.trim()) throw new Error("Rental 宿主须提供 AUTH_TOKEN_SECRET");
  if (environment.RENTAL_AI_MODE !== aiMode) throw new Error(`当前独立启动须显式选择 RENTAL_AI_MODE=${aiMode}`);
  const lockPath = environment.RENTAL_DEPLOYMENT_LOCK?.trim();
  if (!lockPath || !isAbsolute(lockPath)) throw new Error("RENTAL_DEPLOYMENT_LOCK 须指定实际固定部署锁的绝对路径");
  const port = Number(environment.API_PORT ?? 3000), trustProxyHops = Number(environment.TRUST_PROXY_HOPS ?? 0);
  const host = environment.API_HOST?.trim();
  if (host && !["127.0.0.1", "::1", "0.0.0.0", "::"].includes(host)) throw new Error("API_HOST 须为明确的本机或监听地址");
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error("API_PORT 须为 1-65535 的整数");
  if (!Number.isSafeInteger(trustProxyHops) || trustProxyHops < 0) throw new Error("TRUST_PROXY_HOPS 须为非负整数");
  return { lockPath, port, host, trustProxyHops, origins: rentalCorsOrigins(environment.CORS_ALLOWED_ORIGINS), aiMode };
}

export async function bootstrapRental() {
  return bootstrapRentalComposition("disabled", async lock => {
    const { RentalAppModule } = await import("./app.module.js");
    return RentalAppModule.register({ lock, aiMode: "disabled" });
  });
}

/** 同一 HTTP/生命周期实现，选择由源码入口固定。包路径、请求和环境不能加载任意模块。 */
export async function bootstrapRentalComposition(aiMode: "enabled" | "disabled",
  register: (lock: CoreDeploymentLock) => DynamicModule | Promise<DynamicModule>,
  extension?: RentalBootstrapExtension) {
  return runRentalStartup(process.env.ZELO_DEV_API_LOCK_SHA256 !== undefined, async progress => {
    const settings = readRentalStartupConfiguration(process.env, aiMode);
    if (progress.fixed) requirePinnedRentalPrismaRuntime(process.env);
    enterRentalStartupPhase(progress, "lock");
    let bytes: Buffer;
    if (progress.fixed) {
      bytes = await readCorePackageOrdinaryFile(settings.lockPath, 8 * 1024 * 1024);
    } else {
      const stat = statSync(settings.lockPath);
      if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw new Error("Rental 部署锁须为不超过 8 MiB 的实际文件");
      bytes = readFileSync(settings.lockPath);
    }
    const signal = await candidateListeningSignal(bytes, settings.lockPath);
    const lock = CoreDeploymentLockSchema.parse(JSON.parse(bytes.toString("utf8")));
    return startRentalComposition(settings, lock, register, progress, extension, signal);
  });
}

/** The explicit fresh entry owns the complete phased lock and optional original ingress.
 * Original v1 and teaching hosts keep their own parser. */
export async function bootstrapFreshRentalComposition(select: (value: unknown) => Promise<{
  base: CoreDeploymentLock; register(): DynamicModule | Promise<DynamicModule>
}>, extension?: RentalBootstrapExtension) {
  return bootstrapSelectedRentalComposition(select, extension);
}

/** 显式存量启用入口必须消费完整 v3；v1 与 fresh 的原读取器保持原限制。 */
export async function bootstrapActivatedRentalComposition(select: (value: CoreCapabilityActivationLock) => Promise<{
  base: CoreDeploymentLock; register(): DynamicModule | Promise<DynamicModule>
}>, extension?: RentalBootstrapExtension) {
  return bootstrapSelectedRentalComposition(async value => {
    const lock = CoreCapabilityActivationLockSchema.parse(value), selected = await select(lock);
    if (!isDeepStrictEqual(selected.base, lock.base)) throw new Error("存量启动选择与完整增量锁不同");
    return selected;
  }, extension, true);
}

async function bootstrapSelectedRentalComposition(select: (value: unknown) => Promise<{
  base: CoreDeploymentLock; register(): DynamicModule | Promise<DynamicModule>
}>, extension?: RentalBootstrapExtension, activated = false) {
  return runRentalStartup(activated || process.env.ZELO_DEV_API_LOCK_SHA256 !== undefined, async progress => {
    // fresh 与 v3 都已选择完整 Client，不能用进程配置替换随包的引擎。
    requirePinnedRentalPrismaRuntime(process.env);
    const settings = readRentalStartupConfiguration(process.env, "enabled");
    enterRentalStartupPhase(progress, "lock");
    const bytes = await readCorePackageOrdinaryFile(settings.lockPath, 8 * 1024 * 1024);
    const signal = await candidateListeningSignal(bytes, settings.lockPath);
    const value: unknown = JSON.parse(bytes.toString("utf8"));
    enterRentalStartupPhase(progress, "materials");
    const selected = await select(value);
    return startRentalComposition(settings, selected.base, selected.register, progress, extension, signal);
  });
}

async function startRentalComposition(settings: ReturnType<typeof readRentalStartupConfiguration<"enabled" | "disabled">>,
  lock: CoreDeploymentLock, register: (lock: CoreDeploymentLock) => DynamicModule | Promise<DynamicModule>,
  progress: RentalStartupProgress, extension?: RentalBootstrapExtension, listeningSignal?: CandidateListeningSignal) {
  enterRentalStartupPhase(progress, "lock");
  if (lock.platform.versions.node !== process.versions.node || lock.platform.versions.contract !== CORE_CONTRACT_VERSION)
    throw new Error(`Rental 部署锁须与当前 Node ${process.versions.node} 和 Core 合同 ${CORE_CONTRACT_VERSION} 一致`);
  enterRentalStartupPhase(progress, "registration");
  const { RENTAL_HTTP_REQUEST_SCOPE, RENTAL_HOST_ASSEMBLY } = await import("./app.module.js");
  // 两种合法文档入口共用同一实际处理器，文档文件名不决定规范业务路径是否挂载。
  const portable = createRentalHostPortableHttp();
  // 注册全量原路由前核定各接点，失败发生在 Client 构造/连接/监听之前。
  const module = await register(lock);
  enterRentalStartupPhase(progress, "assembly");
  // 普通直启与固定候选都由原调用者处理失败；Nest 的默认 abort 会绕过该退出路径。
  const app = await NestFactory.create<NestExpressApplication>(module, { rawBody: true, abortOnError: false });
  let candidate: ReturnType<CandidateListeningSignal["attach"]> | undefined;
  try {
    // 选装入口先消费原始流，再进入 Nest 的 body parser、CORS 或业务中间件。
    // 它与原请求使用同一模块实例，在 app.close / 进程信号时先于 Native 和 DB 排空。
    const ingress = await extension?.createIngress(app);
    if (ingress) attachRentalBootstrapIngress(app, ingress, { signals: !listeningSignal?.controlsShutdown });
    candidate = listeningSignal?.attach(app, settings.port);
    await candidate?.ready();
    if (settings.trustProxyHops > 0) app.set("trust proxy", settings.trustProxyHops);
    app.use((request: { method: string; url: string }, _response: unknown, next: () => void) => {
      const original = portable.originalUrl(request.method, request.url);
      if (original) request.url = original;
      next();
    });
    app.use(requestIdentityMiddleware);
    app.use(createRentalStaffApiRouting({ AI_STAFF_INSPECTION_HTTP_DRAFT, AI_INSPECTION_RECOGNITION_TASK_HTTP_DRAFT }));
    const scope = app.get<ReturnType<typeof createRentalHttpRequestScope>>(RENTAL_HTTP_REQUEST_SCOPE);
    app.use(scope.middleware.use.bind(scope.middleware));
    // 已注册的公共 RequestIdInterceptor 在外层；作用域看到原处理器值，随后才包响应信封。
    app.useGlobalInterceptors(scope.interceptor);
    app.setGlobalPrefix("api");
    app.enableCors({ credentials: true, origin: settings.origins });
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    if (!ingress && !listeningSignal?.controlsShutdown) app.enableShutdownHooks();
    if (progress.fixed) {
      // Nest 的 listen 原本会先执行 init；显式分开以区分原账门禁与端口失败。
      enterRentalStartupPhase(progress, "initialization");
      await app.init();
      candidate?.assertStarting();
    }
    enterRentalStartupPhase(progress, "listen");
    if (settings.host) await app.listen(settings.port, settings.host);
    else await app.listen(settings.port);
    candidate?.assertStarting();
    if (candidate) {
      enterRentalStartupPhase(progress, "receipt");
      const address = (app.getHttpServer() as Server).address();
      if (!(app.getHttpServer() as Server).listening || !address || typeof address === "string" || address.port !== settings.port
        || settings.host && address.address !== settings.host)
        throw new Error("实际监听地址或端口与固定候选启动配置不同");
      await candidate.listening(readRentalStandardConversationAssembly(app, RENTAL_HOST_ASSEMBLY, lock, settings.aiMode));
    }
    candidate?.finishStartup();
    return app;
  } catch (error) {
    reportRentalStartupFailure(progress, error);
    try { if (candidate) await candidate.failed(); else await app.close(); }
    catch (closingError) {
      if (progress.fixed) process.stderr.write(JSON.stringify({ type: "zelo-candidate-api-cleanup-failed", cleanup: "incomplete" }) + "\n");
      throw new AggregateError([error, closingError], "Rental 启动失败且资源排空未完成");
    }
    throw error;
  }
}
